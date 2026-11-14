// Écran de connexion / création de compte
import { api } from '../api.js';
import { bindSegmented, busy, segmented } from '../ui.js';
import { state } from '../state.js';

export function renderAuth(root, ctx) {
  const st = state.status;
  let mode = st.first_run ? 'register' : 'login';

  const draw = () => {
    root.innerHTML = `
      <div class="auth-wrap">
        <div class="auth-hero">
          <img src="/static/icons/icon-192.png" alt="">
          <h1>Balance</h1>
          <p class="muted">Ton assistant perte de poids : calories, recettes et suivi.</p>
        </div>
        <div class="card">
          ${st.registration_open && !st.first_run ? `<div style="margin-bottom:16px">${segmented([{ value: 'login', label: 'Connexion' }, { value: 'register', label: 'Créer un compte' }], mode)}</div>` : ''}
          ${st.first_run ? '<div class="alert info">Premier lancement : le compte que tu crées sera <b>administrateur</b> (il pourra créer les comptes des autres membres).</div>' : ''}
          <form id="auth-form" autocomplete="on">
            <label class="field"><span>Identifiant</span>
              <input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="32"></label>
            <label class="field"><span>Mot de passe</span>
              <input class="input" type="password" name="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required ${mode === 'register' ? 'minlength="8"' : ''}></label>
            ${mode === 'register' ? '<p class="hint">8 caractères minimum.</p>' : ''}
            <div class="form-error" hidden></div>
            <button class="btn block" type="submit">${mode === 'login' ? 'Se connecter' : 'Créer mon compte'}</button>
          </form>
          ${!st.registration_open ? '<p class="small muted center" style="margin:14px 0 0">Pas de compte ? Demande à l\'administrateur de t\'en créer un.</p>' : ''}
        </div>
      </div>`;
    const seg = root.querySelector('.segmented');
    if (seg) bindSegmented(seg, (v) => { mode = v; draw(); });
    const form = root.querySelector('#auth-form');
    const err = form.querySelector('.form-error');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const body = { username: form.username.value.trim(), password: form.password.value };
      try {
        await busy(form.querySelector('button[type=submit]'), () =>
          api(mode === 'login' ? '/auth/login' : '/auth/register', { method: 'POST', body }),
        );
        location.hash = '#/journal';
        ctx.boot();
      } catch (ex) {
        err.textContent = ex.message;
        err.hidden = false;
      }
    });
    form.username.focus();
  };
  draw();
}
