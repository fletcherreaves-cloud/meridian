// @ts-nocheck
// ── Visit Readiness panel ─────────────────────────────────────────────────────
// Per-store readiness for a PACE graded visit (CFV / RGRV / EcoSure), from the
// operational metrics Meridian tracks daily. Ranked most-at-risk first so the owner
// coaches the right stores before the (mostly unannounced) visit. Transparent: every
// score shows its driving metrics (actual vs the store's own target).
import * as React from 'react';
import { computeVisitReadiness, analyzeGradedVisits, srcMeta, daysSince, activeVisitSuspension } from '../engine/visit-readiness.js';
import { readinessReportHTML, readinessAuditCSV, reportFileBase, fmtMetric } from './visit-readiness-report.js';
import { STORE_NAMES, INV_ORG_COORDS, sName, supervisorGroups, activeStoreLocs } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, useCustomLocationGroups } from '../components/PanelControls.js';
import { printHtml } from '../utils/print-html.js';
import { InfoIcon } from '../engine/forecast.js';
import { alertTone } from '../components/PersonBadge.js';

const h = React.createElement;
const BAND = { 'ready': { c: '#10b981', l: 'Ready' }, 'watch': { c: '#f59e0b', l: 'Watch' }, 'at-risk': { c: '#ef4444', l: 'At risk' } };
// Dispatch #69 — renamed from "FS"/"Food Safety": this flag reads stat variance % and raw
// waste %, which has zero overlap with what an EcoSure Food Safety visit actually assesses
// (memory/finding-food-safety-2026-what-is-actually-measured.md). "W&V" for Waste & variance.
const FS = { low: { c: '#10b981', l: 'W&V low' }, watch: { c: '#f59e0b', l: 'W&V watch' }, elevated: { c: '#ef4444', l: 'W&V elevated' }, unknown: { c: '#6b7280', l: 'W&V n/a' } };
// Follow-on to dispatch #231 / memory/finding-ecosure-propel-api-2026-08-22.md (2026-09-12):
// when computeVisitReadiness has a CURRENT real EcoSure result for a store (fsSource:
// 'ecosure'), the badge must say so plainly -- "W&V" is a deliberately hedged label for a
// heuristic proxy (dispatch #69's own point), and reusing it for a real, dated audit result
// would UNDER-state a genuine finding exactly the way the proxy used to OVER-state a fake one.
// Same color ramp as FS above (readers already know red=elevated/amber=watch/green=low) so
// only the wording, not the visual language, needs to change.
const FS_ECO = { low: { c: '#10b981', l: 'EcoSure: Pass' }, watch: { c: '#f59e0b', l: 'EcoSure: Watch' }, elevated: { c: '#ef4444', l: 'EcoSure: CRITICAL' }, unknown: { c: '#6b7280', l: 'EcoSure: n/a' } };
const fsBadge = s => (s.fsSource === 'ecosure' ? FS_ECO : FS)[s.fsFlag];

// Bold-fill badge treatment (owner-directed 2026-11-09, "Today vs Bolder" study) — this panel's
// existing severity palette (ready/watch/at-risk/unknown, both BAND and FS/FS_ECO above) is
// already a 1:1 match for meridian.css's good/warn/crit tokens, so this just redirects the
// on-screen badges from the old ~18% alpha tint to the new solid-fill classes. 'unknown' isn't a
// severity, so it falls back to a solid neutral gray rather than joining the crit/warn/good set.
// ⚠️ Daybreak crispening pass (2026-12-13) — this map was reading `var(--good)`/`var(--warn)`
// directly, the exact AA-contrast bug the Solid-fill "Pastel vs Pop" pass (v6.035,
// memory/plan-daybreak-rollout-2026-12-09.md) found and fixed for `StatusPill` by introducing
// `--good-fill`/`--warn-fill`: `--good`/`--warn` are overridden to darker, TEXT/BORDER-tuned
// values in `html[data-theme="daybreak"][data-mode="light"]` (the DEFAULT theme/mode) —
// `#06231a` text on that darker `--good` (#15803D) measures 3.31:1, `#1a1200` on that darker
// `--warn` (#B45309) measures 3.70:1, both below the 4.5:1 AA floor at this size — and this
// panel's live ready/watch/at-risk badges were rendering exactly that failing pair on the
// default theme, not a dormant unused class like `.badge-ok`/`.badge-warn` in meridian.css.
// `--good-fill`/`--warn-fill` are the fixed, theme-independent values (`--good-fill:#10b981`,
// `--warn-fill:#f59e0b` — meridian.css `:root`) `StatusPill` already uses; swapping to them here
// is the same fix, applied to the one other live call site that had the bug.
const BADGE_FILL = {
  '#10b981': { bg: 'var(--good-fill)', fg: 'var(--on-good-fill)' },
  '#f59e0b': { bg: 'var(--warn-fill)', fg: 'var(--on-gold-fill)' },
  '#ef4444': { bg: 'var(--crit-fill)', fg: 'var(--on-crit-fill)' },
  '#6b7280': { bg: '#6b7280', fg: '#fff' },
};
const badgeFill = c => BADGE_FILL[c] || { bg: c, fg: '#fff' };

// One formatter for screen, print and CSV (imported from the report module) so a value
// never reads differently depending on where you looked at it.
const fmt = fmtMetric;
const scoreColor = s => s == null ? '#6b7280' : s >= 85 ? '#10b981' : s >= 70 ? '#f59e0b' : '#ef4444';
const pct2 = v => v == null ? '—' : (v * 100).toFixed(2) + '%';

