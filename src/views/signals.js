// @ts-nocheck
import { confirmAction } from '../components/ConfirmDialog.js';
import * as React from 'react';
import { SearchInput } from '../components/SearchInput.js';
import { computeInsights, normLoc } from '../engine/insights.js';
import { METRIC_CATEGORIES, findMetric, computeCustomSignal, shouldRetire, getConditionLabel, scanAllPairs, SEEDED_SIGNALS, pmixItemsIndex, pmixItemKey, isPmixItemKey, classifyObviousPair, partitionByObviousness } from '../engine/signal-registry.js';
import { scanCsatDrivers, CSAT_OUTCOME_KEYS, describeDriver, tierWord } from '../engine/csat-signals.js';
import { saveCustomSignal, updateCustomSignal, loadDailyActivity, triggerDarSync, loadLifelenzDarFreshness, loadSavedCorrelations, saveSavedCorrelation, updateSavedCorrelation, deleteSavedCorrelation, loadHourlyProjectionAccuracy, loadQsrStoreControls, loadQsrStoreSettings, loadAuditRowsWindow } from '../lib/supabase.js';
import { districtHourlyRatios, perStoreHourlyRatios, hourlyBiasTable } from '../engine/projection-accuracy.js';
import { computeParkOepeQuadrants, QUADRANT_READ } from '../engine/park-oepe-quadrant.js';
import { metricAvg, metricRate, metricSeries, ensureLazyFillWide, ensureLazyFill } from '../engine/metric-source.js';
import { lastClosedBusinessDay, businessDate } from '../engine/swing-feed.js';
import { intradayPace } from '../engine/tracking-to-plan.js';
import { oepeSeconds } from '../utils/oepe.js';
import { STORE_NAMES, sName, getKB, DEFAULT_TARGETS, INV_ORG_COORDS, activeStoreLocs } from '../constants.js';
import { InfoIcon } from '../engine/forecast.js';
import { dKey } from '../utils/date.js';
import { f$ } from '../utils/fmt.js';
// Correlations tab (dispatch #195, 2026-08-28) — merges the retired standalone "Metric
// Correlations" panel (corr-explorer) in here, keeping its layout/interaction model but
// running it on Scanner's own statistics instead of the plain-Pearson math it used to have.
// CORR_TARGETS/CORR_PREDICTORS is the same small predictor catalog District Lens
// (analytics.js) uses, lifted out so this file doesn't statically import that much larger
// module. pearson/spearman/pValueFromR/benjaminiHochberg are Scanner's own stats, imported
// directly rather than via signal-registry.js's re-export (see correlation-stats.js's header).
import { CORR_TARGETS, CORR_PREDICTORS, TARGET_METRIC_KEY, PREDICTOR_METRIC_KEY } from '../engine/correlation-predictors.js';
import { pearson, spearman, pValueFromR, benjaminiHochberg, SCANNER_DEFAULT_MIN_ABS_R, SCANNER_DEFAULT_ALPHA } from '../engine/correlation-stats.js';
import { printHtml } from '../utils/print-html.js';
import { ModalShell } from '../components/ModalShell.js';
import { LocationSelector, DayStepper, shiftIsoDay } from '../components/PanelControls.js';
import { canSeePipelineDetail } from '../engine/permissions.js';

// Dispatch #143 -- ExportDropdown lives in store-dash.js, a 145 KB module signals.js would
// otherwise drag into its own chunk on every open. React.lazy defers the actual import() to
// first render of the Export control itself -- the established pattern (record-day.js/
// dt-speedofservice.js, dispatch #130/#136).
const LazyExportDropdown = React.lazy(() =>
  import('./store-dash.js').then(m => ({ default: m.ExportDropdown }))
);

const h = React.createElement;
// div/span/btn — small shorthand aliases, added for the merged Correlations tab (dispatch
// #195) which ports its JSX-like body from analytics.js's MetricCorrelationExplorer verbatim;
// that file uses this exact convention. Scoped to a few tags actually used by the ported code.
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const { useState: uSt, useMemo: uM, useEffect: uE, useCallback: uCB } = React;

const amber = '#f59e0b', grn = '#10b981', red = '#ef4444', muted = '#6b7280', blue = '#60a5fa';
const surf2 = 'var(--surf2)', bdr = 'var(--bdr)';

// Local HTML-escaper for print reports only -- same tiny local pattern every print/export
// builder in this codebase repeats (record-day.js, dt-speedofservice.js, security-panel.js, etc.)
// rather than a shared import, since it's a two-line function, not a module.
function esc(s) { return String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }
function reportTable(headers, rows) {
  if (!rows.length) return '<p style="color:#9ca3af;font-size:12px;padding:8px 0">No data.</p>';
  return `<table style="width:100%;border-collapse:collapse;font-size:11px">
    <thead><tr>${headers.map(hd => `<th style="padding:6px 10px;text-align:left;font-size:10px;color:#6b7280;font-weight:700;text-transform:uppercase;letter-spacing:.04em;border-bottom:2px solid #e5e7eb;background:#f8fafc">${esc(hd)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r, i) => `<tr style="background:${i % 2 ? '#fff' : '#fafafa'}">${r.map(c => `<td style="padding:5px 10px;border-bottom:1px solid #f1f5f9;color:#111">${c}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>`;
}
function reportSection(title, bodyHtml) {
  return `<div style="padding:20px 32px;border-top:1px solid #e5e7eb">
    <div style="font-size:11px;font-weight:700;letter-spacing:.06em;color:#6b7280;text-transform:uppercase;margin-bottom:12px">${esc(title)}</div>
    ${bodyHtml}
  </div>`;
}
// Wraps one report's body sections in the same shell every print report in this codebase uses
// (record-day.js/dt-speedofservice.js/security-panel.js) -- a self-contained document opened via
// window.open, its own Print button, @media print rules. Never the live app DOM / bare
// window.print() against a scrolled container.
function reportShell(title, subtitle, bodyHtml) {
  const now = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>${esc(title)} — Report</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f8fafc;color:#111;font-size:13px}
  @media print{
    body{background:white}
    .no-print{display:none!important}
    .page{box-shadow:none!important;margin:0!important;border-radius:0!important;max-width:100%!important}
  }
</style>
</head><body>
<div class="page" style="max-width:1000px;margin:24px auto;background:white;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.10);overflow:hidden">
  <div style="background:linear-gradient(135deg,#0f172a 0%,#1e3a5f 100%);padding:28px 32px;color:white">
    <div style="display:flex;justify-content:space-between;align-items:flex-start">
      <div>
        <div style="font-size:11px;letter-spacing:.08em;color:#94a3b8;text-transform:uppercase;margin-bottom:6px">Signals</div>
        <div style="font-size:26px;font-weight:900;letter-spacing:-.5px">${esc(title)}</div>
        <div style="margin-top:8px;font-size:12px;color:#94a3b8">${esc(subtitle || '')}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:11px;color:#94a3b8">Generated</div>
        <div style="font-size:16px;font-weight:700;color:#f59e0b">${now}</div>
      </div>
    </div>
  </div>
  ${bodyHtml}
  <div style="padding:12px 32px;background:#0f172a;display:flex;justify-content:space-between;align-items:center">
    <span style="color:#f59e0b;font-weight:800;font-size:14px">Meridian</span>
    <span style="color:#475569;font-size:11px">QSR Forecasting &amp; Analytics · Generated ${now} · CONFIDENTIAL</span>
  </div>
</div>
</body></html>`;
}

const DOMAINS = [
  { key: null, label: 'All' }, { key: 'service', label: 'Service' }, { key: 'sales', label: 'Sales' },
  { key: 'labor', label: 'Labor' }, { key: 'food_cost', label: 'Food Cost' }, { key: 'customer', label: 'Customer' },
];
const CASCADE_IDS = ['schedule_gap_oepe', 'oepe_kvs', 'oepe_sales', 'kvs_service_sales', 'schedule_gap_sales'];

// ── Shared helpers ────────────────────────────────────────────────────────────
function rColor(r, expectedDir) {
  if (r == null) return muted;
  const a = Math.abs(r);
  if (a < 0.20) return muted;
  const dirMatch = !expectedDir ||
    (expectedDir === 'negative' && r < 0) || (expectedDir === 'positive' && r > 0) || expectedDir === null;
  if (!dirMatch) return muted;
  if (a >= 0.50) return grn;
  if (a >= 0.30) return amber;
  return muted;
}

function rColorSimple(r) {
  if (r == null) return muted;
  const a = Math.abs(r);
  if (a >= 0.50) return grn;
  if (a >= 0.30) return amber;
  return muted;
}

function thresholdLabel(r, n, expectedDir) {
  const a = Math.abs(r || 0);
  if (a < 0.20 || (n || 0) < 8) return 'No effect';
  if (expectedDir) {
    const dirMatch = (expectedDir === 'negative' && r < 0) || (expectedDir === 'positive' && r > 0);
    if (!dirMatch) return 'No effect';
  }
  if (a >= 0.50) return 'Out of range';
  if (a >= 0.30) return 'Within tolerance';
  return 'No effect';
}

function StatusChip({ r, n, confirmed, expectedDir }) {
  const thr = thresholdLabel(r, n, expectedDir);
  if (thr === 'No effect')
    return h('span', { style: { fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '99px', background: 'rgba(107,114,128,.15)', color: muted } }, 'No real link');
  if (thr === 'Out of range')
    return h('span', { style: { fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '99px', background: 'rgba(16,185,129,.12)', color: grn } }, '✓ Strong link');
  if (confirmed)
    return h('span', { style: { fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '99px', background: 'rgba(245,158,11,.12)', color: amber } }, '~ Some link');
  return h('span', { style: { fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '99px', background: 'rgba(245,158,11,.08)', color: amber } }, '~ Possible link');
}

function CorrelationBar({ r }) {
  const a = Math.abs(r || 0), col = rColorSimple(r);
  return h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
    h('div', { style: { flex: 1, height: 6, background: 'var(--surf3)', borderRadius: 3, overflow: 'hidden' } },
      h('div', { style: { width: Math.min(100, a * 100) + '%', height: '100%', background: col, borderRadius: 3, transition: 'width .4s' } })
    ),
    h('span', { style: { fontFamily: 'monospace', fontSize: 11, fontWeight: 700, color: col, minWidth: 44 } },
      r != null ? (r >= 0 ? '+' : '') + r.toFixed(3) : '—'),
  );
}

function pillBtn(active, onClick, label) {
  return h('button', { onClick, style: {
    padding: '4px 12px', borderRadius: '99px',
    border: `1px solid ${active ? 'rgba(245,158,11,.4)' : bdr}`,
    background: active ? 'rgba(245,158,11,.1)' : 'transparent',
    color: active ? amber : muted, fontSize: 11, fontWeight: active ? 700 : 400, cursor: 'pointer',
  } }, label);
}

// ── Built-in Signal Card ──────────────────────────────────────────────────────
function SignalCard({ sig, expanded, onToggle }) {
  const col = rColor(sig.r, sig.expectedDir);
  const isExp = expanded === sig.id;
  const thr = thresholdLabel(sig.r, sig.n, sig.expectedDir);

  return h('div', { style: {
    border: `1px solid ${thr === 'Out of range' ? 'rgba(16,185,129,.25)' : sig.confirmed ? 'rgba(245,158,11,.2)' : bdr}`,
    borderRadius: 8, background: thr === 'Out of range' ? 'rgba(16,185,129,.03)' : surf2, marginBottom: 10, overflow: 'hidden',
  } },
    h('div', { onClick: onToggle, style: { cursor: 'pointer', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 12, userSelect: 'none' } },
      h('div', { style: {
        width: 48, height: 48, borderRadius: '50%', flexShrink: 0,
        background: `conic-gradient(${col} ${Math.abs(sig.r || 0) * 360}deg, var(--surf3) 0deg)`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      } },
        h('div', { style: {
          width: 36, height: 36, borderRadius: '50%', background: 'var(--bg,#111827)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'monospace', fontSize: 10, fontWeight: 700, color: col,
        } }, sig.r != null ? (sig.r >= 0 ? '+' : '') + sig.r.toFixed(2) : '—')
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 3 } },
          h('span', { style: { fontWeight: 700, fontSize: 13 } }, sig.name),
          h(StatusChip, { r: sig.r, n: sig.n, confirmed: sig.confirmed, expectedDir: sig.expectedDir }),
          sig.domain && h('span', { style: { fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', padding: '1px 6px', borderRadius: '99px', background: 'var(--surf2)', color: muted } }, sig.domain.replace('_', ' ')),
        ),
        h('div', { style: { fontSize: 11, color: muted } }, sig.description),
        sig.note && h('div', { style: { fontSize: 10, color: amber, marginTop: 2 } }, '⚠ ' + sig.note),
      ),
      h('div', { style: { textAlign: 'right', flexShrink: 0 } },
        h('div', { style: { fontSize: 10, color: muted } }, (sig.n || 0) + ' data points'),
        h('div', { style: { fontSize: 10, color: muted, marginTop: 1 } }, !sig.r || Math.abs(sig.r) < 0.20 ? 'No link' : sig.confirmed ? Math.abs(sig.r) >= 0.70 ? 'Strong link' : 'Some link' : 'Possible link'),
      ),
      h('span', { style: { fontSize: 13, color: muted, transition: 'transform .2s', transform: isExp ? 'rotate(180deg)' : 'none' } }, '▾'),
    ),
    isExp && h('div', { style: { padding: '0 14px 12px', borderTop: `1px solid ${bdr}` } },
      h('div', { style: { display: 'flex', gap: 24, marginTop: 10, flexWrap: 'wrap' } },
        h('div', { style: { flex: 1, minWidth: 200 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 6 } }, 'How tightly they move together'),
          h(CorrelationBar, { r: sig.r }),
          h('div', { style: { marginTop: 6, fontSize: 10, color: muted } },
            h('span', null, sig.direction === 'negative' ? '↓ When one goes up, the other goes down' : '↑ They rise and fall together'),
            sig.expectedDir && h('span', { style: { color: sig.direction === sig.expectedDir ? grn : red } },
              ' — ' + (sig.direction === sig.expectedDir ? '✓ as expected' : '✗ opposite of what we expected')),
          ),
        ),
        h('div', { style: { flex: 1, minWidth: 200 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 6 } }, 'Data Points'),
          h('div', { style: { fontSize: 12 } },
            h('span', { style: { fontFamily: 'monospace', fontWeight: 700, color: blue } }, sig.n || 0), ' matched pairs',
          ),
          h('div', { style: { fontSize: 10, color: muted, marginTop: 4 } }, 'X: ', h('em', null, sig.xLabel)),
          h('div', { style: { fontSize: 10, color: muted } }, 'Y: ', h('em', null, sig.yLabel)),
        ),
        h('div', { style: { flex: 1, minWidth: 200 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 6 } }, 'Assessment'),
          h('div', { style: { fontSize: 11, lineHeight: 1.5 } },
            thr === 'Out of range'
              ? `Strong, dependable link (strength ${Math.abs(sig.r).toFixed(2)} out of 1). Solid enough to dig into — worth looking for the root cause.`
              : thr === 'Within tolerance'
              ? `There's a link, but a moderate one (strength ${Math.abs(sig.r).toFixed(2)} out of 1). Keep an eye on it — more data will firm it up.`
              : `No real link yet (strength ${Math.abs(sig.r || 0).toFixed(2)} out of 1). These two may just be unrelated, or we need more data.`),
        ),
      ),
    ),
  );
}

// ── Cascade Chain ─────────────────────────────────────────────────────────────
function CascadeChain({ signals }) {
  const cascadeMap = {};
  for (const s of (signals || [])) { if (CASCADE_IDS.includes(s.id)) cascadeMap[s.id] = s; }
  const confirmedCascade = Object.values(cascadeMap).filter(s => s.confirmed).length;
  if (confirmedCascade < 2) return null;
  const nodes = [
    { id: 'schedule_gap_oepe', label: 'Scheduling Gap' }, { id: 'oepe_kvs', label: 'OEPE Speed' },
    { id: 'kvs_service_sales', label: 'KVS / Throughput' }, { id: 'oepe_sales', label: 'Daily Sales', alt: 'schedule_gap_sales' },
  ];
  return h('div', { style: { marginBottom: 16, padding: '12px 14px', background: 'rgba(96,165,250,.05)', border: '1px solid rgba(96,165,250,.2)', borderRadius: 8 } },
    h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: blue, marginBottom: 6 } }, '↳ Scheduling Cascade Active'),
    h('div', { style: { fontSize: 11, color: muted, marginBottom: 10, lineHeight: 1.5 } },
      `${confirmedCascade} linked signal${confirmedCascade > 1 ? 's' : ''} confirmed. Under-staffing is cascading through service speed into sales outcomes.`),
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      nodes.flatMap((node, i) => {
        const sig = cascadeMap[node.id] || cascadeMap[node.alt];
        const active = sig?.confirmed;
        const parts = [];
        if (i > 0) parts.push(h('span', { key: `a${i}`, style: { color: active ? blue : 'rgba(96,165,250,.3)', fontWeight: 700, fontSize: 12 } }, '→'));
        parts.push(h('div', { key: node.id, style: {
          padding: '3px 10px', borderRadius: '99px', fontSize: 11, fontWeight: 600,
          background: active ? 'rgba(96,165,250,.15)' : 'var(--surf2)',
          border: `1px solid ${active ? 'rgba(96,165,250,.35)' : 'var(--bdr)'}`,
          color: active ? blue : 'rgba(107,114,128,.6)',
        } }, node.label));
        return parts;
      })
    ),
  );
}

// ── Data Readiness ────────────────────────────────────────────────────────────
function DataReadiness({ ds }) {
  const checks = [
    { label: 'Labor Analysis', ok: (ds.laborRows?.length || 0) >= 30, count: ds.laborRows?.length || 0 },
    { label: 'Operations Report', ok: (ds.opsRows?.length || 0) >= 10, count: ds.opsRows?.length || 0 },
    { label: 'FOB Reports', ok: (ds.fobRows?.length || 0) >= 5, count: ds.fobRows?.length || 0 },
    { label: 'LifeLenz Schedule', ok: (ds.schedRows?.length || 0) >= 20, count: ds.schedRows?.length || 0 },
    { label: 'SMG FullScale', ok: (ds.smgFullscale?.length || 0) >= 3, count: ds.smgFullscale?.length || 0 },
    { label: 'Controls', ok: (ds.ctrlRows?.length || 0) >= 5, count: ds.ctrlRows?.length || 0 },
  ];
  return h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, padding: '10px 14px', background: surf2, border: `1px solid ${bdr}`, borderRadius: 8 } },
    h('div', { style: { width: '100%', fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 4 } }, 'Data available for signal detection'),
    checks.map(c => h('div', { key: c.label, style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: c.ok ? grn : c.count > 0 ? amber : muted } },
      h('span', null, c.ok ? '✓' : c.count > 0 ? '~' : '○'), c.label,
      h('span', { style: { fontFamily: 'monospace', fontSize: 10, color: muted } }, '(' + c.count + ')'),
    )),
  );
}

// ── Metric Selector ───────────────────────────────────────────────────────────
// Exported so other panels needing a "pick any metric from the registry" dropdown (e.g.
// trends.js's Trend Explorer) reuse the exact same picker instead of a second near-copy.
export function MetricSelect({ value, onChange, label, excludeKey }) {
  const optStyle = { color: '#f1f5f9', background: '#1a1f2e' };
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 200 } },
    h('label', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: muted } }, label),
    h('select', {
      value: value || '',
      onChange: e => onChange(e.target.value || null),
      style: { padding: '7px 10px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: '#f1f5f9', fontSize: 12, cursor: 'pointer' },
    },
      h('option', { value: '', style: optStyle }, '— select metric —'),
      METRIC_CATEGORIES.map(cat =>
        h('optgroup', { key: cat.key, label: cat.label },
          cat.metrics
            .filter(m => m.key !== excludeKey)
            .map(m => h('option', { key: m.key, value: m.key, style: optStyle }, m.label))
        )
      )
    ),
  );
}

// ── Product Mix Item Picker (dispatch #169) ───────────────────────────────────
// Search/select from the REAL item list, not a 700+-entry <select> (the dispatch's
// explicit call-out) — a text filter over pmixItemsIndex(ds.pmixRows), sorted by
// volume so the items an owner actually cares about ("Filet-O-Fish") surface
// before single-digit long-tail SKUs. Sits alongside MetricSelect rather than
// replacing it — most signals still use the static registry; this is the
// one-item-at-a-time path for the FR's actual ask.
function ItemPicker({ ds, value, onChange, label }) {
  const [query, setQuery] = uSt('');
  const [open, setOpen] = uSt(false);

  // Dispatch #170 -- the plain 'pmixRows' lazy-fill now defaults to a bounded 40-day window
  // (ProductMixPanel's own quick-view need), which is too narrow for this picker's real job:
  // finding an item's real history for correlation (dispatch #169's own acceptance case pulled
  // 7,916 rows across ~237 days for one item). Goes straight to the WIDE tier -- no reason to
  // also fire the narrow fetch first, since its result would be superseded moments later.
  uE(() => { ensureLazyFillWide('pmixRows'); }, []);

  const items = uM(() => pmixItemsIndex(ds?.pmixRows), [ds?.pmixRows]);
  const selected = value && isPmixItemKey(value) ? findMetric(value) : null;

  const matches = uM(() => {
    if (!query.trim()) return items.slice(0, 25);
    const q = query.trim().toLowerCase();
    return items.filter(it => it.desc.toLowerCase().includes(q) || it.item.includes(q)).slice(0, 25);
  }, [items, query]);

  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 200 } },
    h('label', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: muted } }, label),
    selected
      ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 6, background: 'rgba(192,132,252,.1)', border: '1px solid rgba(192,132,252,.35)' } },
          h('span', { style: { fontSize: 12, color: '#c084fc', fontWeight: 600, flex: 1 } }, selected.label),
          h('button', { onClick: () => { onChange(null); setQuery(''); }, title: 'Clear item', style: { background: 'none', border: 'none', color: muted, cursor: 'pointer', fontSize: 13, padding: '0 2px' } }, '×'),
        )
      : h('div', { style: { position: 'relative' } },
          h(SearchInput, {
            type: 'text', value: query, placeholder: items.length ? `Search ${items.length} items…` : 'Loading product-mix items…',
            onChange: e => { setQuery(e.target.value); setOpen(true); },
            onFocus: () => setOpen(true),
            onBlur: () => setTimeout(() => setOpen(false), 150),
            style: { width: '100%', boxSizing: 'border-box', padding: '7px 10px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: '#f1f5f9', fontSize: 12 },
          }),
          open && matches.length > 0 && h('div', {
            style: { position: 'absolute', zIndex: 20, top: '100%', left: 0, right: 0, marginTop: 2, maxHeight: 260, overflowY: 'auto', background: '#1a1f2e', border: `1px solid ${bdr}`, borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.4)' } },
            matches.map(it => h('div', {
              key: it.item,
              onMouseDown: () => { onChange(pmixItemKey(it.item)); setQuery(''); setOpen(false); },
              style: { padding: '6px 10px', fontSize: 12, cursor: 'pointer', color: '#f1f5f9', display: 'flex', justifyContent: 'space-between', gap: 8, borderBottom: `1px solid ${bdr}` },
            },
              h('span', null, it.desc),
              h('span', { style: { color: muted, fontSize: 10 } }, it.familyGroup || ''),
            )),
          ),
          open && !items.length && h('div', { style: { position: 'absolute', zIndex: 20, top: '100%', left: 0, right: 0, marginTop: 2, padding: '8px 10px', fontSize: 11, color: muted, background: '#1a1f2e', border: `1px solid ${bdr}`, borderRadius: 6 } }, 'No product-mix data loaded yet.'),
        ),
  );
}

// ── Condition Selector ────────────────────────────────────────────────────────
function ConditionSelect({ metaMeta, axisLabel, value, onChange, reference, onReferenceChange }) {
  const needsRef = value === 'high' || value === 'low';
  const condLabel = cond => {
    if (cond === 'all') return 'All';
    if (cond === 'high') return metaMeta?.better === 'lower' ? `High (worse)` : 'High';
    if (cond === 'low')  return metaMeta?.better === 'higher' ? `Low (worse)` : 'Low';
    if (cond === 'positive') return '> 0';
    if (cond === 'negative') return '< 0';
    return cond;
  };
  return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
    h('label', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: muted } }, axisLabel + ' condition'),
    h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' } },
      ['all', 'high', 'low', 'positive', 'negative'].map(cond =>
        h('button', {
          key: cond, onClick: () => onChange(cond),
          style: {
            padding: '3px 9px', borderRadius: 6, fontSize: 10, cursor: 'pointer',
            border: `1px solid ${value === cond ? 'rgba(245,158,11,.5)' : bdr}`,
            background: value === cond ? 'rgba(245,158,11,.1)' : 'transparent',
            color: value === cond ? amber : muted, fontWeight: value === cond ? 700 : 400,
          }
        }, condLabel(cond))
      ),
      needsRef && h('select', {
        value: reference, onChange: e => onReferenceChange(e.target.value),
        style: { padding: '3px 8px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: '#f1f5f9', fontSize: 10 }
      },
        h('option', { value: 'median', style: { color: '#f1f5f9', background: '#1a1f2e' } }, 'split at median'),
        h('option', { value: 'average', style: { color: '#f1f5f9', background: '#1a1f2e' } }, 'split at average'),
      ),
    ),
  );
}

// ── Mini r sparkline ──────────────────────────────────────────────────────────
function MiniSparkline({ history }) {
  if (!history?.length) return null;
  const pts = history.slice(-20);
  const W = 160, H = 32, pad = 4;
  const ys = pts.map(p => Math.abs(p.r || 0));
  const maxY = Math.max(0.1, ...ys);
  const xStep = pts.length > 1 ? (W - pad * 2) / (pts.length - 1) : 0;
  const xs = pts.map((_, i) => pad + i * xStep);
  const yCoord = v => H - pad - (v / maxY) * (H - pad * 2);
  const polyPts = pts.map((p, i) => `${xs[i].toFixed(1)},${yCoord(Math.abs(p.r || 0)).toFixed(1)}`).join(' ');
  const lastR = pts[pts.length - 1]?.r || 0;
  const col = rColorSimple(lastR);
  return h('div', null,
    h('svg', { width: W, height: H, style: { display: 'block' } },
      h('polyline', { points: polyPts, fill: 'none', stroke: col, strokeWidth: 1.5, strokeLinejoin: 'round' }),
      h('circle', { cx: xs[pts.length - 1], cy: yCoord(ys[ys.length - 1]), r: 3, fill: col }),
    ),
    h('div', { style: { fontSize: 9, color: muted, marginTop: 2 } }, pts.length + ' data points · r trend'),
  );
}

