// Utilitaires d'interface : DOM, formats, dates, feuilles modales, toasts, icônes

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ---------- Nombres ----------
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nf1f = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const n0 = (v) => nf0.format(Math.round(Number(v) || 0));
export const n1 = (v) => nf1.format(Number(v) || 0);
export const n1f = (v) => nf1f.format(Number(v) || 0);
export const signed = (v, fmt = n1f) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmt(Math.abs(v));

export function parseNum(value) {
  if (value === null || value === undefined) return NaN;
  const s = String(value).trim().replace(/\s/g, '').replace(',', '.');
  if (s === '') return NaN;
  return Number(s);
}

// ---------- Dates (locales, format ISO YYYY-MM-DD) ----------
export function localISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export const todayISO = () => localISO(new Date());
export function fromISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function addDays(iso, n) {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return localISO(d);
}
const dfLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dfShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const dfMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
export const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
export function dateTitle(iso) {
  const today = todayISO();
  if (iso === today) return "Aujourd'hui";
  if (iso === addDays(today, -1)) return 'Hier';
  if (iso === addDays(today, 1)) return 'Demain';
  return capitalize(dfLong.format(fromISO(iso)));
}
export const dateLong = (iso) => capitalize(dfLong.format(fromISO(iso)));
export const dateShort = (iso) => dfShort.format(fromISO(iso));
export const monthYear = (iso) => dfMonth.format(fromISO(iso));

// ---------- Icônes (SVG, trait 2px) ----------
const svg = (body, extra = '') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
export const icons = {
  journal: svg('<path d="M21 12a9 9 0 1 1-9-9v9z"/><path d="M15 3.4A9 9 0 0 1 20.6 9H15z"/>'),
  fridge: svg('<rect x="5" y="2" width="14" height="20" rx="2.5"/><path d="M5 10h14M9 5.5v2M9 13v3"/>'),
  chef: svg('<path d="M6 13.9V20h12v-6.1"/><path d="M6 17h12"/><path d="M17.5 13.9A4 4 0 0 0 16.9 6a5 5 0 0 0-9.8 0 4 4 0 0 0-.6 7.9"/>'),
  chart: svg('<path d="M3 3v18h18"/><path d="m7 9 4 4 3-3 6 6"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  left: svg('<path d="m15 18-6-6 6-6"/>'),
  right: svg('<path d="m9 18 6-6-6-6"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  camera: svg('<path d="M14.5 4h-5L7.5 6.5H4.5A2.5 2.5 0 0 0 2 9v9a2.5 2.5 0 0 0 2.5 2.5h15A2.5 2.5 0 0 0 22 18V9a2.5 2.5 0 0 0-2.5-2.5h-3z"/><circle cx="12" cy="13" r="3.5"/>'),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L5 21"/>'),
  barcode: svg('<path d="M3 5v14M7 5v14M11 5v14M15 5v14M18 5v14M21 5v14" stroke-width="1.8"/>'),
  pencil: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  zap: svg('<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>'),
  trash: svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>'),
  star: svg('<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>'),
  starFill: svg('<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" fill="currentColor"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  sparkles: svg('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  flame: svg('<path d="M12 22c4 0 7-2.7 7-7 0-4-3-6.5-4-10-2 2-3 4-3 6-1-1-2-2-2.5-4C7 9 5 11.5 5 15c0 4.3 3 7 7 7z"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  cart: svg('<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.6L22 7H6"/>'),
  logout: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>'),
  key: svg('<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.8-9.8M17 6l3 3M14 9l2 2"/>'),
  copy: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  scale: svg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8 11a4 4 0 0 1 8 0"/><path d="m12 11 2-2.5"/>'),
  run: svg('<circle cx="14" cy="4" r="2"/><path d="m6 21 3-6 3 2v5M8 10l3-3 4 2 2 3h3M11 7l-1 5"/>'),
  refresh: svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'),
};

// ---------- Toasts ----------
export function toast(message, type = 'info', ms = 3200) {
  const root = document.getElementById('toast-root');
  const t = el(`<div class="toast ${type}">${esc(message)}</div>`);
  root.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'opacity .25s';
    t.style.opacity = '0';
    setTimeout(() => t.remove(), 260);
  }, ms);
}
export const toastError = (e) => toast(e?.message || String(e), 'error', 5000);

// ---------- Feuilles modales ----------
const openSheets = [];
export function openSheet({ title = '', body = '', footer = '', full = false, onClose } = {}) {
  const backdrop = el(`
    <div class="sheet-backdrop" role="dialog" aria-modal="true">
      <div class="sheet${full ? ' full' : ''}">
        <div class="sheet-grip"></div>
        <div class="sheet-header"><h2></h2><button class="icon-btn plain" data-close aria-label="Fermer">${icons.x}</button></div>
        <div class="sheet-body"></div>
        <div class="sheet-footer" hidden></div>
      </div>
    </div>`);
  const sheet = backdrop.querySelector('.sheet');
  const bodyEl = backdrop.querySelector('.sheet-body');
  const footerEl = backdrop.querySelector('.sheet-footer');
  const titleEl = backdrop.querySelector('h2');
  titleEl.textContent = title;
  const setContent = (target, content) => {
    target.innerHTML = '';
    if (typeof content === 'string') target.innerHTML = content;
    else if (content) target.appendChild(content);
  };
  setContent(bodyEl, body);
  if (footer) { setContent(footerEl, footer); footerEl.hidden = false; }

  let closed = false;
  const api = {
    el: sheet,
    body: bodyEl,
    footer: footerEl,
    setTitle: (t) => { titleEl.textContent = t; },
    setBody: (c) => setContent(bodyEl, c),
    setFooter: (c) => { setContent(footerEl, c); footerEl.hidden = !c; },
    close: () => {
      if (closed) return;
      closed = true;
      backdrop.remove();
      const i = openSheets.indexOf(api);
      if (i >= 0) openSheets.splice(i, 1);
      if (!openSheets.length) document.body.style.overflow = '';
      onClose?.();
    },
  };
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) api.close(); });
  backdrop.querySelector('[data-close]').addEventListener('click', api.close);
  document.body.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
  openSheets.push(api);
  return api;
}
export function closeAllSheets() { [...openSheets].forEach((s) => s.close()); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openSheets.length) openSheets[openSheets.length - 1].close(); });

