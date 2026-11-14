// Page Frigo : inventaire (photo IA ou manuel) + recettes adaptées au budget et aux envies
import { api } from '../api.js';
import { fileToDataUrl, pickImages } from '../image.js';
import { momentPicker } from '../moment.js';
import { recipeCard } from '../recipe.js';
import { state } from '../state.js';
import {
  MEAL_LABELS, bindSegmented, busy, confirmDialog, esc, icons, n0, openSheet, segmented, switchHtml, toast, toastError,
} from '../ui.js';

const LOCATIONS = { frigo: 'Frigo', placard: 'Placard', congelateur: 'Congélateur' };
const WANTS = ['Chocolat', 'Sucré', 'Salé', 'Fromage', 'Pâtes', 'Riz', 'Œufs', 'Épicé', 'Frais & léger', 'Réconfortant', 'Riche en protéines', 'Croustillant'];
const AVOID = ['Poisson', 'Viande rouge', 'Porc', 'Produits laitiers', 'Œufs', 'Gluten', 'Épicé', 'Champignons'];
const CONSTRAINTS = ['Sans four', 'Sans cuisson', 'Rapide (≤ 15 min)', 'Micro-ondes uniquement', 'Poêle uniquement', 'Peu de vaisselle', 'À emporter'];

// Mémoire de la page (conservée en changeant d'onglet)
const memo = {
  moment: null, kcal: null, wants: new Set(), avoid: new Set(), constraints: new Set(),
  wantsText: '', avoidText: '', onlyPantry: false, filter: 'all', results: null,
};