// ── Signal Builder ────────────────────────────────────────────────────────────
// Exported (dispatch #169) so a render test can reach the real item-picker → build → preview
// flow directly, same reasoning as ParkOepeTab's own export comment: this was previously only
// reachable through SignalsPanel's internal tab-navigation state.
export function SignalBuilder({ ds, onSave, existingDefs }) {
  const [xMetric, setXMetric] = uSt(null);
  const [yMetric, setYMetric] = uSt(null);
  const [granularity, setGranularity] = uSt('daily');
  const [scope, setScope] = uSt('district');
  const [name, setName] = uSt('');
  const [preview, setPreview] = uSt(null);
  const [running, setRunning] = uSt(false);
  const [saving, setSaving] = uSt(false);
  const [error, setError] = uSt(null);
  const [xCondition, setXCondition] = uSt('all');
  const [xReference, setXReference] = uSt('median');
  const [yCondition, setYCondition] = uSt('all');
  const [yReference, setYReference] = uSt('median');

  // All known stores (2026-09-07, backlog `labor_rows` sweep) -- was unioning presence across
  // ds.laborRows/ds.opsRows only, which silently hid a store from this picker if its only data
  // was cloud-pulled (qsrActSummaryRows/glimpseRows/ctrlRows/etc, all of which Signal Lab metrics
  // can read via metric-source.js's auto-first resolver). Same fix, same STORE_NAMES-based
  // pattern already used by this file's own `LOCS` (ParkOepeTab, ~line 2028).
  const availLocs = uM(() => activeStoreLocs().sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b])), []);

  const xMeta = xMetric ? findMetric(xMetric) : null;
  const yMeta = yMetric ? findMetric(yMetric) : null;

  // Auto-restrict granularity when a monthly-only metric is chosen
  uE(() => {
    if (xMeta && !xMeta.granularity.includes(granularity)) setGranularity('monthly');
    if (yMeta && !yMeta.granularity.includes(granularity)) setGranularity('monthly');
  }, [xMetric, yMetric]);

  const canRun = xMetric && yMetric && xMetric !== yMetric;
  const canSave = preview && preview.r != null && preview.n >= 5;
  const autoName = xMeta && yMeta ? `${xMeta.label} → ${yMeta.label}` : '';

  const alreadyExists = uM(() => {
    if (!xMetric || !yMetric) return false;
    return existingDefs.some(d => d.xMetric === xMetric && d.yMetric === yMetric && d.granularity === granularity);
  }, [existingDefs, xMetric, yMetric, granularity]);

  const runPreview = () => {
    if (!canRun) return;
    setRunning(true); setError(null); setPreview(null);
    try {
      const result = computeCustomSignal({ xMetric, yMetric, granularity, scope, xCondition, xReference, yCondition, yReference }, ds);
      setPreview(result);
    } catch (e) {
      setError('Computation error: ' + e.message);
    }
    setRunning(false);
  };

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    const def = {
      name: (name.trim() || autoName).slice(0, 120),
      xMetric, yMetric, granularity, scope,
      xCondition, xReference, yCondition, yReference,
      latest_r: preview.r, latest_n: preview.n,
      history: [{ date: new Date().toISOString().slice(0, 10), r: preview.r, n: preview.n }],
      status: 'active', promoted_to: [],
    };
    const saved = await saveCustomSignal(def);
    if (saved) {
      onSave({ ...def, id: saved.id, votes: 0 });
      setXMetric(null); setYMetric(null); setName(''); setPreview(null); setScope('district'); setError(null);
      setXCondition('all'); setXReference('median'); setYCondition('all'); setYReference('median');
    } else {
      setError('Failed to save — check Supabase connection. (Run the custom_signals table SQL first if this is the first time.)');
    }
    setSaving(false);
  };

  return h('div', { style: { padding: 16, background: surf2, border: `1px solid ${bdr}`, borderRadius: 10, marginBottom: 20 } },
    h('div', { style: { fontSize: 13, fontWeight: 700, marginBottom: 14, color: amber } }, '+ Define New Signal'),
    // Metric selectors
    h('div', { style: { display: 'flex', gap: 12, marginBottom: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
      h(MetricSelect, { label: 'X Metric (cause / input)', value: isPmixItemKey(xMetric) ? null : xMetric, onChange: setXMetric, excludeKey: yMetric }),
      h('div', { style: { display: 'flex', alignItems: 'center', color: muted, fontSize: 18, paddingBottom: 2 } }, '→'),
      h(MetricSelect, { label: 'Y Metric (outcome / output)', value: isPmixItemKey(yMetric) ? null : yMetric, onChange: setYMetric, excludeKey: xMetric }),
    ),
    // Product-mix item pickers — the dynamic per-item alternative to the static dropdown above
    // (dispatch #169). Picking an item here sets the SAME xMetric/yMetric state via the
    // `pmixItem:<code>` key shape signal-registry.js resolves on the fly.
    h('div', { style: { display: 'flex', gap: 12, marginBottom: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
      h(ItemPicker, { ds, label: 'or search a product-mix item (X)', value: xMetric, onChange: setXMetric }),
      h('div', { style: { display: 'flex', alignItems: 'center', color: muted, fontSize: 18, paddingBottom: 2 } }, '→'),
      h(ItemPicker, { ds, label: 'or search a product-mix item (Y)', value: yMetric, onChange: setYMetric }),
    ),
    // Condition filters — only shown when metrics are selected
    (xMetric || yMetric) && h('div', { style: { display: 'flex', gap: 20, marginBottom: 14, flexWrap: 'wrap', padding: '10px 12px', background: 'rgba(245,158,11,.04)', border: '1px solid rgba(245,158,11,.12)', borderRadius: 8 } },
      h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: amber, letterSpacing: '.07em', width: '100%', marginBottom: 4 } }, 'Optional filter — narrows the data before checking the link'),
      xMetric && h(ConditionSelect, { metaMeta: xMeta, axisLabel: 'X', value: xCondition, onChange: setXCondition, reference: xReference, onReferenceChange: setXReference }),
      yMetric && h(ConditionSelect, { metaMeta: yMeta, axisLabel: 'Y', value: yCondition, onChange: setYCondition, reference: yReference, onReferenceChange: setYReference }),
    ),
    // Options
    h('div', { style: { display: 'flex', gap: 16, marginBottom: 14, flexWrap: 'wrap', alignItems: 'flex-end' } },
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
        h('label', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: muted } }, 'Granularity'),
        h('div', { style: { display: 'flex', gap: 6 } },
          ['daily', 'monthly'].map(g => {
            const supported = (!xMeta || xMeta.granularity.includes(g)) && (!yMeta || yMeta.granularity.includes(g));
            return h('button', { key: g, onClick: () => supported && setGranularity(g), style: {
              padding: '5px 12px', borderRadius: 6,
              border: `1px solid ${granularity === g ? 'rgba(245,158,11,.5)' : bdr}`,
              background: granularity === g ? 'rgba(245,158,11,.12)' : 'transparent',
              color: granularity === g ? amber : supported ? muted : 'rgba(107,114,128,.35)',
              fontSize: 11, cursor: supported ? 'pointer' : 'not-allowed', fontWeight: granularity === g ? 700 : 400,
            } }, g + (supported ? '' : ' (n/a)'));
          })
        ),
      ),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
        h('label', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: muted } }, 'Scope'),
        h('select', { value: scope, onChange: e => setScope(e.target.value), style: { padding: '6px 10px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: 'var(--text)', fontSize: 11, cursor: 'pointer' } },
          h('option', { value: 'district' }, 'All stores (district)'),
          availLocs.map(loc => h('option', { key: loc, value: loc }, STORE_NAMES?.[loc] ? `${STORE_NAMES[loc]} (${loc})` : `Store ${loc}`)),
        ),
      ),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 180 } },
        h('label', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', color: muted } }, 'Signal Name (optional)'),
        h('input', { value: name, onChange: e => setName(e.target.value), placeholder: autoName || 'Auto-generated from metrics', style: { padding: '6px 10px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: 'var(--text)', fontSize: 11, outline: 'none' } }),
      ),
    ),
    alreadyExists && h('div', { style: { fontSize: 11, color: amber, marginBottom: 10, padding: '6px 10px', background: 'rgba(245,158,11,.08)', borderRadius: 6 } },
      '⚠ A signal with this X/Y/granularity combination already exists.'),
    // Actions
    h('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
      h('button', { onClick: runPreview, disabled: !canRun || running, style: {
        padding: '7px 18px', borderRadius: 6, border: 'none',
        background: canRun ? amber : 'rgba(245,158,11,.2)',
        color: canRun ? '#000' : muted, fontSize: 12, fontWeight: 700, cursor: canRun ? 'pointer' : 'not-allowed',
      } }, running ? 'Computing…' : '▶ Preview Correlation'),
      preview && canSave && h('button', { onClick: handleSave, disabled: saving, style: { padding: '7px 18px', borderRadius: 6, border: 'none', background: grn, color: '#000', fontSize: 12, fontWeight: 700, cursor: 'pointer' } },
        saving ? 'Saving…' : '✓ Save Signal'),
      error && h('span', { style: { fontSize: 11, color: red } }, error),
    ),
    // Preview result
    preview && h('div', { style: { marginTop: 14, padding: '12px 14px', background: 'var(--surf2)', borderRadius: 8, border: `1px solid ${bdr}` } },
      h('div', { style: { fontSize: 11, fontWeight: 700, color: muted, marginBottom: 8 } }, 'Preview result'),
      h('div', { style: { display: 'flex', gap: 24, flexWrap: 'wrap' } },
        h('div', { style: { flex: 1, minWidth: 160 } },
          h(CorrelationBar, { r: preview.r }),
          h('div', { style: { fontSize: 10, color: muted, marginTop: 4 } }, 'n = ' + preview.n + ' matched pairs'),
        ),
        h('div', { style: { flex: 1, minWidth: 160, fontSize: 11, color: muted, lineHeight: 1.6 } },
          preview.r != null
            ? h('div', null,
                h(StatusChip, { r: preview.r, n: preview.n, confirmed: preview.confirmed }),
                h('div', { style: { marginTop: 6 } },
                  Math.abs(preview.r) >= 0.50 ? 'Strong relationship — worth saving and promoting once confirmed.' :
                  Math.abs(preview.r) >= 0.30 ? 'Moderate relationship. Save it and let it accumulate more data.' :
                  'Weak or no signal. Try different metrics or adjust scope.'))
            : preview.n < 5
            ? 'Not enough matched pairs (' + preview.n + '). Upload more data or switch to monthly granularity.'
            : 'Could not compute — check that both metrics have uploaded data.',
        ),
      ),
    ),
  );
}

// ── Custom Signal Card ────────────────────────────────────────────────────────
function CustomSignalCard({ sig, def, expanded, onToggle, onPromote, onRetire, onVote, onDelete }) {
  const col = rColorSimple(sig?.r);
  const isExp = expanded === def.id;
  const thr = thresholdLabel(sig?.r, sig?.n);
  const canPromote = sig?.confirmed && def.status !== 'promoted';
  const retireProposed = shouldRetire(def, sig?.r, sig?.n);
  const xMeta = findMetric(def.xMetric);
  const yMeta = findMetric(def.yMetric);
  // Owner-directed 2026-12-11: extend the Scanner's noteworthy/given split to "a glance" here too
  // -- the same classifyObviousPair reason, so Signal Lab's own active/promoted list shows which
  // of your tracked signals are a recorded given vs an actual finding, without a separate pass.
  const obviousReason = classifyObviousPair(def.xMetric, def.yMetric);

  return h('div', { style: {
    border: `1px solid ${thr === 'Out of range' ? 'rgba(16,185,129,.3)' : canPromote ? 'rgba(245,158,11,.3)' : retireProposed ? 'rgba(239,68,68,.25)' : bdr}`,
    borderRadius: 8, background: surf2, marginBottom: 10, overflow: 'hidden',
  } },
    h('div', { onClick: onToggle, style: { cursor: 'pointer', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 12, userSelect: 'none' } },
      // r circle
      h('div', { style: { width: 44, height: 44, borderRadius: '50%', flexShrink: 0, background: `conic-gradient(${col} ${Math.abs(sig?.r || 0) * 360}deg, var(--surf3) 0deg)`, display: 'flex', alignItems: 'center', justifyContent: 'center' } },
        h('div', { style: { width: 34, height: 34, borderRadius: '50%', background: 'var(--bg,#111827)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'monospace', fontSize: 10, fontWeight: 700, color: col } },
          sig?.r != null ? (sig.r >= 0 ? '+' : '') + sig.r.toFixed(2) : '—'),
      ),
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 } },
          h('span', { style: { fontWeight: 700, fontSize: 13 } }, def.name),
          h(StatusChip, { r: sig?.r, n: sig?.n, confirmed: sig?.confirmed }),
          def.status === 'promoted' && h('span', { style: { fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: '99px', background: 'rgba(96,165,250,.15)', color: blue, border: '1px solid rgba(96,165,250,.3)' } }, '▲ PROMOTED'),
          obviousReason && h('span', { title: obviousReason, style: { fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: '99px', background: 'rgba(107,114,128,.12)', color: muted, border: `1px solid ${bdr}` } }, '📚 given'),
          retireProposed && h('span', { style: { fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: '99px', background: 'rgba(239,68,68,.12)', color: red } }, 'Retire?'),
          h('span', { style: { fontSize: 9, padding: '1px 5px', borderRadius: '99px', background: 'var(--surf2)', color: muted } }, def.granularity),
        ),
        h('div', { style: { fontSize: 10, color: muted } },
          (xMeta?.label || def.xMetric) + ' → ' + (yMeta?.label || def.yMetric),
          def.scope !== 'district' && (STORE_NAMES?.[def.scope] ? ` · ${STORE_NAMES[def.scope]}` : ` · Store ${def.scope}`),
        ),
        (() => {
          const xCond = getConditionLabel(def.xCondition, def.xReference, xMeta);
          const yCond = getConditionLabel(def.yCondition, def.yReference, yMeta);
          if (!xCond && !yCond) return null;
          return h('div', { style: { fontSize: 10, color: amber, marginTop: 2 } },
            '⟁ when ' + [xCond ? `X ${xCond}` : null, yCond ? `Y ${yCond}` : null].filter(Boolean).join(' & '));
        })(),
      ),
      h('div', { style: { textAlign: 'right', flexShrink: 0, fontSize: 10, color: muted } },
        h('div', null, 'n = ' + (sig?.n || 0)),
        h('div', { style: { marginTop: 1 } }, (def.votes || 0) + ' votes'),
      ),
      h('span', { style: { fontSize: 13, color: muted, transition: 'transform .2s', transform: isExp ? 'rotate(180deg)' : 'none' } }, '▾'),
    ),
    isExp && h('div', { style: { padding: '0 14px 14px', borderTop: `1px solid ${bdr}` } },
      h('div', { style: { display: 'flex', gap: 24, marginTop: 10, flexWrap: 'wrap', marginBottom: 12 } },
        h('div', { style: { flex: 1, minWidth: 180 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 6 } }, 'Correlation'),
          h(CorrelationBar, { r: sig?.r }),
          h('div', { style: { marginTop: 6, fontSize: 10, color: muted } }, 'X: ', h('em', null, xMeta?.label || def.xMetric)),
          h('div', { style: { fontSize: 10, color: muted } }, 'Y: ', h('em', null, yMeta?.label || def.yMetric)),
        ),
        def.history?.length > 0 && h('div', { style: { flex: 1, minWidth: 180 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 6 } }, 'History'),
          h(MiniSparkline, { history: def.history }),
        ),
        sig?.regression && h('div', { style: { flex: 1, minWidth: 180 } },
          h('div', { style: { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: muted, marginBottom: 6 } }, 'Regression'),
          h('div', { style: { fontSize: 11, color: muted } }, 'Slope: ', h('span', { style: { fontFamily: 'monospace', color: col } }, sig.regression.slope.toFixed(4))),
          h('div', { style: { fontSize: 10, color: muted, marginTop: 2 } }, 'Each unit increase in X → Y changes by ', h('strong', null, sig.regression.slope.toFixed(4))),
        ),
      ),
      def.note && h('div', { style: { fontSize: 11, color: amber, marginBottom: 8, padding: '6px 10px', background: 'rgba(245,158,11,.08)', borderRadius: 6 } }, def.note),
      obviousReason && h('div', { style: { fontSize: 11, color: muted, fontStyle: 'italic', marginBottom: 8, padding: '6px 10px', background: 'rgba(107,114,128,.06)', borderRadius: 6 } }, '📚 ' + obviousReason),
      // Action buttons
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('button', { onClick: () => onVote(def), style: { padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, fontSize: 11, cursor: 'pointer' } },
          '👍 ' + (def.votes || 0)),
        canPromote && h('button', { onClick: () => onPromote(def, sig), style: { padding: '5px 12px', borderRadius: 6, border: '1px solid rgba(96,165,250,.4)', background: 'rgba(96,165,250,.1)', color: blue, fontSize: 11, fontWeight: 700, cursor: 'pointer' } },
          '▲ Promote Signal'),
        def.status === 'promoted' && h('button', { onClick: () => onPromote(def, sig, true), style: { padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, fontSize: 11, cursor: 'pointer' } },
          'Demote'),
        retireProposed && h('button', { onClick: () => onRetire(def), style: { padding: '5px 12px', borderRadius: 6, border: '1px solid rgba(239,68,68,.4)', background: 'rgba(239,68,68,.08)', color: red, fontSize: 11, cursor: 'pointer' } },
          '⚰ Send to Graveyard'),
        h('button', { onClick: () => onDelete(def), style: { padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, fontSize: 11, cursor: 'pointer', marginLeft: 'auto' } },
          '✕ Delete'),
      ),
    ),
  );
}

