// Point d'entrée : authentification, onboarding, routeur à onglets
import { api } from './api.js';
import { state } from './state.js';
import { $$, closeAllSheets, esc, icons } from './ui.js';
import { renderAuth } from './pages/auth.js';
import { renderJournal } from './pages/journal.js';
import { renderFridge } from './pages/fridge.js';
import { renderWish } from './pages/wish.js';
import { renderWeight } from './pages/weight.js';
import { renderOnboarding, renderProfile } from './pages/profile.js';

const TABS = [
  { key: 'journal', label: 'Journal', icon: icons.journal, render: renderJournal },
  { key: 'frigo', label: 'Frigo', icon: icons.fridge, render: renderFridge },
  { key: 'envie', label: 'Envie de…', icon: icons.chef, render: renderWish },
  { key: 'poids', label: 'Poids', icon: icons.chart, render: renderWeight },
  { key: 'profil', label: 'Profil', icon: icons.user, render: renderProfile },
];

const app = document.getElementById('app');
const tabbar = document.getElementById('tabbar');
let cleanup = null;

function setCleanup(fn) { cleanup = fn; }
function runCleanup() {
  if (cleanup) {
    try { cleanup(); } catch { /* ignore */ }
    cleanup = null;
  }
}

function go(key) {
  if (location.hash === `#/${key}`) route();
  else location.hash = `#/${key}`;
}

const ctx = { setCleanup, go, boot: () => boot() };

function showTabbar(show) {
  tabbar.hidden = !show;
  app.classList.toggle('no-tabs', !show);
}

function buildTabbar() {
  tabbar.querySelector('.tabs').innerHTML = TABS.map(
    (t) => `<a href="#/${t.key}" data-key="${t.key}">${t.icon}<span>${esc(t.label)}</span></a>`,
  ).join('');
}

function route() {
  if (!state.user?.has_profile) return;
  const key = location.hash.replace(/^#\/?/, '').split('?')[0] || 'journal';
  const tab = TABS.find((t) => t.key === key) || TABS[0];
  runCleanup();
  closeAllSheets();
  $$('#tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.key === tab.key));
  app.innerHTML = '';
  window.scrollTo(0, 0);
  tab.render(app, ctx);
}

async function boot() {
  runCleanup();
  closeAllSheets();
  try {
    const [status, meta] = await Promise.all([api('/auth/status'), api('/meta')]);
    state.status = status;
    state.meta = meta;
    state.user = status.user;
    // Thème de l'utilisateur (ou thème par défaut pour un compte qui n'en a pas choisi)
    if (state.user && window.BalanceTheme) window.BalanceTheme.apply(state.user.theme || window.BalanceTheme.DEFAULT);
  } catch (e) {
    showTabbar(false);
    app.innerHTML = `<div class="auth-wrap"><div class="card center"><p>${esc(e.message)}</p>
      <button class="btn" id="retry">Réessayer</button></div></div>`;
    app.querySelector('#retry').onclick = boot;
    return;
  }
  if (!state.status.authenticated) {
    showTabbar(false);
    return renderAuth(app, ctx);
  }
  if (!state.user.has_profile) {
    showTabbar(false);
    return renderOnboarding(app, ctx);
  }
  showTabbar(true);
  route();
}

window.addEventListener('hashchange', route);
window.addEventListener('balance:unauthorized', () => boot());
buildTabbar();
boot();
