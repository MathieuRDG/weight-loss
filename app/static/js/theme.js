/*
 * Thème de couleurs de Balance.
 * Script classique (pas un module) chargé dans <head> : il applique le dernier thème
 * connu avant le premier affichage, pour éviter un « flash » de la mauvaise couleur.
 * Toutes les couleurs de l'interface sont dérivées d'une seule couleur principale.
 */
(function () {
  'use strict';

  var PRESETS = [
    { name: 'Émeraude', accent: '#0e9f6e' },
    { name: 'Menthe', accent: '#0d9488' },
    { name: 'Océan', accent: '#2563eb' },
    { name: 'Indigo', accent: '#4f46e5' },
    { name: 'Lavande', accent: '#7c3aed' },
    { name: 'Fuchsia', accent: '#c026d3' },
    { name: 'Rose', accent: '#e64980' },
    { name: 'Corail', accent: '#e8553e' },
    { name: 'Ambre', accent: '#d97706' },
    { name: 'Ardoise', accent: '#475569' },
  ];
  var DEFAULT = { accent: '#0e9f6e', tinted: false, mode: 'auto' };
  var KEY = 'balance.theme';

  // Couleurs de base neutres + couleurs « métier » (macros, hausse/baisse du poids)
  var LIGHT = {
    bg: '#f3f5f4', surface: '#ffffff', 'surface-2': '#edf1ef', 'surface-3': '#e2e7e5',
    text: '#141c18', muted: '#64706a', faint: '#949e99', border: '#e0e6e3',
    carbs: '#ef9f0f', protein: '#3b7cf3', fat: '#e14f8a',
    danger: '#e0454b', 'danger-soft': '#fdecec', warning: '#c98500', 'warning-soft': '#fff5de',
    up: '#e0454b', down: '#0e9f6e',
    shadow: '0 1px 2px rgba(15, 30, 22, 0.04), 0 8px 28px rgba(15, 30, 22, 0.06)',
  };
  var DARK = {
    bg: '#0c1110', surface: '#141a18', 'surface-2': '#1b2320', 'surface-3': '#242e2a',
    text: '#e7eeeb', muted: '#97a7a0', faint: '#6d7c76', border: '#25302c',
    carbs: '#f5b53a', protein: '#6a9cff', fat: '#f0739f',
    danger: '#f06a6f', 'danger-soft': '#3a1a1c', warning: '#f2b84b', 'warning-soft': '#3a2e14',
    up: '#f06a6f', down: '#23c48a',
    shadow: '0 1px 2px rgba(0, 0, 0, 0.3), 0 8px 28px rgba(0, 0, 0, 0.25)',
  };

  function rgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function hex(c) {
    return '#' + c.map(function (v) { return Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0'); }).join('');
  }
  // mix(a, b, w) : w = proportion de la couleur a
  function mix(a, b, w) {
    var x = rgb(a);
    var y = rgb(b);
    return hex([0, 1, 2].map(function (i) { return x[i] * w + y[i] * (1 - w); }));
  }
  function luminance(h) {
    return rgb(h).reduce(function (acc, v, i) {
      var s = v / 255;
      s = s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      return acc + s * [0.2126, 0.7152, 0.0722][i];
    }, 0);
  }
  function contrast(a, b) {
    var l1 = luminance(a);
    var l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  // Éclaircit/assombrit `color` vers `toward` jusqu'à un contraste lisible (4,5:1) sur `bg`
  function readable(color, toward, bg) {
    var c = color;
    for (var i = 0; i < 10 && contrast(c, bg) < 4.5; i++) c = mix(toward, c, 0.12);
    return c;
  }

  function normalize(t) {
    t = t || {};
    var accent = /^#[0-9a-fA-F]{6}$/.test(t.accent || '') ? t.accent.toLowerCase() : DEFAULT.accent;
    var mode = t.mode === 'light' || t.mode === 'dark' ? t.mode : 'auto';
    return { accent: accent, tinted: !!t.tinted, mode: mode };
  }

  function prefersDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function tokens(theme, dark) {
    var A = theme.accent;
    var base = dark ? DARK : LIGHT;
    var t = Object.assign({}, base);
    function tint(key, neutral, tinted) { t[key] = mix(A, base[key], theme.tinted ? tinted : neutral); }
    tint('bg', 0.03, dark ? 0.13 : 0.17);
    tint('surface', 0, dark ? 0.06 : 0.025);
    tint('surface-2', 0.03, dark ? 0.13 : 0.12);
    tint('surface-3', 0.04, dark ? 0.15 : 0.15);
    tint('border', 0.04, dark ? 0.15 : 0.17);
    tint('muted', 0.06, 0.14);
    tint('faint', 0.06, 0.14);
    if (dark) {
      t.primary = mix('#ffffff', A, 0.22);
      t['primary-soft'] = mix(A, t.surface, 0.22);
      t['primary-strong'] = readable(mix('#ffffff', A, 0.42), '#ffffff', t.surface);
    } else {
      t.primary = A;
      t['primary-soft'] = mix(A, '#ffffff', 0.14);
      t['primary-strong'] = readable(mix('#000000', A, 0.2), '#000000', t.surface);
    }
    // texte sur les boutons : blanc si le contraste est suffisant, sinon quasi noir
    t['on-primary'] = contrast(t.primary, '#ffffff') >= 3 ? '#ffffff' : '#0f1412';
    return t;
  }

  var current = normalize(DEFAULT);

  function apply(theme, opts) {
    current = normalize(theme);
    var dark = current.mode === 'dark' || (current.mode === 'auto' && prefersDark());
    var t = tokens(current, dark);
    var root = document.documentElement;
    Object.keys(t).forEach(function (k) { root.style.setProperty('--' + k, t[k]); });
    root.style.colorScheme = dark ? 'dark' : 'light';
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.querySelectorAll('meta[name="theme-color"]').forEach(function (m) {
      m.removeAttribute('media');
      m.setAttribute('content', t.bg);
    });
    if (!opts || opts.persist !== false) {
      try { localStorage.setItem(KEY, JSON.stringify(current)); } catch (e) { /* stockage indisponible */ }
    }
    return current;
  }

  function stored() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChange = function () { if (current.mode === 'auto') apply(current, { persist: false }); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  window.BalanceTheme = {
    PRESETS: PRESETS,
    DEFAULT: DEFAULT,
    apply: apply,
    normalize: normalize,
    current: function () { return Object.assign({}, current); },
  };

  apply(stored() || DEFAULT, { persist: false });
})();