// ── Graveyard Tab ─────────────────────────────────────────────────────────────
function GraveyardTab({ defs, onRestore }) {
  const graveyardDefs = defs.filter(d => d.status === 'graveyard');
  if (!graveyardDefs.length)
    return h('div', { style: { textAlign: 'center', padding: '48px 24px', color: muted, fontSize: 12, border: `1px dashed ${bdr}`, borderRadius: 8 } },
      h('div', { style: { fontSize: 28, marginBottom: 10 } }, '⚰'),
      h('div', { style: { fontWeight: 700, color: 'var(--text)', marginBottom: 6 } }, 'Graveyard is empty'),
      'A signal with plenty of data (50+ points) but almost no link (strength under 0.15) for 3 checks in a row gets flagged to retire.',
    );

  return h('div', null,
    h('div', { style: { fontSize: 11, color: muted, marginBottom: 16, lineHeight: 1.6, padding: '10px 14px', background: surf2, borderRadius: 8, border: `1px solid ${bdr}` } },
      '⚰ Retired signals — statistically no meaningful relationship was found. ',
      'This is valuable knowledge: these metric pairs are likely independent in your operation. ',
      'Archived for reference and never deleted.'),
    graveyardDefs.map(def => {
      const xMeta = findMetric(def.xMetric);
      const yMeta = findMetric(def.yMetric);
      return h('div', { key: def.id, style: { padding: '12px 14px', border: '1px solid rgba(107,114,128,.2)', borderRadius: 8, marginBottom: 8, background: 'rgba(107,114,128,.04)', display: 'flex', alignItems: 'center', gap: 12 } },
        h('div', { style: { flex: 1 } },
          h('div', { style: { fontWeight: 600, fontSize: 12, color: muted, marginBottom: 3 } }, def.name),
          h('div', { style: { fontSize: 10, color: 'rgba(107,114,128,.6)' } },
            (xMeta?.label || def.xMetric) + ' → ' + (yMeta?.label || def.yMetric),
            ' · final strength ' + (Math.abs(def.latest_r || 0)).toFixed(2) + ' · ' + (def.latest_n || 0) + ' data points'),
        ),
        h('button', { onClick: () => onRestore(def), style: { padding: '4px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, fontSize: 11, cursor: 'pointer' } }, 'Restore'),
      );
    })
  );
}

// ── Promote Modal ─────────────────────────────────────────────────────────────
function PromoteModal({ def, sig, onConfirm, onCancel }) {
  const [selected, setSelected] = uSt(def.promoted_to || []);
  const toggle = key => setSelected(prev => prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]);
  const options = [
    { key: 'projections', label: '▦ Projections', desc: 'Show a signal influence callout when this X metric is in range' },
    { key: 'morning_brief', label: '🌅 Morning Brief', desc: 'Flag this relationship in the daily store summary' },
    { key: 'sage', label: '🧠 SAGE', desc: 'Let the SAGE assistant use this link when it answers questions' },
  ];
  // Owner-directed 2026-12-10: Morning Brief's Signal Watch list had drifted to 100%
  // mechanically-expected pairs (live audit found all 19 then-promoted correlations fell into
  // this bucket) -- warn here, at the point a new one gets promoted, rather than only cleaning up
  // after the fact.
  const obviousReason = classifyObviousPair(def.xMetric, def.yMetric);
  return h(ModalShell, {
    title: '▲ Promote Signal', onClose: onCancel, maxWidth: 420, closeOnBackdrop: true,
    footer: h('div', { style: { display: 'flex', gap: 10, justifyContent: 'flex-end' } },
      h('button', { onClick: onCancel, style: { padding: '7px 16px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, fontSize: 12, cursor: 'pointer' } }, 'Cancel'),
      h('button', { onClick: () => onConfirm(selected), style: { padding: '7px 16px', borderRadius: 6, border: 'none', background: blue, color: '#000', fontSize: 12, fontWeight: 700, cursor: 'pointer' } }, 'Promote'),
    ),
    bodyStyle: { padding: '10px 18px' },
  },
    h('div', { style: { fontSize: 11, color: muted, marginBottom: 16, lineHeight: 1.5 } },
      `"${def.name}" is a confirmed link (strength ${sig?.r != null ? Math.abs(sig.r).toFixed(2) : '?'} out of 1). Promoting puts it to work across Meridian.`),
    obviousReason && h('div', { style: { fontSize: 11, color: '#f59e0b', background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.25)', borderRadius: 7, padding: '8px 12px', marginBottom: 16, lineHeight: 1.5 } },
      '⚠ This pair reads as mechanically expected, not a discovery: ' + obviousReason + ' Still useful for Projections/SAGE to reason with, but likely not worth a Morning Brief slot.'),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
      options.map(opt => h('div', { key: opt.key, onClick: () => toggle(opt.key), style: {
        padding: '10px 14px', borderRadius: 8, cursor: 'pointer',
        border: `1px solid ${selected.includes(opt.key) ? blue : bdr}`,
        background: selected.includes(opt.key) ? 'rgba(96,165,250,.08)' : surf2,
      } },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('input', { type: 'checkbox', checked: selected.includes(opt.key), readOnly: true, style: { accentColor: blue } }),
          h('span', { style: { fontWeight: 600, fontSize: 12, color: selected.includes(opt.key) ? blue : 'var(--text)' } }, opt.label),
        ),
        h('div', { style: { fontSize: 10, color: muted, marginTop: 3, marginLeft: 20 } }, opt.desc),
      ))
    ),
  );
}

// ── Main Panel ────────────────────────────────────────────────────────────────
// ── Live Ops Tab ──────────────────────────────────────────────────────────────

const OEPE_AMB = 200, OEPE_RED = 240; // seconds -- fallback bands for a store with no tOepe/tR2p/tKvst
  // target, same flat numbers + relationship dt-speedofservice.js's own DT_GREEN/DT_AMB fallback uses.
const PACE_AMB = 90, PACE_RED = 80; // % of mean
const LABOR_AMB = 110, LABOR_RED = 120; // % of needed hours (staffing level -- distinct from the
  // cost-based Punch Labor % below; never conflate the two, per owner directive)
const ACC_AMB = 92, ACC_RED = 85; // % healthy (2nd Side Healthy Usage -- below = bad)

function fmtSecs(s) {
  if (s == null || isNaN(s)) return '—';
  return `${Math.round(s)}s`;
}

function fmtPct(v) {
  if (v == null || isNaN(v)) return '—';
  return v.toFixed(2) + '%';
}

function fmtRate(v) {
  if (v == null || isNaN(v)) return '—';
  return v.toFixed(2);
}

function metricDot(col) {
  return h('span', { style: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: col, flexShrink: 0 } });
}

function speedColor(s) {
  if (s == null) return muted;
  if (s > OEPE_RED) return red;
  if (s > OEPE_AMB) return amber;
  return grn;
}
function paceColor(pct) {
  if (pct == null) return muted;
  if (pct < PACE_RED) return red;
  if (pct < PACE_AMB) return amber;
  return grn;
}
function laborColor(pct) {
  if (pct == null) return muted;
  if (pct > LABOR_RED) return red;
  if (pct > LABOR_AMB) return amber;
  if (pct < 70) return red;
  if (pct < 80) return amber;
  return grn;
}
function accColor(pct) {
  if (pct == null) return muted;
  if (pct < ACC_RED) return red;
  if (pct < ACC_AMB) return amber;
  return grn;
}

// Per-store, per-second-metric green/amber bands -- the exact convention dt-speedofservice.js
// already established for this same DEFAULT_TARGETS data (its stationBands): green = this
// store's own target field, amber = green + 40s, falling back to the flat OEPE_AMB/OEPE_RED
// bands (same 40s relationship) when this store has no target for that field. Reused here, not
// re-invented, so the new R2P/KVS alerting rests on the same basis OEPE already carries.
function secBands(field, loc) {
  const t = DEFAULT_TARGETS[loc]?.[field];
  const green = t != null ? t : OEPE_AMB;
  return { green, amber: t != null ? green + 40 : OEPE_RED, hasTarget: t != null };
}
function secColor(s, bands) {
  if (s == null) return muted;
  if (s > bands.amber) return red;
  if (s > bands.green) return amber;
  return grn;
}

// Actual-vs-target coloring for the new % / rate metrics that have no seconds-style target --
// copied verbatim from analytics.js's own established deltaColor convention (used there for
// tLabor/tTpph/tFOB*/tCrewLabor etc., ~line 8106): within 0.5pp(or 0.005 raw) of target = amber,
// better = green, worse = red. Not an invented threshold -- `actual`/`target` must already be in
// the same units DEFAULT_TARGETS stores them in (fractions for the %s, raw rate for tTpph);
// callers convert before calling.
function targetColor(actual, target, lowerBetter = false) {
  if (actual == null || target == null) return muted;
  const better = lowerBetter ? actual <= target : actual >= target;
  const within = Math.abs(actual - target) <= 0.005;
  if (within) return amber;
  return better ? grn : red;
}

function storeLocKey(loc7) {
  return String(parseInt(loc7, 10));
}

export function aggregateByStore(rows) {
  const map = {};
  for (const r of rows) {
    if (!map[r.loc]) map[r.loc] = {
      loc: r.loc,
      dtUntilServe: 0, dtUntilStore: 0, dtHeldTime: 0, dtCarsHeld: 0, dtTransCnt: 0,
      fcUntilServe: 0, fcUntilClosedDrawer: 0, fcTransCnt: 0,
      mfy1UntilServe: 0, mfy1TransCnt: 0, mfy2UntilServe: 0, mfy2TransCnt: 0,
      punched: 0, needed: 0, healthy: 0, unhealthy: 0,
      prodSalesScrubbed: 0, transScrubbed: 0, actualPunchedDollars: 0,
      // LifeLenz-sourced days (QSRSoft's DAR pull schedule-paused since 2026-11-16 — see
      // lifelenzDarToDailyActivityShape in lib/supabase.js) carry no raw dt_*/fc_*/mfy*_* station
      // components to sum — only already-averaged per-hour service times (_llOepeSec/_llR2pSec/
      // _llKvsSec). Transaction-weighted here, same methodology engine/lifelenz-dar-daily.js's
      // aggregateLifelenzDarDaily() already uses for the daily metric-source.js chains, so this
      // isn't a second way to average the same data.
      llOepeW: 0, llOepeWt: 0, llR2pW: 0, llR2pWt: 0, llKvsW: 0, llKvsWt: 0,
      mdOepeW: 0, mdOepeWt: 0, mdR2pW: 0, mdR2pWt: 0, laborCostSlots: 0,
      slots: [],
    };
    const s = map[r.loc];
    s.dtUntilServe        += r.dt_untilserve        || 0;
    s.dtUntilStore        += r.dt_untilstore        || 0;
    s.dtHeldTime          += r.dt_heldtime          || 0;
    s.dtCarsHeld          += r.dt_carsheld           || 0;
    s.dtTransCnt          += r.dt_trans_cnt          || 0;
    s.fcUntilServe        += r.fc_untilserve         || 0;
    s.fcUntilClosedDrawer += r.fc_untilclosedrawer   || 0;
    s.fcTransCnt          += r.fc_trans_cnt          || 0;
    s.mfy1UntilServe      += r.mfy1_untilserve       || 0;
    s.mfy1TransCnt        += r.mfy1_trans_cnt        || 0;
    s.mfy2UntilServe      += r.mfy2_untilserve       || 0;
    s.mfy2TransCnt        += r.mfy2_trans_cnt        || 0;
    s.punched             += r.actual_punched_hours  || 0;
    s.needed              += r.total_needed_hours    || 0;
    s.healthy              += r.healthy_count        || 0;
    s.unhealthy            += r.unhealthy_count      || 0;
    s.prodSalesScrubbed    += r.prod_sales_scrubbed    || 0;
    s.transScrubbed        += r.trans_scrubbed         || 0;
    s.actualPunchedDollars += r.actual_punched_dollars || 0;
    if (r.actual_punched_dollars != null) s.laborCostSlots++;
    if (r._src === 'lifelenz') {
      const trans = r.trans_scrubbed || 0;
      if (r._llOepeSec != null && trans > 0) { s.llOepeW += r._llOepeSec * trans; s.llOepeWt += trans; }
      if (r._llR2pSec  != null && trans > 0) { s.llR2pW  += r._llR2pSec  * trans; s.llR2pWt  += trans; }
      if (r._llKvsSec  != null && trans > 0) { s.llKvsW  += r._llKvsSec  * trans; s.llKvsWt  += trans; }
    }
    // Manual DAR upload (dar_rows, _src 'manual'): per-hour OEPE (W/O Parked) and R2P seconds,
    // same guest-weighting as the LifeLenz branch. Before 2026-12-17 these were never read, so a
    // day covered only by the owner's manual upload showed OEPE/R2P as blank. The upload has no
    // KVS or labor columns, so those stay blank for such a day (not zero).
    if (r._src === 'manual') {
      const trans = r.trans_scrubbed || 0;
      const oe = r._mdOepeWoPkSec ?? r._mdOepeSec;
      if (oe != null && oe > 0 && trans > 0) { s.mdOepeW += oe * trans; s.mdOepeWt += trans; }
      if (r._mdR2pSec != null && r._mdR2pSec > 0 && trans > 0) { s.mdR2pW += r._mdR2pSec * trans; s.mdR2pWt += trans; }
    }
    s.slots.push(r);
  }
  return Object.values(map).map(s => {
    const key = storeLocKey(s.loc);
    // Sales pace: only use completed slots (product_sales > 0) so future/empty hours don't skew denominator
    const done = s.slots.filter(r => (r.product_sales || 0) > 0);
    const sales     = done.reduce((a, r) => a + (r.product_sales || 0), 0);
    const meanSales = done.reduce((a, r) => a + (r.mean_sales    || 0), 0);
    // Batch 4 / Wren, 2026-12-13 -- true when every slot for this store today came from
    // withDarAutoFallback's tier 2/3 (LifeLenz DAR / manual dar_rows), i.e. QSRSoft's real DAR
    // pull contributed nothing (schedule-paused for compliance). Self-contained off the rows'
    // own `_src` tag (set only by the fallback converters, see lib/supabase.js) rather than a
    // new `ds`/stream-freshness prop threaded through live-ops.js -- LiveOpsTab never receives
    // `ds` today. Used below to tell "blank because paused" apart from "blank, no idea why" for
    // salesPct (no mean_sales baseline exists on the fallback shapes) and for the district-level
    // Pace vs Plan cards (no proj_sales_dollars/proj_total_transactions on them either).
    const allFallback = s.slots.length > 0 && s.slots.every(r => r._src === 'lifelenz' || r._src === 'manual');
    const mfyServe = s.mfy1UntilServe + s.mfy2UntilServe;
    const mfyCnt   = s.mfy1TransCnt   + s.mfy2TransCnt;
    return {
      ...s,
      key,
      storeName: STORE_NAMES?.[key] || `Store ${key}`,
      // Product sales, today so far (sum of completed hours only -- same `done` filter
      // salesPct already uses, so this total never includes a future/empty hour's $0).
      // Real on both the QSRSoft-DAR and LifeLenz-fallback paths (product_sales/prod_sales_scrubbed
      // map 1:1 from LifeLenz's own netSales, per lifelenzDarToDailyActivityShape) -- unlike
      // salesPct, this needs no mean_sales baseline, so it stays populated even when QSRSoft's
      // own DAR pull is paused and every row is LifeLenz-sourced.
      salesTotal: sales,
      salesPct:  meanSales > 0 ? (sales / meanSales * 100)       : null,
      allFallback,
      // OEPE W/O Parked -- sum the four raw components first, divide once via the shared,
      // reconciled oepeSeconds() (r=0.9958 against a real QSRSoft report). This REPLACES the old
      // dt_untilserve/dt_trans_cnt/1000 "DT TTL" formula, which never subtracted dt_untilstore or
      // dt_heldtime and so was reporting a different, longer metric under the "DT Speed" label.
      // Falls back to the LifeLenz transaction-weighted average (above) only when there are
      // literally zero raw QSRSoft components to sum for this store's slots -- a day/store mix
      // of real QSRSoft hours and LifeLenz-fallback hours still prefers the real components.
      oepeSec: s.dtTransCnt > 0
        ? oepeSeconds({ dt_untilserve: s.dtUntilServe, dt_untilstore: s.dtUntilStore, dt_heldtime: s.dtHeldTime, dt_trans_cnt: s.dtTransCnt })
        : (s.llOepeWt > 0 ? s.llOepeW / s.llOepeWt : (s.mdOepeWt > 0 ? s.mdOepeW / s.mdOepeWt : null)),
      // R2P (Receipt-to-Present, Front Counter) -- QSRSoft's own formula
      // (memory/project-qsrsoft-dar-columns.md): (fc_untilserve − fc_untilclosedrawer) ÷ fc_trans_cnt.
      r2pSec: s.fcTransCnt > 0
        ? ((s.fcUntilServe - s.fcUntilClosedDrawer) / s.fcTransCnt / 1000)
        : (s.llR2pWt > 0 ? s.llR2pW / s.llR2pWt : (s.mdR2pWt > 0 ? s.mdR2pW / s.mdR2pWt : null)),
      // KVS Time Per GC (Kitchen/MFY) -- both prep-table sides summed, divided once; mirrors
      // dt-speedofservice.js's own (already-correct) Kitchen station.
      kvsSec: mfyCnt > 0 ? (mfyServe / mfyCnt / 1000) : (s.llKvsWt > 0 ? s.llKvsW / s.llKvsWt : null),
      // DT Pull Forward % ("DT Parked %") -- cars held/parked as a % of DT transactions.
      parkPct: s.dtTransCnt > 0 ? (s.dtCarsHeld / s.dtTransCnt * 100) : null,
      // Punch Labor % -- cost-based ($ labor ÷ product sales). Deliberately a SEPARATE field from
      // laborPct below (staffing-level: punched hrs ÷ needed hrs) -- owner directive: never
      // conflate the two.
      // Blank, not 0.00%, when no slot carries labor dollars at all (a manual-DAR-only day).
      laborCostPct: (s.prodSalesScrubbed > 0 && s.laborCostSlots > 0) ? (s.actualPunchedDollars / s.prodSalesScrubbed * 100) : null,
      // TPPH -- transactions (scrubbed) per punched hour.
      tpph: s.punched > 0 ? (s.transScrubbed / s.punched) : null,
      laborPct:  s.needed > 0  ? (s.punched / s.needed * 100)    : null,
      // 2nd Side Healthy Usage % (KVS) -- same healthy/(healthy+unhealthy) formula as before;
      // this is NOT order accuracy (daily-review.js's kvsHealthy is the same concept under its
      // real name -- see memory/finding-signals-liveops-mislabels-2026-11-13.md).
      accRate:   (s.healthy + s.unhealthy) > 0
                   ? (s.healthy / (s.healthy + s.unhealthy) * 100)
                   : null,
    };
  }).sort((a, b) => a.storeName.localeCompare(b.storeName));
}

export function alertCount(store) {
  let n = 0;
  if (store.salesPct != null && store.salesPct < PACE_AMB) n++;
  if (store.oepeSec  != null && store.oepeSec  > OEPE_AMB)  n++;
  if (store.laborPct != null && store.laborPct > LABOR_AMB) n++;
  if (store.accRate  != null && store.accRate  < ACC_AMB)   n++;
  // R2P/KVS -- alert when past this store's own target band (or the flat fallback), same
  // "not green" definition as OEPE above, same per-store-target basis dt-speedofservice.js uses.
  const r2pBands = secBands('tR2p', store.key);
  if (store.r2pSec != null && store.r2pSec > r2pBands.green) n++;
  const kvsBands = secBands('tKvst', store.key);
  if (store.kvsSec != null && store.kvsSec > kvsBands.green) n++;
  // Park% / Labor cost% / TPPH -- alert only when "worse than target" per targetColor's own
  // established tolerance (analytics.js's deltaColor convention), never on a value with no target.
  const tgt = DEFAULT_TARGETS[store.key];
  if (store.parkPct != null && tgt?.tPark != null && targetColor(store.parkPct / 100, tgt.tPark, true) === red) n++;
  if (store.laborCostPct != null && tgt?.tLabor != null && targetColor(store.laborCostPct / 100, tgt.tLabor, true) === red) n++;
  if (store.tpph != null && tgt?.tTpph != null && targetColor(store.tpph, tgt.tTpph, false) === red) n++;
  return n;
}

// ⚠️ BUG FIXED 2026-11-15 (owner report, live, screenshot of Elgin's hourly table showing R2P/
// KVS/DT Parked%/Labor%/TPPH blank for "lots" of rows): measured live against Elgin's real
// qsr_daily_activity rows for today -- every business hour (6am-4pm) had real, populated station
// data; hour_slot 17 ("4pm" block) onward was the full row zero-filled (CLAUDE.md: the DAR table
// always carries the full 24-hour_slot shape, with hours that haven't happened yet simply
// zero-filled, not absent). Rendering those not-yet-elapsed hours as table rows made roughly half
// a business day's worth of cells read "—" across 6+ columns at once, which looks exactly like
// "lots of data missing" even though nothing is actually wrong -- the day just hasn't happened
// yet. Not a pull/parsing bug; a display bug. Fixed by not rendering a row for an hour that
// hasn't started yet, for TODAY specifically (any other selected date is already fully elapsed,
// same reasoning as the Baseline Anomalies current-hour fix above -- intentionally NOT sharing
// that fix's own inline computation again here since this needs the viewed `date`, not `rows`).
function _currentHourSlot(now = new Date()) {
  const h = now.getHours();
  return h < 4 ? h + 1 + 24 : h + 1;
}
function HourlyDetail({ slots, storeKey, date, userRole, isDeveloper }) {
  const isToday = date === businessDate();
  const inProgressSlot = _currentHourSlot();
  const sorted = [...slots]
    .filter(r => !isToday || parseInt(r.hour_slot, 10) < inProgressSlot) // drop hours that haven't happened yet today
    .sort((a, b) => a.hour_slot.localeCompare(b.hour_slot));
  const r2pBands = secBands('tR2p', storeKey);
  const kvsBands = secBands('tKvst', storeKey);
  const tgt = DEFAULT_TARGETS[storeKey];
  const cellStyle = { padding: '5px 10px', fontSize: 11, textAlign: 'right' };
  const hdr = { ...cellStyle, fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: muted, textAlign: 'right' };
  const lbl = { ...cellStyle, textAlign: 'left', color: muted };
  const truncated = isToday && slots.length > sorted.length;
  const hasLifelenz = sorted.some(r => r._src === 'lifelenz');
  return h('div', { style: { padding: '10px 14px 14px', borderTop: `1px solid ${bdr}` } },
    truncated && h('div', { style: { fontSize: 10.5, color: muted, marginBottom: 6 } },
      'Only hours that have happened so far today are shown — later hours aren\'t data gaps, they just haven\'t occurred yet.'),
    // End-user-facing gate (owner report, live, 2026-12-13): this sentence is internal
    // data-pipeline commentary (which backend system is sourcing this column right now, and
    // why) -- meaningless and alarming to a GM/AS/OM/DO/VP reading their store's numbers.
    // "Admin/developer" per the owner's own words; matches the established
    // userRole==='admin'||userRole==='owner' convention (management.js's "🗄 Data"/"🔄 Data
    // Pulls" gate) OR'd with the independent profiles.is_developer flag -- see
    // canSeePipelineDetail (engine/permissions.js). The underlying "—" cells are unaffected;
    // only this explanatory sentence is hidden for everyone else.
    hasLifelenz && canSeePipelineDetail(userRole, isDeveloper) && h('div', { style: { fontSize: 10.5, color: muted, marginBottom: 6 } },
      'QSRSoft\'s own DAR pull has been paused since 2026-11-16 — these hours are sourced from LifeLenz DAR instead. ' +
      'Product Sales, OEPE, R2P, KVS, Labor %, and TPPH are real; vs Mean, DT Parked%, Punch/Need, Gap vs Need/Sched, and 2nd Side Usage aren\'t tracked by LifeLenz and show as "—".'),
    h('div', { style: { overflowX: 'auto' } },
    h('table', { style: { width: '100%', minWidth: 980, borderCollapse: 'collapse', fontSize: 11 } },
      h('thead', null,
        h('tr', null,
          h('th', { style: { ...hdr, textAlign: 'left' } }, 'Hour'),
          h('th', { style: hdr }, 'Product Sales'),
          h('th', { style: hdr }, 'vs Mean'),
          h('th', { style: hdr, title: 'Order-End → Present, excluding parked wait (sum of raw components, divided once)' }, 'OEPE'),
          h('th', { style: hdr, title: 'Front Counter Receipt-to-Present' }, 'R2P'),
          h('th', { style: hdr, title: 'Kitchen (MFY) time per guest check, both prep-table sides' }, 'KVS'),
          h('th', { style: hdr, title: 'Cars held/parked ÷ DT transactions' }, 'DT Parked%'),
          h('th', { style: hdr, title: 'Actual punched hours ÷ needed hours (staffing level, not cost)' }, 'Punch/Need'),
          h('th', { style: hdr, title: 'Punched − needed hours (− short / + over)' }, 'Gap vs Need'),
          h('th', { style: hdr, title: 'Punched − scheduled hours (− short vs plan / + over plan)' }, 'Gap vs Sched'),
          h('th', { style: hdr, title: 'Punched $ labor ÷ product sales (cost-based)' }, 'Labor %'),
          h('th', { style: hdr, title: 'Transactions (scrubbed) ÷ punched hour' }, 'TPPH'),
          h('th', { style: hdr, title: '2nd Side Healthy Usage (both prep-table sides open & balanced) -- NOT order accuracy' }, '2nd Side Usage'),
        )
      ),
      h('tbody', null,
        sorted.map(r => {
          const isLL = r._src === 'lifelenz';
          const isMd = r._src === 'manual';
          const pace = r.mean_sales > 0 ? (r.product_sales / r.mean_sales * 100) : null;
          // LifeLenz DAR gives OEPE/R2P/KVS as already-finished per-hour averages, not the raw
          // station components (dt_untilserve/fc_trans_cnt/mfy*_untilserve) QSRSoft rows carry --
          // use them directly rather than fabricating components that would just reproduce the
          // same number (lib/supabase.js's lifelenzDarToDailyActivityShape).
          const oepe = isLL ? (r._llOepeSec ?? null) : isMd ? ((r._mdOepeWoPkSec ?? r._mdOepeSec) || null) : oepeSeconds(r);
          const r2p  = isLL ? (r._llR2pSec ?? null) : isMd ? (r._mdR2pSec || null) : (r.fc_trans_cnt > 0 ? ((r.fc_untilserve - r.fc_untilclosedrawer) / r.fc_trans_cnt / 1000) : null);
          const mfyServe = (r.mfy1_untilserve || 0) + (r.mfy2_untilserve || 0);
          const mfyCnt   = (r.mfy1_trans_cnt   || 0) + (r.mfy2_trans_cnt   || 0);
          const kvs  = isLL ? (r._llKvsSec ?? null) : (mfyCnt > 0 ? (mfyServe / mfyCnt / 1000) : null);
          const park = r.dt_trans_cnt > 0 ? (r.dt_carsheld / r.dt_trans_cnt * 100) : null;
          const lab  = r.total_needed_hours > 0 ? (r.actual_punched_hours / r.total_needed_hours * 100) : null;
          const laborCost = (r.prod_sales_scrubbed > 0 && r.actual_punched_dollars != null) ? (r.actual_punched_dollars / r.prod_sales_scrubbed * 100) : null;
          const tpphH = r.actual_punched_hours > 0 ? (r.trans_scrubbed / r.actual_punched_hours) : null;
          const acc  = (r.healthy_count + r.unhealthy_count) > 0
                         ? (r.healthy_count / (r.healthy_count + r.unhealthy_count) * 100) : null;
          // Intraday labor gaps for this block, in hours. Negative = short
          // (understaffed), positive = over. Gap vs Need = punched − what the
          // system says the volume needed; Gap vs Sched = punched − what the GM
          // planned. Colored so a short rush hour (red) stands apart from slack
          // overstaffing (amber).
          const hasLabor = (r.total_needed_hours > 0 || r.actual_punched_hours > 0 || r.total_scheduled_hours > 0);
          const gap      = hasLabor && r.actual_punched_hours != null && r.total_needed_hours != null
                             ? (r.actual_punched_hours - r.total_needed_hours) : null;
          const gapSched = hasLabor && r.actual_punched_hours != null && r.total_scheduled_hours != null
                             ? (r.actual_punched_hours - r.total_scheduled_hours) : null;
          const gapClr   = g => g == null ? muted : g <= -1 ? red : g < -0.25 ? amber : g > 1.5 ? amber : grn;
          const gapColor = gapClr(gap);
          // hour_slot "06:00" = ends at 6am → show as "5am". Can run past 24 for a store still
          // open after midnight (confirmed live 2026-08-09) — fmt(end) must be modulo 24 or a
          // late-night slot mislabels as an afternoon hour (e.g. slot 25 shown as "1pm" not "1am").
          const end = parseInt(r.hour_slot, 10);
          const start = (end - 1 + 24) % 24;
          const fmt = h => h === 0 ? '12am' : h <= 11 ? `${h}am` : h === 12 ? '12pm' : `${h-12}pm`;
          return h('tr', { key: r.hour_slot, style: { borderTop: `1px solid var(--bdr)` } },
            h('td', { style: lbl }, `${fmt(start)}–${fmt(end % 24)}`),
            h('td', { style: cellStyle }, r.product_sales != null ? `$${r.product_sales.toLocaleString('en-US', {maximumFractionDigits:0})}` : '—'),
            h('td', { style: { ...cellStyle, color: paceColor(pace), fontWeight: 700 } }, pace != null ? `${pace > 100 ? '+' : ''}${(pace-100).toFixed(2)}%` : '—'),
            h('td', { style: { ...cellStyle, color: speedColor(oepe), fontWeight: oepe != null && oepe > OEPE_AMB ? 700 : 400 } }, oepe != null ? fmtSecs(oepe) : '—'),
            h('td', { style: { ...cellStyle, color: secColor(r2p, r2pBands) } }, r2p != null ? fmtSecs(r2p) : '—'),
            h('td', { style: { ...cellStyle, color: secColor(kvs, kvsBands) } }, kvs != null ? fmtSecs(kvs) : '—'),
            h('td', { style: { ...cellStyle, color: tgt?.tPark != null ? targetColor(park / 100, tgt.tPark, true) : muted } }, park != null ? fmtPct(park) : '—'),
            h('td', { style: { ...cellStyle, color: laborColor(lab), fontWeight: lab != null && lab > LABOR_AMB ? 700 : 400 } }, lab != null ? fmtPct(lab) : '—'),
            h('td', { style: { ...cellStyle, color: gapColor, fontWeight: gap != null && gap <= -1 ? 700 : 400 } }, gap != null ? `${gap > 0 ? '+' : ''}${gap.toFixed(1)}` : '—'),
            h('td', { style: { ...cellStyle, color: gapClr(gapSched), fontWeight: gapSched != null && gapSched <= -1 ? 700 : 400 } }, gapSched != null ? `${gapSched > 0 ? '+' : ''}${gapSched.toFixed(1)}` : '—'),
            h('td', { style: { ...cellStyle, color: tgt?.tLabor != null ? targetColor(laborCost / 100, tgt.tLabor, true) : muted } }, laborCost != null ? fmtPct(laborCost) : '—'),
            h('td', { style: { ...cellStyle, color: tgt?.tTpph != null ? targetColor(tpphH, tgt.tTpph, false) : muted } }, tpphH != null ? fmtRate(tpphH) : '—'),
            h('td', { style: { ...cellStyle, color: accColor(acc) } }, acc != null ? fmtPct(acc) : '—'),
          );
        })
      )
    )
    )
  );
}

// One labeled metric chip in StoreRow's summary strip -- a tiny uppercase label above a
// monospace value, with the established-color dot alongside it when a color is known. Replaces
// the old fixed 4-column grid (dispatch 2026-11-13): 9 metrics don't fit a fixed-width grid
// readably, so the strip scrolls horizontally on narrow screens instead (panel-contract mobile
// convention) while the store name + toggle stay pinned.
function MetricCell({ label, value, color, bold, title }) {
  return h('div', { title, style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', minWidth: 68, flexShrink: 0 } },
    h('span', { style: { fontSize: 9, color: muted, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: 2, whiteSpace: 'nowrap' } }, label),
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 4 } },
      metricDot(color),
      h('span', { style: { fontFamily: 'monospace', fontSize: 12, color, fontWeight: bold ? 700 : 400 } }, value),
    ),
  );
}

function StoreRow({ store, expanded, onToggle, date, userRole, isDeveloper }) {
  const alerts = alertCount(store);
  const isExp = expanded === store.loc;
  const r2pBands = secBands('tR2p', store.key);
  const kvsBands = secBands('tKvst', store.key);
  const tgt = DEFAULT_TARGETS[store.key];
  return h('div', { style: { border: `1px solid ${alerts >= 2 ? 'rgba(239,68,68,.25)' : alerts === 1 ? 'rgba(245,158,11,.2)' : bdr}`, borderRadius: 8, marginBottom: 6, overflow: 'hidden', background: alerts >= 2 ? 'rgba(239,68,68,.02)' : surf2 } },
    h('div', {
      onClick: onToggle,
      style: { cursor: 'pointer', padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 10, userSelect: 'none' },
    },
      // Store name + alert badge -- pinned, never scrolls with the metrics strip
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flex: '0 0 auto', minWidth: 150 } },
        alerts > 0 && h('span', { style: { fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: '99px', background: alerts >= 2 ? 'rgba(239,68,68,.15)' : 'rgba(245,158,11,.12)', color: alerts >= 2 ? red : amber, flexShrink: 0 } }, `${alerts} alert${alerts > 1 ? 's' : ''}`),
        h('span', { style: { fontWeight: 600, fontSize: 13 } }, store.storeName),
      ),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 16, overflowX: 'auto', flex: '1 1 auto', paddingBottom: 2 } },
        h(MetricCell, { label: 'Product Sales', value: store.salesTotal != null ? `$${Math.round(store.salesTotal).toLocaleString('en-US')}` : '—',
          color: muted, title: 'Today so far -- sum of completed hours, real on both QSRSoft-DAR and LifeLenz-fallback paths' }),
        // Batch 4 / Wren, 2026-12-13 -- "paused" (not a bare "—") when salesPct is blank
        // specifically because this store's hours are all LifeLenz/manual-fallback (no
        // mean_sales baseline exists on those shapes, see `allFallback` above) -- a bare dash
        // read as "no pace data" with no hint it's a known, store-wide QSRSoft-compliance gap
        // rather than a per-store data problem.
        h(MetricCell, {
          label: 'Sales Pace',
          value: store.salesPct != null ? `${store.salesPct.toFixed(2)}%` : (store.allFallback ? 'paused' : '—'),
          color: store.salesPct != null ? paceColor(store.salesPct) : (store.allFallback ? muted : muted),
          bold: store.salesPct != null && store.salesPct < PACE_AMB,
          title: store.salesPct != null ? undefined
            : (store.allFallback ? 'QSRSoft DAR pull schedule-paused (compliance) -- no trailing-average baseline on the LifeLenz-fallback data to pace against' : undefined),
        }),
        h(MetricCell, { label: 'OEPE', value: store.oepeSec != null ? fmtSecs(store.oepeSec) : '—',
          color: speedColor(store.oepeSec), bold: store.oepeSec != null && store.oepeSec > OEPE_AMB,
          title: 'Order-End → Present, excluding parked wait' }),
        h(MetricCell, { label: 'R2P', value: store.r2pSec != null ? fmtSecs(store.r2pSec) : '—',
          color: secColor(store.r2pSec, r2pBands), title: 'Front Counter Receipt-to-Present' }),
        h(MetricCell, { label: 'KVS', value: store.kvsSec != null ? fmtSecs(store.kvsSec) : '—',
          color: secColor(store.kvsSec, kvsBands), title: 'Kitchen (MFY) time per guest check' }),
        h(MetricCell, { label: 'DT Parked%', value: store.parkPct != null ? fmtPct(store.parkPct) : '—',
          color: tgt?.tPark != null ? targetColor(store.parkPct / 100, tgt.tPark, true) : muted }),
        h(MetricCell, { label: 'Labor vs Need', value: store.laborPct != null ? fmtPct(store.laborPct) : '—',
          color: laborColor(store.laborPct), bold: store.laborPct != null && store.laborPct > LABOR_AMB,
          title: 'Punched hours ÷ needed hours -- staffing level, not cost' }),
        h(MetricCell, { label: 'Labor %', value: store.laborCostPct != null ? fmtPct(store.laborCostPct) : '—',
          color: tgt?.tLabor != null ? targetColor(store.laborCostPct / 100, tgt.tLabor, true) : muted,
          title: 'Punched $ labor ÷ product sales -- cost-based, distinct from Labor vs Need' }),
        h(MetricCell, { label: 'TPPH', value: store.tpph != null ? fmtRate(store.tpph) : '—',
          color: tgt?.tTpph != null ? targetColor(store.tpph, tgt.tTpph, false) : muted }),
        h(MetricCell, { label: '2nd Side Usage', value: store.accRate != null ? fmtPct(store.accRate) : '—',
          color: accColor(store.accRate), title: '2nd Side Healthy Usage -- NOT order accuracy' }),
      ),
      h('span', { style: { fontSize: 12, color: muted, transition: 'transform .2s', transform: isExp ? 'rotate(180deg)' : 'none', flexShrink: 0 } }, '▾'),
    ),
    isExp && h(HourlyDetail, { slots: store.slots, storeKey: store.key, date, userRole, isDeveloper }),
  );
}

