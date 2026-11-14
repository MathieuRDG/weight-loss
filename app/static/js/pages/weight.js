// Page Poids : courbe façon « bourse » (TradingView Lightweight Charts), statistiques, historique
import { api } from '../api.js';
import {
  addDays, bindSegmented, busy, confirmDialog, dateShort, esc, icons, loadScript, monthYear, n1f, parseNum, segmented,
  signed, toast, toastError, todayISO,
} from '../ui.js';

const PERIODS = [
  { value: '7', label: '1S', text: '7 jours' },
  { value: '30', label: '1M', text: '1 mois' },
  { value: '90', label: '3M', text: '3 mois' },
  { value: '180', label: '6M', text: '6 mois' },
  { value: '365', label: '1A', text: '1 an' },
  { value: 'all', label: 'Tout', text: 'depuis le début' },
];
const memo = { period: '90' };

export function renderWeight(root, ctx) {
  root.innerHTML = `
    <h1>Poids</h1>
    <section class="card ticker" data-ticker><div class="loading-block"><span class="spinner"></span></div></section>
    <section class="card" data-form></section>
    <section class="card" data-stats hidden></section>
    <div class="section-title">Historique</div>
    <section class="card" data-history></section>`;

  let data = null;
  let chart = null;
  ctx.setCleanup(() => { chart?.remove(); chart = null; });

  async function load() {
    try {
      data = await api('/weights');
    } catch (e) {
      root.querySelector('[data-ticker]').innerHTML = `<div class="alert error">${esc(e.message)}</div>`;
      return;
    }
    drawTicker();
    drawStats();
    drawHistory();
  }

  function periodSlice() {
    const entries = data.entries;
    const trend = data.trend;
    if (!entries.length) return { points: [], trend: [], base: null };
    if (memo.period === 'all') return { points: entries, trend, base: entries[0] };
    const start = addDays(todayISO(), -Number(memo.period));
    const inRange = entries.filter((e) => e.date >= start);
    const before = entries.filter((e) => e.date < start);
    const base = before.length ? before[before.length - 1] : inRange[0] || entries[entries.length - 1];
    let points = inRange;
    if (points.length < 2 && before.length) points = [before[before.length - 1], ...inRange];
    const from = points.length ? points[0].date : start;
    return { points, trend: trend.filter((t) => t.date >= from), base };
  }

  async function drawTicker() {
    const box = root.querySelector('[data-ticker]');
    const entries = data.entries;
    if (!entries.length) {
      box.innerHTML = `<div class="empty"><div class="big">⚖️</div>Ajoute ta première pesée ci-dessous pour démarrer la courbe.</div>`;
      return;
    }
    const last = entries[entries.length - 1];
    const { points, trend, base } = periodSlice();
    const delta = base ? last.weight_kg - base.weight_kg : 0;
    const pct = base ? (delta / base.weight_kg) * 100 : 0;
    const dir = delta < -0.05 ? 'down' : delta > 0.05 ? 'up' : '';
    const periodText = PERIODS.find((p) => p.value === memo.period).text;

    box.innerHTML = `
      <div class="row between" style="align-items:flex-start">
        <div>
          <div class="big">${n1f(last.weight_kg)}<small>kg</small></div>
          <div class="delta ${dir}">${dir === 'down' ? '▼' : dir === 'up' ? '▲' : '■'} ${signed(delta)} kg (${signed(pct, (v) => v.toFixed(1).replace('.', ','))} %) <span class="muted" style="font-weight:500">· ${periodText}</span></div>
        </div>
        <span class="tiny muted" style="margin-top:6px">${dateShort(last.date)}</span>
      </div>
      <div class="chart-box" data-chart></div>
      <div style="margin-bottom:12px">${segmented(PERIODS, memo.period)}</div>
      <div class="legend">
        <span><i style="--c:var(--${dir === 'up' ? 'up' : 'down'})"></i>Pesées</span>
        <span><i class="dashed" style="--c:var(--muted)"></i>Tendance lissée</span>
        ${data.stats.goal ? `<span><i class="dashed" style="--c:var(--primary)"></i>Objectif ${n1f(data.stats.goal)} kg</span>` : ''}
      </div>
      ${points.length < 2 ? '<p class="tiny muted" style="margin:8px 0 0">Ajoute d\'autres pesées pour voir la courbe se dessiner.</p>' : ''}`;
    bindSegmented(box.querySelector('.segmented'), (v) => { memo.period = v; drawTicker(); });

    try {
      await loadScript('/static/vendor/lightweight-charts.js');
    } catch (e) {
      box.querySelector('[data-chart]').innerHTML = `<p class="small muted">${esc(e.message)}</p>`;
      return;
    }
    const chartBox = box.querySelector('[data-chart]');
    if (!chartBox?.isConnected) return;
    chart?.remove();
    const LC = window.LightweightCharts;
    const css = getComputedStyle(document.documentElement);
    const v = (name) => css.getPropertyValue(name).trim();
    const lineColor = v(dir === 'up' ? '--up' : '--down');
    chart = LC.createChart(chartBox, {
      autoSize: true,
      layout: {
        background: { type: LC.ColorType.Solid, color: 'transparent' },
        textColor: v('--muted'),
        fontFamily: v('--font'),
        fontSize: 11,
        attributionLogo: true,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: v('--border') } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.18, bottom: 0.12 } },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
      crosshair: {
        vertLine: { color: v('--faint'), labelBackgroundColor: v('--text') },
        horzLine: { color: v('--faint'), labelBackgroundColor: v('--text') },
      },
      localization: { locale: 'fr-FR', priceFormatter: (p) => `${n1f(p)} kg`, dateFormat: 'dd MMM yyyy' },
      handleScroll: false,
      handleScale: false,
    });
    const area = chart.addSeries(LC.AreaSeries, {
      lineColor,
      topColor: `${lineColor}55`,
      bottomColor: `${lineColor}05`,
      lineWidth: 2,
      priceLineVisible: false,
      crosshairMarkerRadius: 4,
      pointMarkersVisible: points.length <= 40,
      pointMarkersRadius: 2.5,
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
    });
    area.setData(points.map((p) => ({ time: p.date, value: p.weight_kg })));
    if (trend.length > 1) {
      const t = chart.addSeries(LC.LineSeries, {
        color: v('--muted'),
        lineWidth: 1,
        lineStyle: LC.LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
      });
      t.setData(trend.map((p) => ({ time: p.date, value: p.value })));
    }
    if (data.stats.goal) {
      area.createPriceLine({
        price: data.stats.goal, color: v('--primary'), lineWidth: 1, lineStyle: LC.LineStyle.Dotted,
        axisLabelVisible: true, title: 'Objectif',
      });
    }
    chart.timeScale().fitContent();
  }

  function drawStats() {
    const s = data.stats;
    const box = root.querySelector('[data-stats]');
    if (!data.entries.length) { box.hidden = true; return; }
    box.hidden = false;
    const kpi = (label, value, sub = '') => `<div class="kpi"><small>${label}</small><b>${value}</b>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;
    const rate = s.weekly_rate;
    box.innerHTML = `
      <div class="card-head"><h2>Progression</h2>${s.progress_pct !== null ? `<span class="badge ok">${Math.round(s.progress_pct)} %</span>` : ''}</div>
      ${s.progress_pct !== null ? `<div class="progress" style="margin-bottom:14px"><i style="width:${s.progress_pct}%"></i></div>` : ''}
      <div class="kpi-grid">
        ${kpi('Départ', `${n1f(s.start)} kg`)}
        ${kpi('Objectif', s.goal ? `${n1f(s.goal)} kg` : '—', s.to_go !== null ? (s.to_go > 0 ? `encore ${n1f(s.to_go)} kg` : 'atteint 🎉') : '')}
        ${kpi('Perdu', `${signed(-s.lost)} kg`, `tendance ${n1f(s.trend)} kg`)}
        ${kpi('IMC', s.bmi ? n1f(s.bmi) : '—', bmiLabel(s.bmi))}
        ${kpi('Rythme (4 sem.)', rate === null ? '—' : `${signed(rate)} kg/sem`, rate === null ? 'pas assez de pesées' : rate < 0 ? 'en baisse' : rate > 0 ? 'en hausse' : 'stable')}
        ${kpi('Arrivée estimée', s.eta ? monthYear(s.eta) : '—', s.eta ? `au rythme actuel` : '')}
      </div>`;
  }

  function drawForm(prefill = {}) {
    const box = root.querySelector('[data-form]');
    box.innerHTML = `
      <div class="card-head"><h2>Nouvelle pesée</h2></div>
      <form data-f>
        <div class="grid-2">
          <label class="field"><span>Date</span><input class="input" type="date" name="date" value="${prefill.date || todayISO()}" max="${todayISO()}"></label>
          <label class="field"><span>Poids</span><div class="input-suffix"><input class="input" name="w" inputmode="decimal" value="${prefill.weight_kg ? n1f(prefill.weight_kg) : ''}" placeholder="0,0"><em>kg</em></div></label>
        </div>
        <label class="field"><span>Note (facultatif)</span><input class="input" name="note" value="${esc(prefill.note || '')}" placeholder="Ex. : après les fêtes, nouvelle balance…"></label>
        <p class="hint" data-exists hidden>Une pesée existe déjà à cette date : elle sera remplacée.</p>
        <button class="btn block" type="submit">${icons.check} Enregistrer</button>
      </form>`;
    const f = box.querySelector('[data-f]');
    const checkExists = () => { box.querySelector('[data-exists]').hidden = !data?.entries.some((e) => e.date === f.date.value); };
    f.date.addEventListener('change', checkExists);
    checkExists();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const w = parseNum(f.w.value);
      if (!(w >= 20 && w <= 400)) { toast('Poids invalide.', 'error'); f.w.focus(); return; }
      try {
        await busy(f.querySelector('button[type=submit]'), () => api('/weights', { method: 'POST', body: { date: f.date.value, weight_kg: w, note: f.note.value.trim() } }));
        toast('Pesée enregistrée', 'success');
        await load();
        drawForm();
      } catch (err) { toastError(err); }
    });
    if (prefill.date) { box.scrollIntoView({ behavior: 'smooth', block: 'start' }); f.w.focus(); }
  }

  function drawHistory() {
    const box = root.querySelector('[data-history]');
    const entries = [...data.entries].reverse();
    if (!entries.length) { box.innerHTML = '<p class="muted small" style="margin:0">Aucune pesée.</p>'; return; }
    box.innerHTML = `<ul class="list">${entries.map((e, i) => {
      const prev = entries[i + 1];
      const d = prev ? e.weight_kg - prev.weight_kg : 0;
      const cls = d < -0.05 ? 'down' : d > 0.05 ? 'up' : '';
      return `<li>
        <button class="list-btn" data-edit="${e.id}">
          <span class="grow"><b>${n1f(e.weight_kg)} kg</b> ${prev ? `<span class="delta-chip ${cls}">${signed(d)}</span>` : ''}
            <small class="muted" style="display:block">${dateShort(e.date)}${e.note ? ` · ${esc(e.note)}` : ''}</small></span>
        </button>
        <button class="icon-btn plain" data-del="${e.id}" aria-label="Supprimer">${icons.trash}</button></li>`;
    }).join('')}</ul>`;
    box.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      drawForm(data.entries.find((x) => x.id === Number(b.dataset.edit)));
    }));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog('Supprimer cette pesée ?', { ok: 'Supprimer', danger: true }))) return;
      try { await api(`/weights/${b.dataset.del}`, { method: 'DELETE' }); load(); } catch (err) { toastError(err); }
    }));
  }

  drawForm();
  load();
}

function bmiLabel(bmi) {
  if (!bmi) return '';
  if (bmi < 18.5) return 'maigreur';
  if (bmi < 25) return 'corpulence normale';
  if (bmi < 30) return 'surpoids';
  if (bmi < 35) return 'obésité modérée';
  if (bmi < 40) return 'obésité sévère';
  return 'obésité massive';
}
