// Page « Envie de… » : un plat précis → quantités calculées pour rentrer dans le budget du repas
import { api } from '../api.js';
import { momentPicker } from '../moment.js';
import { recipeCard } from '../recipe.js';
import { state } from '../state.js';
import { busy, esc, icons, n0, switchHtml, toast } from '../ui.js';

const EXAMPLES = ['Salade César', 'Pâtes carbonara', 'Burger maison', 'Pancakes', 'Poke bowl', 'Croque-monsieur', 'Chili con carne', 'Tiramisu', 'Pizza maison', 'Wrap poulet'];

const memo = { moment: null, kcal: null, dish: '', allowLight: true, notes: '', result: null };

export function renderWish(root) {
  root.innerHTML = `
    <h1>Envie de…</h1>
    <p class="muted" style="margin-top:-8px">Dis-moi ce que tu veux manger : je calcule la quantité de chaque ingrédient pour que ça rentre dans ton repas.</p>
    <section class="card">
      <label class="field"><span>Le plat</span>
        <input class="input big" data-dish placeholder="Ex. : salade César, lasagnes…" value="${esc(memo.dish)}" autocomplete="off"></label>
      <div class="chips scroll" data-examples style="margin:-2px -16px 14px">
        ${EXAMPLES.map((x) => `<button type="button" class="chip" data-ex="${esc(x)}">${esc(x)}</button>`).join('')}
      </div>
      <div data-moment></div>
      <div class="divider"></div>
      ${switchHtml('light', 'Version allégée autorisée', memo.allowLight, 'Substitutions malignes (yaourt grec, light…) plutôt que juste réduire les portions')}
      <label class="field" style="margin-top:8px"><span>Précisions (facultatif)</span>
        <textarea class="input" data-notes rows="2" placeholder="Ex. : sans anchois, j'ai du poulet déjà cuit, sans four…">${esc(memo.notes)}</textarea></label>
      <button class="btn block" data-go>${icons.sparkles} Calculer les quantités</button>
    </section>
    <div data-result></div>`;

  const dish = root.querySelector('[data-dish]');
  const resultBox = root.querySelector('[data-result]');
  const picker = momentPicker(root.querySelector('[data-moment]'), memo);

  dish.addEventListener('input', () => { memo.dish = dish.value; });
  root.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => { dish.value = b.dataset.ex; memo.dish = dish.value; }));
  root.querySelector('input[name=light]').addEventListener('change', (e) => { memo.allowLight = e.target.checked; });
  root.querySelector('[data-notes]').addEventListener('input', (e) => { memo.notes = e.target.value; });

  const drawResult = () => {
    resultBox.innerHTML = '';
    if (!memo.result) return;
    const { recipe, notes, budget, moment, date } = memo.result;
    resultBox.insertAdjacentHTML('beforeend', `<div class="section-title">Ta portion · ${n0(budget.kcal)} kcal</div>`);
    if (notes) resultBox.insertAdjacentHTML('beforeend', `<div class="alert info">${esc(notes)}</div>`);
    resultBox.appendChild(recipeCard(recipe, { date, moment, source: 'dish', adjustable: true, stepsOpen: true }));
  };

  root.querySelector('[data-go]').addEventListener('click', async (e) => {
    if (!state.meta.ai_enabled) { toast("L'IA n'est pas configurée sur ce serveur.", 'error'); return; }
    const name = dish.value.trim();
    if (name.length < 2) { dish.focus(); return; }
    const { date, moment, kcal } = picker.get();
    if (!(kcal >= 50)) { toast("Indique un budget d'au moins 50 kcal.", 'error'); return; }
    resultBox.innerHTML = '<div class="card loading-block"><span class="spinner"></span>Calcul des quantités… (10 à 30 s)</div>';
    try {
      const res = await busy(e.currentTarget, () => api('/ai/dish', {
        method: 'POST', body: { date, moment, dish: name, kcal, allow_light: memo.allowLight, notes: memo.notes.trim() },
      }), 'Calcul…');
      memo.result = { ...res, date };
      drawResult();
      resultBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      resultBox.innerHTML = `<div class="alert error">${esc(err.message)}</div>`;
    }
  });

  drawResult();
}