export function LiveOpsTab({ darRows: sharedDarRows, refreshDar, onExportReady, userRole, isDeveloper }) {
  // The 4am business day, not the calendar day: it is what App's shared refreshDar loads, so the two match
  // between midnight and 4am too (2026-12-17).
  const todayStr = businessDate();
  const [date, setDate] = uSt(todayStr);
  const [ownRows, setOwnRows] = uSt([]);
  const [loading, setLoading] = uSt(false);
  const [error, setError] = uSt(null);
  const [expanded, setExpanded] = uSt(null);
  const [syncing, setSyncing] = uSt(false);
  const [syncMsg, setSyncMsg] = uSt(null); // {type:'ok'|'err', text}
  // Owner report 2026-12-02: the date picker DID correctly update to show it had fallen back
  // to yesterday when today had no data yet, but nothing explained why -- at 8am, an empty
  // "today" (normal; the day is barely started) and a genuinely stale pull looked identical,
  // and a glance at "Live Ops" with no reason to check the date value read as live current
  // data. fellBackFrom holds the date that was actually requested when a fallback fires, null
  // otherwise, so a banner can say so explicitly instead of only moving the date silently.
  const [fellBackFrom, setFellBackFrom] = uSt(null);
  // fetchRows' own setDate(yStr) in the fallback branch re-triggers the `[date, sharedDarRows]`
  // effect below for the fallback date -- that re-entry would otherwise land in the success
  // branch (data IS there, that's the whole point of the fallback) and immediately clear
  // fellBackFrom right after it was set, in the same render pass. This ref marks the fallback
  // date so that specific re-entry is a no-op (the data's already in state from the fallback
  // call itself) instead of re-fetching and wiping the banner.
  const skipNextFetchForRef = React.useRef(null);
  // Auto-refresh after a manual "↻ Sync Now" (owner report 2026-11-22: had to hard-refresh the
  // page to see synced data — the dispatch below returns almost immediately but the real rows
  // don't land in lifelenz_dar until the GitHub Actions pull finishes, ~10 min later, and
  // nothing was watching for that). Same freshness-poll shape DataManagerPanel's own "↻ Sync"
  // auto-refresh (owner request 2026-11-09) already uses for its 4 streams — polls
  // lifelenz_dar's own `updated_at` until it moves past a pre-dispatch baseline, then reloads.
  const pollTimerRef = React.useRef(null);
  const pollAttemptsRef = React.useRef(0);
  const stopDarPoll = () => { if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; } };
  uE(() => stopDarPoll, []); // never let the interval outlive this tab

  // Use shared rows when viewing today; fetch own for historical dates
  const sharedMatch = date === todayStr && sharedDarRows && sharedDarRows.length > 0;
  const rows = sharedMatch ? sharedDarRows : ownRows;

  const fetchRows = async (d) => {
    if (d === skipNextFetchForRef.current) { skipNextFetchForRef.current = null; return; }
    if (d === todayStr && sharedDarRows?.length) {
      // Today's data is already in shared state; just surface it
      if (!sharedDarRows.length) {
        const yStr = shiftIsoDay(todayStr, -1);
        setDate(yStr);
      }
      return;
    }
    setLoading(true); setError(null);
    const data = await loadDailyActivity({ date: d });
    if (!data.length && d === todayStr) {
      const yStr = shiftIsoDay(todayStr, -1);
      const fallback = await loadDailyActivity({ date: yStr });
      if (fallback.length) { setFellBackFrom(d); skipNextFetchForRef.current = yStr; setDate(yStr); setOwnRows(fallback); }
      else { setFellBackFrom(null); setOwnRows([]); }
    } else {
      setFellBackFrom(null);
      setOwnRows(data);
    }
    setLoading(false);
  };

  const handleSync = async () => {
    setSyncing(true); setSyncMsg(null);
    stopDarPoll(); // a second click restarts the watch, never doubles it up
    // Pre-dispatch baseline — same `needsBaseline` care DataManagerPanel's own poll takes: if
    // this read itself fails (network blip), null doesn't necessarily mean "no data yet", so
    // the first successful poll read below becomes the trusted baseline instead of a false
    // "newer than nothing" detection on data that was already there before the sync started.
    let baseline = null, needsBaseline = false;
    try { baseline = await loadLifelenzDarFreshness(); if (baseline == null) needsBaseline = true; }
    catch { needsBaseline = true; }
    const result = await triggerDarSync({ daysRecent: 1 });
    setSyncing(false);
    if (result?.error) {
      setSyncMsg({ type: 'err', text: result.error });
      return;
    }
    setSyncMsg({ type: 'ok', text: 'Sync started — watching for fresh data (usually lands within ~10 min)…' });
    // Re-query Supabase now so any recently-written rows appear immediately
    if (refreshDar) refreshDar(todayStr, { force: true });
    let attempts = 0;
    pollTimerRef.current = setInterval(async () => {
      attempts++;
      pollAttemptsRef.current = attempts;
      let fresh = null;
      try { fresh = await loadLifelenzDarFreshness(); } catch (e) { console.warn('[Signals] LifeLenz DAR freshness poll failed:', e); }
      if (needsBaseline) {
        if (fresh !== null) { baseline = fresh; needsBaseline = false; }
      } else {
        const isNewer = !!fresh && (!baseline || new Date(fresh).getTime() > new Date(baseline).getTime());
        if (isNewer) {
          stopDarPoll();
          if (refreshDar) refreshDar(todayStr, { force: true });
          setSyncMsg({ type: 'ok', text: '✓ Fresh DAR data loaded — no refresh needed.' });
          return;
        }
      }
      if (attempts >= 20) { // 20 * 45s = 15 min, same band DataManagerPanel's own poll uses
        stopDarPoll();
        setSyncMsg({ type: 'err', text: 'Still waiting on the sync after 15 min — click Reload or refresh the page.' });
      }
    }, 45000);
  };

  uE(() => { fetchRows(date); }, [date, sharedDarRows]);

  const stores = uM(() => aggregateByStore(rows), [rows]);
  const alertStores = stores.filter(s => alertCount(s) > 0);
  const critStores  = stores.filter(s => alertCount(s) >= 2);

  // Baseline anomalies — completed hours running far off their QSRSoft mean
  // (historical hour-of-day baseline). Surfaces the biggest deviations so an
  // unusually hot rush or a dead hour pops on its own instead of hiding inside
  // a store's daily average. $ mean floor filters tiny-hour noise.
  //
  // ⚠️ BUG FIXED 2026-11-15 (owner report, live, screenshot showed every store flagging the
  // SAME "2p-3p" slot at once): despite the comment above, nothing here actually checked
  // whether an hour was complete. The CURRENT, still-filling hour already has partial sales
  // (so it clears the `sales <= 0` filter) but is being compared against a FULL-hour historical
  // mean -- not apples to apples, and it will ALWAYS read as a huge miss (or, on a fast-ringing
  // hour, a huge beat) purely because it isn't over yet, for every store at once. Fixed by
  // excluding the in-progress hour_slot when `date` is TODAY's business date (4am-4am, per
  // businessDate() -- CLAUDE.md: never re-derive the cutover inline); any other selected date
  // is already fully elapsed, so nothing is excluded there. `hour_slot`'s own convention
  // (CLAUDE.md: raw slot = wallClockHour+1, or +1+24 for wall-clock hours 0-3, e.g. "06:00" =
  // the 5am-6am block) is mirrored exactly to compute the slot we're currently inside.
  const anomalies = uM(() => {
    const HOT = 130, COLD = 70, MIN_MEAN = 300;
    const isToday = date === businessDate();
    const inProgressSlot = _currentHourSlot();
    const out = [];
    for (const r of rows) {
      const ms = r.mean_sales || 0;
      const sales = r.product_sales || 0;
      if (ms < MIN_MEAN || sales <= 0) continue;
      if (isToday && parseInt(r.hour_slot, 10) >= inProgressSlot) continue; // still filling -- not a completed hour yet
      const pace = sales / ms * 100;
      if (pace >= HOT || pace <= COLD)
        out.push({ loc: r.loc, key: storeLocKey(r.loc), slot: r.hour_slot, pace });
    }
    out.sort((a, b) => Math.abs(b.pace - 100) - Math.abs(a.pace - 100));
    return out.slice(0, 6);
  }, [rows, date]);
  // hour_slot can run past 24 for a store still open after midnight (confirmed live 2026-08-09 —
  // see src/engine/projection-accuracy.js) — f(end) must be modulo 24 or a late-night slot
  // mislabels as an afternoon hour (e.g. slot 25 rendered "1pm" instead of "1am").
  const slotLabel = (slot) => {
    const end = parseInt(slot, 10); const start = (end - 1 + 24) % 24;
    const f = hh => hh === 0 ? '12a' : hh <= 11 ? `${hh}a` : hh === 12 ? '12p' : `${hh - 12}p`;
    return `${f(start)}–${f(end % 24)}`;
  };

  // Tracking to plan — district actual vs QSRSoft projected sales (proj_sales_dollars).
  // Pace = actual for completed hours ÷ projection for those same hours. Projected
  // EOD landing = actual so far + projection for the hours not yet run. On a past
  // date every hour is complete, so it reads as "how the day landed vs plan".
  // Computed by engine/tracking-to-plan.js's intradayPace — the home screen's Tracking to
  // Plan widget calls the SAME function, so the two can never disagree (CLAUDE.md: "diff
  // the two computations" rule, applied before the duplicate ever got written, not after).
  const planPace = uM(() => intradayPace(rows), [rows]);
  const money = n => f$(n);
  const num = n => Math.round(n).toLocaleString('en-US');
  // Batch 4 / Wren, 2026-12-13 (owner: DAR-pause ripple audit, finding #3 -- "Signals LiveOps
  // 'Pace vs Plan' card has silently vanished since Nov 17"). intradayPace() correctly returns
  // null once every row is LifeLenz/manual-fallback (neither fallback shape carries QSRSoft's
  // own proj_sales_dollars/proj_total_transactions -- no fabricated plan number is substituted,
  // deliberately, per that finding's own recommendation not to guess a replacement baseline).
  // But `!loading && rows.length > 0 && planPace && ...` below used to render NOTHING at all in
  // that case -- no error, no placeholder, indistinguishable from "nothing to show today." This
  // flag lets the render show an explicit reason instead of silence, same "hide/explain, never
  // show blank with no context" instruction as the Product Mix/Promo ROI fixes in this same
  // batch. Self-contained off the rows' own `_src` tag -- see the matching `allFallback` note
  // on the per-store aggregation above for why this doesn't need a `ds`/stream-freshness prop.
  const planUnavailableReason = (!planPace && rows.length > 0 && rows.every(r => r._src === 'lifelenz' || r._src === 'manual'))
    ? "QSRSoft's own hourly sales/guest-count PLAN isn't carried by the LifeLenz/manual fallback feeding today's data (DAR pull schedule-paused for QSRSoft Operator Security Notice compliance) -- actual sales above are real, there is just no plan baseline to pace them against right now."
    : null;

  const colHdr = { fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: muted, textAlign: 'right' };

  // Dispatch #143 -- reports this tab's current data up to the parent for print/export (Signals:
  // "LiveOps -- whichever tab is active"). stores/planPace/anomalies are already uM-memoized
  // above (stable references between renders unless their own deps change) and `date` is plain
  // state, so this combined memo only recomputes when one of them actually changes.
  const exportData = uM(() => ({ stores, planPace, anomalies, date }), [stores, planPace, anomalies, date]);
  uE(() => { onExportReady?.(exportData); }, [exportData, onExportReady]);

  return h('div', null,
    // Toolbar
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: syncMsg ? 8 : 16, flexWrap: 'wrap' } },
      h(DayStepper, { value: date, max: todayStr,
        onChange: (d) => { skipNextFetchForRef.current = null; setDate(d); setSyncMsg(null); setFellBackFrom(null); } }),
      h('button', {
        onClick: handleSync, disabled: syncing || loading,
        style: { padding: '5px 12px', borderRadius: 6, border: `1px solid ${syncing ? bdr : 'rgba(245,158,11,.4)'}`, background: syncing ? 'transparent' : 'rgba(245,158,11,.08)', color: syncing ? muted : amber, fontSize: 12, fontWeight: 600, cursor: syncing ? 'default' : 'pointer' },
      }, syncing ? '⟳ Syncing…' : '⟳ Sync Now'),
      !loading && rows.length > 0 && h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginLeft: 4 } },
        critStores.length > 0 && h('div', { style: { padding: '4px 10px', borderRadius: '99px', background: 'rgba(239,68,68,.1)', border: '1px solid rgba(239,68,68,.25)', fontSize: 11, fontWeight: 700, color: red } }, `${critStores.length} critical`),
        h('div', { style: { padding: '4px 10px', borderRadius: '99px', background: alertStores.length ? 'rgba(245,158,11,.1)' : 'rgba(16,185,129,.08)', border: `1px solid ${alertStores.length ? 'rgba(245,158,11,.25)' : 'rgba(16,185,129,.2)'}`, fontSize: 11, fontWeight: 700, color: alertStores.length ? amber : grn } },
          alertStores.length ? `${alertStores.length} stores with alerts` : `All ${stores.length} stores nominal`),
        h('span', { style: { fontSize: 11, color: muted } }, `${stores.length} stores · ${rows.length} hour-slots`),
      ),
      loading && h('span', { style: { fontSize: 11, color: muted } }, 'Loading…'),
    ),
    fellBackFrom && h('div', { style: { marginBottom: 12, padding: '8px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.25)', color: amber } },
      `⚠ No data for ${fellBackFrom} yet — showing ${date} instead. If this persists past a normal data-lag window, the pull may be stuck; try ⟳ Sync Now.`),
    syncMsg && h('div', { style: { marginBottom: 12, padding: '8px 12px', borderRadius: 6, fontSize: 12, fontWeight: 500, background: syncMsg.type === 'ok' ? 'rgba(16,185,129,.08)' : 'rgba(239,68,68,.08)', border: `1px solid ${syncMsg.type === 'ok' ? 'rgba(16,185,129,.25)' : 'rgba(239,68,68,.25)'}`, color: syncMsg.type === 'ok' ? grn : red, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
      h('span', null, syncMsg.text),
      syncMsg.type === 'ok' && h('button', { onClick: () => { setSyncMsg(null); fetchRows(date); }, style: { padding: '3px 10px', borderRadius: 4, border: `1px solid rgba(16,185,129,.4)`, background: 'rgba(16,185,129,.1)', color: grn, fontSize: 11, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' } }, 'Reload'),
    ),

    !loading && rows.length > 0 && planPace && h('div', { style: { marginBottom: 14, display: 'flex', gap: 10, flexWrap: 'wrap' } },
      (() => {
        const p = planPace.pacePct;
        const pc = p == null ? muted : p >= 100 ? grn : p >= 95 ? amber : red;
        const card = (label, value, color, sub) => h('div', { style: { flex: '1 1 150px', minWidth: 150, background: surf2, border: `1px solid ${bdr}`, borderRadius: 8, padding: '9px 12px' } },
          h('div', { style: { fontSize: 9, color: muted, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 3 } }, label),
          h('div', { style: { fontSize: 18, fontWeight: 800, fontFamily: 'monospace', color: color || 'var(--text)' } }, value),
          sub && h('div', { style: { fontSize: 9, color: muted, marginTop: 2 } }, sub),
        );
        // Guest-count pace + traffic-vs-sales divergence (leading indicator).
        const gcp = planPace.gcPacePct;
        const gcpc = gcp == null ? muted : gcp >= 100 ? grn : gcp >= 95 ? amber : red;
        const divv = (gcp != null && p != null) ? gcp - p : null;
        const gcSub = divv != null && Math.abs(divv) >= 3
          ? (divv > 0 ? '⚠ traffic ahead of sales — check avg down' : '⚠ sales ahead of traffic — check avg up')
          : 'guests vs projection';
        return [
          card('Pace vs Plan ($)', p != null ? `${p.toFixed(2)}%` : '—', pc, p != null ? (p >= 100 ? 'ahead of projection' : 'behind projection') : 'no projection'),
          ...(planPace.hasGC ? [card('Pace vs Plan (GC)', gcp != null ? `${gcp.toFixed(2)}%` : '—', gcpc, gcSub)] : []),
          card('Projected EOD', money(planPace.projectedEOD), 'var(--text)', planPace.hasGC ? num(planPace.projectedEODGC) + ' guests' : 'actual so far + remaining plan'),
          card('Full-Day Plan', money(planPace.fullProj), muted, planPace.hasGC ? num(planPace.fullProjGC) + ' guests projected' : 'QSRSoft projected sales'),
        ];
      })()
    ),

    // Batch 4 / Wren, 2026-12-13 -- explicit stand-in for the card block above when it has
    // nothing to show specifically because the plan baseline is paused, not because there's no
    // data at all (actual sales ARE showing, above, via the LifeLenz/manual fallback). Replaces
    // what used to be total silence (planPace null → the whole block above simply isn't there).
    !loading && rows.length > 0 && !planPace && planUnavailableReason && h('div', {
      style: { marginBottom: 14, padding: '9px 12px', borderRadius: 8, background: 'rgba(100,116,139,.08)', border: '1px solid rgba(100,116,139,.25)', display: 'flex', alignItems: 'flex-start', gap: 8 },
    },
      h('span', { style: { fontSize: 14, flexShrink: 0 } }, '⏸'),
      h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.5 } },
        h('span', { style: { fontWeight: 700, color: 'var(--text2)' } }, 'Pace vs Plan unavailable — '),
        planUnavailableReason),
    ),

    !loading && rows.length > 0 && anomalies.length > 0 && h('div', { style: { marginBottom: 14, padding: '9px 12px', borderRadius: 8, background: 'rgba(245,188,0,.05)', border: `1px solid rgba(245,188,0,.2)` } },
      h('div', { style: { fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '.06em', color: amber, marginBottom: 6 } }, '⚡ Baseline Anomalies — hours off historical normal'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
        ...anomalies.map((a, i) => {
          const hot = a.pace >= 100;
          const delta = Math.round(a.pace - 100);
          return h('div', { key: i, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, padding: '3px 9px', borderRadius: '99px', background: surf2, border: `1px solid ${bdr}`, whiteSpace: 'nowrap' } },
            h('span', { style: { fontWeight: 600 } }, STORE_NAMES?.[a.key] || `Store ${a.key}`),
            h('span', { style: { color: muted, fontSize: 10 } }, slotLabel(a.slot)),
            h('span', { style: { fontFamily: 'monospace', fontWeight: 700, color: hot ? grn : red } }, `${hot ? '▲ +' : '▼ '}${delta}%`),
          );
        })
      ),
      h('div', { style: { fontSize: 9, color: muted, marginTop: 6 } }, 'vs QSRSoft mean sales for that hour-of-day. ▲ unusually busy · ▼ unusually slow.'),
    ),

    !loading && rows.length > 0 && h('div', null,
      // Each store's own metrics strip now carries its own per-metric label (MetricCell) --
      // 9 metrics don't line up under one fixed-width header row the way the old 4 did, so this
      // is a section label, not a column header.
      h('div', { style: { padding: '4px 14px', marginBottom: 4 } },
        h('div', { style: { ...colHdr, textAlign: 'left' } }, 'Store · Product Sales · Sales Pace · OEPE · R2P · KVS · DT Parked% · Labor vs Need · Labor % · TPPH · 2nd Side Usage'),
      ),
      // Sort: alerts-first, then alpha
      [...stores].sort((a, b) => alertCount(b) - alertCount(a) || a.storeName.localeCompare(b.storeName))
        .map(store => h(StoreRow, { key: store.loc, store, expanded, onToggle: () => setExpanded(expanded === store.loc ? null : store.loc), date, userRole, isDeveloper })),
    ),

    !loading && rows.length === 0 && h('div', { style: { textAlign: 'center', padding: '48px 24px', color: muted, fontSize: 13, border: `1px dashed ${bdr}`, borderRadius: 8 } },
      h('div', { style: { fontSize: 28, marginBottom: 12 } }, '📡'),
      h('div', { style: { fontWeight: 700, marginBottom: 8 } }, 'No data for this date'),
      'Daily activity syncs automatically at 5am CDT. Try selecting a recent date.',
    ),

    !loading && rows.length > 0 && h('div', { style: { marginTop: 14, fontSize: 10, color: muted, lineHeight: 1.7 } },
      `Product Sales = today's product sales so far, summed across completed hours only. `,
      `Pace = actual sales ÷ QSRSoft mean sales for the day. `,
      `OEPE = Order-End → Present, excluding parked wait -- (DT serve time − DT store time − DT held time) ÷ DT transactions, summed across the day then divided once (🔴 > ${OEPE_RED}s, 🟡 > ${OEPE_AMB}s vs this store's own target where set). `,
      `R2P = Front Counter Receipt-to-Present; KVS = Kitchen (MFY) time per guest check -- both colored vs this store's own target + 40s where one exists, else the same flat bands as OEPE. `,
      `DT Parked% = cars held at the window ÷ DT transactions. `,
      `Labor vs Need = punched hours ÷ needed hours — a staffing level, NOT cost-based labor % (🔴 > ${LABOR_RED}%, 🟡 ${LABOR_AMB}–${LABOR_RED}%). `,
      `Labor % = punched $ labor ÷ product sales — the cost-based figure, distinct from Labor vs Need above. `,
      `TPPH = transactions (scrubbed) ÷ punched hour. `,
      `2nd Side Usage = healthy orders ÷ total -- the % of time this store's 2nd prep-table side is open and balanced (🔴 < ${ACC_RED}%, 🟡 ${ACC_RED}–${ACC_AMB}%). This is NOT order accuracy. `,
      `DT Parked% / Labor % / TPPH are colored vs each store's own target where DEFAULT_TARGETS has one (green = at/better than target, amber = within 0.5pp, red = worse); shown plain (no color) where a store has none. `,
      `Click a store for the hourly breakdown, incl. Gap vs Need / Gap vs Sched (punched − needed / − scheduled hours, − short · + over).`,
    ),
  );
}

// ── Projection Accuracy tab (2026-08-09) ────────────────────────────────────
// Owner ask, after a live investigation into signals.js's pacePct noise: is there a SYSTEMATIC
// (not just noisy) over/under-projection pattern by hour-of-day, worth tracking over weeks —
// that would point at the QSRSoft/LifeLenz projection source itself, a real "manually override
// this hour" candidate, distinct from anything Meridian's own display logic decides. Reads the
// small hourly_projection_accuracy rollup (fast for any lookback window, unlike the raw
// qsr_daily_activity table, which times out past ~30 days — see
// supabase/schema-hourly-projection-accuracy.sql) and shows the STANDALONE (non-cumulative)
// per-hour actual-vs-projected bias, both district-wide and per-store.
const PA_WINDOWS = [{ label: '7d', days: 7 }, { label: '14d', days: 14 }, { label: '30d', days: 30 }, { label: '60d', days: 60 }, { label: '90d', days: 90 }];
function ProjectionAccuracyTab({ stores }) {
  const [windowDays, setWindowDays] = uSt(30);
  const [metric, setMetric] = uSt('sales'); // 'sales' | 'gc'
  const [scopeLoc, setScopeLoc] = uSt(''); // '' = district-wide, else a specific loc
  const [rows, setRows] = uSt([]);
  const [loading, setLoading] = uSt(false);
  const [error, setError] = uSt(null);

  uE(() => {
    let cancelled = false;
    setLoading(true); setError(null);
    const end = new Date(); const start = new Date(end.getTime() - windowDays * 86400000);
    const iso = d => d.toISOString().slice(0, 10);
    loadHourlyProjectionAccuracy(iso(start), iso(end), scopeLoc || null)
      .then(data => { if (!cancelled) { setRows(data || []); setLoading(false); } })
      .catch(e => { if (!cancelled) { setError(String(e?.message || e)); setLoading(false); } });
    return () => { cancelled = true; };
  }, [windowDays, scopeLoc]);

  const table = uM(() => {
    const ratios = scopeLoc
      ? perStoreHourlyRatios(rows, { metric })
      : districtHourlyRatios(rows, { metric });
    return hourlyBiasTable(ratios);
  }, [rows, metric, scopeLoc]);

  const totalN = table.reduce((a, r) => a + (r.n || 0), 0);
  const biasColor = b => b == null ? muted : Math.abs(b) < 5 ? muted : b > 0 ? blue : red;

  return h('div', null,
    h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.6, marginBottom: 14 } },
      'Standalone (non-cumulative) actual vs QSRSoft-projected ratio, by hour-of-day — a persistent bias at the same hour across many days points at the projection source itself, not at anything Meridian computes. This is a DIFFERENT lens than the cumulative "Pace vs Plan" cards on Live Ops, which are the right choice for live monitoring; this view exists to find patterns worth manually correcting.'),

    h('div', { style: { display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' } },
      h('div', { style: { display: 'flex', gap: 4 } },
        PA_WINDOWS.map(w => h('button', {
          key: w.days, onClick: () => setWindowDays(w.days),
          style: { padding: '4px 10px', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: 'pointer',
            background: windowDays === w.days ? 'rgba(245,158,11,.12)' : 'transparent',
            border: `1px solid ${windowDays === w.days ? 'rgba(245,158,11,.4)' : bdr}`,
            color: windowDays === w.days ? amber : muted },
        }, w.label))
      ),
      h('div', { style: { display: 'flex', gap: 4 } },
        ['sales', 'gc'].map(m => h('button', {
          key: m, onClick: () => setMetric(m),
          style: { padding: '4px 10px', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: 'pointer',
            background: metric === m ? 'rgba(96,165,250,.12)' : 'transparent',
            border: `1px solid ${metric === m ? 'rgba(96,165,250,.4)' : bdr}`,
            color: metric === m ? blue : muted },
        }, m === 'sales' ? '$ Sales' : 'Guest Count'))
      ),
      h('select', {
        value: scopeLoc, onChange: e => setScopeLoc(e.target.value),
        style: { padding: '4px 8px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: scopeLoc ? amber : muted, fontSize: 11, cursor: 'pointer' },
      },
        h('option', { value: '' }, 'District-wide (all stores)'),
        (stores || []).map(loc => h('option', { key: loc, value: loc }, STORE_NAMES?.[loc] || `Store ${loc}`))
      ),
      loading && h('span', { style: { fontSize: 11, color: muted } }, 'Loading…'),
      error && h('span', { style: { fontSize: 11, color: red } }, `Error: ${error}`),
    ),

    !loading && !error && !totalN && h('div', { style: { padding: '24px 16px', textAlign: 'center', color: muted, fontSize: 12 } },
      'No data yet for this window. hourly_projection_accuracy is populated once daily by a scheduled job — it may not have run yet, or this window predates when it started.'),

    !loading && totalN > 0 && h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 11 } },
      h('thead', null,
        h('tr', { style: { borderBottom: `1px solid ${bdr}` } },
          ['Hour', 'n', 'Median %', 'IQR', 'Bias vs 100%'].map(c => h('th', { key: c, style: { textAlign: c === 'Hour' ? 'left' : 'right', padding: '5px 8px', color: muted, fontWeight: 700, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.04em' } }, c))
        )
      ),
      h('tbody', null,
        table.map(r => h('tr', { key: r.hourSlot, style: { borderTop: `1px solid ${surf2}` } },
          h('td', { style: { padding: '5px 8px', fontFamily: 'monospace' } }, r.label),
          h('td', { style: { padding: '5px 8px', textAlign: 'right', color: muted, fontFamily: 'monospace' } }, r.n || 0),
          h('td', { style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace' } }, r.median != null ? r.median.toFixed(1) + '%' : '—'),
          h('td', { style: { padding: '5px 8px', textAlign: 'right', color: muted, fontFamily: 'monospace' } }, r.iqr != null ? r.iqr.toFixed(1) : '—'),
          h('td', { style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: biasColor(r.bias) } },
            r.bias != null ? `${r.bias >= 0 ? '+' : ''}${r.bias.toFixed(1)}` : '—'),
        ))
      )
    ),

    !loading && totalN > 0 && h('div', { style: { marginTop: 14, fontSize: 10, color: muted, lineHeight: 1.7 } },
      `${totalN.toLocaleString('en-US')} hour-samples over the last ${windowDays} days. `,
      'Bias = median ratio − 100%; a value repeatedly beyond ±10% at the same hour is worth investigating in the projection source. IQR = noise/spread — a wide IQR with a near-zero bias is just noisy, not systematically wrong.',
    ),
  );
}

// ── Park × OEPE quadrant diagnostic (#181, replaces park as a scored computeOpsScore
// component) ─────────────────────────────────────────────────────────────────────────────────
const QUADRANT_COLOR = { A: blue, B: red, C: grn, D: amber };
const QUADRANT_WINDOW_DAYS = 90; // matches the 90d DAR window issue #181 was measured against

// Exported (dispatch #155) so the metricRate conversion below has a real render-based test —
// CLAUDE.md's "would this verification still pass if the change were reverted?" rule needs the
// actual consumer, not just metricRate/metricSumRatio tested in isolation, and this tab was
// otherwise only reachable through SignalsPanel's own tab-navigation state. Pure presentational
// component, no behavior change from being independently importable.
export function ParkOepeTab({ ds }) {
  const result = uM(() => {
    if (!ds || !ds.storeIds?.length) return null;
    const e = new Date(); const s = new Date(e.getTime() - QUADRANT_WINDOW_DAYS * 86400000);
    const range = { s, e };
    const rows = activeStoreLocs(ds.storeIds.filter(loc => /^\d+$/.test(loc))).map(loc => ({
      loc,
      park: metricAvg(ds, loc, range, 'park'),
      // oepe via metricRate, not metricAvg (dispatch #155) — `e` above is literally
      // `new Date()`, so this range always includes today's still-open business day.
      // park stays on metricAvg: no `kind:'ratio'` numerator/denominator declared for it in
      // METRIC_SOURCES (nothing for metricSumRatio to compute), and out of this dispatch's
      // oepe/r2p/tpph scope regardless.
      oepe: metricRate(ds, loc, range, 'oepe'),
    }));
    return computeParkOepeQuadrants(rows);
  }, [ds]);

  if (!result) return h('div', { style: { padding: '24px 16px', textAlign: 'center', color: muted, fontSize: 12 } }, 'No store data loaded yet.');

  const { medians, quadrants, excluded } = result;
  const order = ['A', 'B', 'C', 'D'];

  return h('div', null,
    h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.6, marginBottom: 14 } },
      'Park% (avg over the trailing ' + QUADRANT_WINDOW_DAYS + ' days) paired with OEPE excluding parked time (#183) — parking is an intentional tool, not a failure on its own, so it can only be read against flow. A store that parks heavily AND keeps OEPE low is using the tool as designed; a store that parks little but still runs slow OEPE is the real under-parking case. District medians below are recomputed from this data every time, never frozen constants.'),

    medians.park != null && h('div', { style: { display: 'flex', gap: 20, marginBottom: 14, fontSize: 11, color: muted } },
      h('span', null, 'District median park: ', h('b', { style: { color: '#fff' } }, (medians.park * 100).toFixed(1) + '%')),
      h('span', null, 'District median OEPE: ', h('b', { style: { color: '#fff' } }, Math.round(medians.oepe) + 's')),
    ),

    h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 } },
      order.map(q => {
        const stores = [...(quadrants[q] || [])].sort((a, b) => a.loc.localeCompare(b.loc));
        const meta = QUADRANT_READ[q];
        return h('div', { key: q, style: { border: `1px solid ${bdr}`, borderRadius: 8, padding: 12, background: surf2 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 } },
            h('span', { style: { fontSize: 16, fontWeight: 800, color: QUADRANT_COLOR[q] } }, q),
            h('span', { style: { fontSize: 11, fontWeight: 700 } }, meta.label),
            h('span', { style: { fontSize: 10, color: muted, marginLeft: 'auto' } }, `${stores.length} store${stores.length === 1 ? '' : 's'}`),
          ),
          h('div', { style: { fontSize: 10, color: muted, marginBottom: 8, lineHeight: 1.5 } }, meta.read + ' ' + meta.action),
          stores.length > 0 && h('table', { style: { width: '100%', fontSize: 11, borderCollapse: 'collapse' } },
            h('tbody', null,
              stores.map(r => h('tr', { key: r.loc, style: { borderTop: `1px solid ${bdr}` } },
                h('td', { style: { padding: '3px 4px' } }, STORE_NAMES?.[r.loc] || `Store ${r.loc}`),
                h('td', { style: { padding: '3px 4px', textAlign: 'right', fontFamily: 'monospace', color: muted } }, (r.park * 100).toFixed(1) + '%'),
                h('td', { style: { padding: '3px 4px', textAlign: 'right', fontFamily: 'monospace', color: muted } }, Math.round(r.oepe) + 's'),
              ))
            )
          ),
        );
      })
    ),

    excluded.length > 0 && h('div', { style: { marginTop: 14, fontSize: 10, color: muted } },
      `${excluded.length} store${excluded.length === 1 ? '' : 's'} excluded — missing park or OEPE data in this window: `,
      excluded.map(r => STORE_NAMES?.[r.loc] || r.loc).join(', ')),
  );
}

// ── Store Controls tab ───────────────────────────────────────────────────────
// The first UI consumer of qsr_store_controls (v5.325 shipped the pull only — this is the
// promised follow-on view). Real per-store QSRSoft config: loss-prevention thresholds, discount
// %s, tax table, daypart windows, and the owner's own metric targets — straight from what's
// actually configured in QSRSoft, not a performance target.
//
// Deliberately does NOT overwrite DEFAULT_TARGETS or any Signals grading threshold. constants.js's
// per-store TARGETS (tRedBPct, tKvst, ...) are Smart-Targets-style performance targets derived
// from trailing history — a different concept from QSRSoft's own RFMControls/UserDefinedMetrics
// config (the dollar/qty thresholds that decide what QSRSoft itself flags as a T-Red, or the
// manager's own KVS-time alert setting). Conflating the two would be a real product decision, not
// a display task — this tab shows QSRSoft's real numbers side by side with Meridian's own target
// only where the match is unambiguous (KVST vs tKvst, same abbreviation/domain), always labeled
// as a reference, never auto-applied.
//
// max_drawer_cash/max_storewide_cash are deliberately shown as raw numbers, not formatted as
// dollars: the live sample values (2 / 10) are implausible as standalone dollar limits and the
// finding this pull was built from conflates max_storewide_cash with the separate
// UserDefinedMetrics.SWC threshold (50 for the same store) — a real discrepancy, not confirmed
// which (if either) is right, so this shows the raw QSRSoft value without asserting a unit.
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
function ctrlMoney(v) { const n = num(v); return n == null ? '—' : f$(n); }
function ctrlCount(v) { const n = num(v); return n == null ? '—' : n; }

