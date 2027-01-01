// @ts-nocheck
import * as React from 'react';
import { STORE_NAMES, getStoreOrg, DEF_SETTINGS, supervisorGroups, INV_ORG_COORDS, activeStoreLocs, lazyRoster } from '../constants.js';
import { parseGradedVisit, parseEcoSureVisit } from '../parsers/graded-visits.js';
import { loadGradedVisits, saveGradedVisits, loadVisitDAR } from '../lib/supabase.js';
import { analyzeGradedVisits } from '../engine/visit-readiness.js';
import { ensureLazyFill } from '../engine/metric-source.js';
import { oepeSeconds } from '../utils/oepe.js';
import { printHtml } from '../utils/print-html.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { DateRangeControl, DATE_RANGE_PRESETS, LocationSelector, simpleSelectStyle, useCustomLocationGroups } from '../components/PanelControls.js';
import { InfoIcon } from '../engine/forecast.js';

const h = React.createElement;
const ALL_LOCS = lazyRoster(() => activeStoreLocs());
const FL_LOCS = new Set(ALL_LOCS.filter(l => getStoreOrg(l) === 'emerald')); // 7 FL panhandle stores
// STORE_NAMES keys are unpadded ("3708") but the report's restaurant number is
// zero-padded ("03708"); normalize before any name lookup or loc comparison so
// 4-digit stores resolve their name (and aren't dropped by the loc filters).
const locNum = (s) => { const n = parseInt(s, 10); return Number.isNaN(n) ? String(s == null ? '' : s) : String(n); };
const storeName = (s) => STORE_NAMES[locNum(s)] || locNum(s);
const storeLabel = (s) => { const n = locNum(s), nm = STORE_NAMES[n]; return nm ? n + ' — ' + nm : n; }; // "3708 — Ardmore-Broadway"
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const PASS = 80; // CFV pass threshold (%)

// Visit-pattern "top statistics" bar (Note 2): most-likely daypart / channel / day /
// weekpart for the current filter. Reads analyzeGradedVisits() output (arrays sorted
// biggest-first). Each chip shows the mode + n + pass-rate so small samples read honestly.
function VisitPatternBar({ patterns }) {
  if (!patterns || !patterns.overall || !patterns.overall.n) return null;
  const chip = (label, top) => {
    if (!top || top.key == null) return null;
    return span({ key: label, style: { fontSize: 11, padding: '4px 9px', borderRadius: 6, background: 'var(--surf2)', border: '.5px solid var(--bdr)', display: 'inline-flex', gap: 6, alignItems: 'center' } },
      span({ style: { color: 'var(--text3)' } }, label + ':'),
      span({ style: { fontWeight: 700, color: 'var(--text)' } }, String(top.key)),
      span({ style: { color: 'var(--text3)', fontSize: 10 } }, `n=${top.n}${top.passRate != null ? ` · ${(top.passRate * 100).toFixed(2)}% pass` : ''}`));
  };
  return div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '2px 0 2px' } },
    span({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Most likely visit →'),
    chip('Daypart', patterns.daypart && patterns.daypart[0]),
    chip('Channel', patterns.channel && patterns.channel[0]),
    chip('Day', patterns.dow && patterns.dow[0]),
    chip('Weekpart', patterns.weekpart && patterns.weekpart[0]));
}
// CFV/RGR's `modules` is a map of category name -> {pct}. EcoSure's is a totally different shape
// (pointsReceived/citedItems/sections/comments -- comments can be null) that flows through this
// SAME `v.modules` field on the SAME table (graded_visits' polymorphic report_type design) --
// confirmed live 2026-09-04, the moment real EcoSure rows first existed in production: reading
// `.pct` off an EcoSure row's `comments: null` entry threw "null is not an object" and crashed
// this panel outright (every consumer below had assumed report-type-agnostically that every
// module entry is {pct}-shaped, since only CFV/RGR data had ever existed before). Filters to
// entries that actually look like {pct: number} so EcoSure/any future non-{pct} shape is simply
// excluded from "components" displays, rather than crashing them.
export const moduleEntries = v => Object.entries(v.modules || {}).filter(([, m]) => m && typeof m === 'object' && typeof m.pct === 'number');
const scoreColor = s => s == null ? 'var(--text3)' : s >= PASS ? '#10b981' : s >= 70 ? '#f59e0b' : '#ef4444';

// PEAK per-question detail (v.peakDetail, from the DB's peak_detail column -- loadGradedVisits()
// remaps snake_case DB columns to camelCase, matching every other field on this row shape;
// enriched via scripts/import-peak-visit-detail.mjs --
// see memory/finding-peak-visit-detail-api-2026-09-05.md) -- every question asked on the visit,
// not just cited/failed ones, richer than Propel's own EcoSure-only detail capture. Defaults to
// showing only the COMMENTED questions (the actionable ones -- a real RGR visit ran 193 questions
// with 15 commented; showing all 193 by default would bury the signal), with a toggle to see the
// full set. `auditor` is a tokenized id (get_or_create_employee_token(), never a plaintext name)
// -- deliberately not resolved to a display name here, matching this repo's standing caution for
// real captured personnel identity; only the visit comment and per-question comments (business
// content, not personnel-identifying) are shown.
export function PeakDetailBlock({ v }) {
  const { useState } = React;
  const [showAll, setShowAll] = useState(false);
  const pd = v.peakDetail;
  if (!pd) return null;
  const questions = pd.questions || [];
  const commented = questions.filter(q => q.comment);
  const shown = showAll ? questions : commented;
  const th3 = { padding: '4px 8px', fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.3px', color: 'var(--text3)', textAlign: 'left', borderBottom: '.5px solid var(--bdr)' };
  const td3 = { padding: '4px 8px', fontSize: 10.5, verticalAlign: 'top' };
  return div({ style: { padding: '10px 14px', background: 'rgba(167,139,250,.04)', borderBottom: '.5px solid var(--bdr)' } },
    div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
      span({ style: { fontSize: 9, fontWeight: 700, color: '#a78bfa', textTransform: 'uppercase', letterSpacing: '.5px' } }, '🔎 PEAK Visit Detail'),
      span({ style: { fontSize: 10, color: 'var(--text3)' } }, `${pd.questionCount} question(s) · ${pd.commentedCount} with comments`),
      questions.length > commented.length && btn({
        onClick: () => setShowAll(s => !s),
        style: { marginLeft: 'auto', padding: '2px 9px', fontSize: 9, fontWeight: 600, borderRadius: 5, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', cursor: 'pointer' },
      }, showAll ? 'Show only commented' : `Show all ${questions.length}`)),
    pd.visitComment && div({ style: { fontSize: 10.5, color: 'var(--text2)', marginBottom: 8, padding: '6px 8px', background: 'var(--surf)', borderRadius: 5, fontStyle: 'italic' } }, '"' + pd.visitComment + '"'),
    shown.length === 0
      ? div({ style: { fontSize: 10.5, color: 'var(--text3)' } }, 'No commented questions on this visit.')
      : div({ style: { overflowX: 'auto' } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse', minWidth: 520 } },
            h('thead', null, h('tr', null,
              h('th', { style: th3 }, 'Category'),
              h('th', { style: th3 }, 'Question'),
              h('th', { style: { ...th3, textAlign: 'right' } }, 'Score'),
              h('th', { style: th3 }, 'Comment'))),
            h('tbody', null, ...shown.map((q, i) => {
              const scoreLabel = (q.score != null && q.possibleScore != null) ? `${q.score}/${q.possibleScore}` : '—';
              return h('tr', { key: i, style: { borderBottom: '.5px solid var(--bdr)' } },
                h('td', { style: { ...td3, color: 'var(--text3)', whiteSpace: 'nowrap' } }, q.category || '—'),
                h('td', { style: { ...td3, color: 'var(--text)' } },
                  q.text || '—',
                  q.isCritical && span({ style: { marginLeft: 5, fontSize: 8, fontWeight: 700, padding: '1px 5px', borderRadius: 99, background: '#ef444422', color: '#ef4444' } }, 'CRITICAL')),
                h('td', { style: { ...td3, textAlign: 'right', fontFamily: 'var(--mono)', whiteSpace: 'nowrap' } }, scoreLabel),
                h('td', { style: { ...td3, color: 'var(--text2)', fontStyle: q.comment ? 'italic' : 'normal' } }, q.comment || '—'));
            })))));
}
const fmtPct = v => v == null ? '—' : v.toFixed(2) + '%';
const niceDate = iso => { if (!iso) return '—'; const d = new Date(iso + 'T00:00:00'); return isNaN(d) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); };
// DAR timing is Σuntilserve/Σtrans/1000 seconds.
const secOf = (us, cnt) => cnt > 0 ? Math.round(us / cnt / 1000) : null;
const fmtSec = v => v == null ? '—' : v + 's';
// hour_slot can run past 24 (25, 26...) for a store still open after midnight (confirmed live
// 2026-08-09 — see src/engine/projection-accuracy.js) — f(end) must be modulo 24 or a late-night
// slot mislabels as an afternoon hour (e.g. slot 25 rendered "1pm" instead of "1am").
const hourLabel = slot => { const end = parseInt(slot, 10); if (isNaN(end)) return slot; const start = (end - 1 + 24) % 24; const f = h => h === 0 ? '12a' : h <= 11 ? h + 'a' : h === 12 ? '12p' : (h - 12) + 'p'; return f(start) + '–' + f(end % 24); };
// visit completion "01:05 PM" → ending hour_slot number (e.g. 13)
const completionHour = t => { if (!t) return null; const m = String(t).match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i); if (!m) return null; let h = +m[1] % 12; if (/pm/i.test(m[3] || '')) h += 12; return h + 1; };