export function confirmDialog(message, { ok = 'Confirmer', danger = false, title = 'Confirmation' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const s = openSheet({
      title,
      body: `<p>${esc(message)}</p>`,
      footer: `<div class="row"><button class="btn secondary grow" data-no>Annuler</button><button class="btn grow ${danger ? 'danger' : ''}" data-yes>${esc(ok)}</button></div>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    s.footer.querySelector('[data-no]').onclick = () => s.close();
    s.footer.querySelector('[data-yes]').onclick = () => { answered = true; resolve(true); s.close(); };
  });
}

// Bouton en état de chargement pendant une action asynchrone
export async function busy(button, fn, label) {
  if (!button) return fn();
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="spinner"></span>${label ? `<span>${esc(label)}</span>` : ''}`;
  try {
    return await fn();
  } finally {
    if (button.isConnected) {
      button.disabled = false;
      button.innerHTML = original;
    }
  }
}

// ---------- Chargement paresseux de scripts ----------
const scripts = new Map();
export function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { scripts.delete(src); reject(new Error(`Impossible de charger ${src}`)); };
      document.head.appendChild(s);
    }));
  }
  return scripts.get(src);
}

// ---------- Composants ----------
export function segmented(options, value) {
  return `<div class="segmented">${options
    .map((o) => `<button type="button" data-value="${esc(o.value)}" class="${String(o.value) === String(value) ? 'active' : ''}">${esc(o.label)}</button>`)
    .join('')}</div>`;
}
export function bindSegmented(root, onChange) {
  root.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      root.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      onChange(b.dataset.value);
    }),
  );
}

export function macroInline(o) {
  return `<span class="macro-inline">
    <span><i class="dot c-carbs"></i>G ${n0(o.carbs_g)} g</span>
    <span><i class="dot c-protein"></i>P ${n0(o.protein_g)} g</span>
    <span><i class="dot c-fat"></i>L ${n0(o.fat_g)} g</span></span>`;
}

export function switchHtml(name, label, checked, hint = '') {
  return `<label class="switch"><input type="checkbox" name="${esc(name)}" ${checked ? 'checked' : ''}><span class="track"></span>
    <span class="label">${esc(label)}${hint ? `<br><small class="muted">${esc(hint)}</small>` : ''}</span></label>`;
}

export const MEAL_EMOJI = { breakfast: '☀️', lunch: '🥗', dinner: '🌙', snack: '🍎', rest_of_day: '⏳' };
export const MEAL_LABELS = { breakfast: 'Petit-déjeuner', lunch: 'Déjeuner', dinner: 'Dîner', snack: 'Collation', rest_of_day: 'Reste du jour' };

export function downloadJSON(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// Grille de tuiles « moment / repas » : tout est visible, rien ne défile ni n'est coupé
export const MEAL_SHORT = { breakfast: 'Petit-déj', lunch: 'Déjeuner', dinner: 'Dîner', snack: 'Collation', rest_of_day: 'Reste du jour' };
export function mealTiles(keys, active, attr) {
  return `<div class="tiles tiles-${keys.length}" style="--cols:${keys.length}" role="group">${keys
    .map((k) => `<button type="button" class="tile ${k === active ? 'active' : ''}" data-${attr}="${k}" aria-pressed="${k === active}" aria-label="${esc(MEAL_LABELS[k])}"><span class="e" aria-hidden="true">${MEAL_EMOJI[k]}</span><span>${esc(MEAL_SHORT[k])}</span></button>`)
    .join('')}</div>`;
}