function extractStoreControls(config) {
  const rfm = config?.RFMControls || {};
  const cash = config?.CashControls || {};
  const variance = config?.VarianceControls || {};
  const deposit = config?.DepositSettings || {};
  const safe = config?.SafeCountControls || {};
  const autopost = config?.AutopostControls || {};
  return {
    tredBeforeAmt: num(rfm.tred_before_total_amount),
    tredAfterAmt: num(rfm.tred_after_total_amount),
    tredAfterQty: num(rfm.tred_after_total_quantity),
    haloAmt: num(rfm.halo_amount),
    haloQty: num(rfm.halo_quantity),
    skimAmt: num(rfm.skim_amount_limit),
    skimTime: num(rfm.skim_time_limit),
    pettyCash: num(rfm.petty_cash_limit),
    cashlessSignLimit: num(rfm.CashlessSignLimit),
    authNotAvailableLimit: num(rfm.auth_not_available_limit),
    maxDrawerCash: num(cash.max_drawer_cash),
    maxStorewideCash: num(cash.max_storewide_cash),
    // VarianceControls -- never surfaced before v5.330. maxCashOSLimit is the one field with a
    // real (if single-store-driven, see the District Standard Check caveat) live finding.
    maxCashOSLimit: num(variance.max_drawer_cash_over_short_limit),
    invoicePricePct: num(variance.invoice_price_pct),
    invoiceQtyAmt: num(variance.invoice_qty_amt),
    promoVarAmt: num(variance.promo_amt),
    couponVarAmt: num(variance.coupon_amt),
    discountVarAmt: num(variance.discount_amt),
    giftCertMaxAmt: num(variance.gift_cert_max_amt),
    giftCertQtyAmt: num(variance.gift_cert_qty_amt),
    safAlertThreshold: num(variance.saf_alert_threshold),
    discounts: Array.isArray(rfm.discount_data) ? rfm.discount_data : [],
    taxes: Array.isArray(rfm.active_taxes) ? rfm.active_taxes : [],
    sobDaily: rfm.sob_daily_start_time || null,
    eobDaily: rfm.eob_daily_end_time || null,
    sobWeekend: rfm.sob_weekend_start_time || null,
    eobWeekend: rfm.eob_weekend_end_time || null,
    userMetrics: Array.isArray(config?.UserDefinedMetrics) ? config.UserDefinedMetrics : [],
    additionalMetrics: config?.AdditionalMetrics || null,
    // Cash drawer starting amounts (DrawerBanks) + FC spare drawers (SpareDrawers) -- never
    // surfaced before v5.330.
    drawerBanks: Array.isArray(config?.DrawerBanks) ? config.DrawerBanks : [],
    spareDrawers: Array.isArray(config?.SpareDrawers) ? config.SpareDrawers : [],
    safeBackupAmt: num(safe.backup_amt),
    safePettyCashAmt: safe.petty_cash_active ? num(safe.petty_cash_amt) : null,
    depositArmoredCar: !!deposit.armored_car_service,
    depositSmartSafes: !!deposit.smart_safes,
    depositManualRefundsDisabled: !!deposit.disable_manual_refunds,
    depositValidateDeposits: !!deposit.validate_deposits,
    depositNumDaily: num(deposit.num_daily_deposits),
    depositGmAdjustCash: !!deposit.gm_adjust_cash,
    autopostElectronicInvoice: !!autopost.electronic_invoice,
    autopostManualPurchase: !!autopost.manual_purchase,
  };
}

const CONTROLS_COLS = [
  { key: 'tredBeforeAmt', label: 'T-Red Before', fmt: ctrlMoney, flagVsMode: true },
  { key: 'tredAfterAmt',  label: 'T-Red After',  fmt: ctrlMoney },
  { key: 'tredAfterQty',  label: 'T-Red After Qty', fmt: ctrlCount },
  { key: 'haloAmt',       label: 'HALO $',       fmt: ctrlMoney },
  { key: 'haloQty',       label: 'HALO Qty',     fmt: ctrlCount },
  { key: 'skimAmt',       label: 'Skim $',       fmt: ctrlMoney },
  { key: 'pettyCash',     label: 'Petty Cash',   fmt: ctrlMoney },
  { key: 'cashlessSignLimit', label: 'Cashless Sign', fmt: ctrlMoney },
  { key: 'maxCashOSLimit', label: 'Cash O/S Tolerance', fmt: ctrlMoney, flagVsMode: true },
];
const CONTROLS_TH = { padding: '6px 8px', textAlign: 'left', fontSize: 10, color: muted, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em', borderBottom: `2px solid ${bdr}` };

// District mode (most common value) for a numeric column, live-recomputed from whatever stores
// are actually loaded -- never a frozen constant. Ties broken by the smaller value (the district's
// most-restrictive setting), so a flagged store always reads as "looser than the modal standard,"
// never the reverse.
function districtMode(rows, key) {
  const counts = new Map();
  for (const r of rows) {
    const v = r[key];
    if (v == null) continue;
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  let best = null, bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && (best == null || v < best))) { best = v; bestCount = c; }
  }
  return counts.size ? { mode: best, count: bestCount, total: rows.length } : null;
}

// Exported (same reasoning as ParkOepeTab's own comment above) so the loading->loaded transition
// has a real render-based test -- the React error #310 hook-count-mismatch bug this tab shipped
// with (a hook called only after three early returns) was invisible to any test that didn't
// actually render both states, and this tab was otherwise only reachable through SignalsPanel's
// internal tab-navigation state.
export function StoreControlsTab() {
  const [raw, setRaw] = uSt(null); // null = loading, [] = loaded-empty
  const [err, setErr] = uSt(null);
  const [selLoc, setSelLoc] = uSt(null);
  // qsr_store_settings -- a SEPARATE endpoint/host from qsr_store_controls above (memory/
  // project-qsrsoft-store-settings-endpoint.md), captured while exploring cash-control automation.
  // Loaded independently and failing softly (settingsRaw stays [] on error) -- this tab's headline
  // data is qsr_store_controls; the settings cash slice is a secondary, unreconciled cross-check,
  // so a settings-load failure must never block or blank the main table.
  const [settingsRaw, setSettingsRaw] = uSt(null);

  uE(() => {
    let live = true;
    loadQsrStoreControls({}).then(data => { if (live) setRaw(data || []); })
      .catch(e => { if (live) { setErr(e.message); setRaw([]); } });
    return () => { live = false; };
  }, []);

  uE(() => {
    let live = true;
    loadQsrStoreSettings({}).then(data => { if (live) setSettingsRaw(data || []); })
      .catch(() => { if (live) setSettingsRaw([]); });
    return () => { live = false; };
  }, []);

  const rows = uM(() => (raw || [])
    .map(r => ({ loc: r.loc ? String(parseInt(r.loc, 10)) : r.loc, updatedAt: r.updatedAt, ...extractStoreControls(r.config) }))
    .sort((a, b) => (STORE_NAMES?.[a.loc] || a.loc).localeCompare(STORE_NAMES?.[b.loc] || b.loc)),
    [raw]);

  // Hoisted ABOVE the early returns below (was after them) -- React error #310, a real hook-count
  // mismatch: `raw` starts null on every first render, so the early "Loading…" return always fired
  // before this hook was reached, then stopped firing once data loaded and rows.length was nonzero,
  // changing the number of hooks called between renders. districtMode() already handles an empty
  // `rows` array cleanly (returns null per column), so hoisting is behavior-neutral once data loads.
  const modes = uM(() => {
    const m = {};
    for (const c of CONTROLS_COLS) if (c.flagVsMode) m[c.key] = districtMode(rows, c.key);
    return m;
  }, [rows]);

  // loc -> cash slice, keyed the same way `rows` normalizes loc (parseInt strips the zero-pad).
  const settingsByLoc = uM(() => {
    const m = {};
    for (const r of (settingsRaw || [])) if (r.loc) m[String(parseInt(r.loc, 10))] = r.cash;
    return m;
  }, [settingsRaw]);

  if (raw === null) return h('div', { style: { padding: '24px 16px', textAlign: 'center', color: muted, fontSize: 12 } }, 'Loading store controls…');
  if (err) return h('div', { style: { padding: '24px 16px', textAlign: 'center', color: red, fontSize: 12 } }, `Couldn't load store controls: ${err}`);
  if (!rows.length) return h('div', { style: { padding: '24px 16px', textAlign: 'center', color: muted, fontSize: 12 } },
    h('div', { style: { fontSize: 24, marginBottom: 10 } }, '☁'),
    h('div', { style: { fontWeight: 700, marginBottom: 6 } }, 'No cloud data yet'),
    h('div', null, 'Run the QSRSoft Store Controls Pull workflow, or wait for its weekly schedule.'));

  const sel = selLoc ? rows.find(r => r.loc === selLoc) : null;
  const kvstTarget = sel ? (DEFAULT_TARGETS?.[sel.loc]?.tKvst ?? null) : null;

  return h('div', null,
    h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.6, marginBottom: 14 } },
      "Real per-store configuration straight from QSRSoft — loss-prevention thresholds, discount %s, tax table, daypart windows, and the owner's own metric targets. A config object, pulled weekly, not a daily metric. Click a store for its full detail. ",
      h('span', { style: { color: amber } }, '●'), " marks a value that differs from this district's most common setting for that column (recomputed live from the stores loaded above, never a fixed number)."),

    h('div', { style: { overflowX: 'auto' } },
      h('table', { style: { width: '100%', fontSize: 11, borderCollapse: 'collapse', minWidth: 900 } },
        h('thead', null, h('tr', null,
          h('th', { style: CONTROLS_TH }, 'Store'),
          ...CONTROLS_COLS.map(c => h('th', { key: c.key, style: { ...CONTROLS_TH, textAlign: 'right' } }, c.label)),
        )),
        h('tbody', null, rows.map(r => h('tr', {
          key: r.loc, onClick: () => setSelLoc(selLoc === r.loc ? null : r.loc),
          style: { borderTop: `1px solid ${bdr}`, cursor: 'pointer', background: selLoc === r.loc ? 'rgba(245,158,11,.08)' : 'transparent' },
        },
          h('td', { style: { padding: '5px 8px', fontWeight: 600 } }, STORE_NAMES?.[r.loc] || `Store ${r.loc}`),
          ...CONTROLS_COLS.map(c => {
            const nonStandard = c.flagVsMode && modes[c.key] && r[c.key] != null && r[c.key] !== modes[c.key].mode;
            return h('td', { key: c.key, style: { padding: '5px 8px', textAlign: 'right', fontFamily: 'monospace', color: nonStandard ? amber : muted, fontWeight: nonStandard ? 700 : 400 } },
              nonStandard && '● ', c.fmt(r[c.key]));
          }),
        ))),
      ),
    ),

    h(DistrictStandardCheck, { rows, modes }),

    sel && h('div', { style: { marginTop: 16, padding: 14, border: `1px solid ${bdr}`, borderRadius: 8, background: surf2 } },
      h('div', { style: { fontSize: 13, fontWeight: 800, marginBottom: 4 } }, `${STORE_NAMES?.[sel.loc] || `Store ${sel.loc}`} — full config`),
      h('div', { style: { fontSize: 10, color: muted, marginBottom: 12 } }, sel.updatedAt ? `As of ${new Date(sel.updatedAt).toLocaleDateString()}` : ''),

      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 20 } },
        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Discount %s'),
          sel.discounts.length
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                sel.discounts.map((d, i) => h('div', { key: i, style: { fontSize: 11 } }, `${d.pct_disc_name}: ${d.pct_disc_amt}%`)))
            : h('div', { style: { fontSize: 11, color: muted } }, 'None configured.'),
        ),

        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Tax Table'),
          sel.taxes.length
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                sel.taxes.map((t, i) => h('div', { key: i, style: { fontSize: 11 } }, `${t.tax_table_name}: ${t.sale_tax_pct}%`)))
            : h('div', { style: { fontSize: 11, color: muted } }, 'None configured.'),
        ),

        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Daypart Windows'),
          h('div', { style: { fontSize: 11, lineHeight: 1.8 } },
            h('div', null, `Weekday SOB → EOB: ${sel.sobDaily || '—'} → ${sel.eobDaily || '—'}`),
            h('div', null, `Weekend SOB → EOB: ${sel.sobWeekend || '—'} → ${sel.eobWeekend || '—'}`),
          ),
        ),

        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Cash Controls (raw, unit unconfirmed)'),
          h('div', { style: { fontSize: 11, lineHeight: 1.8 } },
            h('div', null, `max_drawer_cash: ${ctrlCount(sel.maxDrawerCash)}`),
            h('div', null, `max_storewide_cash: ${ctrlCount(sel.maxStorewideCash)}`),
            sel.skimTime != null && h('div', null, `skim_time_limit: ${sel.skimTime}`),
            sel.authNotAvailableLimit != null && h('div', null, `Auth-Not-Available limit: ${ctrlMoney(sel.authNotAvailableLimit)}`),
          ),
        ),

        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Cash Drawer Starting Amounts'),
          sel.drawerBanks.length
            ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                sel.drawerBanks.filter(b => b.active).map((b, i) => h('div', { key: i, style: { fontSize: 11 } }, `Register ${b.register_id}: ${ctrlMoney(b.bank_value)}`)))
            : h('div', { style: { fontSize: 11, color: muted } }, 'None configured.'),
          sel.spareDrawers.length > 0 && h('div', { style: { fontSize: 10, color: muted, marginTop: 6 } },
            sel.spareDrawers.map((d, i) => h('div', { key: i }, `Spare (${d.type}): ${ctrlMoney(d.drawer_amt)} × ${ctrlCount(d.drawer_qty)}`))),
        ),

        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Safe & Deposit Controls'),
          h('div', { style: { fontSize: 11, lineHeight: 1.8 } },
            sel.safeBackupAmt != null && h('div', null, `Safe backup amount: ${ctrlMoney(sel.safeBackupAmt)}`),
            sel.safePettyCashAmt != null && h('div', null, `Safe petty cash: ${ctrlMoney(sel.safePettyCashAmt)}`),
            h('div', null, `Armored car service: ${sel.depositArmoredCar ? 'Yes' : 'No'}`),
            h('div', null, `Smart safes: ${sel.depositSmartSafes ? 'Yes' : 'No'}`),
            h('div', null, `Manual refunds disabled: ${sel.depositManualRefundsDisabled ? 'Yes' : 'No'}`),
            h('div', null, `Deposits validated: ${sel.depositValidateDeposits ? 'Yes' : 'No'}`),
            sel.depositNumDaily != null && h('div', null, `Daily deposits: ${ctrlCount(sel.depositNumDaily)}`),
          ),
        ),

        h('div', null,
          h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Variance Tolerances (raw, unit unconfirmed)'),
          h('div', { style: { fontSize: 11, lineHeight: 1.8 } },
            sel.maxCashOSLimit != null && h('div', null, `Cash O/S tolerance: ${ctrlMoney(sel.maxCashOSLimit)}`),
            sel.invoicePricePct != null && h('div', null, `invoice_price_pct: ${sel.invoicePricePct}`),
            sel.invoiceQtyAmt != null && h('div', null, `invoice_qty_amt: ${sel.invoiceQtyAmt}`),
            sel.promoVarAmt != null && h('div', null, `promo_amt: ${sel.promoVarAmt}`),
            sel.couponVarAmt != null && h('div', null, `coupon_amt: ${sel.couponVarAmt}`),
            sel.discountVarAmt != null && h('div', null, `discount_amt: ${sel.discountVarAmt}`),
          ),
        ),

        (() => {
          const cash = settingsByLoc[sel.loc];
          return h('div', null,
            h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, 'Store Settings — Cash (2nd source)'),
            !cash
              ? h('div', { style: { fontSize: 11, color: muted } }, settingsRaw === null ? 'Loading…' : 'Not pulled for this store yet.')
              : h('div', { style: { fontSize: 11, lineHeight: 1.8 } },
                  h('div', { style: { fontSize: 9, color: muted, marginBottom: 4 } }, 'From a different endpoint (store_settings, not storewide_controls) — shown separately, not reconciled against the Cash Controls / Safe & Deposit cells above.'),
                  cash.drawerStartAmount != null && h('div', null, `Starting drawer bank: ${ctrlMoney(cash.drawerStartAmount)} × ${ctrlCount(cash.drawerCount)} drawer(s)`),
                  cash.safeBackupAmount != null && h('div', null, `Safe backup amount: ${ctrlMoney(cash.safeBackupAmount)}`),
                  cash.safePettyCash != null && h('div', null, `Safe petty cash: ${ctrlMoney(cash.safePettyCash)}`),
                  cash.maxStorewideCash != null && h('div', null, `Max storewide cash: ${ctrlMoney(cash.maxStorewideCash)}`),
                  cash.maxDrawerCash != null && h('div', null, `Max drawer cash: ${ctrlMoney(cash.maxDrawerCash)}`),
                  cash.maxDrawerOverShort != null && h('div', null, `Max drawer over/short: ${ctrlMoney(cash.maxDrawerOverShort)}`),
                  cash.requiredDailyDeposits != null && h('div', null, `Required daily deposits: ${ctrlCount(cash.requiredDailyDeposits)}`),
                  cash.depositValidationDaysPastDue != null && h('div', null, `Deposit validation days past due: ${ctrlCount(cash.depositValidationDaysPastDue)}`),
                  h('div', null, `Cash recycler: ${cash.cashRecyclerEnabled ? 'Yes' : 'No'}`),
                  h('div', null, `Manual cash adjustments allowed: ${cash.allowCashAdjustments ? 'Yes' : 'No'}`),
                ),
          );
        })(),
      ),

      h('div', { style: { marginTop: 16 } },
        h('div', { style: { fontSize: 10, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 6 } }, "Owner's Metric Targets (set in QSRSoft)"),
        sel.userMetrics.length
          ? h('table', { style: { fontSize: 11, borderCollapse: 'collapse' } },
              h('tbody', null, sel.userMetrics.map((m, i) => h('tr', { key: i },
                h('td', { style: { padding: '2px 12px 2px 0', fontWeight: 600 } }, m.metric),
                h('td', { style: { padding: '2px 12px 2px 0', fontFamily: 'monospace' } }, m.threshold),
                h('td', { style: { padding: '2px 0', fontSize: 10, color: muted } }, `monitored by ${m.user_level || '—'}`),
                m.metric === 'KVST' && kvstTarget != null && h('td', { style: { padding: '2px 0 2px 12px', fontSize: 10, color: blue } },
                  `— Meridian's own KVS-time target for this store: ${kvstTarget}s (reference only, not the same threshold)`),
              )))
            )
          : h('div', { style: { fontSize: 11, color: muted } }, 'None configured.'),
        sel.additionalMetrics && h('div', { style: { fontSize: 10, color: muted, marginTop: 8 } }, `Also tracked in QSRSoft: ${sel.additionalMetrics}`),
      ),
    ),
  );
}

// ── District Standard Check (2026-09-02) ────────────────────────────────────────────────────
// Owner asked: do stores with looser controls settings correlate with worse actual cash-control
// results? Measured live (not a one-time analysis) against real Register Audit results, 27
// stores, both a 1-month and 3-month trailing window -- both windows agreed:
//   - T-Red Before threshold: the handful of stores running looser-than-standard settings DO show
//     a materially higher actual T-Red-Before rate (~4.6-4.7% of sales vs ~3.9% for the
//     standard-config stores, both windows). Real, but it's a group difference across a small
//     number of outlier stores, not a smooth trend across all 27 -- correlation among only the
//     standard-config stores is near zero (not enough spread left to test).
//   - Cash-over-short tolerance (max_drawer_cash_over_short_limit): looked like a huge r=+0.94
//     district relationship, but it collapses to r=-0.03 once the single store running a
//     $4,000 tolerance (vs everyone else's $100-700) is excluded -- almost entirely a one-store
//     artifact, and reverse causation (a chronic-variance store getting its limit widened) is at
//     least as plausible as the limit causing the variance. Shown as a named outlier, not a trend.
// This component recomputes the same shape of comparison live from whatever window is selected --
// it does not hardcode the numbers above. Never claims causation; states group means and counts,
// same discipline the rest of this file's Scanner tab uses for its own correlation findings.
const DSC_WINDOWS = [{ id: 30, label: '1 Month' }, { id: 90, label: '3 Months' }];
// fmtPct (above) expects a raw percentage number, not a 0-1 fraction -- this file's analysis
// values are fractions (dollar-weighted ratios), so this wrapper converts and null-guards rather
// than repeating `v == null ? null : v * 100` at every call site.
const fmtRatePct = v => v == null ? '—' : fmtPct(v * 100);

function aggregateAuditByLoc(auditRows) {
  const byLoc = new Map();
  for (const r of auditRows) {
    const loc = r.loc ? String(parseInt(r.loc, 10)) : r.loc;
    if (!byLoc.has(loc)) byLoc.set(loc, { drawerSales: 0, tRedBDollar: 0, cashOSAbs: 0 });
    const a = byLoc.get(loc);
    a.drawerSales += Number(r.drawerSales) || 0;
    a.tRedBDollar += Number(r.tRedBDollar) || 0;
    a.cashOSAbs += Math.abs(Number(r.cashOSDollar) || 0);
  }
  return byLoc;
}

