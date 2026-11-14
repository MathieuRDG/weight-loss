// Onboarding + page Profil : informations, plan calculé, compte, jeton API, administration
import { api } from '../api.js';
import { state } from '../state.js';
import {
  MEAL_LABELS, bindSegmented, busy, confirmDialog, dateShort, downloadJSON, esc, icons, monthYear, n0, n1f, openSheet, parseNum,
  segmented, switchHtml, toast, toastError, todayISO,
} from '../ui.js';

const RATES = [
  { value: '0.25', label: '0,25', hint: 'Doux' },
  { value: '0.5', label: '0,5', hint: 'Recommandé' },
  { value: '0.75', label: '0,75', hint: 'Soutenu' },
  { value: '1', label: '1', hint: 'Intense' },
];

// ---------------------------------------------------------------- Formulaire profil
function profileForm(p, { onboarding = false } = {}) {
  const levels = state.meta.activity_levels;
  const split = p?.meal_split || { breakfast: 25, lunch: 35, dinner: 30, snack: 10 };
  const rate = String(p?.weekly_loss_kg ?? 0.5);
  return `
    <form data-profile novalidate>
      <label class="field"><span>Prénom</span><input class="input" name="display_name" value="${esc(p?.display_name || '')}" maxlength="60" autocomplete="given-name"></label>
      <div class="field-label">Sexe <span class="faint">(pour la formule du métabolisme)</span></div>
      <div data-sex style="margin-bottom:12px">${segmented([{ value: 'female', label: 'Femme' }, { value: 'male', label: 'Homme' }], p?.sex || '')}</div>
      <input type="hidden" name="sex" value="${p?.sex || ''}">
      <div class="grid-2">
        <label class="field"><span>Date de naissance</span><input class="input" type="date" name="birth_date" value="${p?.birth_date || ''}" max="${todayISO()}"></label>
        <label class="field"><span>Taille</span><div class="input-suffix"><input class="input" name="height_cm" inputmode="decimal" value="${p?.height_cm ? n0(p.height_cm) : ''}"><em>cm</em></div></label>
        <label class="field"><span>${onboarding ? 'Poids actuel' : 'Poids de départ'}</span><div class="input-suffix"><input class="input" name="start_weight_kg" inputmode="decimal" value="${p?.start_weight_kg ? n1f(p.start_weight_kg) : ''}"><em>kg</em></div></label>
        <label class="field"><span>Poids objectif</span><div class="input-suffix"><input class="input" name="goal_weight_kg" inputmode="decimal" value="${p?.goal_weight_kg ? n1f(p.goal_weight_kg) : ''}"><em>kg</em></div></label>
      </div>
      ${onboarding ? '' : '<p class="hint">Le calcul utilise toujours ta dernière pesée (page Poids), pas le poids de départ.</p>'}
      <div class="field-label">Niveau d'activité (hors sport enregistré dans le journal)</div>
      <div class="option-cards" style="margin-bottom:14px">
        ${levels.map((l) => `<label class="option-card ${(p?.activity_level || 'light') === l.key ? 'active' : ''}">
          <input type="radio" name="activity_level" value="${l.key}" ${(p?.activity_level || 'light') === l.key ? 'checked' : ''}>
          <span><b>${esc(l.label)}</b><small>${esc(l.help)}</small></span></label>`).join('')}
      </div>
      <div class="field-label">Rythme de perte (kg / semaine)</div>
      <div data-rate>${segmented(RATES, rate)}</div>
      <p class="hint" style="margin-top:6px" data-rate-hint></p>
      <input type="hidden" name="weekly_loss_kg" value="${rate}">

      <details class="collapse" style="margin:6px 0 10px">
        <summary>Préférences alimentaires</summary>
        <div class="collapse-body">
          <label class="field"><span>Régime</span><input class="input" name="diet" value="${esc(p?.diet || '')}" placeholder="Ex. : végétarien, halal, sans porc…"></label>
          <label class="field"><span>Allergies / intolérances</span><input class="input" name="allergies" value="${esc(p?.allergies || '')}" placeholder="Ex. : arachides, lactose…"></label>
          <label class="field"><span>Je n'aime pas</span><input class="input" name="dislikes" value="${esc(p?.dislikes || '')}" placeholder="Ex. : courgettes, coriandre, poisson…"></label>
          <p class="hint">Pris en compte dans toutes les recettes proposées.</p>
        </div>
      </details>

      <details class="collapse" style="margin-bottom:14px">
        <summary>Réglages avancés</summary>
        <div class="collapse-body">
          <div class="grid-2">
            <label class="field"><span>Protéines</span><div class="input-suffix"><input class="input" name="protein_g_per_kg" inputmode="decimal" value="${n1f(p?.protein_g_per_kg ?? 1.8)}"><em>g/kg</em></div></label>
            <label class="field"><span>Lipides</span><div class="input-suffix"><input class="input" name="fat_pct" inputmode="decimal" value="${n0(p?.fat_pct ?? 30)}"><em>%</em></div></label>
          </div>
          <p class="hint">Protéines : 1,6–2,2 g/kg conseillé en perte de poids (calculé sur un poids plafonné à IMC 25). Lipides : 25–35 % des calories.</p>
          <label class="field"><span>Objectif calorique personnalisé (facultatif)</span><div class="input-suffix"><input class="input" name="custom_kcal" inputmode="numeric" value="${p?.custom_kcal ? n0(p.custom_kcal) : ''}" placeholder="Automatique"><em>kcal</em></div></label>
          <div class="field-label">Répartition des repas (%)</div>
          <div class="grid-4" style="margin-bottom:12px">
            ${['breakfast', 'lunch', 'dinner', 'snack'].map((m) => `<label><span class="tiny muted">${MEAL_LABELS[m].replace('Petit-déjeuner', 'P.-déj.')}</span><input class="input" name="split_${m}" inputmode="numeric" value="${n0(split[m])}"></label>`).join('')}
          </div>
          ${switchHtml('add_activity_kcal', 'Ajouter les calories du sport au budget du jour', p ? p.add_activity_kcal : true)}
        </div>
      </details>
      <div class="form-error" hidden></div>
      <button class="btn block" type="submit">${onboarding ? 'Calculer mon plan' : 'Enregistrer'}</button>
    </form>`;
}