// Push a built report to the browser: print window for HTML, download for CSV.
// `shareTitle` (Sous Chef rollout, 2026-12-10) is optional so printStoreReport below -- which
// has its own natural per-store title -- can opt in too without a second function.
function openPrint(html, shareTitle) {
  printHtml(html, shareTitle ? { share: { title: shareTitle } } : undefined);
}
function downloadCsv(text, filename) {
  const blob = new Blob([text], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  a.click(); URL.revokeObjectURL(url);
}

// ── Actionable per-store coaching report (Notes 23 #10 / Notes 25) ─────────────
// A print/PDF one-pager the owner can send a store: where it stands, WHY, and the
// specific corrections ranked by impact. Matches the app's workbook aesthetic.
function storeReportHTML(s) {
  const esc = t => String(t == null ? '' : t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const b = BAND[s.band], fs = fsBadge(s);
  // Reuse the per-store exemption computeVisitReadiness already derived (inferred Process-to-
  // Cure stores keep a real score/coaching report even while the district-wide window below
  // is active for everyone else) rather than re-deriving suspension state from scratch here.
  const susp = s.visitsSuspended ? activeVisitSuspension() : null;
  const date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  // Score breakdown doubles as the calibration trail: nominal weight, the effective
  // weight after renormalizing over the areas that had data, and the points contributed.
  const subRow = (a) => `<tr${a.excluded ? ' style="color:#aaa"' : ''}><td>${esc(a.label)}</td>
      <td class="n">${(a.weight * 100).toFixed(2)}%</td>
      <td class="n">${a.excluded ? '0.00% (dropped)' : (a.effWeight * 100).toFixed(2) + '%'}</td>
      <td class="n" style="color:${scoreColor(a.score)};font-weight:700">${a.score == null ? '—' : a.score.toFixed(1)}</td>
      <td class="n"><b>${a.contribution == null ? '—' : a.contribution.toFixed(2)}</b></td>
      <td>${a.excluded ? 'no data — weight redistributed' : esc((a.drivers || []).map(d => d.label.split('(')[0].trim()).join(', '))}</td></tr>`;
  const driverRow = d => {
    const good = d.score >= 0.85;
    const m = srcMeta(d.source);
    return `<tr><td>${esc(d.label)}</td><td class="n">${esc(fmt(d.actual, d.unit))}</td><td class="n">${esc(fmt(d.target, d.unit))}</td>
      <td class="sm">${esc(d.basis?.label || '')} · ${esc(d.basis?.ref || '')}</td>
      <td class="sm">${esc(d.toleranceLabel || '')}, 0 at ${esc(fmt(d.zeroAt, d.unit))}</td>
      <td class="n">${d.score == null ? '—' : d.score.toFixed(3)}</td>
      <td class="sm">${esc(m.system)} · ${esc(m.report)} (${esc(m.feed)})<br>${d.monthly ? 'latest month' : (d.obs + ' days')} · as of ${esc(d.asOf || '—')}</td>
      <td class="${good ? 'ok' : d.score >= 0.6 ? 'warn' : 'bad'}">${good ? 'On target' : d.score >= 0.6 ? 'Close' : 'Off target'}</td></tr>`;
  };
  const contribTotal = (s.audit || []).reduce((t, a) => t + (a.contribution || 0), 0);
  const notMeasured = (s.notMeasured || []).length
    ? `<div class="gap"><b>Not measured (${s.notMeasured.length})</b> — excluded from the area means above, never estimated:
        <ul>${s.notMeasured.map(mi => `<li>${esc(mi.label)} — ${esc(mi.reason)}</li>`).join('')}</ul></div>` : '';
  // Recommended focus = the worst 3 drivers, phrased as actions.
  const focus = (s.topDrivers || []).filter(d => d.score < 0.85).slice(0, 3)
    .map(d => `<li><b>${esc(d.label.split('(')[0].trim())}</b> — currently ${esc(fmt(d.actual, d.unit))}, target ${esc(fmt(d.target, d.unit))}. Close this gap to lift readiness.</li>`).join('');
  const lv = s.lastVisit ? `Last actual visit: ${esc(s.lastVisit.type || 'visit')} ${s.lastVisit.score.toFixed(2)}%${s.lastVisit.pass === false ? ' (did not pass)' : s.lastVisit.pass ? ' (pass)' : ''}${s.lastVisit.dateISO ? ' · ' + esc(s.lastVisit.dateISO) : ''}${s.lastVisit.criticalFailCount ? ` · ${s.lastVisit.criticalFailCount} CRITICAL FAIL${s.lastVisit.criticalFailCount > 1 ? 'S' : ''}` : ''}` : 'No recent actual graded visit on record.';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Visit Readiness coaching report — ${esc(sName(s.loc))} — ${new Date().toISOString().slice(0, 10)}</title><style>
    body{font-family:Arial,Helvetica,sans-serif;color:#111;max-width:860px;margin:32px auto;font-size:12px;line-height:1.5}
    h1{font-size:20px;margin:0 0 2px}.sub{color:#666;font-size:11px;margin-bottom:14px}
    .score{display:inline-block;font-size:34px;font-weight:800;color:${b.c};line-height:1}
    .band{display:inline-block;padding:3px 10px;border-radius:5px;color:#fff;background:${b.c};font-weight:700;font-size:12px;vertical-align:super;margin-left:8px}
    .fs{display:inline-block;padding:2px 8px;border-radius:5px;font-weight:700;font-size:11px;margin-left:6px;border:1px solid ${fs.c};color:${fs.c}}
    .verdict{background:#eef7ff;border:1px solid #4a90d9;border-radius:6px;padding:10px 12px;margin:12px 0 0;font-weight:700}
    .why{background:#fff8e1;border:1px solid #f5bc00;border-radius:6px;padding:10px 12px;margin:12px 0}
    h2{font-size:14px;border-bottom:2px solid #f5bc00;padding-bottom:4px;margin:20px 0 8px}
    table{border-collapse:collapse;width:100%;margin:6px 0}th{background:#f5bc00;color:#111;text-align:left;padding:5px 9px;font-size:11px}
    td{border:1px solid #ddd;padding:5px 9px}.n{text-align:right;font-variant-numeric:tabular-nums}
    td.ok{color:#0a7d38;font-weight:700}td.warn{color:#b26a00;font-weight:700}td.bad{color:#c0261b;font-weight:700}
    td.sm{font-size:9px;color:#666;line-height:1.35}tr.tot td{border-top:1.5px solid #111;background:#fffaea}
    .gap{border:1px solid #e0c9a0;background:#fdf7ee;border-radius:5px;padding:7px 10px;margin:8px 0;font-size:10px}
    .gap ul{margin:4px 0 0 16px;padding:0}
    ol{margin:6px 0 6px 18px}li{margin:4px 0}.foot{color:#888;font-size:10px;margin-top:18px;border-top:1px solid #eee;padding-top:8px}
    @media print{body{margin:16px}}
  </style></head><body>
    <h1>${esc(sName(s.loc))}</h1>
    <div class="sub">Visit Readiness coaching report · ${date}</div>
    ${susp ? `<div class="gap" style="border-color:#c9a000;background:#fff8e1"><b>⏸ ${esc(susp.label)}</b> — ${esc(susp.reason)} No CFV/RGR score or coaching action is shown below through ${esc(susp.end)}. EcoSure and the metrics below keep updating in case the program resumes.</div>`
      : `<div><span class="score">${Math.round(s.readiness)}</span><span class="band">${b.l}</span><span class="fs">${fs.l.replace('W&V', 'Waste & variance:')}</span>
      ${s.coverage < 1 ? `<span style="color:#999;font-size:11px;margin-left:8px">${(s.coverage * 100).toFixed(2)}% data coverage</span>` : ''}</div>
    ${s.verdict ? `<div class="verdict"><b>Coaching action:</b> ${esc(s.verdict)}</div>` : ''}`}
    <div class="why"><b>Why:</b> ${esc(s.why || '')}</div>
    <h2>Recommended focus</h2>
    ${focus ? `<ol>${focus}</ol>` : '<p>No material gaps — hold the standard and stay visit-ready.</p>'}
    <h2>How this score was built</h2>
    <table><tr><th>Area</th><th>Nominal weight</th><th>Effective weight</th><th>Area score</th><th>Contribution</th><th>Measured on</th></tr>
      ${(s.audit || []).map(subRow).join('')}
      <tr class="tot"><td colspan="4">Readiness = Σ contributions</td><td class="n"><b>${contribTotal.toFixed(2)}</b></td><td class="sm">reported ${s.readiness.toFixed(1)} (±0.01 rounding)</td></tr></table>
    <p style="font-size:10px;color:#666;margin:2px 0 0">Effective weight = nominal weight ÷ the sum of the nominal weights of the areas that had data. Only areas with data are scored; their weight is redistributed, and the data-coverage figure above is that ratio.</p>
    <h2>Metric detail — actual, target, and where each number came from</h2>
    <table><tr><th>Metric</th><th>Actual</th><th>Target</th><th>Target basis</th><th>Tolerance</th><th>Score</th><th>Source / freshness</th><th>Status</th></tr>
      ${(s.audit || []).flatMap(a => (a.drivers || [])).map(driverRow).join('') || '<tr><td colspan="8">No metric resolved for this store.</td></tr>'}</table>
    ${notMeasured}
    <p style="margin-top:10px">${lv}</p>
    <div class="foot">Meridian · Readiness is a directional early-warning from daily operating metrics (Speed 35 / Accuracy 30 / Quality 20 / Leadership 15), each scored against this store's own target where one exists — not an official predicted visit score. Cleanliness, Health &amp; Safety and food-safety criticals have no daily-data proxy and are excluded; the waste & variance flag shown above is a waste/holding proxy and has no overlap with a Food Safety assessment. Printed ${new Date().toISOString().slice(0, 10)}.</div>
  </body></html>`;
}
function printStoreReport(s) {
  printHtml(storeReportHTML(s), { share: { title: `Visit Readiness — ${sName(s.loc)}` } });
}

// Dispatch (2026-09-11) — McDonald's canceled all CFV and RGR graded visits for the
// remainder of 2026 (owner-notified). The composite below predicts CFV/RGRV readiness
// specifically (engine/visit-readiness.js's own VISIT_SUSPENSIONS comment explains why
// there's no separate CFV-only/RGR-only score to hide instead), so while a suspension is
// active the whole per-store score/band is replaced with a neutral "Suspended" state —
// this banner is the one place that explains why, so every row doesn't have to repeat it.
function SuspensionBanner({ susp, inCureCount }) {
  if (!susp) return null;
  // Daybreak pass (2026-12-13) -- was a hardcoded, non-token `#fff3cd`/`#111` pastel-yellow card,
  // not a theme token at all (so it rendered an unchanged bright-yellow-on-black-text box even on
  // a dark surface) -- the "never ad-hoc colors, never hardcode outside the token system" rule
  // CLAUDE.md's theme section already states, applied here to a card that had never been checked
  // against it. Now the same warn-tone solid fill every other converted banner in this pass uses.
  const { bg, fg } = alertTone('warn');
  return h('div', { style: { fontSize: 11.5, color: fg, lineHeight: 1.6, marginBottom: 14, padding: '10px 12px', background: bg, borderRadius: 8, display: 'flex', gap: 8, alignItems: 'flex-start' } },
    h('span', { style: { fontSize: 15 } }, '⏸'),
    h('div', null,
      h('b', null, susp.label), ` — ${susp.reason} `,
      `Per-store readiness below shows "Suspended" (no CFV/RGR visit expected through ${susp.end}) instead of the usual readiness band. `,
      'EcoSure Food Safety visits and the Waste & variance flag are unaffected, and the underlying ops metrics keep updating so the program can resume seamlessly.',
      inCureCount > 0 && h('span', null, ` ${inCureCount} store${inCureCount > 1 ? 's' : ''} inferred to be in Operations Process to Cure ${inCureCount > 1 ? 'are' : 'is'} exempt from this suspension below and keep${inCureCount > 1 ? '' : 's'} a real readiness score — McDonald's own exception for restaurants in Cure.`)));
}

// Dispatch #77 -- exported so Top/Bottom Performers (top-bottom-performers.js) can reuse the
// house bar style instead of re-implementing it, per the dispatch's explicit "reuse what
// exists" instruction. Score is expected 0-100; callers ranking a non-percentage metric (a
// dollar figure, a seconds figure) must first normalize to that scale themselves.
export function Bar({ score, w = 60 }) {
  return h('div', { style: { width: w, height: 6, borderRadius: 3, background: 'var(--bdr)', overflow: 'hidden', display: 'inline-block', verticalAlign: 'middle' } },
    h('div', { style: { width: (score == null ? 0 : Math.max(2, score)) + '%', height: '100%', background: scoreColor(score) } }));
}

// Dispatch #118 -- fixed widths shared between StoreListHeader and every StoreRow's own
// columns, so the header cells sit directly above the data they label instead of drifting.
const STORE_SCORE_W = 44;
const STAT_COL_W = 58;
const STATS = [['speed', 'Speed'], ['accuracy', 'Accuracy'], ['quality', 'Quality'], ['leadership', 'Leadership']];
const DAYS_SINCE_W = 64;
const CHEVRON_W = 14;

// One stat's bar + score, stacked vertically -- paired with StoreListHeader's matching
// STAT_COL_W column so Speed/Accuracy/Quality/Leadership are named ONCE, in the header,
// instead of repeating an inline label on every single row (dispatch #118).
function StatCol({ sc }) {
  return h('div', { style: { width: STAT_COL_W, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 } },
    h(Bar, { score: sc, w: 54 }),
    h('span', { style: { fontFamily: 'var(--mono)', fontSize: 10, color: scoreColor(sc) } }, sc == null ? '—' : Math.round(sc)));
}

// Real header row for the main per-store list -- reuses the exact fixed widths StoreRow's
// own columns use below, so each header cell sits directly over its matching data column at
// any wrap width (dispatch #118; the list previously had no header at all).
function StoreListHeader() {
  const label = { fontSize: 9, fontWeight: 800, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' };
  return h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, padding: '6px 12px', flexWrap: 'wrap', background: 'var(--surf2)', borderBottom: '.5px solid var(--bdr)' } },
    h('div', { style: { ...label, width: STORE_SCORE_W, textAlign: 'center' } }, 'Score'),
    h('div', { style: { ...label, flex: 1, minWidth: 150 } }, 'Store'),
    h('div', { style: { display: 'flex', gap: 8 } },
      ...STATS.map(([key, l]) => h('div', { key, style: { ...label, width: STAT_COL_W, textAlign: 'center' } }, l))),
    h('div', { style: { ...label, width: DAYS_SINCE_W, textAlign: 'center' } }, 'Days since visit'),
    h('div', { style: { width: CHEVRON_W } }));
}

function StoreRow({ s, suspended, expanded, onToggle }) {
  const b = BAND[s.band]; const fs = fsBadge(s);
  const dsl = daysSince(s.lastVisit?.ms);
  // While CFV/RGR is suspended (see SuspensionBanner), the headline score/band/verdict —
  // all of which read as "here's how you'll do on your next graded visit" — are replaced
  // with a neutral marker so nobody coaches toward a visit that isn't happening. The
  // underlying data (subs, topDrivers, calibration audit below) is untouched and still
  // expands normally — diagnostic depth stays, only the visit-specific headline changes.
  const suspColor = '#8a6d00';
  return h('div', { style: { borderTop: '.5px solid var(--bdr)' } },
    h('div', { onClick: onToggle, style: { display: 'flex', alignItems: 'center', gap: 12, padding: '9px 12px', cursor: 'pointer', flexWrap: 'wrap' } },
      h('div', { style: { width: STORE_SCORE_W, textAlign: 'center' } },
        suspended
          ? h('div', { style: { fontSize: 11, fontWeight: 900, color: suspColor, lineHeight: 1.2 } }, '⏸')
          : h('div', { style: { fontSize: 19, fontWeight: 900, fontFamily: 'var(--mono)', color: b.c, lineHeight: 1 } }, Math.round(s.readiness)),
        h('div', { style: { fontSize: 7, color: 'var(--text3)', textTransform: 'uppercase' } }, 'ready')),
      h('div', { style: { flex: 1, minWidth: 150 } },
        h('div', { style: { fontSize: 12, fontWeight: 700 } }, sName(s.loc)),
        // Dispatch28 -- the decision line, on the DEFAULT (collapsed) surface, not behind the
        // expand click: "the default surface of any panel states what to do, in one line, in
        // restaurant words" (CLAUDE.md). The supporting number/comparison (`s.why`, below) stays
        // reachable in the expanded detail -- this doesn't replace it, per the standing rule's
        // explicit both/and.
        !suspended && s.verdict && h('div', { style: { fontSize: 11, fontWeight: 600, color: b.c, marginTop: 2 } }, s.verdict),
        h('div', { style: { display: 'flex', gap: 6, marginTop: 3, alignItems: 'center', flexWrap: 'wrap' } },
          suspended
            // Daybreak crispening (2026-12-13) — was a 13%-alpha tint of suspColor over its own
            // text color (the exact faded/pastel shape this pass targets); suspColor isn't one
            // of BAND/FS's severity hex keys, so badgeFill's own fallback (solid fill, white
            // text) applies here, same as everywhere else in this row already reads its badge
            // colors through badgeFill rather than hand-rolling a background.
            ? h('span', { style: { fontSize: 9, fontWeight: 800, padding: '1px 6px', borderRadius: 4, color: badgeFill(suspColor).fg, background: badgeFill(suspColor).bg } }, 'Suspended — no visit scheduled')
            : h('span', { style: { fontSize: 9, fontWeight: 800, padding: '1px 6px', borderRadius: 4, color: badgeFill(b.c).fg, background: badgeFill(b.c).bg } }, b.l),
          h('span', { style: { fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: 4, color: badgeFill(fs.c).fg, background: badgeFill(fs.c).bg } }, fs.l),
          s.coverage < 1 && h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, (s.coverage * 100).toFixed(2) + '% data'),
          s.lastVisit && h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, `last ${s.lastVisit.type || 'visit'} ${s.lastVisit.score.toFixed(2)}%${s.lastVisit.pass === false ? ' ✗' : ''}`),
          // Critical fail count surfaced SEPARATELY from score, per the EcoSure finding's own
          // explicit instruction — a store can rank well on score while holding a critical.
          // Daybreak crispening (2026-12-13) — these three badges were hardcoded hex + a '22'
          // alpha suffix (the same faded/pastel shape already converted above and app-wide);
          // '#ef4444'/'#f59e0b' are already real keys in BADGE_FILL above, so this reuses it
          // rather than hand-rolling a 4th hex-alpha pair in the same row.
          s.lastVisit?.criticalFailCount > 0 && h('span', { title: 'Critical fail(s) on the last EcoSure visit — cited regardless of overall score', style: { fontSize: 9, fontWeight: 800, padding: '1px 6px', borderRadius: 4, color: badgeFill('#ef4444').fg, background: badgeFill('#ef4444').bg } }, `⚠ ${s.lastVisit.criticalFailCount} critical`),
          // Inferred, never official — see computeProcessToCureStatus's own comment for exactly
          // what this can and cannot see. Shown even while suspended=true for this store, since
          // the whole point is that this store is the exception to the suspension.
          s.processToCure?.inCure && h('span', { title: s.processToCure.qualifyingVisits.map(v => `${v.dateISO} ${v.reason}`).join(' · '), style: { fontSize: 9, fontWeight: 800, padding: '1px 6px', borderRadius: 4, color: badgeFill('#ef4444').fg, background: badgeFill('#ef4444').bg } }, `⚠ Process to Cure (inferred, ${s.processToCure.count} qualifying visits)`),
          !s.processToCure?.inCure && s.processToCure?.mandatorySupportVisitDue && h('span', { title: s.processToCure.qualifyingVisits.map(v => `${v.dateISO} ${v.reason}`).join(' · '), style: { fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: 4, color: badgeFill('#f59e0b').fg, background: badgeFill('#f59e0b').bg } }, 'Mandatory support visit due (inferred)'))),
      h('div', { style: { display: 'flex', gap: 8 } },
        ...STATS.map(([key]) => h(StatCol, { key, sc: s.subs[key].score }))),
      h('div', { style: { width: DAYS_SINCE_W, textAlign: 'center', fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, color: 'var(--text2)' } },
        dsl == null ? '—' : dsl + 'd'),
      h('span', { style: { width: CHEVRON_W, textAlign: 'center', color: 'var(--text3)', fontSize: 11 } }, expanded ? '▲' : '▼')),
    expanded && h('div', { style: { padding: '4px 12px 12px 56px' } },
      h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 9 } },
        // Daybreak crispening (2026-12-13) — was a whole-box 6%-alpha tint of the band color
        // (nearly invisible on a light surface, the exact bug class the white-alpha ratchet
        // guards against for the white case and this ticket targets more broadly for any color).
        // Same "neutral surface + solid left accent bar" shape already applied repeatedly
        // elsewhere (at-a-glance.js's Labor/FOB rows, item.alert row, FlagBadge, etc.) — the
        // band color stays legible as an accent bar + the "Why:" label, not smeared across a
        // washed-out background.
        s.why && h('div', { style: { flex: 1, fontSize: 11, color: 'var(--text)', lineHeight: 1.5, padding: '8px 10px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderLeft: '3px solid ' + b.c, borderRadius: 6 } },
          h('span', { style: { fontWeight: 700, color: b.c } }, 'Why: '), s.why),
        h('button', { className: 'btn btn-sm', title: 'Print / PDF a coaching one-pager for this store', style: { fontSize: 10, flexShrink: 0, whiteSpace: 'nowrap' }, onClick: (e) => { e.stopPropagation(); printStoreReport(s); } }, '📄 Coaching report')),
      h('div', { style: { fontSize: 9, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 5 } }, 'Top risk drivers (actual vs target)'),
      s.topDrivers.map(d => h('div', { key: d.key, style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, padding: '2px 0' } },
        h('span', { style: { flex: 1, color: 'var(--text2)' } }, d.label),
        h('span', { style: { fontFamily: 'var(--mono)', color: scoreColor(d.score * 100) } }, fmt(d.actual, d.unit)),
        h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, 'tgt ' + fmt(d.target, d.unit)),
        h(Bar, { score: d.score * 100, w: 44 }))),
      !s.topDrivers.length && h('div', { style: { fontSize: 11, color: 'var(--text3)' } }, 'No metric data loaded for this store.'),
      h(StoreAudit, { s })));
}

// ── On-screen calibration audit (metric-provenance directive) ─────────────────
// The composite made re-derivable without leaving the panel: per area its nominal
// weight, the effective weight after renormalizing over the areas that had data, the
// area score and the points it contributed (Σ = readiness), then every metric with the
// target it was graded against, HOW that target was resolved, the tolerance, the source
// feed and the as-of date — plus everything that could NOT be measured.
function StoreAudit({ s }) {
  const { useState } = React;
  const [open, setOpen] = useState(false);
  const th = { textAlign: 'left', fontSize: 8.5, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', padding: '3px 6px', fontWeight: 700 };
  const td = { fontSize: 10, padding: '3px 6px', borderTop: '.5px solid var(--bdr)', verticalAlign: 'top' };
  const tdN = { ...td, textAlign: 'right', fontFamily: 'var(--mono)' };
  const total = (s.audit || []).reduce((t, a) => t + (a.contribution || 0), 0);
  return h('div', { style: { marginTop: 10, border: '.5px solid var(--bdr)', borderRadius: 6, overflow: 'hidden' } },
    h('div', { onClick: (e) => { e.stopPropagation(); setOpen(o => !o); },
      style: { display: 'flex', alignItems: 'center', gap: 6, padding: '6px 9px', cursor: 'pointer', background: 'var(--surf2)' } },
      h('span', { style: { fontSize: 10, fontWeight: 800, color: 'var(--text2)' } }, '🔬 Calibration — how this score was built'),
      h('span', { style: { flex: 1, fontSize: 9, color: 'var(--text3)' } }, 'weights, contributions, every target + source'),
      h('span', { style: { fontSize: 10, color: 'var(--text3)' } }, open ? '▲' : '▼')),
    open && h('div', { style: { padding: '8px 9px' } },
      h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('tbody', null,
          h('tr', null, h('th', { style: th }, 'Area'), h('th', { style: { ...th, textAlign: 'right' } }, 'Weight'),
            h('th', { style: { ...th, textAlign: 'right' } }, 'Eff. weight'), h('th', { style: { ...th, textAlign: 'right' } }, 'Score'),
            h('th', { style: { ...th, textAlign: 'right' } }, 'Contribution'), h('th', { style: th }, 'Measured on')),
          ...(s.audit || []).map(a => h('tr', { key: a.key, style: a.excluded ? { opacity: .55 } : null },
            h('td', { style: td }, a.label),
            h('td', { style: tdN }, pct2(a.weight)),
            h('td', { style: tdN }, a.excluded ? '0.00%' : pct2(a.effWeight)),
            h('td', { style: { ...tdN, color: scoreColor(a.score), fontWeight: 700 } }, a.score == null ? '—' : a.score.toFixed(1)),
            h('td', { style: { ...tdN, fontWeight: 800 } }, a.contribution == null ? '—' : a.contribution.toFixed(2)),
            h('td', { style: { ...td, fontSize: 9, color: 'var(--text3)' } },
              a.excluded ? 'no data — weight redistributed to the other areas'
                : (a.drivers || []).map(d => d.label.split('(')[0].trim()).join(', ')))),
          h('tr', null,
            h('td', { style: { ...td, borderTop: '1px solid var(--bdr2)', fontWeight: 700 }, colSpan: 4 }, 'Readiness = Σ contributions'),
            h('td', { style: { ...tdN, borderTop: '1px solid var(--bdr2)', fontWeight: 800, color: 'var(--amber)' } }, total.toFixed(2)),
            h('td', { style: { ...td, borderTop: '1px solid var(--bdr2)', fontSize: 9, color: 'var(--text3)' } }, 'reported ' + s.readiness.toFixed(1) + ' (±0.01 rounding)')))),
      h('div', { style: { fontSize: 8.5, color: 'var(--text3)', margin: '6px 0 8px', lineHeight: 1.5 } },
        'Effective weight = nominal weight ÷ the summed nominal weights of the areas that had data. Data coverage (', pct2(s.coverage), ') is that same ratio.'),
      h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('tbody', null,
          h('tr', null, h('th', { style: th }, 'Metric'), h('th', { style: { ...th, textAlign: 'right' } }, 'Actual'),
            h('th', { style: { ...th, textAlign: 'right' } }, 'Target'), h('th', { style: th }, 'Target basis'),
            h('th', { style: th }, 'Tolerance'), h('th', { style: { ...th, textAlign: 'right' } }, 'Score'), h('th', { style: th }, 'Source · as of')),
          ...(s.audit || []).flatMap(a => (a.drivers || []).map(d => {
            const m = srcMeta(d.source);
            return h('tr', { key: a.key + d.key },
              h('td', { style: td }, d.label),
              h('td', { style: tdN }, fmt(d.actual, d.unit)),
              h('td', { style: tdN }, fmt(d.target, d.unit)),
              h('td', { style: { ...td, fontSize: 9, color: 'var(--text3)' } }, d.basis?.label, h('br'), h('span', { style: { fontFamily: 'var(--mono)' } }, d.basis?.ref)),
              h('td', { style: { ...td, fontSize: 9, color: 'var(--text3)' } }, d.toleranceLabel, h('br'), '0 at ' + fmt(d.zeroAt, d.unit)),
              h('td', { style: { ...tdN, color: scoreColor(d.score * 100) } }, d.score.toFixed(3)),
              h('td', { style: { ...td, fontSize: 9, color: 'var(--text3)' } },
                m.system + ' · ' + m.report, h('br'),
                h('span', { style: { fontFamily: 'var(--mono)' } }, m.table),
                h('span', { style: { marginLeft: 4, padding: '0 4px', borderRadius: 3, fontSize: 8, fontWeight: 700, textTransform: 'uppercase', background: m.feed === 'manual' ? 'rgba(245,188,0,.18)' : 'rgba(16,185,129,.16)', color: m.feed === 'manual' ? '#f5bc00' : '#10b981' } }, m.feed),
                h('br'), (d.monthly ? 'latest month' : d.obs + ' days') + ' · as of ' + (d.asOf || '—')));
          })))),
      !!(s.notMeasured || []).length && h('div', { style: { marginTop: 8, padding: '7px 9px', border: '.5px solid rgba(245,188,0,.3)', background: 'rgba(245,188,0,.06)', borderRadius: 6 } },
        h('div', { style: { fontSize: 9.5, fontWeight: 800, color: '#f5bc00', marginBottom: 3 } }, 'Not measured (' + s.notMeasured.length + ') — dropped from the area means, never estimated'),
        s.notMeasured.map(mi => h('div', { key: mi.key + mi.label, style: { fontSize: 9, color: 'var(--text3)', lineHeight: 1.5 } }, '• ', mi.label, ' — ', mi.reason))),
      h(FsExplainer, { s })));
}

// Follow-on to dispatch #231 / memory/finding-ecosure-propel-api-2026-08-22.md (2026-09-12):
// what this footer explains depends on which signal actually produced fsFlag above. A real,
// current EcoSure result gets its own headline (with cited items when the visit failed one) —
// the waste/variance proxy is still shown underneath for transparency (fsDrivers/fsMissing are
// always the proxy's own metrics regardless of fsSource, per computeVisitReadiness), but
// clearly labeled as background, not as what decided the flag. When no current EcoSure exists,
// this collapses back to exactly the original proxy-only explanation.
function FsExplainer({ s }) {
  const proxyLine = h('span', null,
    (s.fsDrivers || []).map(d => d.label + ' ' + fmt(d.actual, d.unit) + ' vs ' + fmt(d.target, d.unit)).join(', ') || 'no data');
  if (s.fsSource === 'ecosure') {
    const cited = s.fsEcoSure?.citedItems || [];
    return h('div', { style: { marginTop: 8, fontSize: 9, color: 'var(--text3)', lineHeight: 1.5 } },
      h('div', null, h('b', null, 'Food safety: '), FS_ECO[s.fsFlag].l, s.fsScore != null ? ' (' + s.fsScore.toFixed(1) + ')' : '',
        ' — real EcoSure Food Safety visit, ', s.fsAsOf || '—', '. Not the waste/variance proxy below.'),
      !!cited.length && h('div', { style: { marginTop: 3 } },
        h('b', null, 'Cited: '), cited.map(ci => `${(ci.code || '').trim()}${ci.section ? ' ' + ci.section : ''}${ci.critical ? ' (critical)' : ''}`).join(', ')),
      h('div', { style: { marginTop: 3 } },
        h('b', null, 'Waste & variance proxy '), '(background only — a current EcoSure result always takes priority): ', proxyLine));
  }
  return h('div', { style: { marginTop: 8, fontSize: 9, color: 'var(--text3)', lineHeight: 1.5 } },
    h('b', null, 'Waste & variance flag: '), FS[s.fsFlag].l.replace('W&V', ''), s.fsScore != null ? ' (' + s.fsScore.toFixed(1) + ')' : '',
    ' — built from ', proxyLine,
    '. Deliberately kept OUT of the readiness composite, and has no overlap with a Food Safety assessment: cook-temp and pest criticals are not inferable from operating data.');
}

// Model-check card: does predicted readiness track the ACTUAL graded-visit scores?
// Builds trust by validating the estimate against real outcomes as they accumulate.
// Dispatch #69 follow-up ("Part D0" + the ceiling finding, same day): a strength ladder
// ("Strong/Moderate/Weak agreement") and a countdown toward a power threshold BOTH claim more
// than this data can support, in different ways. memory/finding-cfv-predictability-ceiling-
// 2026-08-22.md measured, on 217 real CFV visits, that store identity explains only ICC=0.087
// of visit-to-visit variance (marginal, p=0.092) -- capping ANY store-level predictor's
// correlation at sqrt(ICC) ~= 0.30. rank corr >= 0.4 (what the old countdown was powering
// toward) is ABOVE that ceiling and unreachable at any sample size, so a "you'll know by
// <month>" promise is unsafe regardless of the threshold chosen -- the fix is not a different
// countdown, it's showing the ceiling beside the estimate instead of a verdict or a promise.
// This also only applies to CFV: the pairs mix CFV and RGR (two instruments with very
// different pass rates -- CFV 55.3% meeting 80% in 2026, RGR ~100%), which depresses a pooled
// correlation on its own, independent of model quality. Split by type before comparing to a
// ceiling that is CFV's alone.
function TypeCalibrationLine({ type, stat }) {
  if (!stat || stat.n < 3) {
    return h('div', { style: { fontSize: 9.5, color: 'var(--text3)' } },
      `${type}: only ${stat ? stat.n : 0} pair${stat && stat.n === 1 ? '' : 's'} — not enough yet.`);
  }
  const rC = stat.r == null ? 'var(--text3)' : stat.r >= 0.15 ? '#10b981' : stat.r <= -0.1 ? '#ef4444' : '#f59e0b';
  const pctOfCeiling = (stat.ceiling && stat.r != null && stat.r > 0) ? Math.round((stat.r / stat.ceiling) * 100) : null;
  return h('div', { style: { fontSize: 9.5, color: 'var(--text3)', lineHeight: 1.5 } },
    h('span', { style: { fontWeight: 700, color: 'var(--text2)' } }, `${type}: `),
    h('span', { style: { fontFamily: 'var(--mono)', fontWeight: 700, color: rC } }, stat.r == null ? '—' : stat.r.toFixed(2)),
    ` (n=${stat.n})`,
    stat.ceiling != null && ` against an estimated ceiling of ~${stat.ceiling.toFixed(2)} (store identity explains only ~9% of visit-to-visit variance, marginally)`,
    pctOfCeiling != null && ` — ~${pctOfCeiling}% of the achievable maximum, not weak.`);
}

function CalibrationCard({ cal }) {
  if (!cal) return null;
  if (!cal.n || cal.n < 3) {
    return h('div', { style: { fontSize: 10, color: 'var(--text3)', lineHeight: 1.5, margin: '0 0 12px', padding: '9px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
      h('span', { style: { fontWeight: 700, color: 'var(--text2)' } }, 'Model check: '),
      `only ${cal.n || 0} store${cal.n === 1 ? '' : 's'} with a recent graded visit — not enough yet to validate the estimate. It self-checks against actual CFV/RGR/EcoSure scores as they land.`);
  }
  const rC = cal.r == null ? 'var(--text3)' : cal.r >= 0.3 ? '#10b981' : cal.r <= -0.1 ? '#ef4444' : '#f59e0b';
  const types = Object.keys(cal.byType || {});
  return h('div', { style: { margin: '0 0 12px', padding: '10px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
    h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 } },
      h('span', { style: { fontSize: 11, fontWeight: 800, color: 'var(--text)' } }, 'Model check'),
      h('span', { style: { fontSize: 10, color: 'var(--text3)' } }, `predicted readiness vs actual visit score, ${cal.n} stores with a recent visit`)),
    h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', marginBottom: types.length ? 8 : 0 } },
      h('div', null,
        h('span', { style: { fontSize: 19, fontWeight: 800, fontFamily: 'var(--mono)', color: rC } }, cal.r == null ? '—' : cal.r.toFixed(2)),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 5 } }, 'rank corr, pooled (mixed instruments — see below)')),
      cal.hitRate != null && h('div', null,
        h('span', { style: { fontSize: 19, fontWeight: 800, fontFamily: 'var(--mono)', color: cal.hitRate >= 0.6 ? '#10b981' : '#f59e0b' } }, (cal.hitRate * 100).toFixed(2) + '%'),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 5 } }, `direction match (${cal.hits}/${cal.n})`))),
    types.length > 0 && h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, paddingTop: types.length && cal.r != null ? 8 : 0, borderTop: types.length && cal.r != null ? '.5px solid var(--bdr)' : 'none' } },
      types.map(type => h(TypeCalibrationLine, { key: type, type, stat: cal.byType[type] }))));
}