function DistrictStandardCheck({ rows, modes }) {
  const [windowDays, setWindowDays] = uSt(90);
  const [auditState, setAuditState] = uSt('idle'); // idle | loading | loaded | error
  const [auditRows, setAuditRows] = uSt([]);

  const range = uM(() => {
    const end = new Date();
    const start = new Date(end.getTime() - windowDays * 86400000);
    return { start: dKey(start), end: dKey(end) };
  }, [windowDays]);

  uE(() => {
    let live = true;
    setAuditState('loading');
    loadAuditRowsWindow(range).then(data => {
      if (!live) return;
      setAuditRows(data || []);
      setAuditState('loaded');
    }).catch(() => { if (live) setAuditState('error'); });
    return () => { live = false; };
  }, [range.start, range.end]);

  const analysis = uM(() => {
    if (!auditRows.length || !modes.tredBeforeAmt) return null;
    const byLoc = aggregateAuditByLoc(auditRows);
    const modeVal = modes.tredBeforeAmt.mode;
    const standardGroup = { sales: 0, tRedB: 0, n: 0 };
    const looseGroup = { sales: 0, tRedB: 0, n: 0, stores: [] };
    for (const r of rows) {
      const a = byLoc.get(r.loc);
      if (!a || !a.drawerSales) continue;
      const isStandard = r.tredBeforeAmt === modeVal;
      const g = isStandard ? standardGroup : looseGroup;
      g.sales += a.drawerSales; g.tRedB += a.tRedBDollar; g.n += 1;
      if (!isStandard) g.stores.push({ loc: r.loc, tredBeforeAmt: r.tredBeforeAmt, rate: a.drawerSales ? a.tRedBDollar / a.drawerSales : null });
    }
    // Highest cash-O/S-tolerance outlier -- named individually, never folded into a group mean
    // (n=1 for the loosest tier historically, see header comment).
    let cashOSOutlier = null;
    const sortedByLimit = rows.filter(r => r.maxCashOSLimit != null).sort((a, b) => b.maxCashOSLimit - a.maxCashOSLimit);
    if (sortedByLimit.length) {
      const top = sortedByLimit[0];
      const a = byLoc.get(top.loc);
      if (a && a.drawerSales) cashOSOutlier = { loc: top.loc, limit: top.maxCashOSLimit, rate: a.cashOSAbs / a.drawerSales, districtMedianLimit: sortedByLimit[Math.floor(sortedByLimit.length / 2)]?.maxCashOSLimit ?? null };
    }
    return {
      standardRate: standardGroup.sales ? standardGroup.tRedB / standardGroup.sales : null, standardN: standardGroup.n,
      looseRate: looseGroup.sales ? looseGroup.tRedB / looseGroup.sales : null, looseN: looseGroup.n,
      looseStores: looseGroup.stores.sort((a, b) => (b.rate || 0) - (a.rate || 0)),
      cashOSOutlier,
    };
  }, [auditRows, rows, modes]);

  return h('div', { style: { marginTop: 20, padding: 14, border: `1px solid ${bdr}`, borderRadius: 8, background: surf2 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' } },
      h('div', { style: { fontSize: 13, fontWeight: 800 } }, '🔎 District Standard Check'),
      h('div', { style: { display: 'flex', gap: 6, marginLeft: 'auto' } },
        DSC_WINDOWS.map(w => h('button', {
          key: w.id, onClick: () => setWindowDays(w.id),
          style: { fontSize: 10, fontWeight: 700, padding: '3px 10px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${windowDays === w.id ? amber : bdr}`, background: windowDays === w.id ? 'rgba(245,158,11,.12)' : 'transparent', color: windowDays === w.id ? amber : muted },
        }, w.label)),
      ),
    ),
    h('div', { style: { fontSize: 10.5, color: muted, lineHeight: 1.6, marginBottom: 10 } },
      "Does a store's own T-Red Before threshold (the dollar amount QSRSoft uses to flag a pre-total void) relate to its actual T-Red-Before rate? Grouped by whether the store matches this district's most common threshold, against real Register Audit results for the selected window."),

    auditState === 'loading' && h('div', { style: { fontSize: 11, color: muted, padding: '8px 0' } }, 'Loading Register Audit results…'),
    auditState === 'error' && h('div', { style: { fontSize: 11, color: red, padding: '8px 0' } }, "Couldn't load Register Audit results for this window."),

    analysis && h('div', null,
      h('div', { style: { display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 12 } },
        h('div', null,
          h('div', { style: { fontSize: 9, color: muted, textTransform: 'uppercase', letterSpacing: '.05em' } }, `Standard config (${analysis.standardN} stores)`),
          h('div', { style: { fontSize: 18, fontWeight: 800, fontFamily: 'monospace' } }, fmtRatePct(analysis.standardRate)),
          h('div', { style: { fontSize: 9, color: muted } }, 'actual T-Red-Before, % of sales'),
        ),
        h('div', null,
          h('div', { style: { fontSize: 9, color: amber, textTransform: 'uppercase', letterSpacing: '.05em' } }, `Looser than standard (${analysis.looseN} stores)`),
          h('div', { style: { fontSize: 18, fontWeight: 800, fontFamily: 'monospace', color: amber } }, fmtRatePct(analysis.looseRate)),
          h('div', { style: { fontSize: 9, color: muted } }, 'actual T-Red-Before, % of sales'),
        ),
      ),
      analysis.looseStores.length > 0 && h('div', { style: { marginBottom: 12 } },
        h('div', { style: { fontSize: 9, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 } }, 'Non-standard stores (highest actual rate first)'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
          analysis.looseStores.map(s => h('div', { key: s.loc, style: { fontSize: 11, display: 'flex', gap: 10 } },
            span({ style: { fontWeight: 600, minWidth: 140 } }, STORE_NAMES?.[s.loc] || `Store ${s.loc}`),
            span({ style: { color: muted, fontFamily: 'monospace' } }, `threshold ${ctrlMoney(s.tredBeforeAmt)}`),
            span({ style: { color: amber, fontFamily: 'monospace' } }, `actual ${fmtRatePct(s.rate)}`),
          ))),
      ),
      analysis.cashOSOutlier && h('div', { style: { marginBottom: 4, paddingTop: 10, borderTop: `1px solid ${bdr}` } },
        h('div', { style: { fontSize: 9, color: muted, textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 } }, 'Highest cash-over-short tolerance in the district'),
        h('div', { style: { fontSize: 11 } },
          span({ style: { fontWeight: 600 } }, STORE_NAMES?.[analysis.cashOSOutlier.loc] || `Store ${analysis.cashOSOutlier.loc}`),
          ' — tolerance ', span({ style: { fontFamily: 'monospace', color: amber } }, ctrlMoney(analysis.cashOSOutlier.limit)),
          ' vs district median ', span({ style: { fontFamily: 'monospace' } }, ctrlMoney(analysis.cashOSOutlier.districtMedianLimit)),
          ', actual cash-over-short ', span({ style: { fontFamily: 'monospace', color: amber } }, fmtRatePct(analysis.cashOSOutlier.rate)), ' of sales.'),
      ),
    ),

    h('div', { style: { fontSize: 9.5, color: muted, marginTop: 12, paddingTop: 10, borderTop: `1px solid ${bdr}`, lineHeight: 1.6 } },
      '⚠ Correlational, not causal — a difference here could reflect other things about these stores, and with only 27 stores district-wide a single outlier can swing a group average. Cash-over-short in particular is one store\'s number, not a district trend (removing it collapses the relationship). Use this to decide who to look at, not as proof of why.'),
  );
}

// ── Auto-Correlation Scanner tab ────────────────────────────────────────────
function ScannerTab({ ds, onTrack, onExportReady }) {
  const [gran, setGran] = uSt('daily');
  const [minAbsR, setMinAbsR] = uSt(0.4);
  const [scopeLoc, setScopeLoc] = uSt(null);
  const [includeItems, setIncludeItems] = uSt(false);
  const [running, setRunning] = uSt(false);
  const [scan, setScan] = uSt(null);
  const [tracked, setTracked] = uSt({});
  const [sel, setSel] = uSt({}); // multi-select map: { 'xKey|yKey': true }
  const [showGivens, setShowGivens] = uSt(false); // owner-directed 2026-12-11: the givens library is a curated reference, not front-and-center -- collapsed by default
  const keyOf = (row) => row.xKey + '|' + row.yKey;

  // All known stores (2026-09-07, backlog `labor_rows` sweep) -- see SignalBuilder's identical
  // fix above for why a data-presence union under-covers Scanner's own auto-first metric reads.
  const availLocs = uM(() => activeStoreLocs().sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b])), []);

  // Dispatch #170 -- same reasoning as ItemPicker above: the Scanner's item-correlation sweep
  // needs real historical breadth, so it opts into the WIDE tier directly rather than the
  // bounded default.
  uE(() => { if (includeItems) ensureLazyFillWide('pmixRows'); }, [includeItems]);

  const runScan = () => {
    setRunning(true); setScan(null);
    // Defer so the "Scanning…" state paints before the (synchronous) sweep.
    setTimeout(() => {
      try { setScan(scanAllPairs(ds, { granularity: gran, minAbsR, scopeLoc, includeItems: includeItems && gran === 'daily' })); }
      catch (e) { setScan({ error: e.message, results: [] }); }
      setRunning(false);
    }, 30);
  };

  const seeded = uM(() => {
    if (!ds) return [];
    return SEEDED_SIGNALS.map(s => {
      let sig = null;
      try { sig = computeCustomSignal({ ...s, scope: scopeLoc || 'district' }, ds); } catch {}
      return { ...s, sig };
    });
  }, [ds, scopeLoc]);

  const handleTrack = async (row) => {
    const key = row.xKey + '|' + row.yKey;
    if (tracked[key]) return;
    const def = {
      name: `${row.xLabel} → ${row.yLabel}`.slice(0, 120),
      xMetric: row.xKey, yMetric: row.yKey, granularity: gran, scope: scopeLoc || 'district',
      xCondition: 'all', xReference: 'median', yCondition: 'all', yReference: 'median',
      latest_r: row.r, latest_n: row.n,
      history: [{ date: new Date().toISOString().slice(0, 10), r: row.r, n: row.n }],
      status: 'active', promoted_to: [],
    };
    setTracked(t => ({ ...t, [key]: 'saving' }));
    const saved = await saveCustomSignal(def);
    if (saved) { onTrack?.({ ...def, id: saved.id, votes: 0 }); setTracked(t => ({ ...t, [key]: 'done' })); }
    else setTracked(t => ({ ...t, [key]: 'error' }));
  };

  const toggleSel = (key) => setSel(s => { const n = { ...s }; if (n[key]) delete n[key]; else n[key] = true; return n; });
  // Bulk-track every selected, not-yet-tracked row (Note 8).
  const trackSelected = async () => {
    const rows = (scan?.results || []).slice(0, 40).filter(r => sel[keyOf(r)] && !tracked[keyOf(r)]);
    for (const r of rows) { await handleTrack(r); } // sequential — avoids hammering Supabase
    setSel({});
  };

  const fmtR = v => v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2);
  const fmtQ = q => q == null ? '—' : q < 0.001 ? '<0.001' : q.toFixed(3);
  const rColor = r => { const a = Math.abs(r || 0); return a >= 0.6 ? grn : a >= 0.4 ? amber : muted; };

  const SEL = { padding: '4px 8px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: '#e5e7eb', fontSize: 11, cursor: 'pointer' };
  // Dispatch #143 -- memoized (keyed on `scan` alone) so this array keeps a STABLE reference
  // across renders while scan itself hasn't changed. `scan?.results || []` inline would mint a
  // new [] every render whenever scan is null (before any scan has run), which fed straight into
  // the exportData memo below and would have re-fired its effect (and the parent's setState) on
  // every render forever.
  const results = uM(() => scan?.results || [], [scan]);
  // ── Curated library of givens (owner-directed 2026-12-11) ──────────────────────────────────
  // "Let's just figure out how to differentiate between them for optics and still account for
  // the obvious just not have it front and center." The scan itself is unchanged -- every pair
  // is still compared, nothing is skipped -- but classifyObviousPair (signal-registry.js) splits
  // the RESULTS into what actually earns a spot at the top (noteworthy) vs what's mechanically
  // expected and belongs in a reference library instead (givens): recorded, browsable, not
  // competing with real findings for attention. A row keeps its obviousReason when given, so the
  // library section can show WHY, not just that it was filtered.
  const { noteworthy, givens } = uM(() => partitionByObviousness(results), [results]);
  const shown = noteworthy.slice(0, 40);
  const shownGivens = givens.slice(0, 40);

  // Dispatch #143 -- reports this tab's current results up to the parent for print/export
  // (Signals: "Scanner results table... with the underlying numbers present"). Memoized so the
  // effect only re-fires when the actual scan/config changes, not on every render (shown/results
  // above are plain consts, not memoized -- a raw array in the dep array below would re-fire every
  // render and loop with the parent's setState).
  const exportData = uM(() => ({ results, seeded, gran, minAbsR, scopeLoc, scan }),
    [results, seeded, gran, minAbsR, scopeLoc, scan]);
  uE(() => { onExportReady?.(exportData); }, [exportData, onExportReady]);

  return h('div', null,
    // Intro
    h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.6, marginBottom: 16, padding: '10px 14px', background: surf2, border: `1px solid ${bdr}`, borderRadius: 8 } },
      '🔎 ', h('b', null, 'Find hidden connections in your numbers.'), ' Meridian compares every pair of metrics you track and surfaces the ones that ', h('b', null, 'move together'), ' — when one goes up, the other reliably goes up (or down) with it. ',
      'This is a connection, ', h('b', null, 'not proof that one causes the other'), '. ',
      'It only shows pairs backed by enough data, screens out coincidences, and hides near-duplicate pairs (the same number from two sources) so the real connections stand out.'),

    // Controls
    h('div', { style: { display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' } },
      h('div', { style: { display: 'flex', gap: 6 } },
        pillBtn(gran === 'daily', () => setGran('daily'), 'Daily'),
        pillBtn(gran === 'monthly', () => setGran('monthly'), 'Monthly'),
      ),
      h('label', { style: { fontSize: 11, color: muted, display: 'flex', alignItems: 'center', gap: 4 } }, 'Min strength',
        h('select', { value: String(minAbsR), onChange: e => setMinAbsR(parseFloat(e.target.value)), style: SEL },
          [['0.3', '0.3 · moderate+'], ['0.4', '0.4 · clear+'], ['0.5', '0.5 · strong+'], ['0.6', '0.6 · very strong']].map(([v, lbl]) => h('option', { key: v, value: v }, lbl)))),
      availLocs.length > 1 && h('select', { value: scopeLoc || '', onChange: e => setScopeLoc(e.target.value || null), style: { ...SEL, color: scopeLoc ? amber : muted } },
        h('option', { value: '' }, 'All stores'),
        availLocs.map(loc => h('option', { key: loc, value: loc }, STORE_NAMES?.[loc] || `Store ${loc}`))),
      // Dispatch #169 -- product-mix items are never in the default sweep (see scanAllPairs's
      // includeItems block: top-N by volume, paired only against Calendar/Weather). Daily-only,
      // so the checkbox is disabled on the Monthly view rather than silently no-op'ing.
      h('label', {
        title: gran !== 'daily' ? 'Item Mix scan is daily-only' : 'Include your top-selling product-mix items, checked against Friday/Weekend/weather (may take longer)',
        style: { fontSize: 11, color: gran === 'daily' ? muted : 'rgba(107,114,128,.5)', display: 'flex', alignItems: 'center', gap: 5, cursor: gran === 'daily' ? 'pointer' : 'default' },
      },
        h('input', { type: 'checkbox', checked: includeItems, disabled: gran !== 'daily', onChange: e => setIncludeItems(e.target.checked), style: { cursor: gran === 'daily' ? 'pointer' : 'default' } }),
        'Item Mix'),
      h('button', { onClick: runScan, disabled: running || !ds, style: {
        marginLeft: 'auto', padding: '6px 16px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: running ? 'default' : 'pointer',
        border: `1px solid ${amber}`, background: running ? 'transparent' : 'rgba(245,158,11,.14)', color: amber, opacity: running ? 0.6 : 1,
      } }, running ? 'Scanning…' : '▶ Run scan'),
    ),

    // Summary
    scan && !scan.error && h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } },
      `Compared ${scan.tested} pairs across ${scan.metricsUsed} metrics · ${results.length} move together strongly `,
      givens.length > 0 ? `(${noteworthy.length} noteworthy, ${givens.length} already-known) · ` : '· ',
      h('span', { style: { color: grn, fontWeight: 700 } }, `${scan.fdrCount} unlikely to be a fluke`),
      noteworthy.length > 40 ? ` · showing the top 40` : '',
      scan.itemsUsed > 0 ? ` · includes ${scan.itemsUsed} product-mix items × Friday/Weekend/weather` : ''),
    scan?.error && h('div', { style: { fontSize: 12, color: red, marginBottom: 12 } }, 'Scan error: ' + scan.error),
    scan && !scan.error && !results.length && h('div', { style: { textAlign: 'center', padding: 32, color: muted, fontSize: 12, border: `1px dashed ${bdr}`, borderRadius: 8 } },
      scan.metricsUsed < 2 ? 'Not enough data loaded to compare yet — sync or upload more.' : `Nothing reached strength ${minAbsR}. Try lowering the minimum.`),
    scan && !scan.error && results.length > 0 && !noteworthy.length && h('div', { style: { textAlign: 'center', padding: 32, color: muted, fontSize: 12, border: `1px dashed ${bdr}`, borderRadius: 8 } },
      `Everything that reached strength ${minAbsR} is already a known, mechanically-expected relationship (see the library below) — nothing new to surface right now.`),

    // Bulk-select action bar (Note 8) — appears once results are shown
    shown.length > 0 && (() => {
      const selCount = shown.filter(r => sel[keyOf(r)]).length;
      const allSel = selCount === shown.length && selCount > 0;
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, fontSize: 11, color: muted } },
        h('label', { style: { display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' } },
          h('input', { type: 'checkbox', checked: allSel,
            onChange: () => setSel(allSel ? {} : Object.fromEntries(shown.map(r => [keyOf(r), true]))),
            style: { cursor: 'pointer' } }),
          allSel ? 'Deselect all' : 'Select all shown'),
        selCount > 0 && h('span', null, `${selCount} selected`),
        selCount > 0 && h('button', {
          onClick: trackSelected,
          style: { padding: '5px 12px', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: 'pointer', border: `1px solid ${amber}`, background: 'rgba(245,158,11,.14)', color: amber },
        }, `+ Track ${selCount} selected`));
    })(),

    // Result rows
    shown.map((row, i) => h('div', { key: i, style: {
      display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 6,
      background: surf2, border: `1px solid ${sel[keyOf(row)] ? amber : row.fdrSig ? 'rgba(16,185,129,.25)' : bdr}`, borderRadius: 8, flexWrap: 'wrap',
    } },
      h('input', { type: 'checkbox', checked: !!sel[keyOf(row)], onChange: () => toggleSel(keyOf(row)),
        title: 'Select to bulk-track', style: { cursor: 'pointer', flexShrink: 0 } }),
      h('div', { style: { flex: 1, minWidth: 220 } },
        h('div', { style: { fontSize: 13, fontWeight: 600 } }, `${row.xLabel}  &  ${row.yLabel}`),
        h('div', { style: { fontSize: 11, color: row.r >= 0 ? grn : 'var(--crit)', marginTop: 2 } },
          row.r >= 0 ? 'rise and fall together' : 'when one goes up, the other goes down'),
        h('div', { style: { fontSize: 10, color: muted, marginTop: 2 } }, `${row.xCat} · ${row.yCat} · based on ${row.n} data points`),
      ),
      row.crossDomain && h('span', { title: 'These two come from different parts of the business', style: { fontSize: 9, padding: '2px 6px', borderRadius: 4, background: 'rgba(96,165,250,.12)', color: blue } }, 'different areas'),
      row.divergent && h('span', { title: 'The link isn\'t a straight line — bigger swings matter more than small ones', style: { fontSize: 9, padding: '2px 6px', borderRadius: 4, background: 'rgba(245,158,11,.12)', color: amber } }, 'not a straight line'),
      row.fdrSig && h('span', { title: 'Passed the coincidence check — unlikely to be a fluke', style: { fontSize: 9, padding: '2px 6px', borderRadius: 4, background: 'rgba(16,185,129,.12)', color: grn } }, 'not a fluke ✓'),
      h('div', { style: { textAlign: 'right', minWidth: 96 } },
        h('div', { style: { fontSize: 15, fontWeight: 800, color: rColor(row.r), fontFamily: 'monospace' } }, fmtR(row.r)),
        h('div', { style: { fontSize: 9, color: muted } }, 'strength'),
      ),
      h('button', {
        onClick: () => handleTrack(row), disabled: !!tracked[row.xKey + '|' + row.yKey],
        style: { padding: '5px 10px', borderRadius: 6, fontSize: 11, cursor: 'pointer', border: `1px solid ${bdr}`, background: 'transparent',
          color: tracked[row.xKey + '|' + row.yKey] === 'done' ? grn : tracked[row.xKey + '|' + row.yKey] === 'error' ? red : muted },
      }, tracked[row.xKey + '|' + row.yKey] === 'done' ? '✓ Tracked' : tracked[row.xKey + '|' + row.yKey] === 'saving' ? '…' : tracked[row.xKey + '|' + row.yKey] === 'error' ? 'Retry' : '+ Track'),
    )),

    // ── Givens Library (owner-directed 2026-12-11) ───────────────────────────────────────────
    // Every pair that reached minAbsR but reads as mechanically expected (classifyObviousPair) --
    // recorded here, not thrown away, but collapsed by default so it never competes with a real
    // finding for attention. This is the "curated library of givens": still scanned, still
    // browsable, still trackable if you want it elsewhere, just not front-and-center.
    givens.length > 0 && h('div', { style: { marginTop: 20 } },
      h('button', {
        onClick: () => setShowGivens(s => !s),
        style: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '10px 12px',
          background: surf2, border: `1px solid ${bdr}`, borderRadius: 8, cursor: 'pointer', color: muted, fontSize: 11, fontWeight: 700, textAlign: 'left' },
      },
        h('span', null, showGivens ? '▾' : '▸'),
        h('span', null, `📚 Known relationships (${givens.length})`),
        h('span', { style: { fontWeight: 400, color: 'rgba(107,114,128,.8)' } }, '— mechanically expected, recorded for reference, not a new finding'),
      ),
      showGivens && h('div', { style: { marginTop: 8 } },
        h('div', { style: { fontSize: 10, color: muted, marginBottom: 10, lineHeight: 1.5 } },
          'These moved together strongly too, but each one has a known, mechanical reason — the correlation was guaranteed before the data existed, same as "more guests, more sales." Kept here so the reasoning is recorded, not lost.'),
        shownGivens.map((row, i) => h('div', { key: i, style: {
          display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', marginBottom: 5,
          background: 'transparent', border: `1px solid ${bdr}`, borderRadius: 8, flexWrap: 'wrap', opacity: 0.75,
        } },
          h('div', { style: { flex: 1, minWidth: 220 } },
            h('div', { style: { fontSize: 12, fontWeight: 600 } }, `${row.xLabel}  &  ${row.yLabel}`),
            h('div', { style: { fontSize: 10, color: muted, marginTop: 2, fontStyle: 'italic' } }, row.obviousReason),
            h('div', { style: { fontSize: 10, color: muted, marginTop: 2 } }, `${row.xCat} · ${row.yCat} · based on ${row.n} data points`),
          ),
          h('div', { style: { textAlign: 'right', minWidth: 70 } },
            h('div', { style: { fontSize: 13, fontWeight: 700, color: muted, fontFamily: 'monospace' } }, fmtR(row.r)),
          ),
          h('button', {
            onClick: () => handleTrack(row), disabled: !!tracked[row.xKey + '|' + row.yKey],
            style: { padding: '4px 10px', borderRadius: 6, fontSize: 10, cursor: 'pointer', border: `1px solid ${bdr}`, background: 'transparent',
              color: tracked[row.xKey + '|' + row.yKey] === 'done' ? grn : tracked[row.xKey + '|' + row.yKey] === 'error' ? red : muted },
          }, tracked[row.xKey + '|' + row.yKey] === 'done' ? '✓ Tracked' : tracked[row.xKey + '|' + row.yKey] === 'saving' ? '…' : tracked[row.xKey + '|' + row.yKey] === 'error' ? 'Retry' : '+ Track'),
        )),
        givens.length > 40 && h('div', { style: { fontSize: 10, color: muted, textAlign: 'center', marginTop: 4 } }, `showing the first 40 of ${givens.length}`),
      ),
    ),

    // Predefined signals
    h('div', { style: { marginTop: 24, marginBottom: 10, fontSize: 11, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.07em' } }, 'Predefined signals'),
    h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } }, 'Curated pairings that compute automatically from whatever data is loaded — a starting point before you scan.'),
    seeded.map(s => {
      const sig = s.sig; const r = sig?.r; const n = sig?.n || 0;
      return h('div', { key: s.id, style: { padding: '10px 12px', marginBottom: 6, background: surf2, border: `1px solid ${bdr}`, borderRadius: 8, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
        h('div', { style: { flex: 1, minWidth: 220 } },
          h('div', { style: { fontSize: 13, fontWeight: 600 } }, s.name),
          h('div', { style: { fontSize: 10, color: muted, marginTop: 2 } }, s.rationale),
        ),
        h('div', { style: { textAlign: 'right', minWidth: 90 } },
          r != null && n >= 5
            ? h('div', null,
                h('div', { style: { fontSize: 15, fontWeight: 800, color: rColor(r), fontFamily: 'monospace' } }, fmtR(r)),
                h('div', { style: { fontSize: 9, color: muted } }, `strength · ${n} points`))
            : h('div', { style: { fontSize: 11, color: muted } }, 'no data yet'),
        ),
      );
    }),
  );
}