function bindProfileForm(form, onSaved) {
  const sexSeg = form.querySelector('[data-sex] .segmented');
  bindSegmented(sexSeg, (v) => { form.sex.value = v; });
  const rateHint = form.querySelector('[data-rate-hint]');
  const setRateHint = (v) => {
    const r = RATES.find((x) => x.value === v);
    rateHint.textContent = `${r.hint} : déficit d'environ ${n0((Number(v) * 7700) / 7)} kcal par jour.`;
  };
  bindSegmented(form.querySelector('[data-rate] .segmented'), (v) => { form.weekly_loss_kg.value = v; setRateHint(v); });
  setRateHint(form.weekly_loss_kg.value);
  form.querySelectorAll('input[name=activity_level]').forEach((r) =>
    r.addEventListener('change', () => form.querySelectorAll('.option-card').forEach((c) => c.classList.toggle('active', c.contains(r) && r.checked))),
  );
  const err = form.querySelector('.form-error');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const num = (k) => parseNum(form[k].value);
    const problems = [];
    if (!form.sex.value) problems.push('Indique ton sexe.');
    if (!form.birth_date.value) problems.push('Indique ta date de naissance.');
    if (!(num('height_cm') >= 100 && num('height_cm') <= 250)) problems.push('Taille entre 100 et 250 cm.');
    if (!(num('start_weight_kg') >= 25)) problems.push('Poids actuel invalide.');
    if (!(num('goal_weight_kg') >= 25)) problems.push('Poids objectif invalide.');
    if (problems.length) { err.textContent = problems.join('\n'); err.hidden = false; return; }
    const custom = num('custom_kcal');
    const body = {
      display_name: form.display_name.value.trim(),
      sex: form.sex.value,
      birth_date: form.birth_date.value,
      height_cm: num('height_cm'),
      start_weight_kg: num('start_weight_kg'),
      goal_weight_kg: num('goal_weight_kg'),
      activity_level: form.querySelector('input[name=activity_level]:checked')?.value || 'light',
      weekly_loss_kg: Number(form.weekly_loss_kg.value),
      protein_g_per_kg: num('protein_g_per_kg') || 1.8,
      fat_pct: num('fat_pct') || 30,
      custom_kcal: Number.isFinite(custom) && custom > 0 ? custom : null,
      meal_split: Object.fromEntries(['breakfast', 'lunch', 'dinner', 'snack'].map((m) => [m, Math.max(num(`split_${m}`) || 0, 0)])),
      add_activity_kcal: form.add_activity_kcal.checked,
      diet: form.diet.value.trim(),
      allergies: form.allergies.value.trim(),
      dislikes: form.dislikes.value.trim(),
    };
    try {
      const res = await busy(form.querySelector('button[type=submit]'), () => api('/profile', { method: 'PUT', body }));
      onSaved(res);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}

// ---------------------------------------------------------------- Résumé du plan
function planCard(t) {
  const kpi = (label, value, sub = '') => `<div class="kpi"><small>${label}</small><b>${value}</b>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
  return `
    <section class="card">
      <div class="card-head"><h2>Mon plan</h2><span class="badge ok">${n1f(t.weekly_loss_kg)} kg / sem.</span></div>
      <div class="center" style="margin:4px 0 14px">
        <div class="tiny muted strong">OBJECTIF QUOTIDIEN</div>
        <div style="font-size:42px;font-weight:750;letter-spacing:-0.03em;line-height:1.1">${n0(t.kcal)} <span style="font-size:18px;color:var(--muted)">kcal</span></div>
        <div class="macro-inline" style="justify-content:center;margin-top:6px">
          <span><i class="dot c-carbs"></i>Glucides ${n0(t.carbs_g)} g</span>
          <span><i class="dot c-protein"></i>Protéines ${n0(t.protein_g)} g</span>
          <span><i class="dot c-fat"></i>Lipides ${n0(t.fat_g)} g</span>
        </div>
      </div>
      ${t.warnings.map((w) => `<div class="alert">${esc(w)}</div>`).join('')}
      <div class="kpi-grid">
        ${kpi('Métabolisme de base', `${n0(t.bmr)} kcal`, 'au repos complet')}
        ${kpi('Dépense totale', `${n0(t.tdee)} kcal`, `× ${String(t.activity_factor).replace('.', ',')} activité`)}
        ${kpi('Déficit', `${n0(t.deficit)} kcal/j`, `≈ ${n1f(t.weekly_loss_kg)} kg / semaine`)}
        ${kpi('Objectif atteint', t.goal_date ? monthYear(t.goal_date) : '—', t.to_lose_kg > 0 ? `${n1f(t.to_lose_kg)} kg à perdre` : 'objectif atteint 🎉')}
      </div>
      <div class="divider"></div>
      <div class="tiny muted strong" style="margin-bottom:6px">RÉPARTITION</div>
      <div class="grid-4 small">${Object.entries(t.meals).map(([, m]) => `<div><div class="muted tiny">${esc(m.label.replace('Petit-déjeuner', 'P.-déj.'))}</div><b>${n0(m.kcal)}</b></div>`).join('')}</div>
      <details class="collapse" style="margin-top:12px">
        <summary class="small">Comment c'est calculé ?</summary>
        <div class="collapse-body small muted">
          <p><b>Métabolisme de base</b> (Mifflin-St Jeor) : 10 × poids + 6,25 × taille − 5 × âge (+5 homme / −161 femme) = <b>${n0(t.bmr)} kcal</b> pour ${n1f(t.weight_kg)} kg et ${t.age} ans.</p>
          <p><b>Dépense totale</b> = métabolisme × facteur d'activité (${String(t.activity_factor).replace('.', ',')}) = <b>${n0(t.tdee)} kcal</b>.</p>
          <p><b>Déficit</b> : 1 kg de graisse ≈ 7 700 kcal, donc ${n1f(t.requested_weekly_loss_kg)} kg/semaine ≈ ${n0((t.requested_weekly_loss_kg * 7700) / 7)} kcal/jour. Plancher de sécurité : ${n0(t.min_kcal)} kcal/jour.</p>
          <p><b>Macros</b> : protéines selon ton poids (plafonné à IMC 25) pour préserver le muscle, lipides en % des calories, glucides = le reste.</p>
          <p style="margin:0">Le plan se recalcule automatiquement à chaque nouvelle pesée. Ces estimations ne remplacent pas un avis médical.</p>
        </div>
      </details>
    </section>`;
}

// ---------------------------------------------------------------- Onboarding
export function renderOnboarding(root, ctx) {
  root.innerHTML = `
    <div style="max-width:520px;margin:0 auto">
      <div class="brand" style="margin:10px 0 18px"><img class="brand-logo" src="/static/icons/icon-192.png" alt=""><div><h1 style="margin:0">Bienvenue 👋</h1>
        <div class="muted small">Quelques infos pour calculer ton métabolisme et ton objectif.</div></div></div>
      <section class="card" data-form>${profileForm(null, { onboarding: true })}</section>
    </div>`;
  bindProfileForm(root.querySelector('[data-profile]'), (res) => {
    root.innerHTML = `
      <div style="max-width:520px;margin:0 auto">
        <h1>Ton plan est prêt ✨</h1>
        ${planCard(res.targets)}
        <button class="btn block" data-start>C'est parti</button>
      </div>`;
    window.scrollTo(0, 0);
    root.querySelector('[data-start]').addEventListener('click', () => { location.hash = '#/journal'; ctx.boot(); });
  });
}

// ---------------------------------------------------------------- Page Profil
export async function renderProfile(root, ctx) {
  root.innerHTML = '<div class="loading-block"><span class="spinner"></span></div>';
  let data;
  try { data = await api('/profile'); } catch (e) { root.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; return; }
  const user = state.user;
  const p = data.profile;

  root.innerHTML = `
    <h1>${p.display_name ? `Salut ${esc(p.display_name)}` : 'Profil'}</h1>
    <div data-plan>${planCard(data.targets)}</div>
    <section class="card">
      <details class="collapse"><summary><h2>Mes informations</h2></summary>
        <div class="collapse-body">${profileForm(p)}</div></details>
    </section>

    <section class="card">
      <div class="card-head"><h2>Compte</h2><span class="badge">${esc(user.username)}${user.is_admin ? ' · admin' : ''}</span></div>
      <details class="collapse"><summary class="small">Changer de mot de passe</summary>
        <div class="collapse-body"><form data-pw>
          <label class="field"><span>Mot de passe actuel</span><input class="input" type="password" name="current" autocomplete="current-password"></label>
          <label class="field"><span>Nouveau mot de passe</span><input class="input" type="password" name="next" autocomplete="new-password" minlength="8"></label>
          <button class="btn secondary block" type="submit">Modifier</button></form></div></details>
      <div class="divider"></div>
      <div class="row wrap">
        <button class="btn secondary grow" data-export>${icons.download} Exporter</button>
        <button class="btn danger grow" data-logout>${icons.logout} Déconnexion</button>
      </div>
    </section>

    <section class="card" data-appearance></section>

    <section class="card" data-token></section>
    ${user.is_admin ? '<section class="card" data-admin></section>' : ''}

    <p class="tiny faint center">Balance ${esc(state.meta.version)} · IA : ${state.meta.ai_enabled ? esc(state.meta.model) : 'non configurée'}<br>
      Graphiques : <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView Lightweight Charts™</a> · Produits : Open Food Facts (ODbL)</p>`;

  bindProfileForm(root.querySelector('[data-profile]'), (res) => {
    root.querySelector('[data-plan]').innerHTML = planCard(res.targets);
    toast('Profil enregistré, plan recalculé', 'success');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const pw = root.querySelector('[data-pw]');
  pw.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await busy(pw.querySelector('button'), () => api('/auth/password', { method: 'POST', body: { current_password: pw.current.value, new_password: pw.next.value } }));
      pw.reset();
      toast('Mot de passe modifié', 'success');
    } catch (err) { toastError(err); }
  });
  root.querySelector('[data-export]').addEventListener('click', async (e) => {
    try {
      const d = await busy(e.currentTarget, () => api('/export'));
      downloadJSON(`balance-${user.username}-${todayISO()}.json`, d);
    } catch (err) { toastError(err); }
  });
  root.querySelector('[data-logout]').addEventListener('click', async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    location.hash = '';
    ctx.boot();
  });

  drawAppearance(root.querySelector('[data-appearance]'));
  drawToken(root.querySelector('[data-token]'));
  if (user.is_admin) drawAdmin(root.querySelector('[data-admin]'));
}

// ---------------------------------------------------------------- Apparence (couleurs)
function drawAppearance(box) {
  const T = window.BalanceTheme;
  let theme = T.current();
  const isPreset = (a) => T.PRESETS.some((p) => p.accent === a);
  box.innerHTML = `
    <div class="card-head"><h2>Apparence</h2><span class="tiny muted" data-saved></span></div>
    <div class="field-label">Couleur</div>
    <div class="swatches">
      ${T.PRESETS.map((p) => `<button type="button" class="swatch" data-accent="${p.accent}" aria-label="${esc(p.name)}"><i style="--sw:${p.accent}"></i><span>${esc(p.name)}</span></button>`).join('')}
      <label class="swatch custom"><i style="--sw:${theme.accent}"><input type="color" value="${theme.accent}" aria-label="Couleur personnalisée"></i><span>Perso</span></label>
    </div>
    <div style="margin-top:12px">${switchHtml('tinted', 'Fond coloré', theme.tinted, "Teinte le fond de l'application avec ta couleur")}</div>
    <div class="field-label" style="margin-top:8px">Mode</div>
    <div data-mode>${segmented([{ value: 'auto', label: 'Auto' }, { value: 'light', label: 'Clair' }, { value: 'dark', label: 'Sombre' }], theme.mode)}</div>
    <p class="hint" style="margin:8px 2px 0">Enregistré sur ton compte : tu retrouves tes couleurs sur tous tes appareils.</p>`;

  const savedEl = box.querySelector('[data-saved]');
  const custom = box.querySelector('.swatch.custom');
  const refresh = () => {
    box.querySelectorAll('[data-accent]').forEach((b) => {
      const on = b.dataset.accent === theme.accent;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    const own = !isPreset(theme.accent);
    custom.classList.toggle('active', own);
    if (own) custom.querySelector('i').style.setProperty('--sw', theme.accent);
  };
  let timer = null;
  const change = (patch) => {
    theme = T.apply({ ...theme, ...patch });
    refresh();
    savedEl.textContent = '';
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const r = await api('/auth/theme', { method: 'PUT', body: theme });
        state.user.theme = r.theme;
        savedEl.textContent = 'Enregistré ✓';
      } catch (err) { toastError(err); }
    }, 450);
  };
  box.querySelectorAll('[data-accent]').forEach((b) => b.addEventListener('click', () => change({ accent: b.dataset.accent })));
  custom.querySelector('input').addEventListener('input', (e) => change({ accent: e.target.value }));
  box.querySelector('input[name=tinted]').addEventListener('change', (e) => change({ tinted: e.target.checked }));
  bindSegmented(box.querySelector('[data-mode] .segmented'), (v) => change({ mode: v }));
  refresh();
}

function drawToken(box, token = null) {
  const has = state.user.has_api_token || token;
  const origin = location.origin;
  box.innerHTML = `
    <div class="card-head"><h2>Automatisations</h2>${has ? '<span class="badge ok">jeton actif</span>' : ''}</div>
    <p class="small muted">Un jeton d'API permet d'enregistrer ton poids ou tes repas depuis n8n, Home Assistant, un raccourci iOS ou une balance connectée.</p>
    ${token ? `
      <div class="alert info">Copie ce jeton maintenant : il ne sera plus affiché.</div>
      <code class="block mono" data-tok>${esc(token)}</code>
      <button class="btn secondary small" data-copy style="margin:8px 0 12px">${icons.copy} Copier</button>
      <div class="tiny muted strong" style="margin-bottom:4px">Exemple (pesée) :</div>
      <code class="block mono">curl -X POST ${esc(origin)}/api/weights \\
  -H "Authorization: Bearer ${esc(token)}" \\
  -H "Content-Type: application/json" \\
  -d '{"date":"${todayISO()}","weight_kg":82.4}'</code>` : ''}
    <div class="row wrap" style="margin-top:12px">
      <button class="btn secondary grow" data-gen>${icons.key} ${has ? 'Régénérer' : 'Générer un jeton'}</button>
      ${has ? '<button class="btn danger grow" data-revoke>Révoquer</button>' : ''}
    </div>
    <p class="tiny muted" style="margin:10px 0 0">Documentation de l'API : <a href="/api/docs" target="_blank" rel="noopener">${esc(origin)}/api/docs</a></p>`;
  box.querySelector('[data-copy]')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(token); toast('Copié'); } catch { toast('Copie impossible : sélectionne le texte.'); }
  });
  box.querySelector('[data-gen]').addEventListener('click', async (e) => {
    if (has && !(await confirmDialog("L'ancien jeton cessera de fonctionner.", { ok: 'Régénérer' }))) return;
    try {
      const r = await busy(e.currentTarget, () => api('/auth/api-token', { method: 'POST' }));
      state.user.has_api_token = true;
      drawToken(box, r.token);
    } catch (err) { toastError(err); }
  });
  box.querySelector('[data-revoke]')?.addEventListener('click', async () => {
    if (!(await confirmDialog('Révoquer le jeton ? Les automatisations qui l\'utilisent cesseront de fonctionner.', { ok: 'Révoquer', danger: true }))) return;
    try {
      await api('/auth/api-token', { method: 'DELETE' });
      state.user.has_api_token = false;
      drawToken(box);
    } catch (err) { toastError(err); }
  });
}