// Follow-on to dispatch #231 (2026-09-05) — the leak-free "as of visit date" backtest of the
// Waste & variance proxy against real EcoSure scores (engine's backtestFoodSafetyProxy, wired
// into computeVisitReadiness's own res.fsBacktest). Same card shape/vocabulary as
// CalibrationCard just above (rank corr + direction hit rate) for a reader who already knows
// how to read that card, but this one is validating the W&V PROXY specifically, not the overall
// readiness composite -- a genuinely different question (see READINESS_GAPS' 'EcoSure
// calibration' entry for the full methodology note).
function FoodSafetyBacktestCard({ bt }) {
  if (!bt) return null;
  if (!bt.n || bt.n < 3) {
    return h('div', { style: { fontSize: 10, color: 'var(--text3)', lineHeight: 1.5, margin: '0 0 12px', padding: '9px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
      h('span', { style: { fontWeight: 700, color: 'var(--text2)' } }, 'Waste & variance proxy check: '),
      `only ${bt.n || 0} EcoSure visit${bt.n === 1 ? '' : 's'} with reconstructible waste data as of their own visit date — not enough yet to validate the proxy against real outcomes.`);
  }
  const rC = bt.r == null ? 'var(--text3)' : bt.r >= 0.3 ? '#10b981' : bt.r <= -0.1 ? '#ef4444' : '#f59e0b';
  return h('div', { style: { margin: '0 0 12px', padding: '10px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
    h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 } },
      h('span', { style: { fontSize: 11, fontWeight: 800, color: 'var(--text)' } }, 'Waste & variance proxy check'),
      h('span', { style: { fontSize: 10, color: 'var(--text3)' } }, `leak-free, as of each visit's own date, vs real EcoSure score — ${bt.n} visit${bt.n === 1 ? '' : 's'} on record`)),
    h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' } },
      h('div', null,
        h('span', { style: { fontSize: 19, fontWeight: 800, fontFamily: 'var(--mono)', color: rC } }, bt.r == null ? '—' : bt.r.toFixed(2)),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 5 } }, 'rank corr vs real EcoSure score')),
      bt.hitRate != null && h('div', null,
        h('span', { style: { fontSize: 19, fontWeight: 800, fontFamily: 'var(--mono)', color: bt.hitRate >= 0.6 ? '#10b981' : '#f59e0b' } }, (bt.hitRate * 100).toFixed(2) + '%'),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 5 } }, `direction match (${bt.hits}/${bt.n})`)),
      bt.nCritical > 0 && h('div', null,
        h('span', { style: { fontSize: 19, fontWeight: 800, fontFamily: 'var(--mono)', color: bt.criticalCaught === bt.nCritical ? '#10b981' : '#ef4444' } }, `${bt.criticalCaught}/${bt.nCritical}`),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 5 } }, 'real criticals flagged \'elevated\''))),
    h('div', { style: { fontSize: 8.5, color: 'var(--text3)', marginTop: 8 } }, bt.method));
}

