// Carte de recette partagée (Frigo, « Envie de… », recettes sauvegardées)
import { api } from './api.js';
import { currentMeal } from './state.js';
import {
  MEAL_LABELS, bindSegmented, busy, el, esc, icons, macroInline, n0, openSheet, segmented, toast, toastError, todayISO,
} from './ui.js';

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];

function roundG(g) {
  if (g < 20) return Math.max(Math.round(g), 1);
  if (g < 200) return Math.round(g / 5) * 5;
  return Math.round(g / 10) * 10;
}

function computeTotals(recipe) {
  const t = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, quantity_g: 0 };
  for (const i of recipe.ingredients) {
    for (const k of Object.keys(t)) t[k] += Number(i[k]) || 0;
  }
  recipe.totals = t;
  return t;
}

// Ajuste les quantités (ingrédients « scalables ») pour viser `target` kcal
export function rescale(recipe, target) {
  const ings = recipe.ingredients;
  ings.forEach((i) => { if (i._q0 === undefined) i._q0 = i.quantity_g; });
  const total = ings.reduce((a, i) => a + (i.kcal || 0), 0);
  const fixed = ings.filter((i) => !i.scalable).reduce((a, i) => a + (i.kcal || 0), 0);
  const variable = total - fixed;
  if (variable <= 0 || target <= 0) return recipe;
  const f = Math.min(Math.max((target - fixed) / variable, 0.3), 3);
  for (const i of ings) {
    if (!i.scalable) continue;
    i.quantity_g = roundG(i.quantity_g * f);
    const k = i.quantity_g / 100;
    i.kcal = i.kcal_100g * k;
    i.protein_g = i.protein_100g * k;
    i.carbs_g = i.carbs_100g * k;
    i.fat_g = i.fat_100g * k;
    if (i._q0 > 0 && Math.abs(i.quantity_g - i._q0) / i._q0 > 0.1) i._hideLabel = true;
  }
  recipe.target_kcal = Math.round(target);
  computeTotals(recipe);
  return recipe;
}

function defaultMeal(moment) {
  return MEALS.includes(moment) ? moment : currentMeal();
}

function logRecipe(recipe, moment, source, date) {
  let meal = defaultMeal(moment);
  let portion = 1;
  const t = recipe.totals;
  const s = openSheet({
    title: 'Ajouter au journal',
    body: `
      <p class="strong" style="margin-bottom:12px">${esc(recipe.title)}</p>
      <div class="field-label">Repas</div>
      <div data-meal style="margin-bottom:14px">${segmented(MEALS.map((m) => ({ value: m, label: MEAL_LABELS[m].replace('Petit-déjeuner', 'P.-déj.') })), meal)}</div>
      <div class="field-label">Portion mangée</div>
      <div data-portion style="margin-bottom:14px">${segmented([{ value: 0.5, label: '½' }, { value: 1, label: '1 portion' }, { value: 1.5, label: '1 ½' }, { value: 2, label: '2' }], 1)}</div>
      <div class="totals-bar"><b data-k></b><div data-m></div></div>`,
    footer: '<button class="btn block" data-save>Ajouter</button>',
  });
  const refresh = () => {
    s.body.querySelector('[data-k]').textContent = `${n0(t.kcal * portion)} kcal`;
    s.body.querySelector('[data-m]').innerHTML = macroInline({ carbs_g: t.carbs_g * portion, protein_g: t.protein_g * portion, fat_g: t.fat_g * portion });
  };
  bindSegmented(s.body.querySelector('[data-meal] .segmented'), (v) => { meal = v; });
  bindSegmented(s.body.querySelector('[data-portion] .segmented'), (v) => { portion = Number(v); refresh(); });
  refresh();
  s.footer.querySelector('[data-save]').addEventListener('click', async (e) => {
    const body = {
      date, meal, name: recipe.title, source,
      quantity_g: Math.round(t.quantity_g * portion), portion_label: portion === 1 ? '1 portion' : `${portion} portion`,
      kcal: t.kcal * portion, protein_g: t.protein_g * portion, carbs_g: t.carbs_g * portion, fat_g: t.fat_g * portion,
    };
    try {
      await busy(e.currentTarget, () => api('/entries', { method: 'POST', body }));
      s.close();
      toast(`Ajouté au journal (${MEAL_LABELS[meal]})`, 'success');
    } catch (err) { toastError(err); }
  });
}

/**
 * Construit la carte d'une recette.
 * opts : date, moment, source ('recipe'|'dish'), adjustable, stepsOpen, savedId, onDeleted
 */