// Primary (non-Counter) module score for the compact table column.
const primaryModule = v => {
  const e = Object.entries(v.modules || {}).find(([k]) => k.toLowerCase() !== 'behind the counter');
  return e ? { name: e[0], pct: e[1].pct } : null;
};
const counterModule = v => {
  const e = Object.entries(v.modules || {}).find(([k]) => k.toLowerCase() === 'behind the counter');
  return e ? e[1].pct : null;
};

// Minimum LY denominator before an hourly vs-LY comp% is trusted enough to show. Measured
// 2026-08-09 against 60 days of real qsr_daily_activity (memory/plan-data-integrity-sweep.md,
// "session part 2"): bucketed by ly_transactions, the comp%'s IQR runs 1000 at count=1 down to
// a stable 23.4 baseline at count>=40 (73% of real hour-slots already clear that bar) — a
// single-digit LY count produces a near-meaningless swing (-100%/+2200% at the 10th/90th
// percentile when count=1). Below the floor the day-level total still carries the real signal;
// only the noisy per-hour cell is suppressed. Same shape for dollars: ly_product_sales's IQR
// reaches a comparably stable 24.4 at >=800 (vs 1295 at the smallest bucket).
export const MIN_LY_TXN_FOR_COMP = 40;
export const MIN_LY_SALES_FOR_COMP = 800;

// Per-hour derived metrics — shared by the hourly table, the two-row Day/Visit summary, and the
// print/CSV export. Exact QSRSoft formulas (see memory/project-qsrsoft-dar-columns.md): each rate
// is Σµs / Σtrans / 1000 = sec, so feeding a *summed* pseudo-row yields correctly dollar/count-
// weighted day aggregates (never an average of hourly averages) — which is also why the MIN_LY_*
// floors above rarely suppress the two-row Day summary, only individually thin hourly cells.
// Difference metrics are guarded on their subtrahend being present so a not-yet-backfilled field
// shows "—" instead of silently equaling the total time. Pure (module-level, not a component
// closure) so it's directly unit-testable — see graded-visits-hour-metrics.test.js.
export const hourMetrics = (x, cutoff) => {
  const dt   = secOf(x.dt_untilserve, x.dt_trans_cnt);                                    // Avg DT TTL
  const oepe = oepeSeconds(x); // OEPE w/o parked — shared with loadQsrActSummary via utils/oepe.js (#183/#184 item 3)
  const ctp  = (x.dt_untilrecall || 0) > 0 ? secOf(x.dt_untilserve - x.dt_untilrecall, x.dt_trans_cnt) : null; // Avg CTP
  const r2p  = (x.fc_untilclosedrawer || 0) > 0 ? secOf(x.fc_untilserve - x.fc_untilclosedrawer, x.fc_trans_cnt) : null; // R2P (front counter)
  const kit  = secOf((x.mfy1_untilserve || 0) + (x.mfy2_untilserve || 0), (x.mfy1_trans_cnt || 0) + (x.mfy2_trans_cnt || 0)); // KVS Time Per GC
  const bev  = secOf(x.bev_untilserve, x.bev_trans_cnt);                                  // Bev TTL
  const kvsDen = (x.healthy_count || 0) + (x.unhealthy_count || 0);
  const kvsHealthy = kvsDen > 0 ? (x.healthy_count || 0) / kvsDen * 100 : null;           // KVS Healthy Usage %
  const pullFwd = (x.dt_trans_cnt || 0) > 0 ? (x.dt_carsheld || 0) / x.dt_trans_cnt * 100 : null; // DT Pull Forward %
  const laborPct = (x.prod_sales_scrubbed || 0) > 0 ? (x.actual_punched_dollars || 0) / x.prod_sales_scrubbed * 100 : null; // Punch Labor %
  // TPPH (dispatch20 #2) — transactions per punched hour, ALL-CHANNEL (x.transactions), not
  // drive-thru-only (x.dt_trans_cnt is a different, smaller number — see the label below).
  // Ratio of sums, not average-of-hourly-ratios: this fn runs once on the raw row for a single
  // hour_slot, and once on aggregateHours()'s summed pseudo-row for the Day total, so both legs
  // are already summed before this divides — same pattern as laborPct/oepe above.
  const tpph = (x.actual_punched_hours || 0) > 0 ? (x.transactions || 0) / x.actual_punched_hours : null;
  const prodSales = x.product_sales != null ? x.product_sales : null;
  const prodSalesCompPct = (x.ly_product_sales || 0) >= MIN_LY_SALES_FOR_COMP ? ((x.product_sales || 0) - x.ly_product_sales) / x.ly_product_sales * 100 : null;
  const stwGc = x.transactions != null ? x.transactions : null;
  const stwGcCompPct = (x.ly_transactions || 0) >= MIN_LY_TXN_FOR_COMP ? ((x.transactions || 0) - x.ly_transactions) / x.ly_transactions * 100 : null;
  const punch = x.actual_punched_hours, need = x.total_needed_hours, sched = x.total_scheduled_hours;
  const gap = (punch != null && need != null) ? punch - need : null;
  const rel = cutoff ? parseInt(x.hour_slot, 10) - cutoff : null; // 0 = during, -1 = before, +1 = after
  return { hourSlot: x.hour_slot, label: hourLabel(x.hour_slot),
    prodSales, prodSalesCompPct, stwGc, stwGcCompPct, oepe, dt, ctp, r2p, kit, kvsHealthy, bev, pullFwd, laborPct, tpph, punch, sched, need, gap,
    rel, visitHr: rel === 0, nearVisit: rel === -1 || rel === 1 };
};