// ── Correlations tab (dispatch #195, 2026-08-28) ────────────────────────────────
// Retired standalone panel folded in here: same layout/interaction model as the old
// MetricCorrelationExplorer (analytics.js), same CORR_TARGETS/CORR_PREDICTORS catalog, but the
// correlation math is now Scanner's own (pearson/spearman/pValueFromR/benjaminiHochberg from
// correlation-stats.js) instead of MetricCorrelationExplorer's own plain-Pearson-plus-ad-hoc-
// t-test. What changed, concretely:
//   - r itself is computed by the SAME formula either way (Pearson), so r values are identical.
//   - The old per-row "Significance" column read an uncorrected t-test on that single test in
//     isolation (t > 2.6 'strong' / > 1.96 'sig'). That's gone. In its place: a p-value for r
//     (pValueFromR) is computed for every predictor tested against this target, then
//     Benjamini-Hochberg FDR-corrects across that whole batch at once (Scanner's own default
//     alpha, .05) -- so "significant" here accounts for the fact that ~9 tests were run, not
//     just one. This is the actual guardrail: with 9 tests at alpha=.05, an uncorrected
//     significance column can and does show "strong"/"significant" on a pair that doesn't
//     survive the correction.
//   - Spearman rho is now computed alongside Pearson r for every row. A large gap between them
//     (>= .25) is flagged "non-linear" -- a relationship Pearson alone can understate.
//   - Scanner's own effect-size floor (|r| >= .35) is surfaced per row, and the "Top Findings"
//     hero card (previously gated on a bare |r| > .25) is now gated on BOTH the effect-size
//     floor AND FDR significance -- the two guardrails together, so the headline can't show a
//     correlation that fails either one.
//   - Everything else -- the per-store/per-target selection, the plain-English finding
//     sentences, the strength bars, the expandable per-metric detail, the raw-stats table -- is
//     unchanged presentation, per the "merge the engine, keep the presentation" decision
//     (memory/decisions-panel-inventory-2026-08-10.md).
// Exported for direct testability, same reasoning as ParkOepeTab's own export comment: was
// previously only reachable through SignalsPanel's internal tab-navigation state.
export function CorrelationsTab({ ds }) {
  const LOCS = uM(() => activeStoreLocs().sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b])), []);
  const [selLoc, setSelLoc] = uSt(LOCS[0]);
  const [target, setTarget] = uSt('sales');
  const [showRaw, setShowRaw] = uSt(false);
  const [expandedId, setExpandedId] = uSt(null);

  const correlations = uM(() => {
    // Auto-first per-day series (metric-source.js's metricSeries), not a raw ds.laborRows/
    // opsRows/ctrlRows join -- that was manual-upload-only, so this tab went blank on any
    // auto-only recent day (same bug, same fix, as analytics.js's computeAllCorrelations; see
    // TARGET_METRIC_KEY/PREDICTOR_METRIC_KEY's own comment in correlation-predictors.js). Full
    // history (not a recency-capped window) -- a correlation coefficient wants maximum sample
    // size, matching computeAllCorrelations' own reasoning.
    const range = { s: new Date('2000-01-01'), e: lastClosedBusinessDay() };
    const targetKey = TARGET_METRIC_KEY[target] || TARGET_METRIC_KEY.sales;
    const tSeries = metricSeries(ds, selLoc, range, targetKey);
    const dates = Object.keys(tSeries);
    if (dates.length < 10) return [];

    const scored = CORR_PREDICTORS.map(pred => {
      const predKey = PREDICTOR_METRIC_KEY[pred.id];
      const pSeries = predKey ? metricSeries(ds, selLoc, range, predKey) : {};
      const paired = dates.map(dk => ({ x: pSeries[dk], y: tSeries[dk] }))
        .filter(({ x, y }) => x != null && x > 0 && y != null && y > 0 && !isNaN(x) && !isNaN(y));
      const r = pearson(paired);
      const n = paired.length;
      return { ...pred, r, n, p: pValueFromR(r, n), paired };
    }).filter(row => row.r != null);

    benjaminiHochberg(scored, SCANNER_DEFAULT_ALPHA);

    return scored.map(row => {
      const rho = spearman(row.paired);
      return {
        ...row, rho,
        effectOk: Math.abs(row.r) >= SCANNER_DEFAULT_MIN_ABS_R,
        divergent: rho != null && Math.abs(row.r - rho) >= 0.25,
      };
    }).sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  }, [ds, selLoc, target]);

  const kbEntry = uM(() => getKB(selLoc), [selLoc]);
  const storeName = sName(selLoc);
  const targetObj = CORR_TARGETS.find(t => t.id === target);

  const strengthInfo = absR => {
    if (absR > 0.7) return { label: 'Very Strong', bars: 5, col: '#34d399', bg: 'rgba(52,211,153,.08)', bdr: 'rgba(52,211,153,.2)' };
    if (absR > 0.4) return { label: 'Moderate', bars: 3, col: '#f59e0b', bg: 'rgba(245,158,11,.08)', bdr: 'rgba(245,158,11,.2)' };
    if (absR > 0.2) return { label: 'Some Link', bars: 2, col: '#94a3b8', bg: 'rgba(148,163,184,.06)', bdr: 'rgba(148,163,184,.15)' };
    return { label: 'Minimal', bars: 1, col: '#475569', bg: 'transparent', bdr: 'var(--bdr)' };
  };

  const findingSentence = c => {
    const tL = (targetObj?.l || 'sales').toLowerCase();
    if (c.r > 0.1) return `Higher ${c.shortL} tends to occur on better-${tL} days`;
    if (c.r < -0.1) return `Lower ${c.shortL} tends to occur on better-${tL} days`;
    return `${c.shortL} shows no clear directional pattern with ${tL}`;
  };

  const srcIcon = s => s === 'ops' ? '⚡' : s === 'labor' ? '👷' : '📋';
  const srcLabel = s => s === 'ops' ? 'Operations' : s === 'labor' ? 'Labor' : 'Controls';
  // Scanner-confirmed hero: both guardrails, not just a bare |r| threshold (see header note).
  const top2 = correlations.filter(c => c.effectOk && c.fdrSig).slice(0, 2);

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },

    div({ style: { fontSize: 12, color: muted, marginBottom: 4 } },
      'Which operational metrics actually link to your results — in plain English, ranked by strength, guarded by Scanner\'s effect-size floor (|r| ≥ .35) and Benjamini–Hochberg FDR correction across every predictor tested for this target.'),

    // ── Store + target selectors ─────────────────────────────────────────
    div({ style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)' } },
      span({ style: { fontSize: 10, color: 'var(--text3)', fontWeight: 500 } }, 'Store:'),
      h(LocationSelector, {
        stores: LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
        mode: 'store', variant: 'dropdown',
        value: { level: 'store', id: selLoc },
        // No "All Stores" concept here -- correlations are inherently per-store. Picking
        // LocationSelector's "All Locations" option falls back to the first store rather than
        // an empty/undefined selLoc (there's no sane "all" reading for a single-store series).
        onChange: v => setSelLoc(v.level === 'store' ? v.id : LOCS[0]),
      }),
      span({ style: { fontSize: 10, color: 'var(--text3)', fontWeight: 500, marginLeft: 8 } }, 'What do you want to understand?'),
      ...CORR_TARGETS.map(t => btn({ key: t.id,
        style: { padding: '5px 14px', borderRadius: 'var(--r)', border: '.5px solid', fontSize: 11,
          fontWeight: target === t.id ? 700 : 400, cursor: 'pointer',
          background: target === t.id ? 'var(--adim)' : 'transparent',
          color: target === t.id ? 'var(--amber)' : 'var(--text2)',
          borderColor: target === t.id ? 'rgba(245,158,11,.4)' : 'var(--bdr)' },
        onClick: () => { setTarget(t.id); setExpandedId(null); } }, t.emoji + ' ' + t.l))
    ),

    kbEntry?.notes && div({ style: { padding: '6px 12px', background: 'rgba(96,165,250,.05)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', fontSize: 9, color: '#93c5fd', lineHeight: 1.5 } },
      '📍 ', kbEntry.notes.slice(0, 160) + (kbEntry.notes.length > 160 ? '…' : '')),

    // Empty state
    correlations.length === 0 && div({ style: { textAlign: 'center', padding: '60px 20px', color: 'var(--text3)' } },
      div({ style: { fontSize: 36, marginBottom: 12 } }, '📊'),
      div({ style: { fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 6 } }, 'No data for ' + storeName),
      div({ style: { fontSize: 11, lineHeight: 1.7 } }, 'Load an Operations Report for this store to see which metrics move the needle here. At least 10 days of data required.')
    ),

    correlations.length > 0 && div(null,

      // ── Top Findings hero card ──────────────────────────────────
      top2.length > 0 && div({ style: { background: 'rgba(245,158,11,.05)', border: '.5px solid rgba(245,158,11,.2)', borderRadius: 'var(--rl)', padding: '14px 16px', marginBottom: 12 } },
        div({ style: { fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.8px', color: 'var(--amber)', marginBottom: 10 } }, '⭐ Top Findings at ' + storeName + ' — effect-size + FDR confirmed'),
        ...top2.map((c, i) => {
          const si = strengthInfo(Math.abs(c.r));
          return div({ key: c.id, style: { display: 'flex', alignItems: 'flex-start', gap: 12, marginTop: i > 0 ? 10 : 0, paddingTop: i > 0 ? 10 : 0, borderTop: i > 0 ? '.5px solid rgba(245,158,11,.15)' : 'none' } },
            div({ style: { fontSize: 22, flexShrink: 0 } }, srcIcon(c.src)),
            div({ style: { flex: 1 } },
              div({ style: { fontSize: 12, fontWeight: 700, color: 'var(--text)', marginBottom: 3 } }, c.l),
              div({ style: { fontSize: 11, color: 'var(--text2)', lineHeight: 1.55, marginBottom: 4 } }, findingSentence(c)),
              div({ style: { fontSize: 10, color: 'var(--text3)', fontStyle: 'italic', lineHeight: 1.5 } }, c.action)
            ),
            div({ style: { flexShrink: 0, textAlign: 'right' } },
              div({ style: { fontSize: 11, fontWeight: 700, color: si.col, marginBottom: 2 } }, '● ' + si.label),
              div({ style: { fontSize: 9, color: 'var(--text3)' } }, 'Based on ' + c.n + ' days'),
              div({ style: { fontSize: 8, color: grn, marginTop: 2 } }, '✓ q=' + (c.qValue != null ? c.qValue.toFixed(3) : '—'))
            )
          );
        })
      ),

      // ── All metrics ranked ──────────────────────────────────────
      div({ style: { fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.8px', color: 'var(--text3)', marginBottom: 8, marginTop: 8 } },
        'All Metrics — Ranked by Strength of Connection'),

      div({ style: { display: 'flex', flexDirection: 'column', gap: 5 } },
        ...correlations.map((c, idx) => {
          const si = strengthInfo(Math.abs(c.r));
          const isExpanded = expandedId === c.id;
          const isTop = idx < 2 && c.effectOk && c.fdrSig;
          return div({ key: c.id, style: { border: '.5px solid ' + (isTop ? si.bdr : 'var(--bdr)'), borderRadius: 'var(--r)', overflow: 'hidden', background: isTop ? si.bg : 'var(--surf2)' } },

            div({ style: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', cursor: 'pointer' }, onClick: () => setExpandedId(isExpanded ? null : c.id) },
              div({ style: { fontSize: 18, flexShrink: 0 } }, srcIcon(c.src)),
              div({ style: { flex: 1, minWidth: 0 } },
                div({ style: { fontSize: 11, fontWeight: 600, color: 'var(--text)', marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6 } },
                  c.l,
                  c.effectOk && c.fdrSig && span({ title: 'Meets Scanner\'s effect-size floor and survives FDR correction', style: { fontSize: 9, color: grn, fontWeight: 700 } }, '✓ confirmed'),
                  c.divergent && span({ title: 'Pearson r and Spearman ρ diverge — the relationship may be non-linear', style: { fontSize: 9, color: amber, fontWeight: 700 } }, '⚠ non-linear')
                ),
                div({ style: { fontSize: 10, color: 'var(--text3)' } }, findingSentence(c))
              ),
              div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 } },
                div({ style: { display: 'flex', gap: 2 } },
                  ...Array.from({ length: 5 }, (_, i) => div({ key: i, style: { width: 7, height: 18, borderRadius: 2, background: i < si.bars ? si.col : 'rgba(148,163,184,.18)' } }))
                ),
                div({ style: { minWidth: 72, textAlign: 'right' } },
                  div({ style: { fontSize: 10, fontWeight: 700, color: si.col } }, '● ' + si.label),
                  div({ style: { fontSize: 8, color: 'var(--text3)' } }, '(' + c.n + ' days)')
                )
              ),
              div({ style: { fontSize: 12, color: 'var(--text3)', flexShrink: 0, marginLeft: 4, transition: 'transform .15s', transform: isExpanded ? 'rotate(180deg)' : 'none' } }, '▾')
            ),

            isExpanded && div({ style: { borderTop: '.5px solid var(--bdr)', padding: '12px 14px', background: 'rgba(0,0,0,.12)' } },
              div({ style: { fontSize: 11, color: 'var(--text2)', lineHeight: 1.7, marginBottom: 10 } }, c.note),
              div({ style: { background: 'rgba(245,158,11,.07)', border: '.5px solid rgba(245,158,11,.18)', borderRadius: 'var(--r)', padding: '7px 11px', fontSize: 10, color: 'var(--amber)', fontWeight: 600, lineHeight: 1.5, marginBottom: 8 } },
                '💡 What to focus on: ' + c.action),
              div({ style: { fontSize: 8, color: 'var(--text3)', fontFamily: 'var(--mono)', lineHeight: 1.8 } },
                'Source: ' + srcLabel(c.src) + '  ·  ' + c.n + ' matched days  ·  Pearson r = ' + (c.r > 0 ? '+' : '') + c.r.toFixed(3) +
                (c.rho != null ? '  ·  Spearman ρ = ' + (c.rho > 0 ? '+' : '') + c.rho.toFixed(3) : '') +
                '  ·  p = ' + (c.p != null ? c.p.toFixed(4) : 'n/a') +
                '  ·  FDR q = ' + (c.qValue != null ? c.qValue.toFixed(4) : 'n/a') +
                '  ·  ' + (c.fdrSig ? 'FDR-significant' : 'not FDR-significant') +
                (c.effectOk ? '  ·  meets effect-size floor' : '  ·  below effect-size floor'))
            )
          );
        })
      ),

      // ── Footer / raw toggle ─────────────────────────────────────
      div({ style: { marginTop: 12, padding: '10px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)' } },
        div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 } },
          div({ style: { fontSize: 10, color: 'var(--text3)', lineHeight: 1.65, flex: 1 } },
            span({ style: { fontWeight: 600, color: 'var(--text2)' } }, 'How to read this: '),
            'Strength shows how consistently a metric and your outcome move together. "Very Strong" = reliable pattern across many days. "✓ confirmed" means the pair clears Scanner\'s effect-size floor (|r| ≥ .35) AND survives Benjamini–Hochberg correction across every predictor tested for this target — the same guardrails the Scanner tab uses for its district-wide sweep. ',
            span({ style: { fontStyle: 'italic' } }, 'A strong link doesn\'t mean one causes the other — but it\'s worth investigating.')
          ),
          btn({ className: 'btn btn-sm', style: { fontSize: 9, flexShrink: 0, alignSelf: 'flex-start' }, onClick: () => setShowRaw(r => !r) },
            showRaw ? 'Hide raw stats' : '📊 Show raw statistics')
        ),
        showRaw && h('div', { style: { overflowX: 'auto', marginTop: 10 } },
          h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: 9, borderTop: '.5px solid var(--bdr)', paddingTop: 8 } },
            h('thead', null, h('tr', null,
              ...['Metric', 'Source', 'n', 'Pearson r', 'Spearman ρ', 'p', 'FDR q', 'Significance'].map((l, i) =>
                h('th', { key: i, style: { padding: '4px 8px', textAlign: i > 1 ? 'right' : 'left', color: 'var(--text3)', fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', borderBottom: '.5px solid var(--bdr)' } }, l))
            )),
            h('tbody', null, ...correlations.map(c => h('tr', { key: c.id, style: { borderBottom: '.5px solid var(--bdr)' } },
              h('td', { style: { padding: '4px 8px', color: 'var(--text2)', fontSize: 9 } }, c.l),
              h('td', { style: { padding: '4px 8px', color: 'var(--text3)', fontSize: 8 } }, srcLabel(c.src)),
              h('td', { style: { padding: '4px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' } }, c.n),
              h('td', { style: { padding: '4px 8px', textAlign: 'right', fontFamily: 'var(--mono)', fontWeight: 700, color: c.r > 0 ? '#34d399' : 'var(--crit)' } }, (c.r > 0 ? '+' : '') + c.r.toFixed(3)),
              h('td', { style: { padding: '4px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' } }, c.rho != null ? (c.rho > 0 ? '+' : '') + c.rho.toFixed(3) : '—'),
              h('td', { style: { padding: '4px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' } }, c.p != null ? c.p.toFixed(4) : '—'),
              h('td', { style: { padding: '4px 8px', textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' } }, c.qValue != null ? c.qValue.toFixed(4) : '—'),
              h('td', { style: { padding: '4px 8px', textAlign: 'right', color: c.effectOk && c.fdrSig ? '#34d399' : 'var(--text3)', fontSize: 9 } },
                c.effectOk && c.fdrSig ? '● Confirmed' : c.fdrSig ? '● FDR-sig, weak effect' : '○ Not significant')
            )))
          )
        )
      )
    )
  );
}

// ── CSAT Drivers tab (v4.535) ───────────────────────────────────────────────
// Laser-focused: what moves customer satisfaction? Uses scanCsatDrivers — the
// WITHIN-STORE correlation is the headline (each store centered on its own mean,
// so store-to-store baseline differences can't masquerade as a driver), with a
// volume-controlled partial and honest tiers. SMG data is monthly, so this runs
// at monthly grain; the engine is grain-agnostic for a future weekly stream.
const CSAT_TIER_META = {
  'slam-dunk': { label: 'Slam-dunk', color: grn,   bg: 'rgba(16,185,129,.14)', bd: 'rgba(16,185,129,.4)' },
  'strong':    { label: 'Strong',    color: amber, bg: 'rgba(245,158,11,.14)', bd: 'rgba(245,158,11,.4)' },
  'watch':     { label: 'Watch',     color: blue,  bg: 'rgba(96,165,250,.12)', bd: 'rgba(96,165,250,.3)' },
  'noise':     { label: 'Noise',     color: muted, bg: 'var(--surf2)', bd: bdr },
};
function CsatDriversTab({ ds, onTrack }) {
  const [scopeLoc, setScopeLoc] = uSt(null);
  const [running, setRunning] = uSt(false);
  const [scan, setScan] = uSt(null);
  const [outcomeFilter, setOutcomeFilter] = uSt('all');
  const [tierFilter, setTierFilter] = uSt('signal'); // 'signal' hides noise, 'all' shows it
  const [signFilter, setSignFilter] = uSt('all');     // all | pos | neg
  const [tracked, setTracked] = uSt({});
  const [saved, setSaved] = uSt([]);                  // saved-driver KB (Supabase)

  uE(() => { loadSavedCorrelations().then(setSaved).catch(() => {}); }, []);
  const curScope = scopeLoc || 'district';
  const isSaved = (driverKey, outcomeKey) => saved.some(s => s.driverKey === driverKey && s.outcomeKey === outcomeKey && s.scope === curScope);

  const hasSmg = (ds?.smgFullscale || []).length > 0;
  const availLocs = uM(() => {
    const locs = new Set();
    (ds?.smgFullscale || []).forEach(r => { if (r.loc) locs.add(normLoc(r.loc)); });
    return [...locs].sort((a, b) => (STORE_NAMES?.[a] || a).localeCompare(STORE_NAMES?.[b] || b));
  }, [ds]);

  const runScan = () => {
    setRunning(true); setScan(null);
    setTimeout(() => {
      try { setScan(scanCsatDrivers(ds, { scopeLoc })); }
      catch (e) { setScan({ error: e.message, results: [] }); }
      setRunning(false);
    }, 30);
  };

  // ★ Track → save to the CSAT-driver KB (saved_correlations), preserving the
  // within-store / partial / tier metrics so decay can be tracked over time.
  const handleTrack = async (r) => {
    const key = r.driverKey + '|' + r.csatKey;
    if (tracked[key]) return;
    setTracked(t => ({ ...t, [key]: 'saving' }));
    const existing = saved.find(s => s.driverKey === r.driverKey && s.outcomeKey === r.csatKey && s.scope === curScope);
    const rec = await saveSavedCorrelation({
      kind: 'csat', outcomeKey: r.csatKey, outcomeLabel: r.csatLabel,
      driverKey: r.driverKey, driverLabel: r.driverLabel,
      granularity: 'monthly', scope: curScope,
      withinR: r.withinR, pooledR: r.pooledR, partialR: r.partialR, spearman: r.spearman,
      n: r.n, effN: r.effN, qValue: r.qValue, tier: r.tier, direction: r.direction,
      history: existing ? existing.history : [],
    });
    if (rec) { setTracked(t => ({ ...t, [key]: 'done' })); loadSavedCorrelations().then(setSaved).catch(() => {}); }
    else setTracked(t => ({ ...t, [key]: 'error' }));
  };

  const setSavedStatus = async (s, status) => {
    setSaved(list => list.map(x => x.id === s.id ? { ...x, status } : x));
    await updateSavedCorrelation(s.id, { status });
  };
  const removeSaved = async (s) => {
    if (!(await confirmAction({ title: 'Remove this saved correlation?', body: 'It leaves your saved list for good. The Scanner can find it again.' }))) return;
    setSaved(list => list.filter(x => x.id !== s.id));
    await deleteSavedCorrelation(s.id);
  };

  const fmtR = v => v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(2);
  const fmtQ = q => q == null ? '—' : q < 0.001 ? '<0.001' : q.toFixed(3);
  const SEL = { padding: '4px 8px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: '#e5e7eb', fontSize: 11, cursor: 'pointer' };

  const results = scan?.results || [];
  const filtered = results.filter(r => {
    if (tierFilter === 'signal' && r.tier === 'noise') return false;
    if (outcomeFilter !== 'all' && r.csatKey !== outcomeFilter) return false;
    if (signFilter === 'pos' && !(r.withinR > 0)) return false;
    if (signFilter === 'neg' && !(r.withinR < 0)) return false;
    return true;
  });
  const groups = {};
  filtered.forEach(r => { (groups[r.csatKey] = groups[r.csatKey] || []).push(r); });
  const tc = scan?.tierCounts || {};

  const row = (r) => {
    const tm = CSAT_TIER_META[r.tier] || CSAT_TIER_META.noise;
    const key = r.driverKey + '|' + r.csatKey;
    const st = tracked[key];
    const alreadySaved = st === 'done' || isSaved(r.driverKey, r.csatKey);
    const signDisagree = r.spearman != null && r.withinR != null && Math.sign(r.spearman) !== Math.sign(r.withinR);
    const plain = describeDriver(r);
    const good = plain.goodBad.includes('favor');
    return h('div', { key, style: {
      display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', marginBottom: 6,
      background: surf2, border: `1px solid ${tm.bd}`, borderRadius: 8, flexWrap: 'wrap',
    } },
      h('div', { style: { flex: 1, minWidth: 260 } },
        // Plain-English headline — what moves with what, in operator language.
        h('div', { style: { fontSize: 13, fontWeight: 700, lineHeight: 1.4 } }, plain.headline,
          h('span', { style: { color: good ? grn : 'var(--crit)', fontWeight: 600 } }, ' ' + plain.goodBad)),
        // How much to trust it — plain words, no stats.
        h('div', { style: { fontSize: 11, color: muted, marginTop: 3, lineHeight: 1.5 } },
          plain.trust + ' ' + plain.coverage + (signDisagree ? " (The link isn't a straight line — bigger swings matter more than small ones.)" : '')),
        // Tiny reference line for power users; the plain text above is the point.
        h('div', { style: { fontSize: 9, color: muted, marginTop: 3, opacity: .65 } },
          `${r.driverLabel} → ${r.csatLabel} · strength ${fmtR(r.withinR)} (−1…+1) · ${r.n} store-months`),
      ),
      h('span', { title: 'Plain-English confidence: Dependable > Likely real > Worth watching > Too weak to trust', style: { fontSize: 10, fontWeight: 700, padding: '3px 9px', borderRadius: 20, background: tm.bg, color: tm.color, whiteSpace: 'nowrap' } }, plain.tierWord),
      h('button', {
        onClick: () => handleTrack(r), disabled: alreadySaved || st === 'saving',
        style: { padding: '5px 10px', borderRadius: 6, fontSize: 11, cursor: alreadySaved ? 'default' : 'pointer', border: `1px solid ${bdr}`, background: 'transparent',
          color: alreadySaved ? grn : st === 'error' ? red : muted },
      }, alreadySaved ? '✓ Saved' : st === 'saving' ? '…' : st === 'error' ? 'Retry' : '★ Save'),
    );
  };

  return h('div', null,
    // Intro / honesty box
    h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.6, marginBottom: 16, padding: '10px 14px', background: surf2, border: `1px solid ${bdr}`, borderRadius: 8 } },
      '😊 ', h('b', null, 'What actually moves your customer satisfaction?'), ' Meridian compares every operational number you track — speed, labor, food cost, controls — against each SMG guest score, and tells you in plain terms which ones move together. ',
      'It checks each store against its ', h('b', null, 'own history'), ' (so a naturally high-scoring store can\'t look like a "driver"), then ', h('b', null, 're-tests every pattern on data it hasn\'t seen'), ' and labels how much to trust it: ',
      h('b', { style: { color: grn } }, 'Dependable'), ' → ', h('b', null, 'Likely real'), ' → ', h('b', null, 'Worth watching'), ' → ', h('span', { style: { color: muted } }, 'Too weak'), '. ',
      h('b', null, 'These are patterns we noticed, not proof that one causes the other.')),

    // Saved-driver KB with decay tracking
    saved.length > 0 && h('div', { style: { marginBottom: 16, padding: '10px 12px', background: 'rgba(245,188,0,.04)', border: '1px solid rgba(245,188,0,.2)', borderRadius: 8 } },
      h('div', { style: { fontSize: 11, fontWeight: 700, color: amber, textTransform: 'uppercase', letterSpacing: '.06em', marginBottom: 8 } }, `⭐ Saved drivers (${saved.length})`),
      saved.map(s => {
        const cur = scan && (scan.results || []).find(r => r.driverKey === s.driverKey && r.csatKey === s.outcomeKey);
        const curR = cur ? cur.withinR : null;
        const dd = (curR != null && s.withinR != null) ? +(Math.abs(curR) - Math.abs(s.withinR)).toFixed(2) : null;
        const decay = dd == null ? null : dd <= -0.1 ? { t: '▼ faded', c: red } : dd >= 0.1 ? { t: '▲ strengthened', c: grn } : { t: '— holding', c: muted };
        const savedDate = (s.history && s.history.length) ? s.history[s.history.length - 1].date : '';
        return h('div', { key: s.id, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 2px', borderTop: `1px solid ${bdr}`, flexWrap: 'wrap' } },
          h('div', { style: { flex: 1, minWidth: 200 } },
            h('div', { style: { fontSize: 12, fontWeight: 600, opacity: s.status === 'dismissed' ? 0.5 : 1 } }, `${s.driverLabel} → ${s.outcomeLabel}`),
            h('div', { style: { fontSize: 10, color: muted } }, `when saved: strength ${fmtR(s.withinR)} · ${tierWord(s.tier)}${savedDate ? ' · ' + savedDate : ''}`),
          ),
          curR != null
            ? h('div', { style: { textAlign: 'right', minWidth: 84, fontFamily: 'monospace', fontSize: 11 } },
                `now ${fmtR(curR)}`, decay && h('div', { style: { fontSize: 9, color: decay.c } }, decay.t))
            : h('span', { style: { fontSize: 9, color: muted } }, 'run scan to check'),
          h('div', { style: { display: 'flex', gap: 3 } },
            ['watching', 'confirmed', 'dismissed'].map(stt => h('button', { key: stt, onClick: () => setSavedStatus(s, stt),
              style: { fontSize: 8, padding: '2px 5px', borderRadius: 4, cursor: 'pointer', border: `1px solid ${bdr}`,
                background: s.status === stt ? (stt === 'confirmed' ? 'rgba(16,185,129,.15)' : stt === 'dismissed' ? 'var(--surf2)' : 'rgba(96,165,250,.15)') : 'transparent',
                color: s.status === stt ? (stt === 'confirmed' ? grn : stt === 'dismissed' ? muted : blue) : muted } }, stt))),
          h('button', { onClick: () => removeSaved(s), title: 'Remove', style: { fontSize: 12, padding: '2px 6px', cursor: 'pointer', border: 'none', background: 'transparent', color: muted } }, '✕'),
        );
      })
    ),

    // Controls
    h('div', { style: { display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' } },
      availLocs.length > 1 && h('select', { value: scopeLoc || '', onChange: e => setScopeLoc(e.target.value || null), style: { ...SEL, color: scopeLoc ? amber : muted } },
        h('option', { value: '' }, 'All stores (within-store pooled)'),
        availLocs.map(loc => h('option', { key: loc, value: loc }, STORE_NAMES?.[loc] || `Store ${loc}`))),
      h('button', { onClick: runScan, disabled: running || !hasSmg, style: {
        marginLeft: 'auto', padding: '6px 16px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: (running || !hasSmg) ? 'default' : 'pointer',
        border: `1px solid ${amber}`, background: running ? 'transparent' : 'rgba(245,158,11,.14)', color: amber, opacity: (running || !hasSmg) ? 0.55 : 1,
      } }, running ? 'Scanning…' : '▶ Run CSAT scan'),
    ),

    // Result filters (only once we have a scan)
    scan && !scan.error && !!results.length && h('div', { style: { display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' } },
      h('label', { style: { fontSize: 11, color: muted, display: 'flex', alignItems: 'center', gap: 4 } }, 'Outcome',
        h('select', { value: outcomeFilter, onChange: e => setOutcomeFilter(e.target.value), style: SEL },
          h('option', { value: 'all' }, 'All'),
          (scan.csatOutcomes || []).map(k => h('option', { key: k, value: k }, findMetric(k)?.label || k)))),
      h('div', { style: { display: 'flex', gap: 6 } },
        pillBtn(signFilter === 'all', () => setSignFilter('all'), 'Both'),
        pillBtn(signFilter === 'pos', () => setSignFilter('pos'), '↑ Positive'),
        pillBtn(signFilter === 'neg', () => setSignFilter('neg'), '↓ Negative'),
      ),
      h('div', { style: { display: 'flex', gap: 6 } },
        pillBtn(tierFilter === 'signal', () => setTierFilter('signal'), 'Signal only'),
        pillBtn(tierFilter === 'all', () => setTierFilter('all'), 'Include noise'),
      ),
    ),

    // Summary
    scan && !scan.error && h('div', { style: { fontSize: 11, color: muted, marginBottom: 12 } },
      `Checked ${scan.tested} number-pairs across ${scan.driversTested} operational metrics and ${(scan.csatOutcomes || []).length} guest scores · `,
      h('span', { style: { color: grn, fontWeight: 700 } }, `${tc['slam-dunk'] || 0} dependable`), ' · ',
      h('span', { style: { color: amber, fontWeight: 700 } }, `${tc.strong || 0} likely real`), ' · ',
      h('span', { style: { color: blue, fontWeight: 700 } }, `${tc.watch || 0} worth watching`),
      `  ·  ${tc.noise || 0} too weak (hidden)`),
    scan?.error && h('div', { style: { fontSize: 12, color: red, marginBottom: 12 } }, 'Scan error: ' + scan.error),

    // Empty states
    !hasSmg && h('div', { style: { textAlign: 'center', padding: 40, color: muted, fontSize: 13, border: `1px dashed ${bdr}`, borderRadius: 8 } },
      h('div', { style: { fontSize: 26, marginBottom: 10 } }, '📥'),
      h('div', { style: { fontWeight: 700, marginBottom: 6 } }, 'No SMG CSAT data loaded'),
      'Upload an SMG FullScale report (Guest Voice) — monthly OSAT / B2B / Accuracy — to scan what drives it.'),
    scan && !scan.error && hasSmg && !filtered.length && h('div', { style: { textAlign: 'center', padding: 32, color: muted, fontSize: 12, border: `1px dashed ${bdr}`, borderRadius: 8 } },
      results.length ? 'No drivers in the selected tiers/filters. Try "Include noise" or clear the outcome filter.'
        : 'No drivers cleared the sample floor yet — more months of SMG history will surface relationships.'),

    // Grouped results
    (scan?.csatOutcomes || []).filter(k => groups[k]?.length).map(k => h('div', { key: k, style: { marginBottom: 18 } },
      h('div', { style: { fontSize: 12, fontWeight: 800, color: amber, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 } },
        (findMetric(k)?.label || k),
        h('span', { style: { fontSize: 10, fontWeight: 600, color: muted } }, `${groups[k].length} driver${groups[k].length !== 1 ? 's' : ''}`)),
      groups[k].map(row),
    )),

    // Footer note
    scan && !scan.error && !!filtered.length && h('div', { style: { marginTop: 8, fontSize: 10, color: muted, lineHeight: 1.6 } },
      '★ Save keeps a pattern in your watch-list; Meridian re-checks it every time new data lands and warns you if it fades. ',
      'What the confidence labels mean: ', h('b', { style: { color: grn } }, 'Dependable'), ' = strong and confirmed on data it hadn\'t seen. ',
      h('b', null, 'Likely real'), ' = strong, just needs one more confirmation. ',
      h('b', null, 'Worth watching'), ' = an early lead worth keeping an eye on. ',
      h('span', { style: { color: muted } }, 'Too weak'), ' = probably just noise, don\'t act on it. ',
      'The “strength” number runs −1 to +1: the further from 0, the tighter the two move together.'),
  );
}

// ── Print / Export (dispatch #143) ──────────────────────────────────────────────────────────────
// Reuses this session's established pattern (dispatch #122/#129/#134/#136): a full, scroll-
// independent printable HTML document + CSV/JSON export (ExportDropdown), scoped to whichever tab
// is active when triggered -- "Scanner results table, or Signal Lab's configured signals, or
// LiveOps" per the dispatch, plus Built-in and Graveyard (their data is already computed in the
// parent's own scope, so covering them costs nothing extra). Every builder below reads the SAME
// values the tab already renders on screen (displaySignals/activeDefs+labSignals directly; the
// Scanner/LiveOps tabs' own internal results via the onExportReady callback those two components
// report through) -- never a second hand-recomputation that could drift from what's on screen.

// ── Built-in tab ──
function builtinExportSpec(displaySignals, filterDomain, filterLoc) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = displaySignals.map(sig => ({
    Signal: sig.name, Domain: sig.domain || '—', Strength: sig.r != null ? sig.r.toFixed(3) : '—',
    'Data Points': sig.n || 0, Status: sig.confirmed ? 'Confirmed' : Math.abs(sig.r || 0) >= 0.30 ? 'Plausible' : 'No effect',
    Description: sig.description || '',
  }));
  const scopeStr = (filterLoc ? (STORE_NAMES?.[filterLoc] || filterLoc) : 'All stores') + (filterDomain ? ` · ${filterDomain}` : '');
  return { rows, columns: ['Signal', 'Domain', 'Strength', 'Data Points', 'Status', 'Description'].map(k => ({ key: k, label: k })),
    title: `Signals — Built-in — ${scopeStr}`, filename: `signals-builtin-${today}` };
}
function builtinPrintHtml(displaySignals, filterDomain, filterLoc) {
  const scopeStr = (filterLoc ? (STORE_NAMES?.[filterLoc] || filterLoc) : 'All stores') + (filterDomain ? ` · domain: ${filterDomain}` : ' · all domains');
  const rows = displaySignals.map(sig => [
    esc(sig.name),
    sig.domain ? esc(sig.domain.replace('_', ' ')) : '—',
    `<b>${sig.r != null ? (sig.r >= 0 ? '+' : '') + sig.r.toFixed(3) : '—'}</b>`,
    sig.n || 0,
    sig.confirmed ? '<span style="color:#10b981;font-weight:700">Confirmed</span>' : Math.abs(sig.r || 0) >= 0.30 ? '<span style="color:#f59e0b">Plausible</span>' : 'No effect',
    esc(sig.description || ''),
  ]);
  return reportShell('Built-in Signals', scopeStr,
    reportSection(`${displaySignals.length} signal${displaySignals.length === 1 ? '' : 's'}`,
      reportTable(['Signal', 'Domain', 'Strength', 'Data Points', 'Status', 'Description'], rows)));
}

// ── Signal Lab tab ──
function labExportSpec(activeDefs, labSignals) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = activeDefs.map(def => {
    const sig = labSignals[def.id];
    return {
      Signal: def.name, 'X Metric': def.xMetric, 'Y Metric': def.yMetric, Granularity: def.granularity || '—',
      Scope: def.scope || 'district', Strength: sig?.r != null ? sig.r.toFixed(3) : '—', 'Data Points': sig?.n || 0,
      Status: def.status, Votes: def.votes || 0,
    };
  });
  return { rows, columns: ['Signal', 'X Metric', 'Y Metric', 'Granularity', 'Scope', 'Strength', 'Data Points', 'Status', 'Votes'].map(k => ({ key: k, label: k })),
    title: `Signals — Signal Lab (${activeDefs.length} configured)`, filename: `signals-lab-${today}` };
}
function labPrintHtml(activeDefs, labSignals) {
  const rows = activeDefs.map(def => {
    const sig = labSignals[def.id];
    return [
      esc(def.name), esc(def.xMetric) + ' → ' + esc(def.yMetric), def.granularity || '—', esc(def.scope || 'district'),
      `<b>${sig?.r != null ? (sig.r >= 0 ? '+' : '') + sig.r.toFixed(3) : '—'}</b>`, sig?.n || 0,
      esc(def.status), def.votes || 0,
    ];
  });
  return reportShell('Signal Lab', `${activeDefs.length} custom signal${activeDefs.length === 1 ? '' : 's'} configured`,
    reportSection('Your signals', reportTable(['Signal', 'X → Y', 'Granularity', 'Scope', 'Strength', 'Data Points', 'Status', 'Votes'], rows)));
}

// ── Graveyard tab ──
function graveyardExportSpec(defs) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = defs.map(def => ({
    Signal: def.name, 'X Metric': def.xMetric, 'Y Metric': def.yMetric,
    'Last Strength': def.latest_r != null ? def.latest_r.toFixed(3) : '—', 'Last N': def.latest_n || 0,
  }));
  return { rows, columns: ['Signal', 'X Metric', 'Y Metric', 'Last Strength', 'Last N'].map(k => ({ key: k, label: k })),
    title: `Signals — Graveyard (${defs.length} retired)`, filename: `signals-graveyard-${today}` };
}
function graveyardPrintHtml(defs) {
  const rows = defs.map(def => [
    esc(def.name), esc(def.xMetric) + ' → ' + esc(def.yMetric),
    def.latest_r != null ? (def.latest_r >= 0 ? '+' : '') + def.latest_r.toFixed(3) : '—', def.latest_n || 0,
  ]);
  return reportShell('Signal Graveyard', `${defs.length} retired signal${defs.length === 1 ? '' : 's'}`,
    reportSection('Retired signals', reportTable(['Signal', 'X → Y', 'Last Strength', 'Last N'], rows)));
}

// ── Scanner tab -- data lifted from ScannerTab via onExportReady (see that component) ──
function scannerExportSpec(data) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = (data.results || []).map(r => ({
    'Metric X': r.xLabel, 'Metric Y': r.yLabel, Strength: r.r != null ? r.r.toFixed(3) : '—', 'Data Points': r.n,
    'Not a Fluke (FDR)': r.fdrSig ? 'Yes' : 'No', 'Cross-Domain': r.crossDomain ? 'Yes' : 'No', 'Non-Linear': r.divergent ? 'Yes' : 'No',
  }));
  const scopeStr = (data.scopeLoc ? (STORE_NAMES?.[data.scopeLoc] || data.scopeLoc) : 'All stores') + ` · ${data.gran} · min strength ${data.minAbsR}`;
  return { rows, columns: ['Metric X', 'Metric Y', 'Strength', 'Data Points', 'Not a Fluke (FDR)', 'Cross-Domain', 'Non-Linear'].map(k => ({ key: k, label: k })),
    title: `Signals — Scanner — ${scopeStr}`, filename: `signals-scanner-${today}` };
}
function scannerPrintHtml(data) {
  const scan = data.scan;
  const scopeStr = (data.scopeLoc ? (STORE_NAMES?.[data.scopeLoc] || data.scopeLoc) : 'All stores') + ` · ${data.gran} granularity · min strength ${data.minAbsR}`;
  const summary = scan && !scan.error
    ? `Compared ${scan.tested} pairs across ${scan.metricsUsed} metrics · ${(data.results || []).length} move together strongly · ${scan.fdrCount} unlikely to be a fluke`
    : 'No scan run yet.';
  const rows = (data.results || []).map(r => [
    esc(r.xLabel) + ' &amp; ' + esc(r.yLabel),
    `<b style="color:${Math.abs(r.r || 0) >= 0.6 ? '#10b981' : Math.abs(r.r || 0) >= 0.4 ? '#f59e0b' : '#6b7280'}">${r.r != null ? (r.r >= 0 ? '+' : '') + r.r.toFixed(3) : '—'}</b>`,
    r.n,
    r.fdrSig ? '<span style="color:#10b981">✓ not a fluke</span>' : '',
    [r.crossDomain && 'different areas', r.divergent && 'not a straight line'].filter(Boolean).join(', ') || '—',
  ]);
  const seededRows = (data.seeded || []).filter(s => s.sig?.r != null && (s.sig?.n || 0) >= 5).map(s => [
    esc(s.name), esc(s.rationale || ''), `<b>${s.sig.r >= 0 ? '+' : ''}${s.sig.r.toFixed(3)}</b>`, s.sig.n,
  ]);
  return reportShell('Scanner', scopeStr + ' — ' + summary,
    reportSection(`Discovered pairs (${(data.results || []).length})`,
      reportTable(['Metrics', 'Strength', 'Data Points', 'FDR', 'Notes'], rows)) +
    reportSection(`Predefined signals (${seededRows.length} with data)`,
      reportTable(['Signal', 'Rationale', 'Strength', 'Data Points'], seededRows)));
}

// ── LiveOps tab -- data lifted from LiveOpsTab via onExportReady (see that component) ──
// Exported (2026-12-11, Live Ops relocation) so the new standalone src/views/live-ops.js panel
// can reuse these verbatim for its own export/print toolbar instead of duplicating the logic --
// LiveOpsTab itself stays here too, unmoved, so both files import it from this one source.
export function liveOpsExportSpec(data) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = (data.stores || []).map(s => ({
    Store: s.storeName, 'Product Sales': s.salesTotal != null ? Math.round(s.salesTotal) : '—',
    'Sales Pace %': s.salesPct != null ? s.salesPct.toFixed(2) : '—',
    'OEPE (s)': s.oepeSec != null ? Math.round(s.oepeSec) : '—',
    'R2P (s)': s.r2pSec != null ? Math.round(s.r2pSec) : '—',
    'KVS (s)': s.kvsSec != null ? Math.round(s.kvsSec) : '—',
    'DT Parked %': s.parkPct != null ? s.parkPct.toFixed(2) : '—',
    'Labor vs Need %': s.laborPct != null ? s.laborPct.toFixed(2) : '—',
    'Labor %': s.laborCostPct != null ? s.laborCostPct.toFixed(2) : '—',
    TPPH: s.tpph != null ? s.tpph.toFixed(2) : '—',
    '2nd Side Usage %': s.accRate != null ? s.accRate.toFixed(2) : '—', Alerts: alertCount(s),
  }));
  return { rows, columns: ['Store', 'Product Sales', 'Sales Pace %', 'OEPE (s)', 'R2P (s)', 'KVS (s)', 'DT Parked %', 'Labor vs Need %', 'Labor %', 'TPPH', '2nd Side Usage %', 'Alerts'].map(k => ({ key: k, label: k })),
    title: `Daily Activity Feed — ${data.date}`, filename: `daily-activity-feed-${data.date}` };
}
export function liveOpsPrintHtml(data) {
  const rows = [...(data.stores || [])].sort((a, b) => alertCount(b) - alertCount(a) || a.storeName.localeCompare(b.storeName)).map(s => {
    const r2pBands = secBands('tR2p', s.key);
    const kvsBands = secBands('tKvst', s.key);
    const tgt = DEFAULT_TARGETS[s.key];
    return [
      esc(s.storeName),
      s.salesTotal != null ? `$${Math.round(s.salesTotal).toLocaleString('en-US')}` : '—',
      s.salesPct != null ? `<b style="color:${paceColor(s.salesPct)}">${s.salesPct.toFixed(2)}%</b>` : '—',
      s.oepeSec != null ? `<b style="color:${speedColor(s.oepeSec)}">${Math.round(s.oepeSec)}s</b>` : '—',
      s.r2pSec != null ? `<b style="color:${secColor(s.r2pSec, r2pBands)}">${Math.round(s.r2pSec)}s</b>` : '—',
      s.kvsSec != null ? `<b style="color:${secColor(s.kvsSec, kvsBands)}">${Math.round(s.kvsSec)}s</b>` : '—',
      s.parkPct != null ? `<b style="color:${tgt?.tPark != null ? targetColor(s.parkPct / 100, tgt.tPark, true) : muted}">${s.parkPct.toFixed(2)}%</b>` : '—',
      s.laborPct != null ? `<b style="color:${laborColor(s.laborPct)}">${s.laborPct.toFixed(2)}%</b>` : '—',
      s.laborCostPct != null ? `<b style="color:${tgt?.tLabor != null ? targetColor(s.laborCostPct / 100, tgt.tLabor, true) : muted}">${s.laborCostPct.toFixed(2)}%</b>` : '—',
      s.tpph != null ? `<b style="color:${tgt?.tTpph != null ? targetColor(s.tpph, tgt.tTpph, false) : muted}">${s.tpph.toFixed(2)}</b>` : '—',
      s.accRate != null ? `<b style="color:${accColor(s.accRate)}">${s.accRate.toFixed(2)}%</b>` : '—',
      alertCount(s) || '—',
    ];
  });
  const p = data.planPace;
  const heroCard = (label, val, color) => `<div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px">
    <div style="font-size:10px;font-weight:700;letter-spacing:.06em;color:#6b7280;text-transform:uppercase;margin-bottom:5px">${esc(label)}</div>
    <div style="font-size:18px;font-weight:800;color:${color || '#0f172a'}">${esc(val)}</div>
  </div>`;
  const heroSection = p ? `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px">
      ${heroCard('Pace vs Plan ($)', p.pacePct != null ? p.pacePct.toFixed(2) + '%' : '—', p.pacePct != null ? (p.pacePct >= 100 ? '#10b981' : p.pacePct >= 95 ? '#f59e0b' : '#ef4444') : null)}
      ${p.hasGC ? heroCard('Pace vs Plan (GC)', p.gcPacePct != null ? p.gcPacePct.toFixed(2) + '%' : '—', p.gcPacePct != null ? (p.gcPacePct >= 100 ? '#10b981' : p.gcPacePct >= 95 ? '#f59e0b' : '#ef4444') : null) : ''}
      ${heroCard('Projected EOD', '$' + Math.round(p.projectedEOD).toLocaleString('en-US'))}
      ${heroCard('Full-Day Plan', '$' + Math.round(p.fullProj).toLocaleString('en-US'))}
    </div>` : '';
  const anomalyRows = (data.anomalies || []).map(a => [esc(STORE_NAMES?.[a.key] || `Store ${a.key}`), a.slot, (a.pace >= 100 ? '+' : '') + Math.round(a.pace - 100) + '%']);
  return reportShell('Daily Activity Feed', `${data.date} · ${(data.stores || []).length} stores`,
    (heroSection ? reportSection('District Pace vs Plan', heroSection) : '') +
    reportSection('Store Status', reportTable(['Store', 'Product Sales', 'Sales Pace', 'OEPE', 'R2P', 'KVS', 'DT Parked %', 'Labor vs Need', 'Labor %', 'TPPH', '2nd Side Usage', 'Alerts'], rows)) +
    (anomalyRows.length ? reportSection('Baseline Anomalies', reportTable(['Store', 'Hour Slot', 'vs Mean'], anomalyRows)) : ''));
}