export function recipeCard(recipe, opts = {}) {
  const { moment = 'lunch', source = 'recipe', adjustable = false, stepsOpen = false } = opts;
  const date = opts.date || todayISO();
  let savedId = opts.savedId || null;
  const card = el('<article class="card recipe"></article>');

  const draw = () => {
    const t = recipe.totals || computeTotals(recipe);
    const target = recipe.target_kcal;
    const diff = target ? (t.kcal - target) / target : 0;
    const time = (recipe.prep_min || 0) + (recipe.cook_min || 0);
    card.innerHTML = `
      <div class="row" style="align-items:flex-start">
        <h3 class="grow">${esc(recipe.title)}</h3>
        <button class="icon-btn plain" data-save aria-label="${savedId ? 'Retirer des favoris' : 'Sauvegarder'}" style="color:${savedId ? 'var(--warning)' : 'var(--muted)'}">${savedId ? icons.starFill : icons.star}</button>
      </div>
      ${recipe.description ? `<p class="desc">${esc(recipe.description)}</p>` : ''}
      <div class="meta">
        ${time ? `<span class="badge">${icons.clock.replace('<svg', '<svg width="13" height="13"')} ${time} min</span>` : ''}
        ${(recipe.equipment || []).slice(0, 3).map((x) => `<span class="badge">${esc(x)}</span>`).join('')}
        ${(recipe.tags || []).slice(0, 4).map((x) => `<span class="badge ok">${esc(x)}</span>`).join('')}
      </div>
      <div class="kcal-line"><b>${n0(t.kcal)} kcal</b>
        ${target ? `<span class="badge ${Math.abs(diff) <= 0.06 ? 'ok' : 'warn'}">objectif ${n0(target)}</span>` : ''}
        ${macroInline(t)}</div>
      ${adjustable ? `<div class="row" style="margin-bottom:12px"><button class="btn secondary small grow" data-scale="0.9">− 10 %</button><button class="btn secondary small grow" data-scale="1.1">+ 10 %</button></div>` : ''}
      <ul class="ing">
        ${recipe.ingredients.map((i) => `
          <li><span class="mark" title="${i.in_pantry ? 'Disponible' : 'À acheter'}">${i.in_pantry ? '✓' : '🛒'}</span>
            <span class="grow">${esc(i.name)}${i.display_quantity && !i._hideLabel ? ` <span class="faint">(${esc(i.display_quantity)})</span>` : ''}</span>
            <span class="q">${n0(i.quantity_g)} g</span><span class="k">${n0(i.kcal)} kcal</span></li>`).join('')}
      </ul>
      ${recipe.steps?.length ? `<details class="collapse" ${stepsOpen ? 'open' : ''}><summary>Préparation</summary><div class="collapse-body"><ol class="steps">${recipe.steps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol></div></details>` : ''}
      ${recipe.tips ? `<div class="tips">💡 ${esc(recipe.tips)}</div>` : ''}
      <div class="recipe-actions" style="margin-top:12px">
        <button class="btn" data-log>${icons.plus} Ajouter au journal</button>
        ${opts.onDeleted ? `<button class="btn danger" data-del style="flex:0 0 auto">${icons.trash}</button>` : ''}
      </div>`;

    card.querySelector('[data-log]').addEventListener('click', () => logRecipe(recipe, moment, source, date));
    card.querySelectorAll('[data-scale]').forEach((b) =>
      b.addEventListener('click', () => {
        rescale(recipe, (recipe.target_kcal || t.kcal) * Number(b.dataset.scale));
        draw();
      }),
    );
    card.querySelector('[data-save]').addEventListener('click', async (e) => {
      try {
        if (savedId) {
          await api(`/recipes/${savedId}`, { method: 'DELETE' });
          savedId = null;
          toast('Retirée des favoris');
          if (opts.onDeleted) { card.remove(); opts.onDeleted(); return; }
        } else {
          const clean = JSON.parse(JSON.stringify(recipe));
          const r = await busy(e.currentTarget, () => api('/recipes', { method: 'POST', body: { title: recipe.title, moment, data: clean } }));
          savedId = r.id;
          toast('Recette sauvegardée ★', 'success');
        }
        draw();
      } catch (err) { toastError(err); }
    });
    card.querySelector('[data-del]')?.addEventListener('click', async () => {
      try {
        if (savedId) await api(`/recipes/${savedId}`, { method: 'DELETE' });
        card.remove();
        opts.onDeleted?.();
      } catch (err) { toastError(err); }
    });
  };
  draw();
  return card;
}