export function GradedVisitsPanel({ ds, onClose }) {
  const { useState, useEffect, useMemo, useRef } = React;
  const [visits, setVisits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selLoc, setSelLoc] = useState('all');
  // Arbitrary multi-store selection (owner ask, 2026-11-02) -- parallel to `selLoc`'s existing
  // 'all'|'fl'|'ok'|'__patch__X'|loc string shape, same pattern labor-analysis.js/
  // skills-matrix.js/dt-speedofservice.js use. Non-null overrides `selLoc`.
  const [multiLocs, setMultiLocs] = useState(null);
  const customGroups = useCustomLocationGroups();
  const [typeFilter, setTypeFilter] = useState('all');
  // null = All time. Graded visits are sparse (a handful per store per YEAR, not per day like
  // most DateRangeControl consumers), so unlike those panels this one does NOT default to a
  // narrow preset (e.g. 90d) -- that would silently hide most of a store's history behind a
  // filter nobody chose. The user opts INTO a range; "All" is always one click back.
  const [dateRange, setDateRange] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [skipList, setSkipList] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [expanded, setExpanded] = useState(null);   // visit id whose context is open
  const [ctx, setCtx] = useState({});               // { [id]: {loading, hours, glimpse} }
  const [exportScope, setExportScope] = useState('near'); // 'near' = visit ±1hr, 'all' = full day
  const [printCtx, setPrintCtx] = useState(false);        // include per-visit operational context in Print all
  const [printBusy, setPrintBusy] = useState(false);
  const fileRef = useRef(null);
  const dirRef = useRef(null);

  const toggleContext = (v) => {
    if (expanded === v.id) { setExpanded(null); return; }
    setExpanded(v.id);
    // peaksSvcRows/peaksSalesRows are lazy-loaded (egress audit, 2026-11-20) — contextData()
    // below reads them directly, not through metric-source.js's resolver, so nothing else
    // will ever trigger the fetch. ds updates in place once it resolves (configureLazyFill's
    // setDs), which re-renders this panel with the real rows -- no local pending state needed,
    // same brief flicker the old eager load already had while T2 was still in flight.
    ensureLazyFill('peaksSvcRows');
    ensureLazyFill('peaksSalesRows');
    if (!ctx[v.id]) {
      setCtx(c => ({ ...c, [v.id]: { loading: true } }));
      loadVisitDAR(v.store, v.dateISO).then(r => setCtx(c => ({ ...c, [v.id]: { loading: false, ...r } })))
        .catch(() => setCtx(c => ({ ...c, [v.id]: { loading: false, hours: [], glimpse: null } })));
    }
  };

  const refresh = () => { setLoading(true); loadGradedVisits().then(v => { setVisits(v); setLoading(false); }).catch(() => setLoading(false)); };
  useEffect(() => { refresh(); }, []);

  const onFiles = async (fileList) => {
    const all = Array.from(fileList || []);
    // CFV/RGR export as HTML; EcoSure has no export -- its source is the raw JSON response body
    // from propel.mcd.com's getThirdPartyFoodSafetyVisitReport, saved from the browser's Network
    // tab (memory/finding-ecosure-propel-api-2026-08-22.md). One file per visit for JSON, same as
    // HTML.
    const htmls = all.filter(f => /\.html?$/i.test(f.name));
    const jsons = all.filter(f => /\.json$/i.test(f.name));
    const recognized = htmls.length + jsons.length;
    const notRecognized = all.length - recognized;
    if (!recognized) { setMsg({ t: 'err', x: `No .html or .json files (got ${all.length}). Export CFV/RGR as HTML, or save the EcoSure API response as JSON.` }); return; }
    setBusy(true); setMsg(null); setSkipList([]);
    const parsed = [], skipped = [];
    for (const f of htmls) {
      try {
        const v = parseGradedVisit(await f.text(), { passThreshold: PASS });
        if (v.store && v.dateISO) { v._file = f.name; parsed.push(v); }
        else skipped.push(f.name + (v.store ? ' — no date found' : ' — unrecognized format (no store id)'));
      } catch (e) { skipped.push(f.name + ' — parse error'); }
    }
    for (const f of jsons) {
      try {
        const v = parseEcoSureVisit(await f.text());
        if (v.store && v.dateISO) { v._file = f.name; parsed.push(v); }
        else skipped.push(f.name + (v.store ? ' — no date found' : ' — unrecognized format (no restaurantNumber)'));
      } catch (e) { skipped.push(f.name + ' — parse error (not valid JSON?)'); }
    }
    // Key collisions = the parser read the same store+date for different files.
    const keys = parsed.map(v => String(v.store) + '|' + v.dateISO + '|' + (v.reportType || 'CFV'));
    const uniqueKeys = new Set(keys).size;
    const collisions = {};
    keys.forEach((k, i) => { (collisions[k] = collisions[k] || []).push(parsed[i]); });
    const collided = Object.entries(collisions).filter(([, arr]) => arr.length > 1)
      .map(([k, arr]) => `${arr.length}× same key ${k}  → e.g. ${arr[0]._file || ''} / ${arr[1]._file || ''}`);
    console.log('[graded-visits] selected', all.length, '· HTML', htmls.length, '· JSON', jsons.length, '· parsed', parsed.length, '· unique keys', uniqueKeys, '· skipped', skipped.length, keys, all.map(f => f.name));
    if (fileRef.current) fileRef.current.value = ''; // allow re-selecting the same files
    const res = parsed.length ? await saveGradedVisits(parsed) : { saved: 0, errors: [] };
    setBusy(false);
    setSkipList(skipped.concat(collided.length ? ['— key collisions (parser read same store+date for different files):', ...collided] : []));
    if (res.errors.length) { setMsg({ t: 'err', x: 'Save error: ' + res.errors[0] }); return; }
    const dupN = parsed.length - uniqueKeys;
    const bits = [`Selected ${all.length}`];
    if (notRecognized) bits.push(`${recognized} recognized (${notRecognized} ignored)`);
    bits.push(`parsed ${parsed.length}`, `saved ${res.saved}`);
    if (dupN > 0) bits.push(`${dupN} collapsed on duplicate store+date`);
    if (skipped.length) bits.push(`${skipped.length} skipped`);
    setMsg({ t: (notRecognized || skipped.length || dupN > 0) ? 'warn' : 'ok', x: bits.join(' · ') });
    if (res.saved) refresh();
  };

  // Standardized location scope (All → State → Patch → Store), matching the rest
  // of the app. null = all stores.
  const activeLocs = useMemo(() => {
    if (multiLocs) return new Set(multiLocs.map(l => locNum(l)));
    if (selLoc === 'all') return null;
    if (selLoc === 'fl') return new Set(ALL_LOCS.filter(l => FL_LOCS.has(l)));
    if (selLoc === 'ok') return new Set(ALL_LOCS.filter(l => !FL_LOCS.has(l)));
    if (selLoc.startsWith('__patch__')) return new Set(((supervisorGroups() || {})[selLoc.slice(9)] || []).map(l => locNum(l)));
    return new Set([locNum(selLoc)]);
  }, [selLoc, multiLocs]);
  const filtered = useMemo(() => visits.filter(v =>
    (activeLocs === null || activeLocs.has(locNum(v.store))) &&
    (typeFilter === 'all' || (v.reportType || 'CFV') === typeFilter) &&
    (!dateRange || (v.dateISO && v.dateISO >= dateRange.s && v.dateISO <= dateRange.e))
  ), [visits, activeLocs, typeFilter, dateRange]);
  const types = useMemo(() => [...new Set(visits.map(v => v.reportType || 'CFV'))], [visits]);
  const stats = useMemo(() => {
    const scored = filtered.filter(v => v.score != null);
    const passes = scored.filter(v => v.score >= PASS).length;
    const avg = scored.length ? scored.reduce((a, v) => a + v.score, 0) / scored.length : null;
    return { n: filtered.length, passes, passRate: scored.length ? passes / scored.length * 100 : null, avg };
  }, [filtered]);
  const storesWithData = useMemo(() => [...new Set(visits.map(v => String(v.store)))].sort(), [visits]);
  // Visit-pattern top stats (Note 2): most-probable daypart / channel / day-of-week
  // for the current filter (respects type + location). Reuses the readiness engine.
  const patterns = useMemo(() => analyzeGradedVisits(filtered), [filtered]);
  const scopeLabel = multiLocs ? `Custom (${multiLocs.length} store${multiLocs.length === 1 ? '' : 's'})`
    : selLoc === 'all' ? 'All Stores' : selLoc === 'fl' ? 'Florida' : selLoc === 'ok' ? 'Oklahoma'
    : selLoc.startsWith('__patch__') ? selLoc.slice(9) : storeLabel(selLoc);

  const csvCell = c => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"';
  const exportCSV = () => {
    const cols = ['Type', 'Store', 'NSN', 'Date', 'Daypart', 'Channel', 'Score', 'Result', 'Status', 'Modules'];
    const lines = [cols.map(csvCell).join(',')];
    for (const v of filtered) {
      const mods = moduleEntries(v).map(([k, m]) => `${k} ${fmtPct(m.pct)}`).join('; ');
      lines.push([v.reportType || 'CFV', storeName(v.store), locNum(v.store), v.dateISO || '', v.daypart || '',
        v.channel || '',
        v.score == null ? '' : v.score, v.pass == null ? '' : (v.pass ? 'Pass' : 'Fail'), v.status || '', mods].map(csvCell).join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `graded-visits-${scopeLabel.replace(/\s+/g, '_')}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); URL.revokeObjectURL(url);
  };
  // Per-visit operational-context block for the "Print all" report — Day totals,
  // the hour before the visit, and the visit hour, on the full metric set. Loads
  // DAR fresh (print-all visits aren't necessarily expanded). Returns '' if no DAR.
  const buildVisitCtxHtml = async (v, esc) => {
    let hours = [];
    try { const r = await loadVisitDAR(v.store, v.dateISO); hours = (r && r.hours) || []; } catch { hours = []; }
    const active = hours.filter(x => (x.dt_trans_cnt || 0) > 0 || (x.product_sales || 0) > 0 || (x.actual_punched_hours || 0) > 0);
    if (!active.length) return '';
    const cutoff = completionHour(v.completionTime);
    const dayM = hourMetrics(aggregateHours(hours), null);
    const visRow = cutoff != null ? hours.find(x => parseInt(x.hour_slot, 10) === cutoff) : null;
    const befRow = cutoff != null ? hours.find(x => parseInt(x.hour_slot, 10) === cutoff - 1) : null;
    const hrLbl = n => hourLabel(String(n).padStart(2, '0') + ':00');
    const head = METRICS.map(mt => `<th class="n">${esc(mt.label)}</th>`).join('');
    const rowFor = (lbl, m, cls) => m ? `<tr class="${cls || ''}"><td>${esc(lbl)}</td>${METRICS.map(mt => `<td class="n">${esc(mt.fmt(m[mt.key]))}</td>`).join('')}</tr>` : '';
    return `<div class="visitctx"><h3>${esc(storeLabel(v.store))} · ${esc(niceDate(v.dateISO))}${v.completionTime ? ' · visit ' + esc(v.completionTime) : ''}${v.daypart ? ' · ' + esc(v.daypart) : ''}${v.channel ? ' · ' + esc(v.channel) : ''}${v.score != null ? ' · ' + esc(fmtPct(v.score)) + (v.pass ? ' PASS' : ' FAIL') : ''}</h3>
      <table class="ctx"><thead><tr><th></th>${head}</tr></thead><tbody>
      ${rowFor('Day', dayM)}
      ${befRow ? rowFor('Hour before' + (cutoff ? ' · ' + hrLbl(cutoff - 1) : ''), hourMetrics(befRow, cutoff), 'near') : ''}
      ${visRow ? rowFor('Visit hr' + (cutoff ? ' · ' + hrLbl(cutoff) : ''), hourMetrics(visRow, cutoff), 'visit') : ''}
      </tbody></table></div>`;
  };

  const printReport = async () => {
    const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const rows = filtered.map(v => {
      const mods = moduleEntries(v).map(([k, m]) => `${esc(k)} ${fmtPct(m.pct)}`).join(' · ');
      const res = v.pass == null ? '—' : (v.pass ? 'PASS' : 'FAIL');
      return `<tr><td>${esc(v.reportType || 'CFV')}</td><td>${esc(storeLabel(v.store))}</td><td>${esc(niceDate(v.dateISO))}</td><td>${esc(v.channel || v.status || '')}</td><td class="n">${v.score == null ? '—' : fmtPct(v.score)}</td><td class="${v.pass ? 'pass' : 'fail'}">${res}</td><td class="mods">${mods}</td></tr>`;
    }).join('');
    const scored = filtered.filter(v => v.score != null);
    const passN = scored.filter(v => v.score >= PASS).length;
    // Optional per-visit context sections (Day · hour before · visit hour).
    let ctxHtml = '';
    if (printCtx) {
      setPrintBusy(true);
      try {
        const sections = (await Promise.all(filtered.map(v => buildVisitCtxHtml(v, esc)))).filter(Boolean);
        if (sections.length) ctxHtml = `<h2 class="ctxhead">Operational context — Day · hour before · visit hour</h2>${sections.join('')}`;
      } finally { setPrintBusy(false); }
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Graded Visits — ${esc(scopeLabel)}</title>
      <style>
        ${printCtx ? '@page{size:landscape}' : ''}
        body{font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#111;margin:28px;font-size:12px}
        h1{font-size:18px;margin:0 0 2px} .sub{color:#666;font-size:11px;margin-bottom:14px}
        h2.ctxhead{font-size:12px;text-transform:uppercase;letter-spacing:.5px;color:#666;margin:22px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
        .kpis{display:flex;gap:24px;margin-bottom:16px} .kpi b{font-size:18px} .kpi span{color:#666;font-size:10px;display:block;text-transform:uppercase;letter-spacing:.5px}
        table{width:100%;border-collapse:collapse} th{text-align:left;font-size:9px;text-transform:uppercase;letter-spacing:.5px;color:#666;border-bottom:2px solid #f5bc00;padding:6px 8px}
        td{padding:5px 8px;border-bottom:1px solid #eee} td.n{text-align:right;font-variant-numeric:tabular-nums;font-weight:700} td.mods{color:#666;font-size:10px}
        td.pass{color:#158a3a;font-weight:700} td.fail{color:#c0392b;font-weight:700}
        .visitctx{margin:0 0 14px;page-break-inside:avoid} .visitctx h3{font-size:11px;margin:12px 0 4px;color:#111}
        table.ctx{font-size:8.5px} table.ctx th{font-size:7.5px;padding:3px 5px} table.ctx td{padding:2px 5px;font-weight:400}
        table.ctx td:first-child{font-weight:700;text-align:left} table.ctx tr.visit td{background:#fff4d1} table.ctx tr.near td{background:#fffbe9}
        @media print{body{margin:0}}
      </style></head><body>
      <h1>Graded Visits — ${esc(scopeLabel)}</h1>
      <div class="sub">${filtered.length} visit(s) · pass ≥ ${PASS}% · generated ${esc(niceDate(new Date().toISOString().slice(0, 10)))}</div>
      <div class="kpis">
        <div class="kpi"><b>${filtered.length}</b><span>Visits</span></div>
        <div class="kpi"><b>${scored.length ? (passN / scored.length * 100).toFixed(2) : '—'}%</b><span>Pass Rate</span></div>
        <div class="kpi"><b>${scored.length ? fmtPct(scored.reduce((a, v) => a + v.score, 0) / scored.length) : '—'}</b><span>Avg Score</span></div>
      </div>
      <table><thead><tr><th>Type</th><th>Store</th><th>Date</th><th>Channel / Status</th><th style="text-align:right">Score</th><th>Result</th><th>Modules</th></tr></thead><tbody>${rows}</tbody></table>
      ${ctxHtml}
      </body></html>`;
    printHtml(html);
  };

  const card = (label, value, color) => div({ style: { flex: '1 1 120px', minWidth: 120, background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, padding: '9px 12px' } },
    div({ style: { fontSize: 9, color: 'var(--text3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 3 } }, label),
    div({ style: { fontSize: 18, fontWeight: 800, fontFamily: 'var(--mono)', color: color || 'var(--text)' } }, value));

  const thS = { padding: '6px 8px', fontSize: 8.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.4px', color: 'var(--text3)', borderBottom: '.5px solid var(--bdr)', whiteSpace: 'nowrap', textAlign: 'right', background: 'var(--surf2)' };
  const tdS = { padding: '6px 8px', fontSize: 11, borderBottom: '.5px solid var(--bdr)', whiteSpace: 'nowrap', textAlign: 'right' };

  // Operational context for a visit's store on its date — the restaurant's state
  // at the time of the visit. Hourly DAR when present; otherwise (and alongside)
  // daily totals/averages pulled from whatever auto/manual sources cover the date
  // (Daily Glimpse, DAR summary, Operations/Controls/Labor), plus Peaks dayparts.
  const _sameLoc = (r, store) => String(parseInt(r.loc, 10)) === String(parseInt(store, 10));
  const _sameDay = (r, iso) => { const d = r.date instanceof Date ? r.date : new Date(r.date); return d && !isNaN(d) && d.toISOString().slice(0, 10) === iso; };
  const _pickDay = (arr, v) => (arr || []).filter(r => r && r.loc && r.date && _sameLoc(r, v.store) && _sameDay(r, v.dateISO));
  const _num = (...xs) => { for (const x of xs) if (typeof x === 'number' && !isNaN(x)) return x; return null; };

  // One column spec (logical order) drives the hourly table, the Day/Visit-hour
  // summary, and the export. hot = red above, warn = amber above, gap = signed color.
  const _mSec = v => v == null ? '—' : v + 's';
  const _mComp = v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  const _mPct1 = v => v == null ? '—' : v.toFixed(2) + '%';
  const _mHr = v => v == null ? '—' : v.toFixed(1);
  const METRICS = [
    { key: 'prodSales',        label: 'Prod Sales',        fmt: v => v == null ? '—' : '$' + Math.round(v).toLocaleString() },
    { key: 'prodSalesCompPct', label: 'Prod Sales +/- %',  fmt: _mComp },
    { key: 'stwGc',            label: 'STW GC',            fmt: v => v == null ? '—' : Math.round(v).toLocaleString() },
    { key: 'stwGcCompPct',     label: 'STW GC +/- %',      fmt: _mComp },
    { key: 'oepe',             label: 'OEPE',              fmt: _mSec, hot: 240 },
    { key: 'dt',               label: 'DT TTL',            fmt: _mSec, hot: 240 },
    { key: 'ctp',              label: 'Avg CTP',           fmt: _mSec },
    { key: 'r2p',              label: 'R2P',               fmt: _mSec },
    { key: 'kit',              label: 'KVS Time Per GC',   fmt: _mSec },
    { key: 'kvsHealthy',       label: 'KVS Healthy Usage', fmt: v => v == null ? '—' : Math.round(v) + '%' },
    { key: 'bev',              label: 'Bev TTL',           fmt: _mSec },
    { key: 'pullFwd',          label: 'DT Pull Forward %', fmt: _mPct1, warn: 10 },
    { key: 'laborPct',         label: 'Labor %',           fmt: _mPct1 },
    { key: 'tpph',             label: 'TPPH (all-channel)', fmt: v => v == null ? '—' : v.toFixed(1) },
    { key: 'punch',            label: 'Act Punch Hours',   fmt: _mHr },
    { key: 'sched',            label: 'Sched Hours',       fmt: _mHr },
    { key: 'need',             label: 'Needed Hours',      fmt: _mHr },
    { key: 'gap',              label: 'Act vs Needed',     fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(1), gap: true },
  ];

  // Sum raw fields across hours → a pseudo-row hourMetrics() turns into a correct
  // dollar/count-weighted day aggregate.
  const _SUM_FIELDS = ['product_sales', 'transactions', 'ly_product_sales', 'ly_transactions', 'dt_untilserve', 'dt_untilstore', 'dt_untilrecall', 'dt_heldtime', 'dt_carsheld', 'dt_trans_cnt', 'fc_untilserve', 'fc_untilclosedrawer', 'fc_trans_cnt', 'mfy1_untilserve', 'mfy1_trans_cnt', 'mfy2_untilserve', 'mfy2_trans_cnt', 'bev_untilserve', 'bev_trans_cnt', 'actual_punched_hours', 'actual_punched_dollars', 'prod_sales_scrubbed', 'total_needed_hours', 'total_scheduled_hours', 'healthy_count', 'unhealthy_count'];
  const aggregateHours = (rows) => { const s = {}; for (const f of _SUM_FIELDS) s[f] = (rows || []).reduce((a, x) => a + (x[f] || 0), 0); return s; };

  // Assemble a visit's operational context from the loaded DAR (ctx) plus the
  // best-available daily/segment sources. Shared by render + export.
  const contextData = (v) => {
    const c = ctx[v.id] || {};
    const cutoff = completionHour(v.completionTime);
    const allHours = c.hours || [];
    const hrs = allHours.filter(x => (x.dt_trans_cnt || 0) > 0 || (x.product_sales || 0) > 0 || (x.actual_punched_hours || 0) > 0);
    const g = c.glimpse;                                   // raw daily_glimpse row for the date (any date)
    const ops = _pickDay(ds?.opsRows, v)[0] || null;
    const ctrl = _pickDay(ds?.ctrlRows, v)[0] || null;
    const lab = _pickDay(ds?.laborRows, v)[0] || null;
    const qsr = _pickDay(ds?.qsrActSummaryRows, v)[0] || null;
    const psvc = _pickDay(ds?.peaksSvcRows, v);
    const psale = _pickDay(ds?.peaksSalesRows, v);
    // Merged daily metrics — best available source wins.
    const daily = {
      oepe:   _num(g && g.oepe, ops && ops.oepe),
      kvst:   _num(g && g.kvst, ops && ops.kvst),
      kvsH:   _num(g && g.kvs_healthy, ops && ops.kvsHealthy),      // 0-1
      r2p:    _num(ops && ops.r2p, psvc.length ? psvc.reduce((a, r) => a + (r.r2p || 0), 0) / psvc.filter(r => r.r2p).length : null),
      laborPct: _num(g && g.labor_pct, ctrl && ctrl.laborPct, lab && lab.laborPct),  // fraction
      parked: _num(g && g.parked_pct, ops && ops.park),            // fraction
      // dispatch20 #2 — `qsr` (qsrActSummaryRows, DAR-derived) was already fetched above
      // for sales/gc but never consulted here, so this figure was manual-only in practice
      // even though metric-source.js's own tpph chain already prioritizes qsrActSummaryRows
      // first. Same priority order as that chain: auto (DAR) before manual Controls/Labor.
      tpph:   _num(qsr && qsr.tpph, ctrl && ctrl.tpph, lab && lab.tpph),
      sales:  _num(qsr && qsr.sales, lab && lab.sales, g && g.all_net_sales),
      gc:     _num(qsr && qsr.gc, lab && lab.gc, g && g.gc),
    };
    // Day totals aggregated over ALL hours (weighted, via hourMetrics on the sum),
    // plus the visit's own hour row for the two-line summary.
    const dayAgg = hrs.length ? aggregateHours(allHours) : null;
    const visitHourRow = cutoff != null ? (allHours.find(x => parseInt(x.hour_slot, 10) === cutoff) || null) : null;
    return { cutoff, allHours, hrs, dayAgg, visitHourRow, daily, hasDaily: Object.values(daily).some(x => x != null), psvc, psale };
  };

  // Which hourly rows an export includes: visit ±1hr ("near") or the full day ("all").
  const scopedHours = (hrs, cutoff, scope) => (scope === 'near' && cutoff != null)
    ? hrs.filter(x => Math.abs(parseInt(x.hour_slot, 10) - cutoff) <= 1) : hrs;

  // Export columns/values mirror the on-screen table exactly (one source: METRICS).
  const HOUR_COLS = ['Hour', ...METRICS.map(m => m.label)];
  const rowLabel = (m) => m.label + (m.visitHr ? ' (visit)' : m.rel === -1 ? ' (hr before)' : m.rel === 1 ? ' (hr after)' : '');
  const csvValues = (label, m) => [label, ...METRICS.map(mt => { const val = m ? m[mt.key] : null; return val == null ? '' : Math.round(val * 10) / 10; })];
  const scopeLabelTxt = (cutoff) => exportScope === 'near' && cutoff != null ? 'Visit ±1hr' : 'Full day';

  const contextCSV = (v) => {
    const { cutoff, hrs, dayAgg, visitHourRow } = contextData(v);
    const dayM = dayAgg ? hourMetrics(dayAgg, null) : null;
    const visM = visitHourRow ? hourMetrics(visitHourRow, cutoff) : null;
    const rows = scopedHours(hrs, cutoff, exportScope).map(x => hourMetrics(x, cutoff));
    const lines = [
      ['Store', storeName(v.store), 'NSN', locNum(v.store)].map(csvCell).join(','),
      ['Date', v.dateISO || '', 'Visit', v.completionTime || '', 'Daypart', v.daypart || ''].map(csvCell).join(','),
      ['Channel', v.channel || '', 'Score', v.score == null ? '' : v.score, 'Result', v.pass == null ? '' : (v.pass ? 'Pass' : 'Fail')].map(csvCell).join(','),
      ['Rows', scopeLabelTxt(cutoff)].map(csvCell).join(','),
      '',
      HOUR_COLS.map(csvCell).join(','),
      ...(dayM ? [csvValues('Day', dayM).map(csvCell).join(',')] : []),
      ...(visM ? [csvValues('Visit hr', visM).map(csvCell).join(',')] : []),
      ...rows.map(m => csvValues(rowLabel(m), m).map(csvCell).join(',')),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `visit-context-${storeName(v.store).replace(/\s+/g, '_')}-${v.dateISO}-${exportScope}.csv`;
    a.click(); URL.revokeObjectURL(url);
  };

  const printContext = (v) => {
    const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const { cutoff, hrs, dayAgg, visitHourRow, daily, hasDaily, psvc, psale } = contextData(v);
    const dayM = dayAgg ? hourMetrics(dayAgg, null) : null;
    const visM = visitHourRow ? hourMetrics(visitHourRow, cutoff) : null;
    const rows = scopedHours(hrs, cutoff, exportScope).map(x => hourMetrics(x, cutoff));
    const metricHead = METRICS.map(mt => `<th class="n">${esc(mt.label)}</th>`).join('');
    const metricCells = (m) => METRICS.map(mt => `<td class="n">${esc(m ? mt.fmt(m[mt.key]) : '—')}</td>`).join('');
    // Two-row Day vs Visit-hour summary (weighted from DAR)
    const summaryHtml = (dayM || visM) ? `<h2>Day vs Visit Hour</h2><table><thead><tr><th></th>${metricHead}</tr></thead><tbody>${
      (dayM ? `<tr><td>Day</td>${metricCells(dayM)}</tr>` : '') +
      (visM ? `<tr class="visit"><td>Visit hr${cutoff ? ' · ' + esc(hourLabel(String(cutoff).padStart(2, '0') + ':00')) : ''}</td>${metricCells(visM)}</tr>` : '')
    }</tbody></table>` : '';
    // Fallback chips when the visit predates DAR history but other sources cover it
    const dchip = (l, val) => val == null ? '' : `<div class="chip"><span>${esc(l)}</span><b>${esc(val)}</b></div>`;
    const chipsHtml = (!dayM && hasDaily) ? `<div class="chips">${[
      dchip('OEPE', daily.oepe != null ? Math.round(daily.oepe) + 's' : null),
      dchip('R2P', daily.r2p != null ? Math.round(daily.r2p) + 's' : null),
      dchip('KVS Time', daily.kvst != null ? Math.round(daily.kvst) + 's' : null),
      dchip('KVS Healthy', daily.kvsH != null ? (daily.kvsH * 100).toFixed(2) + '%' : null),
      dchip('Labor %', daily.laborPct != null ? (daily.laborPct * 100).toFixed(2) + '%' : null),
      dchip('Sales', daily.sales != null ? '$' + Math.round(daily.sales).toLocaleString() : null),
      dchip('Guests', daily.gc != null ? Math.round(daily.gc).toLocaleString() : null),
    ].join('')}</div>` : '';
    const peaksHtml = psvc.length ? `<h2>By Daypart (3 Peaks)</h2><table><thead><tr><th>Daypart</th><th class="n">Sales</th><th class="n">OEPE</th><th class="n">R2P</th></tr></thead><tbody>${
      psvc.map(r => { const sale = psale.find(s => s.slice === r.slice); return `<tr><td>${esc(r.slice || '—')}</td><td class="n">${sale && sale.netSales ? '$' + Math.round(sale.netSales).toLocaleString() : '—'}</td><td class="n">${r.oepe ? Math.round(r.oepe) + 's' : '—'}</td><td class="n">${r.r2p ? Math.round(r.r2p) + 's' : '—'}</td></tr>`; }).join('')
    }</tbody></table>` : '';
    const hourHtml = rows.length ? `<h2>Hourly (DAR) — ${esc(scopeLabelTxt(cutoff))}</h2><table><thead><tr>${
      HOUR_COLS.map((l, i) => `<th class="${i === 0 ? '' : 'n'}">${esc(l)}</th>`).join('')
    }</tr></thead><tbody>${
      rows.map(m => `<tr class="${m.visitHr ? 'visit' : m.nearVisit ? 'near' : ''}"><td>${esc(rowLabel(m))}</td>${metricCells(m)}</tr>`).join('')
    }</tbody></table>` : '';
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Visit Context — ${esc(storeLabel(v.store))} ${esc(v.dateISO || '')}</title>
      <style>
        body{font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#111;margin:28px;font-size:12px}
        h1{font-size:17px;margin:0 0 2px} h2{font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:#666;margin:18px 0 6px}
        .sub{color:#666;font-size:11px;margin-bottom:12px}
        .chips{display:flex;flex-wrap:wrap;gap:20px;margin:8px 0 4px}
        .chip span{display:block;font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:#888} .chip b{font-size:15px}
        table{width:100%;border-collapse:collapse;margin-top:2px} th{text-align:left;font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:#666;border-bottom:2px solid #f5bc00;padding:5px 8px} th.n{text-align:right}
        td{padding:4px 8px;border-bottom:1px solid #eee;font-variant-numeric:tabular-nums} td.n{text-align:right}
        tr.visit td{background:#fff4d1;font-weight:700} tr.near td{background:#fffbe9}
        @media print{body{margin:0}}
      </style></head><body>
      <h1>${esc(storeLabel(v.store))} — Visit Operational Context</h1>
      <div class="sub">${esc(niceDate(v.dateISO))}${v.completionTime ? ' · visit ' + esc(v.completionTime) : ''}${v.daypart ? ' · ' + esc(v.daypart) : ''}${v.channel ? ' · ' + esc(v.channel) : ''}${v.score != null ? ' · ' + esc(fmtPct(v.score)) + (v.pass ? ' PASS' : ' FAIL') : ''}</div>
      ${summaryHtml}${chipsHtml}${peaksHtml}${hourHtml}
      </body></html>`;
    printHtml(html);
  };

  const renderContext = (v) => {
    const c = ctx[v.id];
    if (!c || c.loading) return div({ style: { padding: '10px 14px', color: 'var(--text3)', fontSize: 11 } }, 'Loading operational context…');
    const { cutoff, hrs, dayAgg, visitHourRow, daily, hasDaily, psvc, psale } = contextData(v);
    if (!hrs.length && !hasDaily && !psvc.length) return div({ style: { padding: '10px 14px', color: 'var(--text3)', fontSize: 11, lineHeight: 1.6 } },
      'No operational data found for ' + niceDate(v.dateISO) + ' in any source (DAR, Glimpse, Ops/Controls/Labor, Peaks). If the visit predates your DAR history, run the backfill for that window.');
    const chip = (l, val) => val == null ? null : div({ style: { display: 'flex', flexDirection: 'column', minWidth: 62 } },
      div({ style: { fontSize: 8, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px' } }, l),
      div({ style: { fontSize: 12, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--text)' } }, val));
    const th2 = { padding: '4px 7px', fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.3px', color: 'var(--text3)', textAlign: 'right', whiteSpace: 'nowrap', borderBottom: '.5px solid var(--bdr)' };
    const td2 = { padding: '4px 7px', fontSize: 10.5, textAlign: 'right', fontFamily: 'var(--mono)', whiteSpace: 'nowrap' };
    // Scope toggle governs what the Print / CSV export includes.
    const canNear = cutoff != null;
    const scopeBtn = (val, label) => btn({ onClick: () => setExportScope(val), disabled: val === 'near' && !canNear,
      title: val === 'near' && !canNear ? 'No visit time on this record — re-upload to enable' : ('Export ' + label),
      style: { padding: '2px 8px', fontSize: 9, fontWeight: 700, borderRadius: 5, cursor: val === 'near' && !canNear ? 'default' : 'pointer',
        border: '1px solid var(--bdr)', background: exportScope === val ? 'var(--amber)' : 'var(--surf)',
        color: exportScope === val ? '#1a1a1a' : (val === 'near' && !canNear) ? 'var(--text3)' : 'var(--text2)' } }, label);
    const expBtn = (label, onClick) => btn({ onClick, style: { padding: '2px 9px', fontSize: 10, fontWeight: 600, borderRadius: 5, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', cursor: 'pointer' } }, label);
    return div({ style: { padding: '10px 14px', background: 'var(--surf2)' } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        div({ style: { fontSize: 9, fontWeight: 700, color: 'var(--amber)', textTransform: 'uppercase', letterSpacing: '.5px' } }, 'Operational context — ' + niceDate(v.dateISO) + (v.daypart ? ' · ' + v.daypart : '') + (v.completionTime ? ' · visit ' + v.completionTime : '')),
        // Export toolbar (right-aligned): row scope + Print / CSV
        div({ style: { display: 'flex', alignItems: 'center', gap: 5, marginLeft: 'auto' } },
          span({ style: { fontSize: 8, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px', marginRight: 1 } }, 'Send rows:'),
          scopeBtn('near', 'Visit ±1hr'), scopeBtn('all', 'Full day'),
          expBtn('🖨 Print', () => printContext(v)), expBtn('⬇ CSV', () => contextCSV(v)))),
      // Two-row summary: day totals (top) + the visit hour (bottom), weighted from DAR.
      hrs.length > 0 && (() => {
        const dayM = dayAgg ? hourMetrics(dayAgg, null) : null;
        const visM = visitHourRow ? hourMetrics(visitHourRow, cutoff) : null;
        const cellFor = (mt, m, key) => {
          const val = m ? m[mt.key] : null;
          const col = mt.hot && val != null && val > mt.hot ? '#ef4444'
            : mt.warn && val != null && val > mt.warn ? '#f59e0b'
              : mt.gap ? (val == null ? 'var(--text3)' : val <= -1 ? '#ef4444' : val > 1.5 ? '#f59e0b' : '#10b981')
                : val == null ? 'var(--text3)' : 'var(--text)';
          return h('td', { key, style: { ...td2, color: col } }, m ? mt.fmt(val) : '—');
        };
        const sumRow = (lbl, m, lblColor) => h('tr', null,
          h('td', { style: { ...td2, textAlign: 'left', fontWeight: 700, color: lblColor } }, lbl),
          ...METRICS.map((mt, i) => cellFor(mt, m, i)));
        return div({ style: { overflowX: 'auto', marginBottom: 10, paddingBottom: 8, borderBottom: '.5px solid var(--bdr)' } },
          div({ style: { fontSize: 8.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 4 } }, 'Day vs Visit Hour'),
          h('table', { style: { borderCollapse: 'collapse', minWidth: 1180 } },
            h('thead', null, h('tr', null,
              h('th', { style: { ...th2, textAlign: 'left' } }, ''),
              ...METRICS.map((mt, i) => h('th', { key: i, style: th2 }, mt.label)))),
            h('tbody', null,
              sumRow('Day', dayM, 'var(--text2)'),
              sumRow('Visit hr' + (cutoff ? ' · ' + hourLabel(String(cutoff).padStart(2, '0') + ':00') : ''), visM, 'var(--amber)'))));
      })(),
      // Fallback daily chips when the visit predates DAR history but other sources cover it
      !hrs.length && hasDaily && div({ style: { display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 10, paddingBottom: 8, borderBottom: '.5px solid var(--bdr)' } },
        chip('OEPE', daily.oepe != null ? Math.round(daily.oepe) + 's' : null),
        chip('R2P', daily.r2p != null ? Math.round(daily.r2p) + 's' : null),
        chip('KVS Time', daily.kvst != null ? Math.round(daily.kvst) + 's' : null),
        chip('KVS Healthy', daily.kvsH != null ? (daily.kvsH * 100).toFixed(2) + '%' : null),
        chip('Labor %', daily.laborPct != null ? (daily.laborPct * 100).toFixed(2) + '%' : null),
        chip('Sales', daily.sales != null ? '$' + Math.round(daily.sales).toLocaleString() : null),
        chip('Guests', daily.gc != null ? Math.round(daily.gc).toLocaleString() : null)),
      // Peaks by daypart (segment view) when available
      psvc.length > 0 && div({ style: { marginBottom: 10 } },
        div({ style: { fontSize: 8.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 4 } }, 'By Daypart (3 Peaks)'),
        h('table', { style: { borderCollapse: 'collapse' } },
          h('thead', null, h('tr', null, ...['Daypart', 'Sales', 'OEPE', 'R2P'].map((l, i) => h('th', { key: i, style: { ...th2, textAlign: i === 0 ? 'left' : 'right', padding: '3px 12px 3px 0' } }, l)))),
          h('tbody', null, ...psvc.map((r, i) => {
            const sale = psale.find(s => s.slice === r.slice);
            return h('tr', { key: i },
              h('td', { style: { ...td2, textAlign: 'left', color: 'var(--text2)', paddingRight: 12 } }, r.slice || '—'),
              h('td', { style: { ...td2, paddingRight: 12 } }, sale && sale.netSales ? '$' + Math.round(sale.netSales).toLocaleString() : '—'),
              h('td', { style: { ...td2, paddingRight: 12 } }, r.oepe ? Math.round(r.oepe) + 's' : '—'),
              h('td', { style: { ...td2, paddingRight: 12 } }, r.r2p ? Math.round(r.r2p) + 's' : '—'));
          })))),
      // Hourly DAR table (most granular) when present
      hrs.length > 0 && div({ style: { overflowX: 'auto' } },
        div({ style: { fontSize: 8.5, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.4px', marginBottom: 4 } }, 'Hourly (DAR)'),
        h('table', { style: { width: '100%', borderCollapse: 'collapse', minWidth: 1180 } },
          h('thead', null, h('tr', null,
            ...HOUR_COLS.map((l, i) => h('th', { key: i, style: { ...th2, textAlign: i === 0 ? 'left' : 'right' } }, l)))),
          h('tbody', null, ...hrs.map((x, i) => {
            const m = hourMetrics(x, cutoff);
            const relTag = m.visitHr ? ' ◂ visit' : m.rel === -1 ? ' ◂ hour before' : m.rel === 1 ? ' ◂ hour after' : '';
            return h('tr', { key: i, style: { borderBottom: '.5px solid var(--bdr)', background: m.visitHr ? 'rgba(245,188,0,.16)' : m.nearVisit ? 'rgba(245,188,0,.06)' : 'transparent' } },
              h('td', { style: { ...td2, textAlign: 'left', color: m.visitHr ? 'var(--amber)' : 'var(--text2)', fontWeight: m.visitHr ? 700 : 400 } }, m.label + relTag),
              ...METRICS.map((mt, j) => {
                const val = m[mt.key];
                const col = mt.hot && val != null && val > mt.hot ? '#ef4444'
                  : mt.warn && val != null && val > mt.warn ? '#f59e0b'
                    : mt.gap ? (val == null ? 'var(--text3)' : val <= -1 ? '#ef4444' : val > 1.5 ? '#f59e0b' : '#10b981')
                      : val == null ? 'var(--text3)' : 'var(--text)';
                const fw = (mt.hot && val != null && val > mt.hot) || (mt.gap && val != null && val <= -1) ? 700 : 400;
                return h('td', { key: j, style: { ...td2, color: col, fontWeight: fw } }, mt.fmt(val));
              }));
          })))),
      div({ style: { fontSize: 8, color: 'var(--text3)', marginTop: 6, lineHeight: 1.5 } }, 'Day vs Visit-hour + hourly, from qsr_daily_activity (QSRSoft formulas): OEPE = (DT serve − store − held)/GC, w/o parked · DT TTL = DT serve/GC · Avg CTP = (DT serve − recall)/GC · R2P = (FC serve − close-drawer)/GC, front counter · KVS Time Per GC = (MFY1+MFY2 serve)/kitchen GC · KVS Healthy = healthy/(healthy+unhealthy) · Labor % = punch $ / prod sales · TPPH = all-channel transactions / punch hours · DT Pull Forward % = cars-held/GC · +/- % = vs last year (hourly cell shows “—” below a measured-stable LY count: <40 transactions or <$800 sales — a thinner LY hour swings too wildly to trust, e.g. -100%/+2200% at a single-digit count). Day totals are dollar/count-weighted, not averaged. R2P & Avg CTP show “—” until a DAR re-pull backfills fc-close-drawer / dt-recall. Print / CSV export this summary + the chosen hourly rows.'));
  };

  // route:true (dispatch #205, URL migration batch 2) — RoutePanelShell replaces this
  // component's own hand-rolled position:fixed/inset:0/rgba(0,0,0 backdrop + sheet + '✕' close
  // button (same treatment as OperatorSummaryPanel/StoreOnePager/VisitReadinessPanel got in this
  // same batch, and AttentionPanel/RankingView under dispatch #192). The filter selects + CSV/
  // context/print buttons move into headerExtra; the header back arrow is now the sole dismiss
  // action, so the body's own '✕' button is dropped.
  return h(RoutePanelShell, {
    icon: '📋',
    title: 'Graded Visits',
    subtitle: h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
      h('span', null, 'CFV (single-channel) & RGR (whole-restaurant, component-scored) · pass ≥ ' + PASS + '% · Ecosure slots in once uploaded'),
      h(InfoIcon, { articleKey: 'graded_visits_guide' })),
    onBack: onClose,
    // Its own row under the title: next to it, this many buttons squeezed the title to one word a line.
    headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flexBasis: '100%', order: 1 } },
      types.length > 1 && h('select', { value: typeFilter, onChange: e => setTypeFilter(e.target.value), style: simpleSelectStyle },
        h('option', { value: 'all' }, 'All Types'),
        types.map(t => h('option', { key: t, value: t }, t))),
      h(LocationSelector, {
        stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
        mode: 'full', variant: 'checklist', multi: true, collapsed: true,
        value: multiLocs ? { level: 'multi', ids: multiLocs }
          : selLoc === 'all' ? { level: 'all', id: null }
          : selLoc === 'fl' ? { level: 'state', id: 'FL' }
          : selLoc === 'ok' ? { level: 'state', id: 'OK' }
          : selLoc.startsWith('__patch__') ? { level: 'patch', id: selLoc.slice(9) }
          : { level: 'store', id: selLoc },
        onChange: v => {
          if (v.level === 'multi') { setMultiLocs(v.ids); return; }
          setMultiLocs(null);
          setSelLoc(
            v.level === 'all' ? 'all'
              : v.level === 'state' ? (v.id === 'OK' ? 'ok' : 'fl')
              : v.level === 'patch' ? '__patch__' + v.id
              : v.level === 'store' ? v.id
              : 'all'
          );
        },
      }),
      div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
        btn({
          onClick: () => setDateRange(null), title: 'Show every visit on file, regardless of date',
          style: { padding: '4px 12px', borderRadius: 'var(--r)', border: '.5px solid ' + (dateRange ? 'var(--bdr)' : 'rgba(245,158,11,.4)'),
            background: dateRange ? 'transparent' : 'var(--adim)', color: dateRange ? 'var(--text2)' : 'var(--amber)',
            fontSize: 10, fontWeight: dateRange ? 400 : 700, cursor: 'pointer' },
        }, 'All'),
        h(DateRangeControl, { presets: DATE_RANGE_PRESETS, value: dateRange, onChange: setDateRange })),
      btn({ onClick: exportCSV, disabled: !filtered.length, title: 'Download CSV', style: { padding: '3px 9px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 11, fontWeight: 600, cursor: filtered.length ? 'pointer' : 'default' } }, '⬇ CSV'),
      btn({ onClick: () => setPrintCtx(x => !x), title: 'Include each visit’s Day / hour-before / visit-hour context in the printed report',
        style: { padding: '3px 8px', borderRadius: 6, border: '1px solid ' + (printCtx ? 'var(--amber)' : 'var(--bdr)'), background: printCtx ? 'var(--amber)' : 'var(--surf)', color: printCtx ? '#1a1a1a' : 'var(--text3)', fontSize: 10, fontWeight: 700, cursor: 'pointer' } }, (printCtx ? '✓ ' : '+ ') + 'context'),
      btn({ onClick: printReport, disabled: !filtered.length || printBusy, title: printCtx ? 'Print / PDF — includes per-visit context' : 'Print / PDF', style: { padding: '3px 9px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 11, fontWeight: 600, cursor: filtered.length && !printBusy ? 'pointer' : 'default' } }, printBusy ? 'Loading…' : '🖨 Print')),
  },
      div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },

        // Upload / drop zone
        div({
          onDragOver: e => { e.preventDefault(); if (!dragOver) setDragOver(true); },
          onDragLeave: e => { e.preventDefault(); setDragOver(false); },
          onDrop: e => { e.preventDefault(); setDragOver(false); onFiles(e.dataTransfer.files); },
          style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '12px', background: dragOver ? 'rgba(245,188,0,.16)' : 'rgba(245,188,0,.05)', border: `1px dashed rgba(245,188,0,${dragOver ? '.75' : '.3'})`, borderRadius: 8, transition: 'background .1s' } },
          btn({ onClick: () => fileRef.current && fileRef.current.click(), disabled: busy,
            style: { padding: '5px 12px', borderRadius: 6, border: '1px solid rgba(245,158,11,.4)', background: 'rgba(245,158,11,.1)', color: 'var(--amber)', fontSize: 12, fontWeight: 700, cursor: busy ? 'default' : 'pointer' } },
            busy ? 'Importing…' : '＋ Upload files'),
          btn({ onClick: () => dirRef.current && dirRef.current.click(), disabled: busy,
            style: { padding: '5px 12px', borderRadius: 6, border: '1px solid var(--bdr)', background: 'var(--surf)', color: 'var(--text2)', fontSize: 12, fontWeight: 600, cursor: busy ? 'default' : 'pointer' } },
            '📁 Upload folder'),
          h('input', { ref: fileRef, type: 'file', multiple: true, style: { display: 'none' }, onChange: e => onFiles(e.target.files) }),
          h('input', { ref: dirRef, type: 'file', webkitdirectory: '', directory: '', multiple: true, style: { display: 'none' }, onChange: e => onFiles(e.target.files) }),
          span({ style: { fontSize: 10, color: dragOver ? 'var(--amber)' : 'var(--text3)' } }, dragOver ? 'Drop to import' : 'Drag files or a whole folder here (or use the buttons). CFV & RGR HTML, or EcoSure JSON. Re-import overwrites same store+date.'),
          msg && span({ style: { fontSize: 11, fontWeight: 600, marginLeft: 'auto', color: msg.t === 'ok' ? '#10b981' : msg.t === 'warn' ? '#f59e0b' : '#ef4444' } }, msg.x)),

        // Skipped files — so you can see exactly which didn't import and why.
        skipList.length > 0 && div({ style: { padding: '8px 12px', background: 'rgba(239,68,68,.05)', border: '.5px solid rgba(239,68,68,.2)', borderRadius: 8, fontSize: 10, color: 'var(--text2)' } },
          div({ style: { fontWeight: 700, color: '#f59e0b', marginBottom: 4 } }, `Skipped ${skipList.length} file${skipList.length > 1 ? 's' : ''} (send me one and I'll add its format):`),
          div({ style: { display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 120, overflowY: 'auto', fontFamily: 'var(--mono)', fontSize: 9 } },
            skipList.map((s, i) => div({ key: i, style: { color: 'var(--text3)' } }, '• ' + s)))),

        loading ? div({ style: { textAlign: 'center', padding: '40px', color: 'var(--text3)', fontSize: 12 } }, 'Loading visits…')
          : visits.length === 0 ? div({ style: { textAlign: 'center', padding: '48px 20px', color: 'var(--text3)', fontSize: 12, border: '1px dashed var(--bdr)', borderRadius: 8 } },
            div({ style: { fontSize: 26, marginBottom: 10 } }, '📋'),
            div({ style: { fontWeight: 700, marginBottom: 6 } }, 'No graded visits yet'),
            'Upload your visit report HTML exports (CFV or RGR), or EcoSure visit JSON, above to get started.')
            : [
              // Summary cards
              div({ key: 'cards', style: { display: 'flex', gap: 10, flexWrap: 'wrap' } },
                card('Visits', String(stats.n)),
                card('Pass Rate', stats.passRate != null ? Math.round(stats.passRate) + '%' : '—', scoreColor(stats.passRate)),
                card('Avg Score', stats.avg != null ? fmtPct(stats.avg) : '—', scoreColor(stats.avg))),

              // Visit-pattern top stats (Note 2)
              h(VisitPatternBar, { key: 'patterns', patterns }),

              // Visits table
              div({ key: 'tbl', style: { background: 'var(--surf2)', border: '.5px solid var(--bdr)', borderRadius: 8, overflow: 'auto' } },
                h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
                  h('thead', null, h('tr', null,
                    h('th', { style: { ...thS, textAlign: 'left' } }, 'Type'),
                    h('th', { style: { ...thS, textAlign: 'left' } }, 'Store'),
                    h('th', { style: { ...thS, textAlign: 'left' } }, 'Date'),
                    h('th', { style: { ...thS, textAlign: 'left' } }, 'Detail'),
                    h('th', { style: thS }, 'Score'),
                    h('th', { style: thS }, 'Result'),
                    h('th', { style: { ...thS, width: 20 } }, ''))),
                  h('tbody', null, ...filtered.map((v, i) => {
                    const isRGR = (v.reportType || 'CFV') === 'RGR';
                    const isOpen = expanded === v.id;
                    const compTip = moduleEntries(v).map(([k, m]) => `${k}: ${fmtPct(m.pct)}`).join('  ·  ');
                    const belowN = moduleEntries(v).filter(([, m]) => m.pct < 80).length;
                    const detail = isRGR
                      ? span({ title: compTip },
                          v.status ? span({ style: { fontWeight: 600, color: 'var(--text2)' } }, v.status) : null,
                          span({ style: { marginLeft: v.status ? 6 : 0, color: belowN ? '#f59e0b' : 'var(--text3)' } }, belowN + ' comp <80'))
                      : span({ style: { color: 'var(--text2)' } }, v.channel || '—');
                    return h(React.Fragment, { key: v.id || i },
                      h('tr', { onClick: () => toggleContext(v), title: 'Show operational context at time of visit', style: { cursor: 'pointer', background: isOpen ? 'rgba(245,188,0,.06)' : 'transparent' } },
                        h('td', { style: { ...tdS, textAlign: 'left' } },
                          span({ style: { fontSize: 8.5, fontWeight: 700, padding: '1px 6px', borderRadius: 99, background: (isRGR ? '#a78bfa' : '#60a5fa') + '22', color: isRGR ? '#a78bfa' : '#60a5fa' } }, v.reportType || 'CFV'),
                          v.peakDetail && span({ title: `PEAK detail: ${v.peakDetail.questionCount} questions, ${v.peakDetail.commentedCount} commented`, style: { marginLeft: 4, fontSize: 9 } }, '🔎')),
                        h('td', { style: { ...tdS, textAlign: 'left', fontWeight: 600 } },
                          storeName(v.store),
                          span({ style: { color: 'var(--text3)', fontWeight: 400, fontSize: 9, marginLeft: 5 } }, '#' + locNum(v.store))),
                        h('td', { style: { ...tdS, textAlign: 'left', color: 'var(--text2)' } },
                          niceDate(v.dateISO),
                          v.completionTime ? span({ style: { color: 'var(--text3)', fontWeight: 400 } }, ' · ' + v.completionTime) : null),
                        h('td', { style: { ...tdS, textAlign: 'left', fontSize: 10 } }, detail),
                        h('td', { style: { ...tdS, fontFamily: 'var(--mono)', fontWeight: 800, color: scoreColor(v.score) } }, v.score != null ? fmtPct(v.score) : '—'),
                        h('td', { style: tdS }, v.pass == null ? '—' : span({ style: { fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: (v.pass ? '#10b981' : '#ef4444') + '22', color: v.pass ? '#10b981' : '#ef4444' } }, v.pass ? '✓ Pass' : '✗ Fail')),
                        h('td', { style: { ...tdS, color: 'var(--text3)', transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform .15s' } }, '›')),
                      isOpen && h('tr', null, h('td', { colSpan: 7, style: { padding: 0 } },
                        h(PeakDetailBlock, { key: 'peak', v }),
                        renderContext(v))));
                  })))),
            ]),
      // Footer
      div({ style: { padding: '6px 16px', marginTop: 8, borderTop: '.5px solid var(--bdr)', fontSize: 8, color: 'var(--text3)' } },
        'Channel = order method (Drive Thru / Curbside / Delivery / In-Store) = the primary scored module. Foundation for the Graded-Visit Predictor.')
  );
}