// 2027 Self-Assessed RGRV eligibility (engine/visit-readiness.js's computeSelfAssessmentEligibility,
// from the 09/15/26 PACE Mid-Cycle Update — memory/finding-pace-midcycle-update-2026-09-15.md).
// Deliberately never says "eligible" or "qualifies" on its own — the engine measures only the
// >=92% combined CFV+Food-Safety pass-rate criterion; the other two (all National Franchising
// Standards met, no restaurant in Process to Cure) aren't in Meridian's data at all, so this
// card names the gap to the threshold and explicitly flags what it can't see, every time.
function SelfAssessmentCard({ sae }) {
  if (!sae || !sae.total) return null;
  const rateC = sae.rate == null ? 'var(--text3)' : sae.meetsPassRateThreshold ? '#10b981' : sae.rate >= 85 ? '#f59e0b' : '#ef4444';
  return h('div', { style: { margin: '0 0 12px', padding: '10px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
    h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', marginBottom: 6 } },
      h('span', { style: { fontSize: 11, fontWeight: 800, color: 'var(--text)' } }, '2027 Self-Assessed RGRV eligibility'),
      h('span', { style: { fontSize: 10, color: 'var(--text3)' } }, `combined CFV + Food Safety pass rate, actual visits completed ${sae.cycleYears.join('–')}`)),
    h('div', { style: { display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 } },
      h('div', null,
        h('span', { style: { fontSize: 19, fontWeight: 800, fontFamily: 'var(--mono)', color: rateC } }, sae.rate.toFixed(2) + '%'),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 5 } }, `vs 92% threshold (no rounding) — ${sae.passing}/${sae.total} visits`)),
      h('div', { style: { fontSize: 10, color: 'var(--text2)' } },
        'CFV ', h('b', null, sae.cfv.n ? (sae.cfv.passRate * 100).toFixed(1) + '%' : '—'), ` (${sae.cfv.pass}/${sae.cfv.n})`, ' · ',
        'Food Safety ', h('b', null, sae.foodSafety.n ? (sae.foodSafety.passRate * 100).toFixed(1) + '%' : '—'), ` (${sae.foodSafety.pass}/${sae.foodSafety.n})`)),
    h('div', { style: { fontSize: 8.5, color: 'var(--text3)' } }, sae.note));
}

