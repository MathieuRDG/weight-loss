// Page Journal : calories restantes, macros, repas, activités
import { api } from '../api.js';
import { openAddFood } from '../addfood.js';
import { state } from '../state.js';
import {
  MEAL_EMOJI, MEAL_LABELS, addDays, bindSegmented, busy, confirmDialog, dateLong, dateTitle, esc, icons, n0, n1f,
  openSheet, parseNum, segmented, toast, toastError, todayISO,
} from '../ui.js';

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];

export function renderJournal(root) {
  root.innerHTML = `
    <div class="date-nav">
      <button class="icon-btn" data-prev aria-label="Jour précédent">${icons.left}</button>
      <div class="title"><b data-title></b><small data-sub></small>
        <input type="date" data-pick aria-label="Choisir une date"></div>
      <button class="icon-btn" data-next aria-label="Jour suivant">${icons.right}</button>
    </div>
    <div data-day><div class="loading-block"><span class="spinner"></span></div></div>`;

  const dayBox = root.querySelector('[data-day]');
  const pick = root.querySelector('[data-pick]');
  let day = null;

  const setDate = (iso) => {
    state.date = iso;
    load();
  };
  root.querySelector('[data-prev]').onclick = () => setDate(addDays(state.date, -1));
  root.querySelector('[data-next]').onclick = () => setDate(addDays(state.date, 1));
  pick.addEventListener('change', () => { if (pick.value) setDate(pick.value); });

  async function load() {
    root.querySelector('[data-title]').textContent = dateTitle(state.date);
    root.querySelector('[data-sub]').textContent = state.date === todayISO() ? dateLong(state.date) : 'Toucher pour changer de date';
    pick.value = state.date;
    const requested = state.date;
    try {
      const d = await api(`/day/${requested}`);
      if (requested !== state.date) return;
      day = d;
      draw();
    } catch (e) {
      dayBox.innerHTML = `<div class="alert error">${esc(e.message)}</div>`;
    }
  }

  function draw() {
    const g = day.goals;
    const e = day.eaten;
    const remaining = g.kcal - e.kcal;
    const over = remaining < 0;
    const pct = g.kcal > 0 ? Math.min(e.kcal / g.kcal, 1) : 0;
    const R = 66;
    const C = 2 * Math.PI * R;
    const macro = (key, label, cls) => {
      const p = g[key] > 0 ? Math.min((e[key] / g[key]) * 100, 100) : 0;
      return `<div class="macro ${cls} ${e[key] > g[key] * 1.05 ? 'over' : ''}">
        <small>${label}</small>
        <div class="bar"><i style="width:${p}%"></i></div>
        <div class="vals">${n0(e[key])} / ${n0(g[key])} g</div></div>`;
    };

    dayBox.innerHTML = `
      ${state.date !== todayISO() ? `<div class="center" style="margin:-6px 0 10px"><button class="btn ghost small" data-today>Revenir à aujourd'hui</button></div>` : ''}
      <section class="card summary">
        <div class="summary-top">
          <div class="summary-side"><b>${n0(e.kcal)}</b><small>Mangées</small></div>
          <div class="ring ${over ? 'over' : ''}">
            <svg viewBox="0 0 160 160"><circle class="ring-bg" cx="80" cy="80" r="${R}" fill="none" stroke-width="12"/>
              <circle class="ring-fg" cx="80" cy="80" r="${R}" fill="none" stroke-width="12" stroke-linecap="round"
                stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}"/></svg>
            <div class="ring-center"><b>${n0(Math.abs(remaining))}</b><small>${over ? 'kcal en trop' : 'kcal restantes'}</small></div>
          </div>
          <div class="summary-side"><b>${n0(day.burned)}</b><small>Brûlées</small></div>
        </div>
        <div class="macros">
          ${macro('carbs_g', 'Glucides', 'c-carbs')}
          ${macro('protein_g', 'Protéines', 'c-protein')}
          ${macro('fat_g', 'Lipides', 'c-fat')}
        </div>
        <p class="tiny faint center" style="margin:12px 0 0">Objectif ${n0(g.kcal)} kcal${day.activity_bonus ? ` (dont +${n0(day.activity_bonus)} d'activité)` : ''}</p>
      </section>

      ${MEALS.map((m) => mealCard(m, day.meals[m])).join('')}

      <section class="card meal-card">
        <div class="meal-head">
          <div class="meal-emoji">🏃</div>
          <div class="info"><b>Activités</b><small>${day.activities.length ? `${n0(day.burned)} kcal dépensées` : 'Sport, marche, ménage…'}</small></div>
          <button class="icon-btn primary" data-add-activity aria-label="Ajouter une activité">${icons.plus}</button>
        </div>
        ${day.activities.length ? `<ul class="entries" style="margin-top:8px">${day.activities.map((a) => `
          <li class="entry" data-activity="${a.id}"><div class="grow"><b>${esc(a.name)}</b><small>${a.duration_min ? `${n0(a.duration_min)} min` : ''}</small></div>
          <span class="kcal">${n0(a.kcal)} kcal</span></li>`).join('')}</ul>` : ''}
      </section>

      <section class="card row" style="cursor:pointer" data-weigh>
        <div class="meal-emoji">⚖️</div>
        <div class="grow"><b>Poids</b><div class="small muted">${day.weight_kg ? `Dernière pesée : ${n1f(day.weight_kg)} kg` : 'Aucune pesée'}</div></div>
        <button class="btn small secondary">Me peser</button>
      </section>`;

    dayBox.querySelector('[data-today]')?.addEventListener('click', () => setDate(todayISO()));
    dayBox.querySelectorAll('[data-add-meal]').forEach((b) =>
      b.addEventListener('click', () => openAddFood({ date: state.date, meal: b.dataset.addMeal, onDone: load })),
    );
    dayBox.querySelectorAll('[data-copy]').forEach((b) =>
      b.addEventListener('click', async () => {
        const meal = b.dataset.copy;
        try {
          const r = await busy(b, () => api(`/day/${state.date}/copy-from/${addDays(state.date, -1)}?meal=${meal}`, { method: 'POST' }));
          toast(r.count ? `${r.count} aliment(s) copié(s)` : 'Rien à copier pour ce repas hier.');
          if (r.count) load();
        } catch (err) { toastError(err); }
      }),
    );
    dayBox.querySelectorAll('[data-entry]').forEach((li) =>
      li.addEventListener('click', () => {
        const id = Number(li.dataset.entry);
        const entry = MEALS.flatMap((m) => day.meals[m].entries).find((x) => x.id === id);
        if (entry) editEntry(entry, load);
      }),
    );
    dayBox.querySelectorAll('[data-activity]').forEach((li) =>
      li.addEventListener('click', async () => {
        if (!(await confirmDialog('Supprimer cette activité ?', { ok: 'Supprimer', danger: true }))) return;
        try { await api(`/activities/${li.dataset.activity}`, { method: 'DELETE' }); load(); } catch (err) { toastError(err); }
      }),
    );
    dayBox.querySelector('[data-add-activity]').addEventListener('click', () => addActivity(day, load));
    dayBox.querySelector('[data-weigh]').addEventListener('click', () => quickWeigh(day, load));
  }

  load();
}

function mealCard(m, meal) {
  const pct = meal.target_kcal > 0 ? Math.min((meal.kcal / meal.target_kcal) * 100, 100) : 0;
  const over = meal.kcal > meal.target_kcal * 1.08 && meal.target_kcal > 0;
  return `
    <section class="card meal-card">
      <div class="meal-head">
        <div class="meal-emoji">${MEAL_EMOJI[m]}</div>
        <div class="info"><b>${MEAL_LABELS[m]}</b><small>${n0(meal.kcal)} / ${n0(meal.target_kcal)} kcal</small></div>
        <button class="icon-btn primary" data-add-meal="${m}" aria-label="Ajouter au ${esc(MEAL_LABELS[m])}">${icons.plus}</button>
      </div>
      <div class="meal-progress ${over ? 'over' : ''}"><i style="width:${pct}%"></i></div>
      ${meal.entries.length
        ? `<ul class="entries">${meal.entries.map((en) => `
            <li class="entry" data-entry="${en.id}">
              <div class="grow"><b>${esc(en.name)}</b>
                <small>${[en.quantity_g ? `${n0(en.quantity_g)} g` : '', `G ${n0(en.carbs_g)} · P ${n0(en.protein_g)} · L ${n0(en.fat_g)}`].filter(Boolean).join(' · ')}</small></div>
              <span class="kcal">${n0(en.kcal)}</span>
            </li>`).join('')}</ul>`
        : `<div class="meal-empty"><span>Conseillé : ~${n0(meal.target_kcal)} kcal</span><button class="btn ghost small" data-copy="${m}">${icons.copy} Comme hier</button></div>`}
    </section>`;
}

function editEntry(entry, reload) {
  const per100 = entry.kcal_100g !== null && entry.quantity_g;
  let meal = entry.meal;
  const s = openSheet({
    title: 'Modifier',
    body: `
      <form data-edit>
        <label class="field"><span>Nom</span><input class="input" name="name" value="${esc(entry.name)}"></label>
        ${per100 ? `
          <label class="field"><span>Quantité</span><div class="input-suffix"><input class="input big" name="quantity_g" inputmode="decimal" value="${n0(entry.quantity_g)}"><em>g</em></div></label>
          <div class="totals-bar"><b data-k></b><span class="small muted" data-m></span></div>` : `
          <label class="field"><span>Calories</span><div class="input-suffix"><input class="input big" name="kcal" inputmode="decimal" value="${n0(entry.kcal)}"><em>kcal</em></div></label>
          <div class="grid-3" style="margin-bottom:12px">
            <label class="field"><span>Glucides</span><input class="input" name="carbs_g" inputmode="decimal" value="${n0(entry.carbs_g)}"></label>
            <label class="field"><span>Protéines</span><input class="input" name="protein_g" inputmode="decimal" value="${n0(entry.protein_g)}"></label>
            <label class="field"><span>Lipides</span><input class="input" name="fat_g" inputmode="decimal" value="${n0(entry.fat_g)}"></label>
          </div>`}
        <div class="field-label">Repas</div>
        <div data-meal-seg style="margin-bottom:16px">${segmented(MEALS.map((m) => ({ value: m, label: MEAL_LABELS[m].replace('Petit-déjeuner', 'P.-déj.') })), meal)}</div>
      </form>`,
    footer: `<div class="row"><button class="btn danger" data-del aria-label="Supprimer">${icons.trash}</button><button class="btn grow" data-save>Enregistrer</button></div>`,
  });
  const form = s.body.querySelector('[data-edit]');
  bindSegmented(s.body.querySelector('[data-meal-seg] .segmented'), (v) => { meal = v; });
  if (per100) {
    const refresh = () => {
      const g = parseNum(form.quantity_g.value) || 0;
      const f = g / 100;
      s.body.querySelector('[data-k]').textContent = `${n0(entry.kcal_100g * f)} kcal`;
      s.body.querySelector('[data-m]').textContent = `G ${n0(entry.carbs_100g * f)} · P ${n0(entry.protein_100g * f)} · L ${n0(entry.fat_100g * f)}`;
    };
    form.quantity_g.addEventListener('input', refresh);
    refresh();
  }
  s.footer.querySelector('[data-save]').addEventListener('click', async (e) => {
    const body = { name: form.name.value.trim() || entry.name, meal };
    if (per100) {
      const g = parseNum(form.quantity_g.value);
      if (!(g > 0)) { form.quantity_g.focus(); return; }
      body.quantity_g = g;
    } else {
      for (const k of ['kcal', 'carbs_g', 'protein_g', 'fat_g']) {
        const v = parseNum(form[k].value);
        body[k] = Number.isFinite(v) && v >= 0 ? v : 0;
      }
    }
    try {
      await busy(e.currentTarget, () => api(`/entries/${entry.id}`, { method: 'PATCH', body }));
      s.close();
      reload();
    } catch (err) { toastError(err); }
  });
  s.footer.querySelector('[data-del]').addEventListener('click', async () => {
    try {
      await api(`/entries/${entry.id}`, { method: 'DELETE' });
      s.close();
      toast('Supprimé');
      reload();
    } catch (err) { toastError(err); }
  });
}

function addActivity(day, reload) {
  const types = state.meta.activity_types;
  const weight = day.weight_kg || day.targets.weight_kg;
  const s = openSheet({
    title: 'Ajouter une activité',
    body: `
      <form data-act>
        <label class="field"><span>Activité</span><select class="input" name="type">${types.map((t) => `<option value="${t.key}">${esc(t.label)}</option>`).join('')}</select></label>
        <label class="field"><span>Durée</span><div class="input-suffix"><input class="input big" name="duration" inputmode="decimal" value="30"><em>min</em></div></label>
        <label class="field"><span>Calories dépensées</span><div class="input-suffix"><input class="input" name="kcal" inputmode="decimal" placeholder=""><em>kcal</em></div></label>
        <p class="hint" data-est></p>
        <label class="field"><span>Nom (facultatif)</span><input class="input" name="name" placeholder="Ex. : footing au parc"></label>
      </form>`,
    footer: '<button class="btn block" data-save>Ajouter</button>',
  });
  const form = s.body.querySelector('[data-act]');
  const estimate = () => {
    const t = types.find((x) => x.key === form.type.value);
    const d = parseNum(form.duration.value) || 0;
    const kcal = Math.max(t.met - 1, 0) * weight * d / 60;
    form.kcal.placeholder = n0(kcal);
    s.body.querySelector('[data-est]').textContent = `Estimation : ${n0(kcal)} kcal nettes (MET ${n1f(t.met)}, ${n1f(weight)} kg). Laisse vide pour utiliser l'estimation, ou mets la valeur de ta montre.`;
  };
  form.type.addEventListener('change', estimate);
  form.duration.addEventListener('input', estimate);
  estimate();
  s.footer.querySelector('[data-save]').addEventListener('click', async (e) => {
    const kcal = parseNum(form.kcal.value);
    const body = {
      date: state.date, type: form.type.value, name: form.name.value.trim(),
      duration_min: parseNum(form.duration.value) || 0, kcal: Number.isFinite(kcal) ? kcal : null,
    };
    try {
      await busy(e.currentTarget, () => api('/activities', { method: 'POST', body }));
      s.close();
      reload();
    } catch (err) { toastError(err); }
  });
}

function quickWeigh(day, reload) {
  const s = openSheet({
    title: `Pesée · ${dateTitle(state.date)}`,
    body: `<label class="field"><span>Poids</span><div class="input-suffix"><input class="input big" data-w inputmode="decimal" value="${day.weight_kg ? n1f(day.weight_kg) : ''}"><em>kg</em></div></label>
           <p class="hint">Idéalement le matin, à jeun, après être passé aux toilettes.</p>`,
    footer: '<button class="btn block" data-save>Enregistrer</button>',
  });
  const input = s.body.querySelector('[data-w]');
  input.select();
  s.footer.querySelector('[data-save]').addEventListener('click', async (e) => {
    const w = parseNum(input.value);
    if (!(w >= 20 && w <= 400)) { toast('Poids invalide.', 'error'); return; }
    try {
      await busy(e.currentTarget, () => api('/weights', { method: 'POST', body: { date: state.date, weight_kg: w } }));
      s.close();
      toast('Pesée enregistrée', 'success');
      reload();
    } catch (err) { toastError(err); }
  });
}
