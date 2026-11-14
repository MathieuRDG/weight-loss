// Sélecteur « moment de la journée » + budget calorique (pages Frigo et Envie de…)
import { api } from './api.js';
import { currentMeal } from './state.js';
import { MEAL_EMOJI, MEAL_LABELS, centerActiveChip, esc, n0, parseNum, todayISO } from './ui.js';

export const MOMENTS = ['breakfast', 'lunch', 'dinner', 'snack', 'rest_of_day'];

/**
 * memo : objet persistant { moment, kcal } (kcal = valeur saisie à la main ou null)
 * Renvoie { get(): { date, moment, kcal } }
 */
export function momentPicker(container, memo) {
  const date = todayISO();
  if (!memo.moment) memo.moment = currentMeal();
  let day = null;

  container.innerHTML = `
    <div class="field-label">Pour quel moment ?</div>
    <div class="chips scroll" data-moments>
      ${MOMENTS.map((m) => `<button type="button" class="chip ${m === memo.moment ? 'active' : ''}" data-m="${m}">${MEAL_EMOJI[m]} ${MEAL_LABELS[m]}</button>`).join('')}
    </div>
    <div class="row" style="margin-top:12px;align-items:flex-end">
      <div class="grow">
        <div class="field-label" style="margin-bottom:2px">Budget calories</div>
        <div class="tiny muted" data-explain>Chargement…</div>
      </div>
      <div class="input-suffix" style="width:132px"><input class="input" data-kcal inputmode="numeric" aria-label="Budget en kcal"><em>kcal</em></div>
    </div>
    <div data-alert></div>`;

  requestAnimationFrame(() => centerActiveChip(container.querySelector('[data-moments]')));
  const input = container.querySelector('[data-kcal]');
  const explain = container.querySelector('[data-explain]');
  const alertBox = container.querySelector('[data-alert]');

  const render = () => {
    if (!day) return;
    const b = day.budgets[memo.moment];
    const m = memo.moment;
    if (m === 'rest_of_day') {
      explain.textContent = `Il te reste ${n0(day.remaining.kcal)} kcal aujourd'hui.`;
    } else {
      const meal = day.meals[m];
      explain.textContent = meal.kcal > 0
        ? `Objectif ${n0(meal.target_kcal)} − déjà mangé ${n0(meal.kcal)} kcal`
        : `Objectif du ${MEAL_LABELS[m].toLowerCase()} : ${n0(meal.target_kcal)} kcal`;
    }
    if (memo.kcal === null || memo.kcal === undefined) input.value = n0(b.kcal);
    alertBox.innerHTML = b.kcal < 50 && (memo.kcal === null || memo.kcal === undefined)
      ? `<div class="alert" style="margin:10px 0 0">Budget déjà atteint pour ce moment. Indique une valeur à la main (ex. 150 kcal pour un en-cas léger).</div>`
      : '';
  };

  container.querySelectorAll('[data-m]').forEach((b) =>
    b.addEventListener('click', () => {
      memo.moment = b.dataset.m;
      memo.kcal = null;
      container.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('active', x === b));
      render();
    }),
  );
  input.addEventListener('input', () => {
    const v = parseNum(input.value);
    memo.kcal = Number.isFinite(v) ? v : null;
    alertBox.innerHTML = '';
  });
  if (memo.kcal !== null && memo.kcal !== undefined) input.value = n0(memo.kcal);

  api(`/day/${date}`)
    .then((d) => { day = d; render(); })
    .catch((e) => { explain.innerHTML = `<span style="color:var(--danger)">${esc(e.message)}</span>`; });

  return {
    get() {
      const v = parseNum(input.value);
      return { date, moment: memo.moment, kcal: Number.isFinite(v) ? v : null };
    },
  };
}