// One channel's row across every year -- title + one cell per year, in the engine's own year
// order (calendar order, since analyzeGradedVisits already sorts `years`).
function _channelYearRow(channel, cby, pr, prCol) {
  return h('div', { key: channel },
    h('div', { style: { fontSize: 10.5, fontWeight: 700, color: 'var(--text2)', marginBottom: 3 } }, channel),
    h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
      ...cby.years.map(year => {
        const cell = cby.rows.find(r => r.channel === channel && r.year === year);
        const yLabel = year + (year === cby.partialYear ? '*' : '');
        if (!cell) return h('div', { key: year, style: { fontSize: 9.5, color: 'var(--text3)', minWidth: 74 } },
          h('div', null, yLabel), h('div', { style: { fontFamily: 'var(--mono)' } }, 'no visits'));
        if (cell.thin) return h('div', { key: year, style: { fontSize: 9.5, color: 'var(--text3)', opacity: .6, minWidth: 74 } },
          h('div', null, yLabel), h('div', { style: { fontFamily: 'var(--mono)' } }, 'n=' + cell.n + ' (thin)'));
        const below = 1 - cell.passRate;
        return h('div', { key: year, style: { fontSize: 9.5, minWidth: 74 } },
          h('div', { style: { color: 'var(--text3)' } }, yLabel),
          h('div', { style: { fontFamily: 'var(--mono)', color: prCol(cell.passRate), fontWeight: 700 } }, pr(below) + ' below'),
          h('div', { style: { fontFamily: 'var(--mono)', color: 'var(--text3)' } }, pr(cell.share) + ' of yr · n=' + cell.n));
      })));
}

