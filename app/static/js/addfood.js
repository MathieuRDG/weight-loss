// Feuille « Ajouter un aliment » : photo IA, description IA, code-barres, récents, ajout rapide
import { api } from './api.js';
import { fileToDataUrl, pickImages } from './image.js';
import { liveScanSupported, scanImageFile, startLiveScan } from './scanner.js';
import { state } from './state.js';
import {
  MEAL_EMOJI, MEAL_LABELS, bindSegmented, busy, centerActiveChip, esc, icons, macroInline, n0, n1, openSheet, parseNum,
  segmented, switchHtml, toast, toastError,
} from './ui.js';

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const TO_MEAL = { breakfast: 'au petit-déjeuner', lunch: 'au déjeuner', dinner: 'au dîner', snack: 'à la collation' };
const CONFIDENCE = { high: ['ok', 'Confiance élevée'], medium: ['warn', 'Confiance moyenne'], low: ['bad', 'Estimation incertaine'] };

function per100(item, grams) {
  const f = grams / 100;
  return {
    kcal: (item.kcal_100g || 0) * f,
    protein_g: (item.protein_100g || 0) * f,
    carbs_g: (item.carbs_100g || 0) * f,
    fat_g: (item.fat_100g || 0) * f,
  };
}

function sum(items) {
  return items.reduce(
    (a, it) => ({
      kcal: a.kcal + (it.kcal || 0),
      protein_g: a.protein_g + (it.protein_g || 0),
      carbs_g: a.carbs_g + (it.carbs_g || 0),
      fat_g: a.fat_g + (it.fat_g || 0),
      quantity_g: a.quantity_g + (it.quantity_g || 0),
    }),
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, quantity_g: 0 },
  );
}