async function drawAdmin(box) {
  let users = [];
  try { users = await api('/admin/users'); } catch (e) { box.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; return; }
  box.innerHTML = `
    <div class="card-head"><h2>Administration</h2><span class="badge">${users.length} compte${users.length > 1 ? 's' : ''}</span></div>
    <ul class="list">${users.map((u) => `
      <li><div class="grow"><b>${esc(u.username)}</b> ${u.is_admin ? '<span class="badge ok">admin</span>' : ''}
        <div class="tiny muted">${esc(u.display_name || '—')} · ${u.last_entry ? `dernier repas le ${dateShort(u.last_entry)}` : 'aucun repas'}</div></div>
        <button class="icon-btn" data-reset="${u.id}" aria-label="Réinitialiser le mot de passe de ${esc(u.username)}">${icons.key}</button>
        ${u.id !== state.user.id ? `<button class="icon-btn" data-del="${u.id}" aria-label="Supprimer ${esc(u.username)}">${icons.trash}</button>` : ''}</li>`).join('')}</ul>
    <div class="divider"></div>
    <form data-new>
      <div class="field-label">Créer un compte</div>
      <div class="grid-2">
        <input class="input" name="username" placeholder="Identifiant" autocapitalize="none" autocomplete="off">
        <input class="input" name="password" type="password" placeholder="Mot de passe (8+)" autocomplete="new-password">
      </div>
      ${switchHtml('is_admin', 'Administrateur', false)}
      <button class="btn secondary block" type="submit">${icons.plus} Créer</button>
    </form>`;
  box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const u = users.find((x) => x.id === Number(b.dataset.del));
    if (!(await confirmDialog(`Supprimer le compte « ${u.username} » et toutes ses données ?`, { ok: 'Supprimer', danger: true }))) return;
    try { await api(`/admin/users/${u.id}`, { method: 'DELETE' }); drawAdmin(box); } catch (err) { toastError(err); }
  }));
  box.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', () => {
    const u = users.find((x) => x.id === Number(b.dataset.reset));
    const s = openSheet({
      title: `Mot de passe de ${u.username}`,
      body: '<label class="field"><span>Nouveau mot de passe</span><input class="input" type="password" data-p minlength="8" autocomplete="new-password"></label>',
      footer: '<button class="btn block" data-save>Définir</button>',
    });
    s.footer.querySelector('[data-save]').addEventListener('click', async (e) => {
      try {
        await busy(e.currentTarget, () => api(`/admin/users/${u.id}/password`, { method: 'POST', body: { new_password: s.body.querySelector('[data-p]').value } }));
        s.close();
        toast('Mot de passe mis à jour', 'success');
      } catch (err) { toastError(err); }
    });
  }));
  const f = box.querySelector('[data-new]');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await busy(f.querySelector('button[type=submit]'), () => api('/admin/users', {
        method: 'POST', body: { username: f.username.value.trim(), password: f.password.value, is_admin: f.is_admin.checked },
      }));
      toast('Compte créé', 'success');
      drawAdmin(box);
    } catch (err) { toastError(err); }
  });
}