export function renderFridge(root) {
  root.innerHTML = `
    <h1>Frigo & placards</h1>
    <section class="card" data-inv></section>
    <section class="card" data-cook></section>
    <div data-results></div>
    <div class="section-title">Recettes sauvegardées</div>
    <section class="card" data-saved><div class="loading-block"><span class="spinner"></span></div></section>`;
  const invBox = root.querySelector('[data-inv]');
  const cookBox = root.querySelector('[data-cook]');
  const resultsBox = root.querySelector('[data-results]');
  const savedBox = root.querySelector('[data-saved]');
  let pantry = [];

  // ---------------- Inventaire
  async function loadPantry() {
    try { pantry = await api('/pantry'); } catch (e) { toastError(e); }
    drawPantry();
  }

  function drawPantry() {
    const filtered = pantry.filter((p) => memo.filter === 'all' || p.location === memo.filter);
    const groups = {};
    filtered.forEach((p) => { (groups[p.category] ||= []).push(p); });
    invBox.innerHTML = `
      <div class="card-head"><h2>Mon inventaire</h2><span class="badge">${pantry.length}</span></div>
      <div class="row" style="margin-bottom:12px">
        <button class="btn grow" data-scan>${icons.camera} Scanner</button>
        <button class="btn secondary grow" data-add>${icons.plus} Ajouter</button>
      </div>
      ${pantry.length ? `<div data-filter style="margin-bottom:10px">${segmented([{ value: 'all', label: 'Tout' }, ...Object.entries(LOCATIONS).map(([v, l]) => ({ value: v, label: l === 'Congélateur' ? 'Congél.' : l }))], memo.filter)}</div>` : ''}
      ${pantry.length
        ? Object.entries(groups).map(([cat, items]) => `
            <div class="tiny muted strong" style="margin:10px 2px 6px">${esc(cat)}</div>
            <div class="chips">${items.map((p) => `<span class="chip" data-item="${p.id}">${esc(p.name)}${p.quantity ? ` <span class="faint">· ${esc(p.quantity)}</span>` : ''}
              <button class="icon-btn plain" data-del="${p.id}" aria-label="Retirer ${esc(p.name)}" style="width:22px;height:22px;margin-right:-6px">${icons.x}</button></span>`).join('')}</div>`).join('')
          + `<div class="center" style="margin-top:12px"><button class="btn ghost small" data-clear>Vider l'inventaire</button></div>`
        : `<div class="empty"><div class="big">🧊</div>Prends en photo ton frigo et tes placards : l'IA liste les aliments, puis te propose des recettes qui rentrent dans ton budget.</div>`}`;

    invBox.querySelector('[data-scan]').onclick = () => scanSheet(loadPantry);
    invBox.querySelector('[data-add]').onclick = () => itemSheet(null, loadPantry);
    const filter = invBox.querySelector('[data-filter] .segmented');
    if (filter) bindSegmented(filter, (v) => { memo.filter = v; drawPantry(); });
    invBox.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        await api(`/pantry/${b.dataset.del}`, { method: 'DELETE' });
        pantry = pantry.filter((p) => p.id !== Number(b.dataset.del));
        drawPantry();
      } catch (err) { toastError(err); }
    }));
    invBox.querySelectorAll('[data-item]').forEach((c) => c.addEventListener('click', () => {
      itemSheet(pantry.find((p) => p.id === Number(c.dataset.item)), loadPantry);
    }));
    invBox.querySelector('[data-clear]')?.addEventListener('click', async () => {
      if (!(await confirmDialog("Vider tout l'inventaire ?", { ok: 'Vider', danger: true }))) return;
      try { await api('/pantry', { method: 'DELETE' }); loadPantry(); } catch (err) { toastError(err); }
    });
  }

  // ---------------- Que cuisiner ?
  function drawCook() {
    const chipList = (list, set, cls = '') =>
      `<div class="chips">${list.map((x) => `<button type="button" class="chip ${cls} ${set.has(x) ? 'active' : ''}" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
    cookBox.innerHTML = `
      <div class="card-head"><h2>Que cuisiner ?</h2></div>
      <div data-moment></div>
      <div class="divider"></div>
      <div class="field-label">J'ai envie de…</div>
      <div data-wants>${chipList(WANTS, memo.wants)}</div>
      <input class="input" data-wants-text placeholder="Autre envie : ex. quelque chose de chaud" value="${esc(memo.wantsText)}" style="margin-top:8px">
      <div class="field-label" style="margin-top:14px">Je ne veux pas…</div>
      <div data-avoid>${chipList(AVOID, memo.avoid, 'avoid')}</div>
      <input class="input" data-avoid-text placeholder="Autre : ex. pas de courgette" value="${esc(memo.avoidText)}" style="margin-top:8px">
      <div class="field-label" style="margin-top:14px">Contraintes</div>
      <div data-constraints>${chipList(CONSTRAINTS, memo.constraints)}</div>
      <div style="margin-top:12px">${switchHtml('only', "Uniquement avec ce que j'ai", memo.onlyPantry, 'Sinon 2–3 ingrédients à acheter maximum')}</div>
      <button class="btn block" data-go style="margin-top:10px">${icons.sparkles} Trouver des recettes</button>`;

    const picker = momentPicker(cookBox.querySelector('[data-moment]'), memo);
    const bindChips = (sel, set) => cookBox.querySelectorAll(`${sel} .chip`).forEach((c) => c.addEventListener('click', () => {
      const v = c.dataset.v;
      if (set.has(v)) set.delete(v); else set.add(v);
      c.classList.toggle('active', set.has(v));
    }));
    bindChips('[data-wants]', memo.wants);
    bindChips('[data-avoid]', memo.avoid);
    bindChips('[data-constraints]', memo.constraints);
    cookBox.querySelector('[data-wants-text]').addEventListener('input', (e) => { memo.wantsText = e.target.value; });
    cookBox.querySelector('[data-avoid-text]').addEventListener('input', (e) => { memo.avoidText = e.target.value; });
    cookBox.querySelector('input[name=only]').addEventListener('change', (e) => { memo.onlyPantry = e.target.checked; });

    cookBox.querySelector('[data-go]').addEventListener('click', async (e) => {
      if (!state.meta.ai_enabled) { toast("L'IA n'est pas configurée sur ce serveur.", 'error'); return; }
      const { date, moment, kcal } = picker.get();
      if (!(kcal >= 50)) { toast('Indique un budget d\'au moins 50 kcal.', 'error'); return; }
      const body = {
        date, moment, kcal, wants: [...memo.wants], avoid: [...memo.avoid], constraints: [...memo.constraints],
        wants_text: memo.wantsText, avoid_text: memo.avoidText, only_pantry: memo.onlyPantry, count: 3,
      };
      resultsBox.innerHTML = '<div class="card loading-block"><span class="spinner"></span>Le chef réfléchit… (15 à 40 s)</div>';
      resultsBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try {
        memo.results = { ...(await busy(e.currentTarget, () => api('/ai/recipes', { method: 'POST', body }), 'Recherche…')), date };
        drawResults();
      } catch (err) {
        resultsBox.innerHTML = `<div class="alert error">${esc(err.message)}</div>`;
      }
    });
  }

  function drawResults() {
    resultsBox.innerHTML = '';
    if (!memo.results) return;
    const { recipes, budget, moment, date } = memo.results;
    resultsBox.insertAdjacentHTML('beforeend', `<div class="section-title">${recipes.length} idée${recipes.length > 1 ? 's' : ''} · ${esc(MEAL_LABELS[moment])} · ${n0(budget.kcal)} kcal</div>`);
    recipes.forEach((r) => resultsBox.appendChild(recipeCard(r, { date, moment, source: 'recipe', adjustable: true })));
  }

  // ---------------- Recettes sauvegardées
  async function loadSaved() {
    let saved = [];
    try { saved = await api('/recipes'); } catch (e) { toastError(e); }
    if (!saved.length) {
      savedBox.innerHTML = '<p class="muted small" style="margin:0">Touche ☆ sur une recette pour la retrouver ici.</p>';
      return;
    }
    savedBox.innerHTML = `<ul class="list">${saved.map((r, i) => `
      <li><button class="list-btn" data-i="${i}"><span class="grow"><b class="ellipsis" style="display:block">${esc(r.title)}</b>
        <small class="muted">${n0(r.data.totals?.kcal)} kcal${r.moment ? ` · ${esc(MEAL_LABELS[r.moment] || '')}` : ''}</small></span>${icons.right}</button></li>`).join('')}</ul>`;
    savedBox.querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => {
      const r = saved[Number(b.dataset.i)];
      const s = openSheet({ title: 'Recette', full: true });
      s.setBody(recipeCard(r.data, { moment: r.moment, savedId: r.id, stepsOpen: true, adjustable: true, onDeleted: () => { s.close(); loadSaved(); } }));
    }));
  }

  loadPantry();
  drawCook();
  drawResults();
  loadSaved();
}

function itemSheet(item, reload) {
  const cats = state.meta.pantry_categories;
  const s = openSheet({
    title: item ? 'Modifier' : 'Ajouter un aliment',
    body: `<form data-f>
      <label class="field"><span>Aliment</span><input class="input" name="name" required value="${esc(item?.name || '')}" placeholder="Ex. : Yaourt grec"></label>
      <label class="field"><span>Quantité (facultatif)</span><input class="input" name="quantity" value="${esc(item?.quantity || '')}" placeholder="Ex. : 4, ~500 g, 1 boîte"></label>
      <div class="grid-2">
        <label class="field"><span>Où ?</span><select class="input" name="location">${Object.entries(LOCATIONS).map(([v, l]) => `<option value="${v}" ${item?.location === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="field"><span>Catégorie</span><select class="input" name="category">${cats.map((c) => `<option ${(item?.category || 'Autre') === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      </div></form>`,
    footer: `<button class="btn block" data-save>${item ? 'Enregistrer' : 'Ajouter'}</button>`,
  });
  const f = s.body.querySelector('[data-f]');
  f.name.focus();
  s.footer.querySelector('[data-save]').addEventListener('click', async (e) => {
    const data = { name: f.name.value.trim(), quantity: f.quantity.value.trim(), location: f.location.value, category: f.category.value };
    if (!data.name) { f.name.focus(); return; }
    try {
      await busy(e.currentTarget, () => (item
        ? api(`/pantry/${item.id}`, { method: 'PATCH', body: data })
        : api('/pantry', { method: 'POST', body: { items: [data] } })));
      s.close();
      reload();
    } catch (err) { toastError(err); }
  });
}

function scanSheet(reload) {
  if (!state.meta.ai_enabled) { toast("L'IA n'est pas configurée : ajoute les aliments à la main.", 'error'); return; }
  const photos = [];
  let found = null;
  const s = openSheet({ title: 'Scanner frigo & placards', full: true });

  const drawPick = () => {
    s.setBody(`
      <p class="muted small">Jusqu'à 4 photos : frigo ouvert, placards, congélateur. Bonne lumière, étiquettes visibles si possible.</p>
      <div class="thumbs" style="margin-bottom:12px">${photos.map((p) => `<img src="${p}" alt="">`).join('')}</div>
      <button class="btn secondary block" data-add ${photos.length >= 4 ? 'disabled' : ''}>${icons.camera} ${photos.length ? 'Ajouter une photo' : 'Prendre / choisir des photos'}</button>`);
    s.setFooter(`<button class="btn block" data-go ${photos.length ? '' : 'disabled'}>${icons.sparkles} Analyser ${photos.length ? `(${photos.length} photo${photos.length > 1 ? 's' : ''})` : ''}</button>`);
    s.body.querySelector('[data-add]').addEventListener('click', async () => {
      const files = await pickImages({ multiple: true });
      for (const f of files.slice(0, 4 - photos.length)) {
        try { photos.push(await fileToDataUrl(f, 1568, 0.82)); } catch (e) { toastError(e); }
      }
      drawPick();
    });
    s.footer.querySelector('[data-go]').addEventListener('click', async (e) => {
      try {
        found = await busy(e.currentTarget, () => api('/ai/pantry', { method: 'POST', body: { images: photos } }), 'Analyse… (10 à 30 s)');
        found.items.forEach((it) => { it.on = true; });
        drawFound();
      } catch (err) { toastError(err); }
    });
  };

  const drawFound = () => {
    if (!found.items.length) {
      s.setBody(`<div class="alert">Aucun aliment reconnu. ${esc(found.notes || '')}</div>`);
      s.setFooter('<button class="btn secondary block" data-back>Reprendre des photos</button>');
      s.footer.querySelector('[data-back]').onclick = () => { photos.length = 0; drawPick(); };
      return;
    }
    s.setBody(`
      <p class="muted small">${found.items.length} aliments détectés. Décoche les erreurs, corrige si besoin.</p>
      ${found.notes ? `<div class="alert">${esc(found.notes)}</div>` : ''}
      <ul class="food-edit">${found.items.map((it, i) => `
        <li data-i="${i}">
          <input type="checkbox" checked aria-label="Garder">
          <input class="name" value="${esc(it.name)}" aria-label="Aliment">
          <input class="input" data-q value="${esc(it.quantity)}" style="width:96px;min-height:36px;padding:6px 10px" aria-label="Quantité">
          <div class="meta"><span>${esc(LOCATIONS[it.location] || it.location)}</span><span>${esc(it.category)}</span></div>
        </li>`).join('')}</ul>`);
    s.setFooter(`<div class="row"><button class="btn secondary grow" data-replace>Remplacer tout</button><button class="btn grow" data-merge>Ajouter</button></div>`);
    s.body.querySelectorAll('li[data-i]').forEach((li) => {
      const it = found.items[Number(li.dataset.i)];
      li.querySelector('input[type=checkbox]').addEventListener('change', (e) => { it.on = e.target.checked; li.classList.toggle('off', !it.on); });
      li.querySelector('.name').addEventListener('input', (e) => { it.name = e.target.value; });
      li.querySelector('[data-q]').addEventListener('input', (e) => { it.quantity = e.target.value; });
    });
    const send = async (btn, replace) => {
      const items = found.items.filter((it) => it.on && it.name.trim()).map(({ name, quantity, location, category }) => ({ name: name.trim(), quantity, location, category }));
      if (!items.length) { toast('Rien à ajouter.'); return; }
      if (replace && !(await confirmDialog("Remplacer tout l'inventaire actuel par ces aliments ?", { ok: 'Remplacer' }))) return;
      try {
        const r = await busy(btn, () => api('/pantry', { method: 'POST', body: { items, replace } }));
        toast(`${r.added} ajouté(s), ${r.updated} mis à jour`, 'success');
        s.close();
        reload();
      } catch (err) { toastError(err); }
    };
    s.footer.querySelector('[data-merge]').addEventListener('click', (e) => send(e.currentTarget, false));
    s.footer.querySelector('[data-replace]').addEventListener('click', (e) => send(e.currentTarget, true));
  };

  drawPick();
}