// Valid Signals tabs, for the initialTab guard below — same "validate against a known list"
// pattern as PlanningHubPanel/SchedulingHubPanel's initialTab (App.js). 'corr' added dispatch
// #195: the retired corr-explorer panel redirects here via App.js's signalsInitialTab.
// 'liveops' REMOVED 2026-12-11 -- Live Ops relocated to its own standalone panel
// (src/views/live-ops.js / panel-registry.js id 'live-ops'); it is no longer a Signals tab at
// all. 'projacc' (Projection Accuracy) is now the default/fallback landing tab below -- the next
// tab in the row, and an actual correlation/analytics tab, unlike Live Ops ever was.
const SIGNALS_TAB_IDS = ['projacc', 'parkoepe', 'controls', 'builtin', 'lab', 'scanner', 'corr', 'csat', 'graveyard'];

// Analyst-grade tabs gated by the `analytics.signalsLab` permission key (task #88 Stage 2,
// owner-approved 2026-12-06 -- memory/master-rbac-release-recommendation-2026-12-05.md §2): Store
// and Patch keep the Signals panel (Projection Accuracy/Park×OEPE/Store Controls/Correlations/
// CSAT Drivers are in every tier's default set) but not Scanner / Signal Lab, which §2 puts at
// District/Executive altitude. Graveyard is Signal Lab's own archive (retired custom signal
// defs) -- showing it without Lab would be a tab of orphaned Lab output, so it rides the same
// gate. A whole-panel disabledPanels entry can't express this split, which is exactly why
// §1/§4.4 called for a tab-level gate here.
export const SIGNALS_ANALYST_TAB_IDS = ['lab', 'scanner', 'graveyard'];

/** The tabs a caller may open. `canSeeAnalystTabs` defaults to FALSE (fail closed, same direction
 *  as hasPermission) -- App.js always passes perm('analytics.signalsLab'). */
export function visibleSignalsTabIds(canSeeAnalystTabs) {
  return canSeeAnalystTabs ? SIGNALS_TAB_IDS : SIGNALS_TAB_IDS.filter(t => !SIGNALS_ANALYST_TAB_IDS.includes(t));
}

export function SignalsPanel({ ds, stores, signals, customSignalDefs, customSignals, onCustomDefsChange, darRows, refreshDar, initialTab, canSeeAnalystTabs = false }) {
  const allowedTabs = visibleSignalsTabIds(canSeeAnalystTabs);
  // An initialTab the caller can't see (e.g. App.js's modal==='scanner' deep link for a GM) lands
  // on Projection Accuracy instead (was Live Ops before its 2026-12-11 relocation) -- same
  // fallback an unknown tab id already got.
  // `tab` is DERIVED, not the raw state, so a permission that drops mid-session (View-As-Role
  // switching from VP to GM with Scanner open) can never keep rendering a now-forbidden tab.
  const [tabState, setTab] = uSt(allowedTabs.includes(initialTab) ? initialTab : 'projacc');
  const tab = allowedTabs.includes(tabState) ? tabState : 'projacc';
  const [expanded, setExpanded] = uSt(null);
  const [filterDomain, setFilterDomain] = uSt(null);
  const [filterLoc, setFilterLoc] = uSt(null);
  const [localDefs, setLocalDefs] = uSt(customSignalDefs || []);
  const [promoteTarget, setPromoteTarget] = uSt(null);

  uE(() => { setLocalDefs(customSignalDefs || []); }, [customSignalDefs]);
  // The Compliance metrics (signal-registry.js, source 'complianceAuditDailyRows') are a lazy-fill source since the startup audit (2026-12-18, lever 2):
  // fetched when a tab that evaluates the registry opens, not at startup.
  uE(() => { if (tab === 'lab' || tab === 'scanner' || tab === 'builtin' || tab === 'corr') ensureLazyFill('complianceAuditDailyRows'); }, [tab]);

  const activeDefs = uM(() => localDefs.filter(d => d.status !== 'graveyard'), [localDefs]);
  const graveyardCount = uM(() => localDefs.filter(d => d.status === 'graveyard').length, [localDefs]);

  // All known stores (2026-09-07, backlog `labor_rows` sweep) -- was the SignalsPanel-wide
  // location filter (used across every tab, LiveOps included, which reads the fully-automated
  // qsr_daily_activity stream and never touches laborRows/schedRows/opsRows at all), so a
  // cloud-only store didn't even appear in its own tab's filter dropdown. Same fix as
  // SignalBuilder/ScannerTab above.
  // View As Role scoping (2026-12-06, dispatch #88 follow-up) -- this used to always enumerate
  // activeStoreLocs() regardless of a `stores` prop (SignalsPanel didn't even accept
  // one), so this panel-wide location filter -- and the Projection Accuracy tab it's also passed
  // into as `stores` below -- could reach any store in the company even while an admin was
  // simulating a lower role's narrower scope. Derive from the new `stores` prop instead,
  // falling back to the full company list when no prop is given (defensive only; the real
  // App.js render site always passes the role-scoped list now). Same fix shape as
  // district-lens.js. NOTE: ScannerTab/CorrelationsTab/SignalBuilder/CsatDriversTab/
  // StoreControlsTab each still compute their OWN independent availLocs/LOCS straight off
  // STORE_NAMES and are not wired to this prop -- a separate, deeper fix (those tabs don't
  // accept a `stores` prop at all today), flagged but out of scope here.
  const availLocs = uM(
    () => (stores === undefined ? activeStoreLocs().map(l => ({ loc: l })) : (stores || []))
      .filter(s => /^\d+$/.test(s.loc)).map(s => s.loc)
      .sort((a, b) => STORE_NAMES[a].localeCompare(STORE_NAMES[b])),
    [stores]
  );

  const filteredDs = uM(() => {
    if (!filterLoc) return ds;
    const keep = r => normLoc(r?.loc) === filterLoc;
    return { ...ds, laborRows: (ds?.laborRows || []).filter(keep), schedRows: (ds?.schedRows || []).filter(keep), opsRows: (ds?.opsRows || []).filter(keep), fobRows: (ds?.fobRows || []).filter(keep), exceptionRows: (ds?.exceptionRows || []).filter(keep), smgFullscale: (ds?.smgFullscale || []).filter(keep) };
  }, [ds, filterLoc]);

  const baseSignals = uM(() => {
    if (!filterLoc) return signals || [];
    try { return computeInsights(filteredDs); } catch { return []; }
  }, [filteredDs, filterLoc, signals]);

  const displaySignals = uM(() => !filterDomain ? baseSignals : baseSignals.filter(s => s.domain === filterDomain), [baseSignals, filterDomain]);
  const confirmedCount = displaySignals.filter(s => s.confirmed).length;
  const plausibleCount = displaySignals.filter(s => !s.confirmed && Math.abs(s.r || 0) >= 0.30).length;
  const hasData = (ds?.laborRows?.length || 0) >= 30 || (ds?.fobRows?.length || 0) >= 5 || (ds?.schedRows?.length || 0) >= 20;

  // Compute custom signals live for Signal Lab display
  const labSignals = uM(() => {
    if (!activeDefs.length || !ds) return {};
    const out = {};
    for (const def of activeDefs) {
      try { out[def.id] = computeCustomSignal(def, ds); } catch {}
    }
    return out;
  }, [activeDefs, ds]);

  const mutateLocalDefs = uCB((next) => {
    setLocalDefs(next);
    onCustomDefsChange?.(next);
  }, [onCustomDefsChange]);

  const handleNewSignal = uCB(def => {
    mutateLocalDefs([...localDefs, def]);
    setTab('lab');
    setExpanded(null);
  }, [localDefs, mutateLocalDefs]);

  const handlePromote = uCB(async (def, sig, demote) => {
    if (demote) {
      const updated = await updateCustomSignal(def.id, { status: 'active', promoted_to: [] });
      if (updated) mutateLocalDefs(localDefs.map(d => d.id === def.id ? { ...d, status: 'active', promoted_to: [] } : d));
      return;
    }
    setPromoteTarget({ def, sig });
  }, [localDefs, mutateLocalDefs]);

  const confirmPromote = uCB(async (selectedModules) => {
    const { def } = promoteTarget;
    const updated = await updateCustomSignal(def.id, { status: 'promoted', promoted_to: selectedModules });
    if (updated) mutateLocalDefs(localDefs.map(d => d.id === def.id ? { ...d, status: 'promoted', promoted_to: selectedModules } : d));
    setPromoteTarget(null);
  }, [promoteTarget, localDefs, mutateLocalDefs]);

  const handleRetire = uCB(async (def) => {
    const sig = labSignals[def.id];
    const updated = await updateCustomSignal(def.id, { status: 'graveyard', latest_r: sig?.r, latest_n: sig?.n });
    if (updated) mutateLocalDefs(localDefs.map(d => d.id === def.id ? { ...d, status: 'graveyard', latest_r: sig?.r, latest_n: sig?.n } : d));
  }, [localDefs, labSignals, mutateLocalDefs]);

  const handleRestore = uCB(async (def) => {
    const updated = await updateCustomSignal(def.id, { status: 'active' });
    if (updated) mutateLocalDefs(localDefs.map(d => d.id === def.id ? { ...d, status: 'active' } : d));
  }, [localDefs, mutateLocalDefs]);

  const handleVote = uCB(async (def) => {
    const updated = await updateCustomSignal(def.id, { votes: (def.votes || 0) + 1 });
    if (updated) mutateLocalDefs(localDefs.map(d => d.id === def.id ? { ...d, votes: (d.votes || 0) + 1 } : d));
  }, [localDefs, mutateLocalDefs]);

  const handleDelete = uCB(async (def) => {
    if (!confirm(`Delete signal "${def.name}"? This cannot be undone.`)) return;
    const updated = await updateCustomSignal(def.id, { status: 'graveyard' });
    if (updated) mutateLocalDefs(localDefs.map(d => d.id === def.id ? { ...d, status: 'graveyard' } : d));
  }, [localDefs, mutateLocalDefs]);

  const TAB_STYLE = (active, danger) => ({
    padding: '6px 16px', borderRadius: '99px', fontSize: 12, fontWeight: active ? 700 : 400, cursor: 'pointer',
    border: `1px solid ${active ? (danger ? 'rgba(239,68,68,.4)' : 'rgba(245,158,11,.45)') : bdr}`,
    background: active ? (danger ? 'rgba(239,68,68,.08)' : 'rgba(245,158,11,.1)') : 'transparent',
    color: active ? (danger ? red : amber) : muted,
  });

  // Dispatch #143 -- print/export, scoped to whichever tab is currently active. Scanner reports
  // its own current data up via onExportReady (its internal state isn't lifted here otherwise);
  // Built-in/Signal Lab/Graveyard read directly from state already computed in this component's
  // own scope. exportSpec/printHtml are null on a tab with no export builder (Projection
  // Accuracy/Park×OEPE/CSAT Drivers) or before a tab has reported data yet (Scanner before a
  // scan has run) -- the toolbar below hides itself then.
  // liveOpsData/liveOps* branches REMOVED 2026-12-11 -- Live Ops (and its own export/print
  // toolbar) moved to the standalone src/views/live-ops.js panel; see panel-registry.js's
  // 'live-ops' entry.
  const [scannerData, setScannerData] = uSt(null);

  const exportSpec = uM(() => {
    if (tab === 'builtin') return displaySignals.length ? builtinExportSpec(displaySignals, filterDomain, filterLoc) : null;
    if (tab === 'lab') return activeDefs.length ? labExportSpec(activeDefs, labSignals) : null;
    if (tab === 'graveyard') { const defs = localDefs.filter(d => d.status === 'graveyard'); return defs.length ? graveyardExportSpec(defs) : null; }
    if (tab === 'scanner') return scannerData && scannerData.results.length ? scannerExportSpec(scannerData) : null;
    return null;
  }, [tab, displaySignals, filterDomain, filterLoc, activeDefs, labSignals, localDefs, scannerData]);

  const handlePrintReport = uCB(() => {
    let html = null;
    if (tab === 'builtin') html = builtinPrintHtml(displaySignals, filterDomain, filterLoc);
    else if (tab === 'lab') html = labPrintHtml(activeDefs, labSignals);
    else if (tab === 'graveyard') html = graveyardPrintHtml(localDefs.filter(d => d.status === 'graveyard'));
    else if (tab === 'scanner' && scannerData) html = scannerPrintHtml(scannerData);
    if (!html) return;
    printHtml(html, { autoPrint: false });
  }, [tab, displaySignals, filterDomain, filterLoc, activeDefs, labSignals, localDefs, scannerData]);

  return h('div', { style: { padding: 16, maxWidth: 920, margin: '0 auto' } },
    promoteTarget && h(PromoteModal, { def: promoteTarget.def, sig: promoteTarget.sig, onConfirm: confirmPromote, onCancel: () => setPromoteTarget(null) }),

    // Header
    h('div', { style: { marginBottom: 16 } },
      h('div', { style: { fontSize: 11, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', color: amber, marginBottom: 4 } }, 'Intelligence'),
      h('div', { style: { display: 'flex', alignItems: 'center' } },
        h('div', { style: { fontFamily: "'Syne',sans-serif", fontSize: 22, fontWeight: 900, letterSpacing: '-.03em' } }, 'Signals'),
        h(InfoIcon, { articleKey: 'signals_guide' })),
      h('div', { style: { fontSize: 12, color: muted, marginTop: 4 } }, 'Find which of your numbers move together. Built-in links run automatically; build your own in Signal Lab; or let the 🔎 Scanner surface them for you.'),
    ),

    // Tab bar
    // ⚡ Live Ops button REMOVED 2026-12-11 -- relocated to its own standalone panel (see the
    // 'live-ops' panel-registry entry and src/views/live-ops.js's header comment).
    h('div', { style: { display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' } },
      h('button', { onClick: () => setTab('projacc'), style: TAB_STYLE(tab === 'projacc') }, '📐 Projection Accuracy'),
      h('button', { onClick: () => setTab('parkoepe'), style: TAB_STYLE(tab === 'parkoepe') }, '🅿️ Park × OEPE'),
      h('button', { onClick: () => setTab('controls'), style: TAB_STYLE(tab === 'controls') }, '🎛️ Store Controls'),
      h('button', { onClick: () => setTab('builtin'), style: TAB_STYLE(tab === 'builtin') }, `Built-in (${(signals || []).length})`),
      canSeeAnalystTabs && h('button', { onClick: () => setTab('lab'), style: TAB_STYLE(tab === 'lab') }, `Signal Lab${activeDefs.length ? ` (${activeDefs.length})` : ''}`),
      canSeeAnalystTabs && h('button', { onClick: () => setTab('scanner'), style: TAB_STYLE(tab === 'scanner') }, '🔎 Scanner'),
      h('button', { onClick: () => setTab('corr'), style: TAB_STYLE(tab === 'corr') }, '🔗 Correlations'),
      h('button', { onClick: () => setTab('csat'), style: TAB_STYLE(tab === 'csat') }, '😊 CSAT Drivers'),
      canSeeAnalystTabs && h('button', { onClick: () => setTab('graveyard'), style: TAB_STYLE(tab === 'graveyard', true) }, `⚰ Graveyard${graveyardCount ? ` (${graveyardCount})` : ''}`),
    ),

    // Dispatch #143 -- print/export toolbar for the active tab. Hidden entirely when the active
    // tab has no export builder or no data yet (exportSpec is null) -- matches every other panel's
    // "hide until there's something to export" convention.
    exportSpec && h('div', { style: { display: 'flex', gap: 8, marginBottom: 16, justifyContent: 'flex-end' } },
      h(React.Suspense, {
        fallback: h('button', { style: { fontSize: 11, padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, opacity: .5 }, disabled: true }, '⬇ Export') },
        h(LazyExportDropdown, { rows: exportSpec.rows, columns: exportSpec.columns, title: exportSpec.title, filename: exportSpec.filename }),
      ),
      h('button', { onClick: handlePrintReport, style: { fontSize: 11, padding: '5px 12px', borderRadius: 6, border: `1px solid ${bdr}`, background: 'transparent', color: muted, cursor: 'pointer' } }, '🖨 Print Report'),
    ),

    // ── LIVE OPS TAB ─────────────────────────────────────────────────────────
    // REMOVED 2026-12-11 -- relocated to the standalone 'live-ops' panel
    // (src/views/live-ops.js's LiveOpsPanel, routed via App.js's routePanel==='live-ops' case).
    // LiveOpsTab itself is unmoved (still defined above in this file) and is now imported
    // directly by live-ops.js instead of rendered here.

    // ── PROJECTION ACCURACY TAB ──────────────────────────────────────────────
    tab === 'projacc' && h(ProjectionAccuracyTab, { stores: availLocs }),

    // ── PARK × OEPE QUADRANT TAB (#181) ──────────────────────────────────────
    tab === 'parkoepe' && h(ParkOepeTab, { ds }),

    // ── STORE CONTROLS TAB ────────────────────────────────────────────────────
    tab === 'controls' && h(StoreControlsTab, null),

    // ── BUILT-IN TAB ──────────────────────────────────────────────────────────
    tab === 'builtin' && h('div', null,
      h('div', { style: { display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' } },
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
          DOMAINS.map(d => pillBtn(filterDomain === d.key, () => setFilterDomain(d.key), d.label))
        ),
        availLocs.length > 1 && h('select', {
          value: filterLoc || '', onChange: e => setFilterLoc(e.target.value || null),
          style: { marginLeft: 'auto', padding: '4px 8px', borderRadius: 6, background: '#1a1f2e', border: `1px solid ${bdr}`, color: filterLoc ? amber : muted, fontSize: 11, cursor: 'pointer' },
        },
          h('option', { value: '' }, 'All stores'),
          availLocs.map(loc => h('option', { key: loc, value: loc }, STORE_NAMES?.[loc] || `Store ${loc}`))
        ),
      ),
      baseSignals.length > 0 && h('div', { style: { display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap', alignItems: 'center' } },
        filterLoc && h('div', { style: { fontSize: 11, color: blue, fontWeight: 600 } }, `📍 ${STORE_NAMES?.[filterLoc] || `Store ${filterLoc}`} analysis`),
        h('div', { style: { padding: '5px 12px', borderRadius: '99px', background: 'rgba(16,185,129,.1)', border: '1px solid rgba(16,185,129,.25)', fontSize: 12, fontWeight: 700, color: grn } }, confirmedCount + ' out of range'),
        h('div', { style: { padding: '5px 12px', borderRadius: '99px', background: 'rgba(245,158,11,.1)', border: '1px solid rgba(245,158,11,.25)', fontSize: 12, fontWeight: 700, color: amber } }, plausibleCount + ' within tolerance'),
        h('div', { style: { padding: '5px 12px', borderRadius: '99px', background: surf2, border: `1px solid ${bdr}`, fontSize: 12, color: muted } }, (displaySignals.length - confirmedCount - plausibleCount) + ' no effect'),
      ),
      h(DataReadiness, { ds }),
      h(CascadeChain, { signals: baseSignals }),
      !displaySignals.length && h('div', { style: { textAlign: 'center', padding: 48, color: muted, fontSize: 13, border: `1px dashed ${bdr}`, borderRadius: 8 } },
        h('div', { style: { fontSize: 28, marginBottom: 12 } }, hasData ? '🔍' : '📡'),
        h('div', { style: { fontWeight: 700, marginBottom: 8, fontSize: 14 } }, filterDomain ? `No ${filterDomain.replace('_', ' ')} signals yet` : hasData ? 'No patterns detected yet' : 'No data loaded'),
        hasData
          ? h('div', { style: { lineHeight: 1.7, maxWidth: 480, margin: '0 auto' } }, filterDomain ? 'Try "All" or upload more data.' : 'Upload additional months of history — more data increases signal confidence.')
          : 'Upload Labor Analysis, Operations Reports, and LifeLenz data to start detecting patterns.',
      ),
      displaySignals.map(sig => h(SignalCard, { key: sig.id, sig, expanded, onToggle: () => setExpanded(expanded === sig.id ? null : sig.id) })),
      h('div', { style: { marginTop: 16, fontSize: 10, color: muted, lineHeight: 1.6 } },
        '⚙ "Strength" runs 0 to 1 — the higher, the more tightly the two move together. Strong link = 0.50+ (with 20+ data points), Some link = 0.30–0.49, No real link = under 0.30. Recomputes after every upload.',
      ),
    ),

    // ── SIGNAL LAB TAB ────────────────────────────────────────────────────────
    tab === 'lab' && h('div', null,
      h('div', { style: { fontSize: 11, color: muted, lineHeight: 1.6, marginBottom: 16, padding: '10px 14px', background: surf2, border: `1px solid ${bdr}`, borderRadius: 8 } },
        '🧪 Signal Lab — pick any two of your numbers and Meridian tracks whether they move together. ',
        'Saved signals re-check themselves after every upload and build up history over time. ',
        'Once a link proves strong (strength 0.50+ with 20+ data points), you can put it to work in Projections, the Morning Brief, and SAGE.'),
      h(SignalBuilder, { ds, onSave: handleNewSignal, existingDefs: localDefs }),
      activeDefs.length === 0 && h('div', { style: { textAlign: 'center', padding: '32px 24px', color: muted, fontSize: 12, border: `1px dashed ${bdr}`, borderRadius: 8 } },
        h('div', { style: { fontSize: 24, marginBottom: 10 } }, '🔬'),
        h('div', { style: { fontWeight: 700, marginBottom: 6 } }, 'No custom signals yet'),
        'Use the builder above to set up your first one.',
      ),
      activeDefs.length > 0 && (() => {
        const givenCount = activeDefs.filter(d => classifyObviousPair(d.xMetric, d.yMetric)).length;
        return h('div', { style: { marginBottom: 12, fontSize: 11, fontWeight: 700, color: muted, textTransform: 'uppercase', letterSpacing: '.07em' } },
          `Your signals (${activeDefs.length})`,
          givenCount > 0 && h('span', { style: { fontWeight: 400, textTransform: 'none', letterSpacing: 'normal' } }, ` — ${activeDefs.length - givenCount} noteworthy, ${givenCount} known (📚)`));
      })(),
      activeDefs.map(def => h(CustomSignalCard, {
        key: def.id, def, sig: labSignals[def.id] || null, expanded,
        onToggle: () => setExpanded(expanded === def.id ? null : def.id),
        onPromote: handlePromote, onRetire: handleRetire, onVote: handleVote, onDelete: handleDelete,
      })),
    ),

    // ── SCANNER TAB ───────────────────────────────────────────────────────────
    tab === 'scanner' && h(ScannerTab, { ds, onTrack: handleNewSignal, onExportReady: setScannerData }),
    tab === 'corr' && h(CorrelationsTab, { ds }),

    // ── CSAT DRIVERS TAB ──────────────────────────────────────────────────────
    tab === 'csat' && h(CsatDriversTab, { ds, onTrack: handleNewSignal }),

    // ── GRAVEYARD TAB ─────────────────────────────────────────────────────────
    tab === 'graveyard' && h(GraveyardTab, { defs: localDefs, onRestore: handleRestore }),
  );
}