export function openAddFood({ date, meal, mode: initialMode, onDone }) {
  const aiOn = !!state.meta?.ai_enabled;
  let currentMeal = meal;
  let mode = initialMode || (aiOn ? 'photo' : 'barcode');
  let modeCleanup = null;
  let added = false;

  const sheet = openSheet({
    title: 'Ajouter un aliment',
    full: true,
    onClose: () => {
      modeCleanup?.();
      if (added) onDone?.();
    },
  });

  sheet.setBody(`
    <div class="chips scroll" data-meals style="margin-bottom:12px">
      ${MEALS.map((m) => `<button type="button" class="chip ${m === currentMeal ? 'active' : ''}" data-meal="${m}">${MEAL_EMOJI[m]} ${MEAL_LABELS[m]}</button>`).join('')}
    </div>
    <div data-modes style="margin-bottom:14px">${segmented(
      [
        { value: 'photo', label: 'Photo' },
        { value: 'text', label: 'Texte' },
        { value: 'barcode', label: 'Code' },
        { value: 'recent', label: 'Récents' },
        { value: 'quick', label: 'Rapide' },
      ],
      mode,
    )}</div>
    <div data-mode-body></div>`);

  const body = sheet.body.querySelector('[data-mode-body]');
  requestAnimationFrame(() => centerActiveChip(sheet.body.querySelector('[data-meals]')));
  sheet.body.querySelectorAll('[data-meal]').forEach((b) =>
    b.addEventListener('click', () => {
      currentMeal = b.dataset.meal;
      sheet.body.querySelectorAll('[data-meal]').forEach((x) => x.classList.toggle('active', x === b));
    }),
  );
  bindSegmented(sheet.body.querySelector('[data-modes] .segmented'), (v) => {
    mode = v;
    showMode();
  });

  async function save(items, { closeAfter = true } = {}) {
    await api('/entries/bulk', { method: 'POST', body: { date, meal: currentMeal, items } });
    added = true;
    const kcal = items.reduce((a, it) => a + (it.kcal ?? per100(it, it.quantity_g ?? 100).kcal), 0);
    toast(`Ajouté ${TO_MEAL[currentMeal]} · ${n0(kcal)} kcal`, 'success');
    if (closeAfter) sheet.close();
  }

  const aiOff = () => `<div class="alert">L'analyse IA n'est pas configurée sur ce serveur (clé <code>ANTHROPIC_API_KEY</code> absente). Utilise le code-barres, les récents ou l'ajout rapide.</div>`;

  // ------------------------------------------------------------------ Photo
  function photoMode() {
    if (!aiOn) { body.innerHTML = aiOff(); return; }
    let dataUrl = null;
    body.innerHTML = `
      <button type="button" class="drop" data-drop style="width:100%">${icons.camera}<b>Prendre une photo du repas</b><span class="small">ou choisir une image dans la galerie</span></button>
      <label class="field" style="margin-top:12px"><span>Précisions (facultatif)</span>
        <textarea class="input" data-hint rows="2" placeholder="Ex. : j'en ai mangé la moitié, sauce à part, cuit au beurre…"></textarea></label>
      <button class="btn block" data-go disabled>${icons.sparkles} Analyser le repas</button>
      <div data-result></div>`;
    const drop = body.querySelector('[data-drop]');
    const go = body.querySelector('[data-go]');
    drop.addEventListener('click', async () => {
      const [file] = await pickImages();
      if (!file) return;
      try {
        dataUrl = await fileToDataUrl(file);
        drop.querySelector('img')?.remove();
        drop.insertAdjacentHTML('beforeend', `<img class="preview" src="${dataUrl}" alt="">`);
        go.disabled = false;
      } catch (e) { toastError(e); }
    });
    go.addEventListener('click', async () => {
      try {
        const result = await busy(go, () => api('/ai/meal', { method: 'POST', body: { image: dataUrl, text: body.querySelector('[data-hint]').value.trim() || null } }), 'Analyse en cours…');
        resultEditor(body.querySelector('[data-result]'), result, 'photo');
      } catch (e) { toastError(e); }
    });
  }

  // ------------------------------------------------------------------ Texte
  function textMode() {
    if (!aiOn) { body.innerHTML = aiOff(); return; }
    body.innerHTML = `
      <label class="field"><span>Décris ce que tu as mangé</span>
        <textarea class="input" data-text rows="4" placeholder="Ex. : 150 g de riz basmati, un filet de poulet grillé, une cuillère d'huile d'olive et une poignée de haricots verts"></textarea></label>
      <p class="hint">Plus tu donnes de quantités, plus le calcul est précis. Sinon l'IA estime des portions standard.</p>
      <button class="btn block" data-go>${icons.sparkles} Calculer</button>
      <div data-result></div>`;
    const go = body.querySelector('[data-go]');
    const ta = body.querySelector('[data-text]');
    go.addEventListener('click', async () => {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      try {
        const result = await busy(go, () => api('/ai/meal', { method: 'POST', body: { text } }), 'Calcul en cours…');
        resultEditor(body.querySelector('[data-result]'), result, 'text');
      } catch (e) { toastError(e); }
    });
    ta.focus();
  }

  // Éditeur du résultat IA (quantités modifiables, calcul en direct)
  function resultEditor(container, result, source) {
    const items = result.items.map((it) => ({ ...it, on: true }));
    const [confCls, confLabel] = CONFIDENCE[result.confidence] || CONFIDENCE.medium;
    if (!items.length) {
      container.innerHTML = `<div class="alert" style="margin-top:14px">Aucun aliment reconnu. ${esc(result.notes || '')}</div>`;
      return;
    }
    container.innerHTML = `
      <div class="card" style="margin-top:14px">
        <label class="field"><span>Plat</span><input class="input" data-dish value="${esc(result.dish_name || '')}"></label>
        <div class="row wrap" style="margin-bottom:8px"><span class="badge ${confCls}">${confLabel}</span></div>
        ${result.notes ? `<p class="small muted">${esc(result.notes)}</p>` : ''}
        <ul class="food-edit">
          ${items.map((it, i) => `
            <li data-i="${i}">
              <input type="checkbox" checked aria-label="Inclure">
              <input class="name" value="${esc(it.name)}" aria-label="Nom">
              <div class="qty input-suffix"><input class="input" inputmode="decimal" value="${n0(it.quantity_g)}" aria-label="Quantité en grammes"><em>g</em></div>
              <div class="meta">${it.portion_label ? `<span>${esc(it.portion_label)}</span>` : ''}<span class="strong" data-k></span><span data-m></span></div>
            </li>`).join('')}
        </ul>
        <div class="totals-bar"><div><small class="muted">Total</small><br><b data-total></b></div><div data-total-m></div></div>
        ${switchHtml('single', 'Enregistrer comme un seul plat', false, 'Sinon chaque aliment est ajouté séparément')}
        <button class="btn block" data-save style="margin-top:8px">${icons.check} Ajouter au journal</button>
      </div>`;
    const refresh = () => {
      container.querySelectorAll('li[data-i]').forEach((li) => {
        const it = items[Number(li.dataset.i)];
        Object.assign(it, per100(it, it.quantity_g));
        li.classList.toggle('off', !it.on);
        li.querySelector('[data-k]').textContent = `${n0(it.kcal)} kcal`;
        li.querySelector('[data-m]').textContent = `G ${n0(it.carbs_g)} · P ${n0(it.protein_g)} · L ${n0(it.fat_g)}`;
      });
      const t = sum(items.filter((it) => it.on));
      container.querySelector('[data-total]').textContent = `${n0(t.kcal)} kcal`;
      container.querySelector('[data-total-m]').innerHTML = macroInline(t);
    };
    container.querySelectorAll('li[data-i]').forEach((li) => {
      const it = items[Number(li.dataset.i)];
      li.querySelector('input[type=checkbox]').addEventListener('change', (e) => { it.on = e.target.checked; refresh(); });
      li.querySelector('.name').addEventListener('input', (e) => { it.name = e.target.value; });
      li.querySelector('.qty input').addEventListener('input', (e) => {
        const v = parseNum(e.target.value);
        it.quantity_g = Number.isFinite(v) && v >= 0 ? v : 0;
        refresh();
      });
    });
    refresh();
    container.querySelector('[data-save]').addEventListener('click', async (e) => {
      const chosen = items.filter((it) => it.on && it.quantity_g > 0 && it.name.trim());
      if (!chosen.length) { toast('Aucun aliment sélectionné.'); return; }
      const single = container.querySelector('input[name=single]').checked;
      let payload;
      if (single) {
        const t = sum(chosen);
        payload = [{
          name: container.querySelector('[data-dish]').value.trim() || 'Repas',
          quantity_g: Math.round(t.quantity_g), kcal: t.kcal, protein_g: t.protein_g, carbs_g: t.carbs_g, fat_g: t.fat_g, source,
        }];
      } else {
        payload = chosen.map((it) => ({
          name: it.name.trim(), quantity_g: it.quantity_g, portion_label: it.portion_label || '',
          kcal_100g: it.kcal_100g, protein_100g: it.protein_100g, carbs_100g: it.carbs_100g, fat_100g: it.fat_100g, source,
        }));
      }
      try { await busy(e.currentTarget, () => save(payload)); } catch (err) { toastError(err); }
    });
    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ------------------------------------------------------------------ Code-barres
  function barcodeMode() {
    const live = liveScanSupported();
    body.innerHTML = `
      <div class="scanner" data-scanner hidden><video></video><div class="frame"></div><div class="aim"></div></div>
      <div class="row" style="margin-top:10px">
        ${live ? `<button class="btn grow" data-live>${icons.barcode} Scanner</button>` : ''}
        <button class="btn ${live ? 'secondary' : ''} grow" data-photo>${icons.camera} Photo du code</button>
      </div>
      ${live ? '' : '<p class="hint" style="margin-top:8px">Le scan vidéo en direct nécessite une connexion HTTPS. La photo du code-barres fonctionne partout.</p>'}
      <form class="row" data-manual style="margin-top:12px">
        <input class="input grow" inputmode="numeric" pattern="[0-9]*" placeholder="Ou tape le code (EAN)" aria-label="Code-barres">
        <button class="btn secondary" type="submit">${icons.search}</button>
      </form>
      <div data-product></div>`;
    const scanner = body.querySelector('[data-scanner]');
    const productBox = body.querySelector('[data-product]');
    let stop = null;
    const stopScan = () => { stop?.(); stop = null; scanner.hidden = true; };
    modeCleanup = stopScan;

    const lookup = async (code) => {
      stopScan();
      code = String(code).replace(/\D/g, '');
      if (code.length < 6) { toast('Code-barres invalide.'); return; }
      productBox.innerHTML = '<div class="loading-block"><span class="spinner"></span>Recherche du produit…</div>';
      try {
        const res = await api(`/products/${code}`);
        if (res.found) productCard(productBox, res.product);
        else unknownProduct(productBox, code);
      } catch (e) {
        productBox.innerHTML = `<div class="alert error" style="margin-top:12px">${esc(e.message)}</div>`;
      }
    };

    body.querySelector('[data-live]')?.addEventListener('click', async () => {
      if (stop) { stopScan(); return; }
      scanner.hidden = false;
      try {
        stop = await startLiveScan(scanner.querySelector('video'), (code) => { if (navigator.vibrate) navigator.vibrate(60); lookup(code); });
      } catch (e) {
        scanner.hidden = true;
        toast(e.name === 'NotAllowedError' ? "Accès à la caméra refusé." : `Caméra indisponible : ${e.message}`, 'error');
      }
    });
    body.querySelector('[data-photo]').addEventListener('click', async (e) => {
      const [file] = await pickImages();
      if (!file) return;
      const code = await busy(e.currentTarget, () => scanImageFile(file), 'Lecture…');
      if (code) lookup(code);
      else toast('Code-barres illisible : rapproche-toi, évite les reflets, ou tape le code.', 'error', 5000);
    });
    body.querySelector('[data-manual]').addEventListener('submit', (e) => {
      e.preventDefault();
      lookup(e.currentTarget.querySelector('input').value);
    });
  }

  function productCard(box, p) {
    const serving = p.serving_g && p.serving_g > 0 ? p.serving_g : null;
    let grams = serving || 100;
    const presets = [...new Set([serving, 30, 50, 100, 150, 200].filter(Boolean))];
    box.innerHTML = `
      <div class="card" style="margin-top:14px">
        <div class="product">
          ${p.image_url ? `<img src="${esc(p.image_url)}" alt="" referrerpolicy="no-referrer">` : ''}
          <div class="grow"><b>${esc(p.name)}</b><div class="small muted">${esc([p.brand, p.barcode].filter(Boolean).join(' · '))}</div></div>
        </div>
        <p class="small muted" style="margin:12px 0 6px">Pour 100 g : <b>${n0(p.kcal_100g)} kcal</b> · G ${n1(p.carbs_100g)} · P ${n1(p.protein_100g)} · L ${n1(p.fat_100g)}</p>
        <label class="field"><span>Quantité</span><div class="input-suffix"><input class="input big" inputmode="decimal" data-g value="${n0(grams)}"><em>g</em></div></label>
        <div class="chips" style="margin:-4px 0 10px">${presets.map((g) => `<button class="chip" type="button" data-preset="${g}">${g === serving ? `1 portion (${n0(g)} g)` : `${g} g`}</button>`).join('')}</div>
        <div class="totals-bar"><b data-k></b><div data-m></div></div>
        <button class="btn block" data-add>${icons.check} Ajouter</button>
      </div>`;
    const input = box.querySelector('[data-g]');
    const refresh = () => {
      const v = per100(p, grams);
      box.querySelector('[data-k]').textContent = `${n0(v.kcal)} kcal`;
      box.querySelector('[data-m]').innerHTML = macroInline(v);
    };
    input.addEventListener('input', () => { const v = parseNum(input.value); grams = Number.isFinite(v) ? v : 0; refresh(); });
    box.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { grams = Number(b.dataset.preset); input.value = n0(grams); refresh(); }));
    refresh();
    box.querySelector('[data-add]').addEventListener('click', async (e) => {
      if (!(grams > 0)) { input.focus(); return; }
      const name = p.brand && !p.name.toLowerCase().includes(p.brand.toLowerCase()) ? `${p.name} (${p.brand})` : p.name;
      try {
        await busy(e.currentTarget, () => save([{
          name, quantity_g: grams, kcal_100g: p.kcal_100g, protein_100g: p.protein_100g, carbs_100g: p.carbs_100g,
          fat_100g: p.fat_100g, source: 'barcode', barcode: p.barcode,
        }]));
      } catch (err) { toastError(err); }
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function unknownProduct(box, code) {
    box.innerHTML = `
      <div class="card" style="margin-top:14px">
        <h3>Produit inconnu</h3>
        <p class="small muted" style="margin-top:4px">Le code ${esc(code)} n'est pas dans Open Food Facts. Ajoute-le une fois : il sera mémorisé pour tous les utilisateurs du serveur.</p>
        ${aiOn ? `<button class="btn secondary block" data-label style="margin-bottom:12px">${icons.camera} Photographier l'étiquette nutritionnelle</button>` : ''}
        <form data-newprod>
          <label class="field"><span>Nom du produit</span><input class="input" name="name" required></label>
          <label class="field"><span>Marque</span><input class="input" name="brand"></label>
          <div class="field-label">Valeurs pour 100 g</div>
          <div class="grid-4" style="margin-bottom:12px">
            <input class="input" name="kcal_100g" inputmode="decimal" placeholder="kcal" required aria-label="kcal pour 100 g">
            <input class="input" name="carbs_100g" inputmode="decimal" placeholder="Gluc." aria-label="Glucides">
            <input class="input" name="protein_100g" inputmode="decimal" placeholder="Prot." aria-label="Protéines">
            <input class="input" name="fat_100g" inputmode="decimal" placeholder="Lip." aria-label="Lipides">
          </div>
          <label class="field"><span>Taille d'une portion (facultatif)</span><div class="input-suffix"><input class="input" name="serving_g" inputmode="decimal"><em>g</em></div></label>
          <button class="btn block" type="submit">Enregistrer le produit</button>
        </form>
      </div>`;
    const form = box.querySelector('[data-newprod]');
    box.querySelector('[data-label]')?.addEventListener('click', async (e) => {
      const [file] = await pickImages();
      if (!file) return;
      try {
        const image = await fileToDataUrl(file, 1568, 0.9);
        const r = await busy(e.currentTarget, () => api('/ai/label', { method: 'POST', body: { image } }), 'Lecture de l\'étiquette…');
        if (!r.found) { toast(r.notes || 'Valeurs nutritionnelles illisibles.', 'error'); return; }
        if (r.name) form.name.value = r.name;
        if (r.brand) form.brand.value = r.brand;
        for (const k of ['kcal_100g', 'carbs_100g', 'protein_100g', 'fat_100g']) form[k].value = n1(r[k]);
        if (r.serving_g > 0) form.serving_g.value = n0(r.serving_g);
        toast('Étiquette lue : vérifie les valeurs.', 'success');
      } catch (err) { toastError(err); }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const num = (k) => { const v = parseNum(form[k].value); return Number.isFinite(v) ? v : 0; };
      const serving = parseNum(form.serving_g.value);
      const body = {
        barcode: code, name: form.name.value.trim(), brand: form.brand.value.trim(),
        kcal_100g: num('kcal_100g'), carbs_100g: num('carbs_100g'), protein_100g: num('protein_100g'), fat_100g: num('fat_100g'),
        serving_g: Number.isFinite(serving) && serving > 0 ? serving : null,
      };
      try {
        const r = await busy(form.querySelector('button[type=submit]'), () => api('/products', { method: 'POST', body }));
        productCard(box, { ...r.product, barcode: code });
      } catch (err) { toastError(err); }
    });
  }

  // ------------------------------------------------------------------ Récents
  async function recentMode() {
    body.innerHTML = `<input class="input" data-q placeholder="Rechercher dans mes aliments…" aria-label="Rechercher">
      <ul class="list" data-list style="margin-top:8px"><li><span class="spinner"></span></li></ul>`;
    let foods = [];
    try { foods = await api('/foods/recent'); } catch (e) { toastError(e); }
    const list = body.querySelector('[data-list]');
    const q = body.querySelector('[data-q]');
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      const shown = foods.filter((f) => !term || f.name.toLowerCase().includes(term));
      if (!shown.length) { list.innerHTML = `<li class="empty" style="display:block">${foods.length ? 'Aucun résultat.' : 'Tes aliments récents apparaîtront ici.'}</li>`; return; }
      list.innerHTML = shown.map((f, i) => `
        <li data-i="${i}" style="flex-wrap:wrap">
          <button class="list-btn" data-open>
            <span class="grow"><b class="ellipsis" style="display:block">${esc(f.name)}</b>
            <small class="muted">${f.quantity_g ? `${n0(f.quantity_g)} g · ` : ''}${n0(f.kcal)} kcal${f.times > 1 ? ` · ${f.times}×` : ''}</small></span>
            <span class="icon-btn">${icons.plus}</span>
          </button>
          <div data-form hidden style="width:100%;margin-top:8px"></div>
        </li>`).join('');
      list.querySelectorAll('li[data-i]').forEach((li) => {
        const f = shown[Number(li.dataset.i)];
        li.querySelector('[data-open]').addEventListener('click', () => {
          const formBox = li.querySelector('[data-form]');
          if (!formBox.hidden) { formBox.hidden = true; return; }
          formBox.hidden = false;
          const hasPer100 = f.kcal_100g !== null && f.kcal_100g !== undefined && f.quantity_g;
          formBox.innerHTML = `<div class="row">
              ${hasPer100 ? `<div class="input-suffix grow"><input class="input" inputmode="decimal" value="${n0(f.quantity_g)}"><em>g</em></div>` : `<span class="grow small muted">Même portion (${n0(f.kcal)} kcal)</span>`}
              <button class="btn small" data-add>Ajouter</button></div>`;
          formBox.querySelector('[data-add]').addEventListener('click', async (e) => {
            let item;
            if (hasPer100) {
              const g = parseNum(formBox.querySelector('input').value);
              if (!(g > 0)) return;
              item = { name: f.name, quantity_g: g, portion_label: '', kcal_100g: f.kcal_100g, protein_100g: f.protein_100g, carbs_100g: f.carbs_100g, fat_100g: f.fat_100g, source: 'recent', barcode: f.barcode };
            } else {
              item = { name: f.name, kcal: f.kcal, protein_g: f.protein_g, carbs_g: f.carbs_g, fat_g: f.fat_g, source: 'recent' };
            }
            try { await busy(e.currentTarget, () => save([item], { closeAfter: false })); formBox.hidden = true; } catch (err) { toastError(err); }
          });
        });
      });
    };
    q.addEventListener('input', draw);
    draw();
  }

  // ------------------------------------------------------------------ Rapide
  function quickMode() {
    body.innerHTML = `
      <form data-quick>
        <label class="field"><span>Nom</span><input class="input" name="name" placeholder="Ex. : Café au lait, part de gâteau…"></label>
        <label class="field"><span>Calories</span><div class="input-suffix"><input class="input big" name="kcal" inputmode="decimal" required><em>kcal</em></div></label>
        <div class="field-label">Macros (facultatif)</div>
        <div class="grid-3" style="margin-bottom:14px">
          <div class="input-suffix"><input class="input" name="carbs_g" inputmode="decimal" placeholder="Gluc."><em>g</em></div>
          <div class="input-suffix"><input class="input" name="protein_g" inputmode="decimal" placeholder="Prot."><em>g</em></div>
          <div class="input-suffix"><input class="input" name="fat_g" inputmode="decimal" placeholder="Lip."><em>g</em></div>
        </div>
        <button class="btn block" type="submit">${icons.zap} Ajouter</button>
      </form>`;
    const form = body.querySelector('[data-quick]');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const num = (k) => { const v = parseNum(form[k].value); return Number.isFinite(v) && v >= 0 ? v : 0; };
      const kcal = parseNum(form.kcal.value);
      if (!(kcal >= 0)) { form.kcal.focus(); return; }
      try {
        await busy(form.querySelector('button[type=submit]'), () => save([{
          name: form.name.value.trim() || 'Ajout rapide', kcal, protein_g: num('protein_g'), carbs_g: num('carbs_g'), fat_g: num('fat_g'), source: 'manual',
        }]));
      } catch (err) { toastError(err); }
    });
  }

  function showMode() {
    modeCleanup?.();
    modeCleanup = null;
    ({ photo: photoMode, text: textMode, barcode: barcodeMode, recent: recentMode, quick: quickMode })[mode]();
  }
  showMode();
  return sheet;
}