// Dispatch #75 -- replaces the pooled Channel block. cby = analyzeGradedVisits(...).channelByYear.
// Shows both share-of-visits and below-80% per (channel, year), n on every cell, thin cells
// (< CHANNEL_YEAR_MIN_N, measured in the engine) de-emphasised to a count only, and the current
// calendar year labeled as partial. Deliberately no trend line/arrow (see the engine comment) --
// this is a table, not a chart, because four annual points with single-digit n do not support a
// slope.
function renderChannelByYear(cby, pr, prCol) {
  if (!cby.rows.length) return null;
  return h('div', { style: { marginTop: 4 } },
    h('div', { style: { fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 } }, 'Channel over time (share of visits · below-80% · n)'),
    h('div', { style: { fontSize: 8.5, color: 'var(--text3)', marginBottom: 8, fontStyle: 'italic' } },
      `Cells under n=${cby.minN} are too thin to rate -- shown as a count only, not a percentage.`),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      ...[...new Set(cby.rows.map(r => r.channel))].map(channel => _channelYearRow(channel, cby, pr, prCol))),
    cby.partialYear ? h('div', { style: { fontSize: 8.5, color: 'var(--text3)', marginTop: 6 } },
      '* ' + cby.partialYear + ' is a partial year, not yet complete.') : null);
}

// CFV / graded-visit statistic tracker (Notes 25 #2): actual outcomes broken down by
// known variables (day-of-week, daypart, weekpart, channel) + per-store cadence.
// Exported for dispatch #73's test -- VisitPatterns is otherwise module-private, but the
// amber-threshold fix (per-instrument f.overdueAt) lives entirely inside this component's own
// render, not in a separately-testable engine function.
export function VisitPatterns({ ds, locs }) {
  const { useMemo, useState } = React;
  const [type, setType] = useState('all');
  const [open, setOpen] = useState(false);
  // Scoped to the same store set as the readiness table above, so the pattern counts
  // can't disagree with the scope shown in the header.
  const gv = useMemo(() => {
    const all = ds?.gradedVisits || ds?.graded_visits || [];
    if (!Array.isArray(locs) || !locs.length) return all;
    const want = new Set(locs.map(l => String(l).replace(/^0+/, '')));
    return all.filter(v => want.has(String(v.store ?? v.loc ?? '').replace(/^0+/, '')));
  }, [ds, locs]);
  const a = useMemo(() => analyzeGradedVisits(gv, { type }), [gv, type]);
  if (!gv.length) return null;
  const pr = v => v == null ? '—' : (v * 100).toFixed(2) + '%';
  const prCol = v => v == null ? '#6b7280' : v >= 0.85 ? '#10b981' : v >= 0.6 ? '#f59e0b' : '#ef4444';
  const bar = (v, col) => h('div', { style: { width: 46, height: 5, borderRadius: 3, background: 'var(--bdr)', display: 'inline-block', verticalAlign: 'middle' } },
    h('div', { style: { width: (v == null ? 0 : Math.max(2, v * 100)) + '%', height: '100%', background: col, borderRadius: 3 } }));
  // A labeled breakdown block: rows of {key, n, passRate, avgScore}.
  // Dispatch #79 -- Day of week/Daypart/Weekpart were the last 3 groupings still on this pooled
  // renderer without the thin-cell guard dispatch #75 gave Channel (CHANNEL_YEAR_MIN_N,
  // engine/visit-readiness.js) after that exact failure shape: a low-n cell -- the owner's own
  // example, a Dinner daypart cell at n=2 -- rendered a confident-looking "0.00%" indistinguishable
  // from a real, well-supported reading.
  //
  // ⚠️ Do NOT reuse CHANNEL_YEAR_MIN_N here (the dispatch brief is explicit about this): that
  // constant was measured against the channel x year cell distribution specifically, and this is
  // a different distribution (Day of week/Daypart/Weekpart pool ALL years, unlike the per-year
  // channel breakdown it came from). No real graded_visits access via the anon key (RLS-scoped,
  // confirmed by querying it directly) to measure a fresh break the way #75 did. Per the brief's
  // own named alternative ("#77's THIN_RELATIVE_FLOOR is a good precedent for the honest-floor
  // version"), this is a CHOSEN, RELATIVE floor instead: within a given block, a row covering
  // less than half of that SAME block's own best-covered row is marked thin. Self-contained per
  // block, not a shared magic number, and documented as a floor, not a finding.
  const BLOCK_THIN_RELATIVE_FLOOR = 0.5;
  const block = (title, rows) => {
    if (!rows.length) return null;
    const maxN = Math.max(...rows.map(r => r.n));
    const floor = Math.max(1, maxN * BLOCK_THIN_RELATIVE_FLOOR);
    return h('div', { style: { flex: '1 1 220px', minWidth: 200 } },
    h('div', { style: { fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 } }, title),
    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3 } },
      ...rows.map(r => {
        const thin = r.n < floor;
        return h('div', { key: r.key, style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 10.5, opacity: thin ? .6 : 1 } },
          h('span', { style: { flex: 1, color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, r.key),
          h('span', { style: { color: 'var(--text3)', width: 30, textAlign: 'right', fontFamily: 'var(--mono)' } }, 'n' + r.n),
          thin
            ? h('span', { style: { flex: '0 0 auto', fontSize: 9, color: 'var(--text3)', fontStyle: 'italic' } }, '(thin)')
            : h(React.Fragment, null,
                bar(r.passRate, prCol(r.passRate)),
                h('span', { style: { fontFamily: 'var(--mono)', color: prCol(r.passRate), width: 34, textAlign: 'right' } }, pr(r.passRate)),
                h('span', { style: { fontFamily: 'var(--mono)', color: 'var(--text3)', width: 34, textAlign: 'right' } }, r.avgScore == null ? '—' : r.avgScore)));
      })));
  };
  return h('div', { style: { border: '.5px solid var(--bdr)', borderRadius: 8, marginTop: 14, overflow: 'hidden' } },
    h('div', { onClick: () => setOpen(o => !o), style: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', cursor: 'pointer', background: 'var(--surf2)' } },
      h('span', { style: { fontSize: 13 } }, '📊'),
      h('div', { style: { flex: 1 } },
        h('div', { style: { fontSize: 12, fontWeight: 700 } }, 'Visit Patterns',
          h('span', { style: { fontSize: 10, color: 'var(--text3)', fontWeight: 500, marginLeft: 6 } }, a.overall.n + ' actual visits · ' + pr(a.overall.passRate) + ' pass' + (a.overall.avgScore != null ? ' · avg ' + a.overall.avgScore : ''))),
        h('div', { style: { fontSize: 9, color: 'var(--text3)' } }, 'Actual CFV/RGR outcomes by day-of-week, daypart, channel + per-store cadence')),
      h('span', { style: { color: 'var(--text3)', fontSize: 11 } }, open ? '▲' : '▼')),
    open && h('div', { style: { padding: '10px 12px' } },
      // Type filter
      h('div', { style: { display: 'flex', gap: 4, marginBottom: 10, flexWrap: 'wrap' } },
        ...['all', ...a.types].map(t => h('button', { key: t, onClick: () => setType(t),
          style: { padding: '2px 9px', borderRadius: 99, fontSize: 10, fontWeight: 700, cursor: 'pointer',
            border: '1px solid ' + (type === t ? 'var(--amber)' : 'var(--bdr)'),
            background: type === t ? 'rgba(245,188,0,.14)' : 'var(--surf)', color: type === t ? 'var(--amber)' : 'var(--text3)' } },
          t === 'all' ? 'All types' : t))),
      h('div', { style: { fontSize: 8.5, color: 'var(--text3)', marginBottom: 8, fontFamily: 'var(--mono)' } }, 'columns: n · pass-rate · avg-score'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 18 } },
        block('Day of week', a.dow), block('Daypart', a.daypart), block('Weekpart', a.weekpart)),
      // Dispatch #75 -- Channel used to be one of the pooled blocks above (`block('Channel',
      // a.channel)`), and pooling all 4 years into one pass-rate per channel is exactly what hid
      // the 2026 drive-thru finding: drive-thru went 43%->60% of visits AND 25%->54% below-80 in
      // the SAME year, and neither move is visible in an all-time average. Replaced with a
      // per-year breakdown showing both figures, because either alone tells the wrong story (a
      // channel getting worse and a channel getting shopped more are different problems).
      renderChannelByYear(a.channelByYear, pr, prCol),
      a.freq.length ? h('div', { style: { marginTop: 14 } },
        h('div', { style: { fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 } }, 'Frequency by store'),
        // Dispatch #73 -- the amber threshold is now per-instrument (CFV/EcoSure/RGR run on
        // different program cadences), computed from each store's OWN last-visit type via
        // f.overdueAt, not a flat 60-day constant that fired on 87% of on-cadence stores.
        // Labeled here so the colour's meaning isn't left for the reader to guess.
        h('div', { style: { fontSize: 8.5, color: 'var(--text3)', marginBottom: 4, fontStyle: 'italic' } },
          'Amber = days since last visit exceeds 2x that store’s own instrument cadence (CFV ~242d, EcoSure ~364d, RGR ~730d) -- roughly the 90th percentile of real gaps, not a fixed schedule, since McDonald’s controls visit timing.'),
        // Dispatch #118 -- a real header row, reusing the exact widths/gap the data rows use
        // below (flex:1 store name, width:24/42/42/40), instead of naming the columns once in
        // this now-removed caption.
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 9, fontWeight: 800, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', paddingBottom: 3, marginBottom: 3, borderBottom: '.5px solid var(--bdr)' } },
          h('span', { style: { flex: 1 } }, 'Store'),
          h('span', { style: { width: 24, textAlign: 'right' } }, 'Visits'),
          h('span', { style: { width: 42, textAlign: 'right' } }, 'Avg gap'),
          h('span', { style: { width: 42, textAlign: 'right' } }, 'Since last'),
          h('span', { style: { width: 40, textAlign: 'right' } }, 'Pass')),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
          ...a.freq.map(f => h('div', { key: f.store, style: { display: 'flex', alignItems: 'center', gap: 8, fontSize: 10.5 } },
            h('span', { style: { flex: 1, color: 'var(--text2)' } }, sName(f.store)),
            h('span', { style: { fontFamily: 'var(--mono)', color: 'var(--text3)', width: 24, textAlign: 'right' } }, f.n),
            h('span', { style: { fontFamily: 'var(--mono)', color: 'var(--text3)', width: 42, textAlign: 'right' } }, f.avgGapDays == null ? '—' : f.avgGapDays + 'd'),
            h('span', { style: { fontFamily: 'var(--mono)', color: f.daysSinceLast != null && f.overdueAt != null && f.daysSinceLast > f.overdueAt ? '#f59e0b' : 'var(--text3)', width: 42, textAlign: 'right' },
              title: f.overdueAt != null ? 'Overdue past ' + f.overdueAt + 'd for ' + (f.lastType || 'CFV') : undefined },
              f.daysSinceLast == null ? '—' : f.daysSinceLast + 'd'),
            h('span', { style: { fontFamily: 'var(--mono)', color: prCol(f.passRate), width: 40, textAlign: 'right' } }, pr(f.passRate)))))) : null));
}

// Declared coverage gaps + the source index. Printed identically in the report — the
// point is that the panel never implies PACE coverage it does not have. Nothing here is
// estimated or filled with a placeholder; a gap is shown AS a gap.
function CoverageGaps({ res }) {
  const { useState } = React;
  const [open, setOpen] = useState(false);
  const feeds = (res.sourcesUsed || []).map(k => ({ k, ...srcMeta(k) }));
  const manual = feeds.filter(f => f.feed === 'manual');
  return h('div', { style: { border: '.5px solid var(--bdr)', borderRadius: 8, marginTop: 14, overflow: 'hidden' } },
    h('div', { onClick: () => setOpen(o => !o), style: { display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', cursor: 'pointer', background: 'var(--surf2)' } },
      h('span', { style: { fontSize: 13 } }, '⚠'),
      h('div', { style: { flex: 1 } },
        h('div', { style: { fontSize: 12, fontWeight: 700 } }, 'Coverage & data gaps',
          h('span', { style: { fontSize: 10, color: 'var(--text3)', fontWeight: 500, marginLeft: 6 } },
            (res.gaps || []).length + ' PACE areas not covered · ' + feeds.length + ' feeds used' + (manual.length ? ' (' + manual.length + ' manual)' : ''))),
        h('div', { style: { fontSize: 9, color: 'var(--text3)' } }, 'What this score does NOT cover, and exactly where every number came from')),
      h('span', { style: { color: 'var(--text3)', fontSize: 11 } }, open ? '▲' : '▼')),
    open && h('div', { style: { padding: '10px 12px' } },
      ...(res.gaps || []).map(g => h('div', { key: g.area, style: { padding: '6px 0', borderTop: '.5px solid var(--bdr)' } },
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' } },
          h('span', { style: { fontSize: 11, fontWeight: 700, color: 'var(--text)' } }, g.area),
          h('span', { style: { fontSize: 9, fontWeight: 700, padding: '1px 6px', borderRadius: 4, color: '#f59e0b', background: 'rgba(245,158,11,.14)' } }, g.status),
          h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, g.pace)),
        h('div', { style: { fontSize: 9.5, color: 'var(--text3)', lineHeight: 1.55, marginTop: 2 } }, g.detail))),
      !res.hasEcoSure && h('div', { style: { marginTop: 8, padding: '7px 9px', borderLeft: '2px solid #ef4444', background: 'rgba(239,68,68,.07)', fontSize: 9.5, color: 'var(--text2)', lineHeight: 1.5 } },
        h('b', null, 'No EcoSure / third-party food-safety result is loaded. '),
        'Graded-visit types on record: ' + ((res.visitTypes || []).join(', ') || 'none') + '. The estimate has never been validated against a food-safety outcome.'),
      h('div', { style: { marginTop: 10, fontSize: 9, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 4 } }, 'Sources resolved this run'),
      ...feeds.map(f => h('div', { key: f.k, style: { display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 9.5, padding: '2px 0', flexWrap: 'wrap' } },
        h('span', { style: { fontFamily: 'var(--mono)', color: 'var(--text2)', minWidth: 108 } }, f.k),
        h('span', { style: { color: 'var(--text3)', flex: 1 } }, f.system + ' · ' + f.report),
        h('span', { style: { fontFamily: 'var(--mono)', fontSize: 9, color: 'var(--text3)' } }, f.table),
        h('span', { style: { fontSize: 8, fontWeight: 700, textTransform: 'uppercase', padding: '0 5px', borderRadius: 3, background: f.feed === 'manual' ? 'rgba(245,188,0,.18)' : 'rgba(16,185,129,.16)', color: f.feed === 'manual' ? '#f5bc00' : '#10b981' } }, f.feed))),
      !!manual.length && h('div', { style: { marginTop: 6, fontSize: 9, color: '#f5bc00', lineHeight: 1.5 } },
        '⚠ ' + manual.length + ' of these are manual uploads — only as current as the last upload on the device that made it. Check the per-metric "as of" dates in each store\'s Calibration block before acting.'),
      h('div', { style: { marginTop: 8, fontSize: 8.5, color: 'var(--text3)', lineHeight: 1.55 } },
        res.method?.dailyWindow, ' ', res.method?.monthlyWindow)));
}

// Dispatch #69 — "Report detail" used to sit as its own pill-button pair among the scope
// filters, styled identically to All/OK/FL (which DO change the on-screen view). It printed
// nothing on its own and only ever affected what doPrint() built, so it read as a broken view
// toggle. Split-button dropdown on the action it actually modifies, per the backlog's own
// direction: Report ▾ → Full audit / Summary, each option prints immediately.
function ReportButton({ detail, setDetail, onPrint }) {
  const { useState, useRef, useEffect } = React;
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const pick = v => { setDetail(v); setOpen(false); onPrint(v); };
  return h('div', { ref, style: { position: 'relative', display: 'inline-block' } },
    h('button', { className: 'btn btn-sm', title: 'Print / PDF the Visit Readiness calibration report for this scope', style: { fontSize: 10 }, onClick: () => setOpen(o => !o) }, '🖨 Report ▾'),
    open && h('div', { style: { position: 'absolute', top: '100%', right: 0, marginTop: 3, background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', boxShadow: '0 4px 16px rgba(0,0,0,.35)', zIndex: 10, minWidth: 130, overflow: 'hidden' } },
      [['full', 'Full audit'], ['summary', 'Summary']].map(([v, l]) => h('div', {
        key: v, onClick: () => pick(v),
        style: { padding: '7px 12px', fontSize: 10.5, cursor: 'pointer', color: detail === v ? 'var(--amber)' : 'var(--text)', fontWeight: detail === v ? 700 : 400, background: detail === v ? 'rgba(245,188,0,.08)' : 'transparent' },
      }, l))));
}

export function VisitReadinessPanel({ ds, onClose, initialScope }) {
  const { useMemo, useState } = React;
  // Scope follows the app-wide selector standard (All → State → Patch → Store) and is
  // pushed INTO the engine, so the district rollup, the model check and the exported
  // report are all scoped consistently — never a screen filter over a district number.
  // LocationSelector value ({level:'all'|'state'|'patch'|'store', id}) — `scope` below derives
  // the plain 'all' | 'ok' | 'fl' | 'grp:X' | loc string every downstream computation (locs,
  // scopeLabel, the saved-report shape from My Reports) already reads, so only the control
  // itself needed to change.
  const [locScope, setLocScope] = useState(() => {
    const iv = initialScope || 'all';
    if (iv === 'ok' || iv === 'fl') return { level: 'state', id: iv.toUpperCase() };
    if (String(iv).startsWith('grp:')) return { level: 'patch', id: iv.slice(4) };
    if (iv !== 'all') return { level: 'store', id: iv };
    return { level: 'all', id: null };
  });
  const customGroups = useCustomLocationGroups();
  const scope = locScope.level === 'state' ? locScope.id.toLowerCase()
    : locScope.level === 'patch' ? 'grp:' + locScope.id
    : locScope.level === 'store' ? locScope.id : 'all';
  const groups = useMemo(() => { try { return supervisorGroups() || {}; } catch { return {}; } }, []);
  const locs = useMemo(() => {
    // multi (sweep:panel-contract, 2026-12-01 — same pattern weekly-count-status-report.js/
    // count-timing-report.js/missed-count-report.js already use): an explicit loc list straight
    // off locScope, bypassing the scope-string translation entirely, since an arbitrary
    // cross-state/cross-patch combination has no single token to encode it as.
    if (locScope.level === 'multi') return (locScope.ids || []).map(l => String(l).replace(/^0+/, ''));
    if (String(scope).startsWith('grp:')) return (groups[scope.slice(4)] || []).map(l => String(l).replace(/^0+/, ''));
    return activeStoreLocs().filter(l =>
      scope === 'all' ? true : scope === 'ok' ? (INV_ORG_COORDS[l] || {}).state === 'OK'
        : scope === 'fl' ? (INV_ORG_COORDS[l] || {}).state === 'FL' : l === scope);
  }, [scope, groups, locScope]);
  const scopeLabel = locScope.level === 'multi' ? `Custom (${locs.length} store${locs.length === 1 ? '' : 's'})`
    : scope === 'all' ? 'All stores' : scope === 'ok' ? 'Oklahoma' : scope === 'fl' ? 'Florida'
    : String(scope).startsWith('grp:') ? ('Patch ' + scope.slice(4)) : sName(scope);
  const res = useMemo(() => computeVisitReadiness(ds, { locs }), [ds, locs]);
  const [expanded, setExpanded] = useState(null);
  const [detail, setDetail] = useState('full');   // print: full per-store audit vs summary
  const d = res.district;

  // Dispatch #69 — takes an explicit detail level rather than reading `detail` state, so the
  // dropdown below can print immediately with the just-picked value (setDetail is async; a
  // closure read here could still see the PREVIOUS value on the same click).
  const doPrint = dtl => openPrint(readinessReportHTML(res, { scopeLabel, detail: dtl ?? detail }), `Visit Readiness — ${scopeLabel}`);
  const doCsv = () => downloadCsv(readinessAuditCSV(res, { scopeLabel }), reportFileBase(scopeLabel, 'audit') + '.csv');

  const stat = (label, val, col) => h('div', { style: { flex: '1 1 96px', minWidth: 90, background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, padding: '8px 12px' } },
    h('div', { style: { fontSize: 9, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: 3 } }, label),
    h('div', { style: { fontSize: 17, fontWeight: 800, fontFamily: 'var(--mono)', color: col || 'var(--text)' } }, val));

  // route:true (dispatch #205, URL migration batch 2) — RoutePanelShell replaces this
  // component's own hand-rolled position:fixed/inset:0/rgba(0,0,0 backdrop + sheet + '✕' close
  // button (same treatment as OperatorSummaryPanel/StoreOnePager/GradedVisitsPanel got in this
  // same batch, and AttentionPanel/RankingView under dispatch #192). The Scope + report options
  // bar moves into the body — RoutePanelShell has no subHeader slot, same treatment
  // AttentionPanel's severity chips got under dispatch #192.
  return h(RoutePanelShell, {
    icon: '🛡️',
    title: 'Visit Readiness',
    subtitle: h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
      h('span', null, 'PACE graded-visit readiness (CFV / RGRV / EcoSure) from daily ops metrics · coach the at-risk stores before the visit'),
      h(InfoIcon, { articleKey: 'visit_readiness_guide' })),
    onBack: onClose,
    headerExtra: h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      h(ReportButton, { detail, setDetail, onPrint: doPrint }),
      h('button', { className: 'btn btn-sm', title: 'Download the full calibration audit — one row per store × area × metric, with targets, tolerances and sources', style: { fontSize: 10 }, onClick: doCsv }, '⬇ Audit CSV')),
  },
    // ── Scope + report options ──
    h('div', { style: { padding: '0 0 10px', borderBottom: '.5px solid var(--bdr)', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      h(LocationSelector, { stores: activeStoreLocs().map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups, value: locScope, onChange: setLocScope, mode: 'full', variant: 'checklist', multi: true }),
      h('span', { style: { fontSize: 9.5, color: 'var(--text3)' } }, scopeLabel + ' · ' + (res.stores || []).length + ' with data'),
      h('span', { style: { flex: 1 } })),

    !d ? h('div', { style: { padding: 40, textAlign: 'center', color: 'var(--text3)', fontSize: 13 } },
      h('div', { style: { fontSize: 26, marginBottom: 10 } }, '🛡️'),
      'No operational data loaded yet. Readiness reads your speed (OEPE/KVS/park), accuracy (SMG/refunds/T-Reds), waste, and labor metrics — sync or upload data and it fills in.')
    : h('div', null,
      h(SuspensionBanner, { susp: res.suspension, inCureCount: d.inCure }),
      h('div', { style: { fontSize: 11, color: 'var(--text2)', lineHeight: 1.6, marginBottom: 14, padding: '10px 12px', background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8 } },
        'Readiness (0–100) is a weighted blend — ', h('b', null, 'Speed 35%'), ' · ', h('b', null, 'Accuracy 30%'), ' · ',
        h('b', null, 'Quality 20%'), ' · ', h('b', null, 'Leadership 15%'), ' — each metric scored against that store\'s own target. ',
        'Weighted toward the areas most heavily graded and most directly measured in your data. Waste & variance is a separate risk flag (waste/holding proxies) — it is not a Food Safety measure. ',
        h('b', null, 'This is an early-warning estimate, not a predicted score.')),

      h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14 } },
        res.suspension ? stat('CFV/RGR readiness', 'Suspended', '#8a6d00') : stat('District readiness', Math.round(d.readiness), scoreColor(d.readiness)),
        !res.suspension && stat('At risk', d.atRisk, d.atRisk ? '#ef4444' : '#10b981'),
        !res.suspension && stat('Watch', d.watch, '#f59e0b'),
        stat('W&V elevated', d.fsElevated, d.fsElevated ? '#ef4444' : '#10b981'),
        d.criticalFails > 0 && stat('EcoSure criticals', d.criticalFails, '#ef4444'),
        d.inCure > 0 && stat('Process to Cure (inferred)', d.inCure, '#ef4444'),
        d.mandatorySupportVisitDue > 0 && stat('Mandatory support visit due', d.mandatorySupportVisitDue, '#f59e0b'),
        stat('Speed', Math.round(d.subs.speed || 0), scoreColor(d.subs.speed)),
        stat('Accuracy', Math.round(d.subs.accuracy || 0), scoreColor(d.subs.accuracy))),

      h(CalibrationCard, { cal: res.calibration }),
      h(FoodSafetyBacktestCard, { bt: res.fsBacktest }),
      h(SelfAssessmentCard, { sae: res.selfAssessmentEligibility }),

      h('div', { style: { border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'hidden' } },
        h(StoreListHeader),
        res.stores.map(s => h(StoreRow, { key: s.loc, s, suspended: s.visitsSuspended, expanded: expanded === s.loc, onToggle: () => setExpanded(expanded === s.loc ? null : s.loc) }))),

      h(VisitPatterns, { ds, locs }),

      h(CoverageGaps, { res }),

      h('div', { style: { fontSize: 9, color: 'var(--text3)', lineHeight: 1.6, marginTop: 8 } },
        '⚙ ', res.gapNote, ' Scores are a directional early-warning from leading indicators, not a predicted visit percentage. Validate against actual CFV/RGR outcomes as they accumulate (shown per store when available).')));
}
