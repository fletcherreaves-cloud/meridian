// @ts-nocheck
// ── At A Glance — the district home screen ────────────────────────────────────
// Extracted out of analytics.js (issue #124): analytics.js held ~692 KB in the entry
// chunk, and AtAGlance (plus its 3 exclusive tiles) was the single biggest contributor
// — identified in Notes 61 as "the next real reduction," deferred to the redesign, and
// now overdue: 5 consecutive PRs each took a reasonable slice of the 850KB gzip budget
// and headroom fell from ~8KB to ~5.9KB without any one of them being a bad call.
//
// This is the app's DEFAULT LANDING VIEW (view==='command' in App.js), not a modal —
// unlike every other lazyPanel() consumer, which is opened by a deliberate user click and
// can show a full-screen "Loading…" overlay without it reading as a regression. App.js
// gives this component its OWN lazy wrapper with a fallback that matches the dashboard's
// background (no dark scrim over the nav/topbar) instead of reusing the generic
// _panelFallback, plus a startup prefetch so the chunk has almost always already arrived
// by the time ds/stores are ready (T1 alone can take several seconds) — see App.js.
import * as React from 'react';
import { STORE_NAMES, sName, sNameC, DEFAULT_TARGETS, STORE_COORDS, INV_ORG_COORDS, unpadLoc, locsForWindow } from '../constants.js';
import { todaySoFar, lyDayFor, MIN_THROUGH_HOUR } from '../engine/movers-today.js';
import { dKey, addD, mwStart, spanTagInfo, businessDate, lastClosedBusinessDay } from '../utils/date.js';
import { forecastDay, modelHealthScore, getStoreOrg, computeMAPEDrift, computeStoreSigma, locRows, fetchRecentActual, InfoIcon } from '../engine/forecast.js';
import { computeEventFactors } from '../utils/events.js';
import { formatAsOf } from '../engine/home-cache.js';
import { f$, fP, fmtCompact$, fmtMoney } from '../utils/fmt.js';
import { districtOpportunity, mtdRange } from '../engine/opportunity-district.js';
import { reconcile as _recon } from '../lib/accuracy.js';
import { supabase, loadDailyActivityRange, loadSagePromptRuns, loadEomCountStatus, loadQsrRawItemDetail, loadQsrVarianceStat, saveUserSetting, loadUserSetting, loadGradedVisits, loadQsrOnHand } from '../lib/supabase.js';
import { cycleCompliance, diffNewWrins, WEEKLY_DUE_DAYS } from '../engine/count-cycle.js';
import { computeCountProgress } from '../engine/eom-inventory.js';
import { fobDailyTrace } from '../engine/variance-trace.js';
import { ledgerScopeDiff } from '../engine/eom-ledger-baseline.js';
import { metricSeries, metricAvg, metricRate, metricDaily, metricSumCoverage } from '../engine/metric-source.js';
import { matchedVsLY } from '../engine/vs-ly.js';
import { opsSalesChannelRows } from '../engine/ops-sales-channel.js';
import { layerServiceRows } from '../engine/service-effective.js';
import { PageTitle } from '../components/PersonBadge.js';
import { PatchHeatmap } from './patch-heatmap.js';
import { BullseyeTile } from './bullseye-tile.js';
import { resolveLaborTarget } from '../engine/labor-basis.js';
import { scoreColor, rollupValue, SCORE_CSS, SCORE_FILL } from '../engine/scoring-rulebook.js';
import { worstStream, groupFreshness, streamByKey, severityColor, STREAMS, staleAgeText, staleSentence } from '../engine/stream-freshness.js';
import { evaluateCashIntegrityDistrict, formatCashWindow } from '../engine/cash-integrity.js';
import { reportRender as _traceRender, mark as _mark, count as _count } from '../utils/click-trace.js';
import { tolStatusesDistrict, tolMergedTarget, TOL_STATUS_COLOR } from '../engine/tolerance-status.js';
import { computeManualPullTriggers } from '../engine/manual-pull-triggers.js';
import { printHtml } from '../utils/print-html.js';
import { useAttentionFeed } from './attention-now.js';
import { topAlertsFor, MAX_CARDS_PER_USER } from '../engine/alert-quality.js';
import { acknowledge, pruneAcks, partitionAcked, ATTENTION_ACK_SETTING_KEY } from '../engine/swing-feed.js';
import { computeVisitReadiness } from '../engine/visit-readiness.js';
import { intradayPace, periodPace } from '../engine/tracking-to-plan.js';
import { COACHING_METRICS } from '../engine/coaching-loop.js';
import { callSageOnce } from '../lib/sage-client.js';
import { canSeePipelineDetail } from '../engine/permissions.js';
import { ModalShell, Z } from '../components/ModalShell.js';
// Daybreak rollout (owner ask, 2026-12-09, memory/plan-daybreak-rollout-2026-12-09.md) — AtAGlance
// is almost entirely its own dense "intel dashboard" idiom (icon+label tile headers, stat cards,
// SVG radar/sparkline) that predates and differs from the Time Off mockup's card-table language,
// and has no per-person/per-GM rows at all (everything here is per-store), so Avatar has nothing
// to attach to. StatusPill is the one real, non-forced match: two spots below were genuine
// tone-carrying badges (crit/warn/good) hand-rolled with their own hardcoded colors rather than
// this shared component. Eyebrow added in the 3rd pass for VisitReadinessTile's hero-number
// restyle (the one front-door tile whose content is a genuine single-dominant-stat "balance
// card" shape, per the mockup's own VACATION/"12.5 days left" card).
import { StatusPill, Eyebrow, CapsuleToggle } from '../components/PersonBadge.js';
import { isBlankFobRow } from '../engine/fob-snapshots.js';

// Dispatch #143 -- ExportDropdown lives in store-dash.js, a 145 KB module (+ the chart.js/auto
// runtime it pulls in) that AtAGlance -- App.js's default landing view, statically imported via
// its own dedicated lazy wrapper, not behind a click -- would otherwise drag into that same
// startup path. React.lazy defers the actual import() to first render of the Export control
// itself, matching the established pattern (record-day.js/dt-speedofservice.js, dispatch #130/#136).
const LazyExportDropdown = React.lazy(() =>
  import('./store-dash.js').then(m => ({ default: m.ExportDropdown }))
);

// Local HTML-escaper for the print report only -- same tiny local pattern every print/export
// builder in this codebase repeats (record-day.js, dt-speedofservice.js, security-panel.js, etc.)
// rather than a shared import, since it's a two-line function, not a module.
function escH(s) { return String(s==null?'':s).replace(/[&<>]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }
function reportTable(headers, rows) {
  if (!rows.length) return '<p style="color:#9ca3af;font-size:12px;padding:8px 0">No data.</p>';
  return `<table style="width:100%;border-collapse:collapse;font-size:11px">
    <thead><tr>${headers.map(hh=>`<th style="padding:6px 10px;text-align:left;font-size:10px;color:#6b7280;font-weight:700;text-transform:uppercase;letter-spacing:.04em;border-bottom:2px solid #e5e7eb;background:#f8fafc">${escH(hh)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r,i)=>`<tr style="background:${i%2?'#fff':'#fafafa'}">${r.map(c=>`<td style="padding:5px 10px;border-bottom:1px solid #f1f5f9;color:#111">${c}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>`;
}
function reportSection(title, bodyHtml) {
  return `<div style="padding:20px 32px;border-top:1px solid #e5e7eb">
    <div style="font-size:11px;font-weight:700;letter-spacing:.06em;color:#6b7280;text-transform:uppercase;margin-bottom:12px">${escH(title)}</div>
    ${bodyHtml}
  </div>`;
}

// ── Store Leaderboard export/print (dispatch #143) ──────────────────────────────────────────────
// Design call (see PR body): At A Glance is 12 configurable, densely-packed sections -- trying to
// replicate every one of them in a printable document would produce an illegibly dense page (the
// dispatch's own warning). The dispatch names exactly what a print/export of this dashboard is
// FOR: "KPI tiles' current values, the store-ranking table in full (not just what's scrolled into
// view), and the movers strip." So the report below is a curated one-page SUMMARY -- the numbers
// an operator would screenshot or hand to someone, not a reproduction of the whole scrollable
// dashboard -- built from data already computed in AtAGlance's own render (never re-derived, so it
// can't drift from what's on screen): the district state comment + data freshness, a KPI snapshot
// row (digital sales mix, model health, sales reconciliation), the FULL movers-strip lists (not
// just the 2-3 shown inline), and the COMPLETE store leaderboard for whichever metric tab is
// currently selected (lbData.data -- the on-screen view only renders top3/bottom3 of this same
// array, so "in full" here means the export/print isn't capped at 3+3 either).
function leaderboardExportSpec(lbData, scopeStr, rangeStr) {
  const today = new Date().toISOString().slice(0,10);
  const {data, fmt, label} = lbData;
  const rows = data.map((s,i) => ({
    Rank: i+1, Store: s.name, Org: s.org, [label]: fmt(s.value),
  }));
  return {
    rows, columns: ['Rank','Store','Org',label].map(k=>({key:k,label:k})),
    title: `At A Glance — Store Leaderboard — ${label} — ${scopeStr} — ${rangeStr}`,
    filename: `at-a-glance-leaderboard-${label.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-${today}`,
  };
}

// "X of N stores behind LY" -- N is only the COMPARABLE stores (a real >=$1k LY baseline and a sane
// swing), so on its own it reads as a short roster ("13 of 25" of 27 active). Duet card 5, 2026-12-15:
// state the active count and NAME every store left out of the comparison and why, so the gap is never
// an unexplained 25-vs-27.
export function moversBehindLabel(m) {
  if (!m) return '';
  const ex = m.excluded || [];
  const base = (m.mode === 'today' ? 'Yesterday: ' : '') + m.behind + ' of ' + m.total + ' comparable stores behind LY';
  if (!ex.length) return base;
  return base + ' (' + (m.activeCount != null ? m.activeCount : m.total + ex.length) + ' active; left out: '
    + ex.map(x => (STORE_NAMES[x.loc] || x.loc) + ' — ' + x.reason).join(', ') + ')';
}
function buildAtAGlancePrintHtml({ scopeStr, rangeStr, ruleComment, dataAge, latestLab, digitalSec, hlth, salesRecon, moversStrip, lbData }) {
  const now = new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'});

  const heroCard = (lbl, val, sub, color) => `<div style="background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:12px 14px">
    <div style="font-size:10px;font-weight:700;letter-spacing:.06em;color:#6b7280;text-transform:uppercase;margin-bottom:5px">${escH(lbl)}</div>
    <div style="font-size:18px;font-weight:800;color:${color||'#0f172a'};margin-bottom:2px">${escH(val==null?'—':val)}</div>
    ${sub?`<div style="font-size:10px;color:#6b7280">${escH(sub)}</div>`:''}
  </div>`;
  const kpiSection = `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px">
      ${heroCard('Data Freshness', latestLab?latestLab.toLocaleDateString('en-US',{month:'short',day:'numeric'}):'Not loaded', dataAge===0?'today':dataAge+'d ago', dataAge>7?'#ef4444':dataAge>2?'#f59e0b':'#10b981')}
      ${heroCard('Model Health', hlth.green+' green / '+hlth.yellow+' yellow / '+hlth.red+' red', hlth.red>0?'stores need attention':'trusted', hlth.red>0?'#ef4444':'#10b981')}
      ${digitalSec ? heroCard('Digital Sales Mix', (digitalSec.digitalPct*100).toFixed(2)+'%', digitalSec.digStoreCount+' of '+digitalSec.storeCount+' stores') : heroCard('Digital Sales Mix','—','no data')}
      ${salesRecon.count>=2 ? heroCard('Sales Reconciliation', salesRecon.r.ok?'✓ Reconciled':'⚠ Differs '+((salesRecon.r.relative||0)*100).toFixed(2)+'%', 'DAR vs Sales Ledger', salesRecon.r.ok?'#10b981':'#f59e0b') : heroCard('Sales Reconciliation','—','insufficient sources')}
    </div>`;

  let moversHtml = '<p style="color:#9ca3af;font-size:12px;padding:8px 0">No movers data for today.</p>';
  if (moversStrip && (moversStrip.up.length || moversStrip.down.length || moversStrip.slowDT.length)) {
    const moverRows = (label, list, fmtV) => list.length ? `<div style="margin-bottom:8px"><div style="font-size:10px;font-weight:700;color:#6b7280;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px">${escH(label)}</div>` +
      list.map(r=>`<div style="font-size:12px;padding:3px 0">${escH(STORE_NAMES[r.loc]||r.loc)} <b>${fmtV(r)}</b></div>`).join('') + `</div>` : '';
    moversHtml = (moversStrip.up.length||moversStrip.down.length ? `<div style="font-size:10px;color:#6b7280;margin-bottom:8px">Sales vs LY · as of ${moversStrip.date.toLocaleDateString('en-US',{month:'short',day:'numeric'})}${moversStrip.refreshedAt?' · updated '+moversStrip.refreshedAt.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}):''} · ${escH(moversBehindLabel(moversStrip))}</div>`:'') +
      moverRows('▲ Up vs LY', moversStrip.up, r=>(r.salesVsLYPct>=0?'+':'')+r.salesVsLYPct.toFixed(2)+'%') +
      moverRows('▼ Down vs LY', moversStrip.down, r=>r.salesVsLYPct.toFixed(2)+'%') +
      moverRows('🚗 Slowest DT · '+moversStrip.date.toLocaleDateString('en-US',{month:'short',day:'numeric'})+' only', moversStrip.slowDT, r=>Math.round(r.dt)+'s');
  }

  const {data, fmt, label, avg} = lbData;
  const lbRows = data.map((s,i)=>[i+1, escH(s.name), s.org, `<b>${escH(fmt(s.value))}</b>`]);

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>At A Glance — District Report</title>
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
        <div style="font-size:11px;letter-spacing:.08em;color:#94a3b8;text-transform:uppercase;margin-bottom:6px">District Report</div>
        <div style="font-size:26px;font-weight:900;letter-spacing:-.5px">📊 At A Glance</div>
        <div style="margin-top:8px;font-size:12px;color:#94a3b8">${escH(scopeStr)} · ${escH(rangeStr)}</div>
      </div>
      <div style="text-align:right">
        <div style="font-size:11px;color:#94a3b8">Generated</div>
        <div style="font-size:16px;font-weight:700;color:#f59e0b">${now}</div>
      </div>
    </div>
  </div>

  ${reportSection('District State', `<div style="font-size:13px;color:${ruleComment.color==='#10b981'?'#059669':ruleComment.color==='var(--crit)'?'#dc2626':ruleComment.color};line-height:1.6">${escH(ruleComment.text)}</div>`)}
  ${reportSection('KPI Snapshot', kpiSection)}
  ${reportSection("Today's Movers", moversHtml)}
  ${reportSection(`Store Leaderboard — ${escH(label)} (${data.length} stores, district avg ${escH(avg!=null?fmt(avg):'—')})`, reportTable(['Rank','Store','Org',label], lbRows))}

  <div style="padding:12px 32px;background:#0f172a;display:flex;justify-content:space-between;align-items:center">
    <span style="color:#f59e0b;font-weight:800;font-size:14px">Meridian</span>
    <span style="color:#475569;font-size:11px">QSR Forecasting & Analytics · Generated ${now} · CONFIDENTIAL</span>
  </div>
</div>
</body></html>`;
  return html;
}

const h=React.createElement;
const div=(p,...c)=>h('div',p,...c);
const span=(p,...c)=>h('span',p,...c);
const btn=(p,...c)=>h('button',p,...c);
const tr=(p,...c)=>h('tr',p,...c);

// ── Drag-and-drop layout editor — prerequisite refactor (owner ask, 2026-12-14: "any panel can
// be arranged in any order... drag and drop... mechanics used in the equipment layout") ──────
// Before this, the main tile grid below was a long FIXED document-order sequence of
// `secs.find(s=>s.id==='x'&&s.on)&&EXPR` arguments to one div() call. moveSec() (the ↑/↓ buttons
// in Configure KPI Sections) already reordered and persisted the `secs` array, but nothing ever
// read that order back out when building the grid -- so reordering only ever changed the order
// of ROWS INSIDE THE CONFIG PANEL ITSELF, never the live layout (confirmed by reading this file
// before starting, per the dispatch's own "measure it" instruction: grepped every
// `secs.find(s=>s.id===` call site and found none of them gated on array position/index, only
// on the `on` boolean). GRID_ORDER_IDS/reorderGridChildren below are the fix.
//
// GRID_ORDER_IDS is the real, FIXED document order of the main auto-fill tile grid's children,
// below -- it must name exactly the ids that are actual positional children of that one div()
// call, in that call's own argument order, or reorderGridChildren can't tell which computed node
// is which. It deliberately does NOT include 'week-district-projection' or the four "page
// furniture" strips (scanner-pulse / todays-movers / action-checklist / loaded-data-strip) --
// all five are genuinely separate render roots outside the grid entirely (own full-width
// layout, not a grid cell), and this pass's product call is that they stay toggle-only and
// fixed-position rather than drag-reorderable. See PAGE_FURNITURE_SEC_IDS below and this file's
// final report for the "why," not just the "what."
const GRID_ORDER_IDS=['attention','visit-readiness-today','tracking-to-plan','coaching-loop',
  'eom-sb','opportunity','eom-recount','count-fob-pulse','sage','tolerance','manual-pulls',
  'intelligence','patch-heatmap','bullseye','projections','lock-deadlines','sales','labor',
  'service','controls','fob','digital','radar','leaderboard'];

// Ids whose grid cell already spans the full row (gridColumn:'1 / -1' baked into the tile's own
// render, same as before this refactor) -- used only so the edit-mode drag wrapper can mirror
// that span on its own outer wrapper div, never to restrict where a full-width tile can be
// dropped. Product call (flagged, not blocking): a full-width tile can be dragged to/from any
// position among the small tiles -- the auto-fill grid gives each item its own row sizing
// regardless of neighbors, so there's no layout reason to forbid mixing them.
const FULL_WIDTH_SEC_IDS=new Set(['patch-heatmap','bullseye']);
// Third-check fix (2026-12-15): which grid tiles may render as soon as App.js's T1 flush + the labor/settings
// merges have committed (`coreReady`), which also need T3's ops_rows/ctrl_rows/fob_rows (`controlsReady`), and
// which also need the T2 "home" streams (`homeReady`). Everything not listed waits for homeReady; the
// always-live ids fetch their own data and never read ds.
// Sales / Labor / Digital read only qsrActSummaryRows + laborRows + salesLedgerRows/glimpse (T1 + the merges), so
// they do NOT wait for T3 -- the first cut gated them on T3 too, which pushed the first Sales number from "T1" to
// "T3" (T3 pages ops_rows/ctrl_rows, ~20k rows). Controls is the one core tile that reads ctrl_rows, and ctrl_rows
// is the ONLY live source of its OT hours since the 2026-11-17 pause, so it alone waits for T3.
export const AAG_CORE_TILE_IDS=new Set(['sales','labor','digital']);
export const AAG_CONTROLS_TILE_IDS=new Set(['controls']);
export const AAG_ALWAYS_LIVE_TILE_IDS=new Set(['sage']);
// Cached-first Home (2026-12-17): the tiles whose ENTIRE input is in the OPFS snapshot performFullIDBRestore seeds
// (qsrActSummaryRows / laborRows / salesLedgerRows / glimpseRows / ctrlRows / opsRows).  Everything else reads T2
// streams that are NOT in the snapshot (targets, FOB, graded visits, forecast...), so a cached paint of it would be a
// half-built verdict -- those keep their outline.  A tile whose own slice is empty shows the outline too.
export const AAG_CACHE_TILE_IDS=new Set(['sales','labor','digital','controls']);
export function aagCachedTileOk(id, ds){
  if(!ds||!AAG_CACHE_TILE_IDS.has(id)) return false;
  const n=k=>(ds[k]&&ds[k].length)||0;
  if(id==='controls') return n('ctrlRows')>0||n('glimpseRows')>0||n('opsRows')>0;
  return n('qsrActSummaryRows')>0||n('laborRows')>0||n('salesLedgerRows')>0;
}

// Re-sequence the grid's already-computed children to match `secsArr`'s current order, by id.
// `nodes` is passed in UNCHANGED, computed in the exact original fixed order -- zero change to
// any tile's own content/props/conditionals/altitude-gating/_mark wrapping. This function's only
// job is the re-sequencing, so a revert of either half (this function, or the two call-site
// edits around the grid) is independently detectable -- see
// at-a-glance-drag-reorder-2026-12-14.test.js's "would this fail if reverted" render test.
// Falls back gracefully: an id `secsArr` doesn't carry yet is skipped (never a crash); an id in
// `ids` that `secsArr` hasn't caught up to yet (shouldn't happen in practice -- the component's
// own hydration merges in every DEF_SECS id) is appended at the end rather than silently dropped.
const reorderGridChildren=(secsArr,ids,nodes)=>{
  const byId={};
  ids.forEach((id,i)=>{byId[id]=nodes[i];});
  const ensureKey=(id,n)=>(n&&typeof n==='object'&&n.key==null)?React.cloneElement(n,{key:id}):n;
  const used=new Set();
  const out=[];
  (secsArr||[]).forEach(s=>{
    if(!(s.id in byId))return;
    used.add(s.id);
    out.push(ensureKey(s.id,byId[s.id]));
  });
  ids.forEach((id,i)=>{
    if(used.has(id))return;
    out.push(ensureKey(id,nodes[i]));
  });
  return out;
};

// #340 — Sales vs LY / Guest Count vs LY (and the avg-check-vs-LY figure that shares the
// same suspect inputs) are a FALSE ALARM, not a real decline: DAR (qsr_daily_activity_rollup)
// measures the district flat (Aug 3-11 ~$289K/day vs Aug 12-15 ~$286K/day, matching the
// 6-week trend's own +0.5%-ish reading), while this comp shows -36.16%/-34.14% and paints a
// red "Attention" flag that reads as a real collapse. Leading (unconfirmed, not chased here
// per explicit instruction) suspect: $934,676 / $1,211,724 = 77.1%, suspiciously close to
// 21/27 = 77.8% -- salesSec's totSales (this file, ~line 860) sums per store via
// allLocs.includes(loc), so a DAR loc that matches no allLocs entry silently vanishes from
// every downstream comp built off the same labInRange filter, current AND matched-LY alike.
// Single flag, trivially reversible: flip to true once #340's root cause is actually fixed.
const SHOW_VSLY_COMP_340 = false;
const td=(p,...c)=>h('td',p,...c);
const label=(p,...c)=>h('label',p,...c);
const th=(p,...c)=>h('th',p,...c);
const thead=(p,...c)=>h('thead',p,...c);
const tbody=(p,...c)=>h('tbody',p,...c);
const lbl=(p,...c)=>h('label',p,...c);

// Operational Quick Links footer (owner request 2026-11-08, task #133) — external systems
// operators jump to daily that have no in-app equivalent. Owner offered sidebar or AAG footer
// as location options, delegated the pick: AAG footer (the sidebar is mid "lean and mean"
// cleanup and doesn't need 3 more permanent rows; At A Glance is the page everyone actually
// lands on, so a footer fits the "jump-off point" mental model without adding nav weight).
// Notes 74 (owner, 2026-11-11) expanded this footer with QSRSoft deep links. Per-store
// scoping syntax verified live 2026-11-14 (owner's own authorization: "login as well and
// verify syntax to make the links even more specific to open directly to active store where
// appropriate") — see memory/notes-74-queue.md's dated update block for the full measurement.
// Confirmed via real Playwright login (v3.myqsrsoft.com main app, NOT the WAF-blocked
// /equipment/tickets sub-app): every QSR report/form page except Home and QSRSoft Home itself
// accepts `?location=<unpadded loc>` (the SAME short code INV_ORG_COORDS already keys on, e.g.
// '5183' not '0005183') and genuinely scopes the page to that store (confirmed by forcing a
// DIFFERENT store's code and seeing the page's own store-selector badge/body text update to
// match, not just echo back whatever was already selected). `locParam:true` marks the entries
// this was confirmed for. Operations Report/3 Peaks weren't cleanly confirmed the same way
// (Operations Report's own render never settled on a visible per-store label within a
// reasonable wait — ambiguous, not a measured failure) and are left unscoped rather than guessed.
const QUICK_LINKS = [
  { label: 'atMcd', title: "McDonald's Intranet", url: 'https://www.atmcd.com/' },
  { label: 'MBSync', title: 'Martin Brower truck ordering', url: 'https://martinbrower.my.site.com/Sync/s/aggregatehomepage' },
  { label: 'PACE Portal', title: 'PACE Portal', url: 'https://pace.mcd.com/login' },
  { label: 'QSRSoft Home', title: 'QSRSoft Home', url: 'https://v3.myqsrsoft.com/home-dashboard', group: 'qsr' },
  { label: 'Register Audit', title: 'QSRSoft Register Audit', url: 'https://v3.myqsrsoft.com/reports/mcd/controlsCash/registerAudit', group: 'qsr', locParam: true },
  { label: 'Tickets', title: 'QSRSoft Equipment Tickets', url: 'https://v3.myqsrsoft.com/equipment/tickets', group: 'qsr' },
  { label: 'Travel Path (Playplace)', title: 'QSRSoft Travel Path — With Playplace', url: 'https://v3.myqsrsoft.com/forms/take?formId=fd2c551a-5859-449a-80c1-5bb980ce7704', group: 'qsr', locParam: true },
  { label: 'Travel Path (No Playplace)', title: 'QSRSoft Travel Path — No Playplace', url: 'https://v3.myqsrsoft.com/forms/take?formId=3ee1cc75-9f29-42d2-b49f-6ca3216addb4', group: 'qsr', locParam: true },
  { label: 'Pre-Shift – Breakfast', title: 'QSRSoft Pre-Shift Checklist — Breakfast', url: 'https://v3.myqsrsoft.com/forms/take?formId=af2c43a5-2416-4f51-ba78-8377bea88745', group: 'qsr', locParam: true },
  { label: 'Pre-Shift – Lunch', title: 'QSRSoft Pre-Shift Checklist — Lunch', url: 'https://v3.myqsrsoft.com/forms/take?formId=9f09c80c-436f-4c26-93d6-85198bd1da0e', group: 'qsr', locParam: true },
  { label: 'Pre-Shift – Dinner', title: 'QSRSoft Pre-Shift Checklist — Dinner', url: 'https://v3.myqsrsoft.com/forms/take?formId=55e8846f-bbcd-4129-a05a-85c964bec805', group: 'qsr', locParam: true },
  { label: 'Operations Report', title: 'QSRSoft Operations Report', url: 'https://v3.myqsrsoft.com/reports/mcd/shift/operationsReport', group: 'qsr' },
  { label: '3 Peaks', title: 'QSRSoft 3 Peaks Report', url: 'https://v3.myqsrsoft.com/reports/mcd/shift/3PeaksReport', group: 'qsr', locParam: true },
  { label: 'Food Over Base', title: 'QSRSoft Food Over Base', url: 'https://v3.myqsrsoft.com/cimt/inventory/food-over-base', group: 'foodcost', locParam: true },
  { label: 'On Hand Inventory', title: 'QSRSoft On Hand Inventory', url: 'https://v3.myqsrsoft.com/cimt/inventory/on-hand-inventory', group: 'foodcost', locParam: true },
  { label: 'Variance/Yields', title: 'QSRSoft Variance Stat/Yields', url: 'https://v3.myqsrsoft.com/cimt/inventory/stat-variance', group: 'foodcost', locParam: true },
];

// Appends the confirmed `?location=<unpadded loc>` param when the link supports it AND exactly
// one store is in view (stores.length===1) -- a district/patch view has no single store to
// scope to, so those cases fall back to the plain unscoped URL, same as before this change.
function quickLinkHref(link, stores) {
  if (!link.locParam || !stores || stores.length !== 1) return link.url;
  // `stores` here is an array of store objects ({loc, ...}), per App.js's own AtAGlance call
  // site (stores.filter(s=>INV_ORG_COORDS[s.loc]...)) -- NOT an array of bare loc strings.
  const code = unpadLoc(stores[0].loc);
  if (!code || code === 'NaN') return link.url;
  return link.url + (link.url.includes('?') ? '&' : '?') + 'location=' + code;
}

// ── Daybreak full redesign (2026-12-09, 5th pass) ───────────────────────────────────────────
// Card radius. The mockup's cards are 18px; this app's shared tokens are --r:8px/--rl:12px
// (meridian.css `:root`, mode-independent, used by ~90 other panels this dispatch does not
// touch). The 3rd pass flagged this exact tension and hardcoded 18 locally on ONE tile
// (VisitReadinessTile) as a deliberate, named inconsistency pending a real decision. This pass
// makes that decision: a NEW shared token, `--rc` (18px, meridian.css `:root`, next to --r/--rl,
// mode-independent like them) for the "dashboard card" idiom specifically -- every top-level
// card on this page (the 11 front-door/always-on stat-card tiles, the 9 intel-dashboard section
// cards) now reads this ONE token, so VisitReadinessTile's local 18 is no longer an outlier and
// a future owner call to retune the radius changes one line, not N hardcodes. `--r`/`--rl`
// themselves are untouched -- this does not change any of the ~90 other panels using them.
const RC = 'var(--rc, 18px)';

// Shared header for every top-level AAG card -- one render path for both the 9 intel-dashboard
// section headers (tileHead(), defined inside AtAGlance below, which adds the collapse/nav-arrow
// chip) and the 11 front-door/always-on stat-card tiles (passed a subtitle instead, no collapse).
// Previously each of those 11 tiles hand-rolled its own near-identical bare-emoji + title/
// subtitle div -- found by reading all 11 before touching any of them, not assumed -- while the
// 9 section headers already had the icon-chip + left-accent treatment from the 2nd pass. This is
// that same real icon-chip-in-a-tinted-square + colored-left-accent-bar idiom, generalized so a
// second family of callers doesn't hand-roll a 12th copy (CLAUDE.md's "check whether a helper
// exists before writing one" applied to this dispatch's OWN new code, not just pre-existing
// duplication). `subtitle` (string or array of nodes, e.g. a freshnessDot() + text pair) renders
// the two-line "bold title / muted meta" shape the front-door tiles need; omitted, it renders the
// single-line shape the section headers use. `extra` is trailing nodes (a StatusPill, a toggle,
// the collapse button) -- passed through unchanged, same contract tileHead() already had.
function cardHead({ icon, title, subtitle, onClick, extra, hoverTitle }) {
  return div({
    style: { display: 'flex', alignItems: 'center', gap: 8, padding: subtitle != null ? '10px 14px' : '9px 12px',
      background: 'var(--surf2)', borderBottom: '.5px solid var(--bdr)',
      borderLeft: '3px solid var(--amber)', cursor: onClick ? 'pointer' : 'default' },
    onClick, title: hoverTitle },
    div({ style: { width: 24, height: 24, borderRadius: 7, background: 'var(--adim)', flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13 } }, icon),
    subtitle != null
      ? div({ style: { flex: 1, minWidth: 0 } },
          div({ style: { fontSize: 12, fontWeight: 800, color: 'var(--text)', letterSpacing: '-.1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, title),
          div({ style: { fontSize: 9, color: 'var(--text3)', marginTop: 1, lineHeight: 1.3, display: 'flex', alignItems: 'center', gap: 4 } }, ...(Array.isArray(subtitle) ? subtitle : [subtitle])))
      : span({ style: { fontSize: '12px', fontWeight: 800, color: 'var(--text)', letterSpacing: '-.1px', flex: 1 } }, title),
    ...(Array.isArray(extra) ? extra : (extra != null ? [extra] : []))
  );
}

// Daybreak 3rd pass (2026-12-09): checked against the mockup's hero-number "balance card" shape
// and left alone -- this tile's content is a LIST (recent prompt runs), not a single dominant
// stat. There is no one number here to scale up without inventing one that isn't there.
// Daybreak 4th pass (2026-12-09): the per-run success/failure dot WAS a hand-rolled badge --
// `r.ok ? '#10b981' : '#ef4444'`, a hardcoded-hex color dot duplicating exactly the tone concept
// StatusPill already carries as a token (var(--good)/var(--crit)). Converted to a real
// `StatusPill` with the mockup's own check/x icon pairing -- a genuine fit, not a forced one: the
// row already has a title + timestamp, and a labeled OK/Failed pill reads better inline than an
// unlabeled dot (the failure text below the row still carries the error detail; the pill just
// replaces the dot as the at-a-glance state cue). Row separator left untouched -- already
// `borderBottom:'.5px solid var(--bdr)'`, the same thin-row idiom the 3rd pass already confirmed
// matches the mockup.
function SageRunsTile() {
  const [runs, setRuns] = React.useState(null);
  React.useEffect(() => { let live = true; loadSagePromptRuns(6).then(r => { if (live) setRuns(r || []); }).catch(() => { if (live) setRuns([]); }); return () => { live = false; }; }, []);
  const rel = ts => { if (!ts) return ''; const s = Math.floor((Date.now() - new Date(ts).getTime()) / 1000); if (s < 3600) return Math.max(1, Math.floor(s / 60)) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago'; return Math.floor(s / 86400) + 'd ago'; };
  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '🧭', title: 'SAGE Scheduled Runs', subtitle: 'Auto-run prompt results · manage in SAGE → 📚 Prompts' });
  if (runs === null) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  if (!runs.length) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'No scheduled runs yet. In SAGE, save a prompt (📚 Prompts) and set a schedule to have it run automatically — results land here.'));
  return card(head, h('div', null, ...runs.map(r => h('div', { key: r.id, style: { padding: '8px 14px', borderBottom: '.5px solid var(--bdr)' } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
      h(StatusPill, { label: r.ok ? 'OK' : 'Failed', tone: r.ok ? 'good' : 'crit', icon: r.ok ? 'check' : 'x' }),
      h('div', { style: { fontSize: 11, fontWeight: 700, color: 'var(--text,#e8eaed)', flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, r.title || 'Prompt'),
      h('span', { style: { fontSize: 9, color: 'var(--text3,#6b7280)' } }, rel(r.ranAt))),
    h('div', { style: { fontSize: 10, color: 'var(--text3,#9aa0aa)', marginTop: 2, lineHeight: 1.4, maxHeight: 30, overflow: 'hidden' } },
      r.ok ? ((r.resultMd || '').replace(/[#*|`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140) || '—') : ('⚠ ' + (r.error || 'failed')))))));
}

// Dispatch #94 Phase 2 — district-wide out-of-tolerance rollup, built on the SAME tol-based
// comparison Phase 1 shipped for UnifiedTargetsPanel's KPI table (store-dash.js). The threshold
// math and the "current vs official target" value sourcing both live in ONE place,
// engine/tolerance-status.js (tolStatusesDistrict / tolStatus) — this tile imports them rather
// than recomputing either, so it can never disagree with the Unified Targets table a user just
// looked at (CLAUDE.md's "two panels disagree on one number" rule). Counts every
// store×rollup-metric combination that is currently yellow/red against its last-4-weeks
// trailing value, broken out by metric (which checks miss most often, district-wide) and by
// store (which stores need attention), following the SageRunsTile card pattern above it.
//
// Daybreak 3rd pass (2026-12-09): checked against the hero-number shape and left alone -- its
// headline is a SPLIT, red-count-and-yellow-count side by side (both real, neither is "the"
// number), plus a metric-rows list underneath. Picking one of the two counts to blow up to 52px
// would hide the other, a real regression (losing which of red/yellow actually dominates), not a
// tidy-up.
// Daybreak 4th pass (2026-12-09): re-checked per the owner's own "the 3rd pass may only have
// ruled out the hero-number restyle, not a smaller StatusPill swap" prompt -- confirmed both
// halves separately rather than assuming the 3rd pass's note covered everything in the tile.
// - The headline split (the big `rollup.totalRed`/`totalYellow` numbers right below) is still
//   correctly left alone: it's a colored STAT NUMBER + a plain muted unit label ("20" / "red"),
//   not a pill (no background, no padding) -- same stat-number idiom TrackingToPlanTile's `cell()`
//   uses elsewhere in this file. Wrapping it in StatusPill would mean shrinking the headline count
//   down into a small pill, i.e. re-doing the hero-number mistake one level down, not a tidy-up.
// - The metric-ROW badges (just below, `m.red + ' red'` / `m.yellow + ' yellow'`) WERE the real,
//   undone find: plain bold colored text with no pill shape at all, duplicating exactly the
//   tone concept StatusPill exists for -- a genuine hand-rolled badge, not a stat number. Now
//   `StatusPill` with `tone:'crit'`/`'warn'`. Row separator left untouched (already the thin
//   `borderBottom:'.5px solid var(--bdr)'` idiom the 3rd pass confirmed matches the mockup).
function ToleranceRollupTile({ ds, stores, settings }) {
  const allLocs = React.useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  const rollup = React.useMemo(() => {
    if (!ds || !allLocs.length) return null;
    // #1221: pass settings through so a Targets-panel/v2 override reaches the SAME merged
    // target UnifiedTargetsPanel and buildBrief's coaching findings already resolve -- this
    // tile is the one real consumer of tolMergedTarget's chain that had no settings prop at all.
    const byLoc = tolStatusesDistrict(ds, allLocs, { settings });
    const byMetric = {}; // metricId -> {label, cat, red, yellow}
    const byStore = {};  // loc -> {red, yellow}
    let totalChecked = 0, totalRed = 0, totalYellow = 0;
    for (const loc of allLocs) {
      const entries = byLoc[loc] || [];
      const st = byStore[loc] || (byStore[loc] = { red: 0, yellow: 0 });
      for (const e of entries) {
        totalChecked++;
        if (e.status === 'green') continue;
        const bucket = byMetric[e.metricId] || (byMetric[e.metricId] = { label: e.label, cat: e.cat, red: 0, yellow: 0 });
        if (e.status === 'red') { bucket.red++; st.red++; totalRed++; }
        else { bucket.yellow++; st.yellow++; totalYellow++; }
      }
    }
    const metricRows = Object.entries(byMetric)
      .map(([metricId, v]) => ({ metricId, ...v, n: v.red + v.yellow }))
      .sort((a, b) => (b.red - a.red) || (b.n - a.n));
    const storeRows = Object.entries(byStore)
      .map(([loc, v]) => ({ loc, ...v, n: v.red + v.yellow }))
      .filter(s => s.n > 0)
      .sort((a, b) => (b.red - a.red) || (b.n - a.n));
    return { totalChecked, totalRed, totalYellow, metricRows, storeRows, nStores: allLocs.length };
  }, [ds, allLocs, settings]);

  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '🎯', title: 'Tolerance Status', subtitle: 'vs official target · last 4 weeks · same check as Store Dash → Unified Targets' });
  if (!rollup) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  if (!rollup.totalRed && !rollup.totalYellow) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'Every store is within tolerance on all ' + rollup.totalChecked + ' checked metrics.'));

  const worstMetric = rollup.metricRows[0];
  const headline = worstMetric
    ? worstMetric.label + ' is the most common miss — ' + worstMetric.n + ' store' + (worstMetric.n === 1 ? '' : 's') + ' out of tolerance' + (worstMetric.red ? ' (' + worstMetric.red + ' red)' : '') + '.'
    : null;

  return card(head,
    div({ style: { padding: '10px 14px', borderBottom: '.5px solid var(--bdr)' } },
      div({ style: { display: 'flex', alignItems: 'baseline', gap: 10 } },
        h('span', { style: { fontSize: 20, fontWeight: 800, color: TOL_STATUS_COLOR.red } }, rollup.totalRed),
        h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, 'red'),
        h('span', { style: { fontSize: 20, fontWeight: 800, color: TOL_STATUS_COLOR.yellow } }, rollup.totalYellow),
        h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, 'yellow'),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 'auto' } }, rollup.storeRows.length + ' of ' + rollup.nStores + ' stores')),
      headline && div({ style: { fontSize: 10.5, color: 'var(--text2)', marginTop: 4, lineHeight: 1.4 } }, headline)),
    div(null,
      ...rollup.metricRows.slice(0, 6).map(m => div({ key: m.metricId, style: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 14px', borderBottom: '.5px solid var(--bdr)' } },
        h('div', { style: { flex: 1, fontSize: 10.5, color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, m.label),
        m.red > 0 && h(StatusPill, { label: m.red + ' red', tone: 'crit' }),
        m.yellow > 0 && h(StatusPill, { label: m.yellow + ' yellow', tone: 'warn' })))),
    rollup.storeRows.length > 0 && div({ style: { padding: '8px 14px', fontSize: 9, color: 'var(--text3)', borderTop: '.5px solid var(--bdr)' } },
      'Most out of tolerance: ' + rollup.storeRows.slice(0, 3).map(s => sName(s.loc) + ' (' + s.n + ')').join(' · '))
  );
}

// Owner request 2026-11-16 ("a tile on glance that explicitly makes it clear what reports
// need to be uploaded") — the same pattern as ToleranceRollupTile right above: a thin home-
// screen preview over an existing engine (manual-pull-triggers.js's computeManualPullTriggers),
// never a second computation. Part of the QSRSoft compliance triage (paused eBOS/Security
// Events/Forms pulls, memory/finding-qsrsoft-security-notice-2026-11-16.md) — this is where the
// owner actually sees "go pull X for store Y" instead of it staying buried in Data Manager.
//
// Daybreak 3rd pass (2026-12-09): same reasoning as ToleranceRollupTile above -- red/yellow
// count split + a flag list, no single dominant number to scale up. Left alone.
// Daybreak 4th pass (2026-12-09): re-checked specifically for a smaller, row-level StatusPill
// swap the 3rd pass's tile-level note might not have covered -- genuinely nothing found, unlike
// ToleranceRollupTile right above. The headline red/yellow split is the same stat-number idiom
// (colored number + plain muted unit label, no pill shape) and correctly stays as-is for the same
// reason. But unlike ToleranceRollupTile's metric rows, THIS tile's per-trigger rows carry no
// text badge to convert at all -- severity is a plain 6px color dot next to the title, with no
// "red"/"yellow" word anywhere in the row. Turning that dot into a StatusPill would mean
// inventing a label that isn't there today (the brief's own "do not force a pattern that doesn't
// genuinely fit" line), not converting an existing hand-rolled one -- left as a dot. Row
// separator already the same thin `borderBottom:'.5px solid var(--bdr)'` idiom as every other
// front-door tile; nothing to change there either.
function ManualPullTriggersTile({ ds, stores }) {
  const allLocs = React.useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  const triggers = React.useMemo(() => {
    if (!ds || !allLocs.length) return null;
    try { return computeManualPullTriggers(ds, { locs: allLocs }); } catch { return []; }
  }, [ds, allLocs]);

  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '📋', title: 'Manual Pull Needed', subtitle: 'eBOS/Security Events/Forms — flagged by store, not a blanket weekly pull' });
  if (!triggers) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  if (!triggers.length) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'No store currently flags for a manual pull.'));

  const nRed = triggers.filter(t => t.severity === 'red').length;
  const nYellow = triggers.length - nRed;
  // Fixed-height scroll body (2026-12-13, owner report: this tile + NeedsYouTodayTile were
  // visibly taller than every sibling front-door tile because each rendered an unbounded
  // "+N more" truncation instead of a capped, scrollable list). 260px matches the one other
  // scrollable-list precedent already in this file (MetricDrillModal's date table, line
  // ~1214) and keeps the card's total height in the same range as ToleranceRollupTile right
  // above it (the un-scrolled, slice(0,6) sibling this tile sits next to in the grid) --
  // every row is reachable by scrolling inside the tile now, not just the first 6.
  return card(head,
    div({ style: { padding: '10px 14px', borderBottom: '.5px solid var(--bdr)' } },
      div({ style: { display: 'flex', alignItems: 'baseline', gap: 10 } },
        nRed > 0 && h('span', { style: { fontSize: 20, fontWeight: 800, color: TOL_STATUS_COLOR.red } }, nRed),
        nRed > 0 && h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, 'red'),
        nYellow > 0 && h('span', { style: { fontSize: 20, fontWeight: 800, color: TOL_STATUS_COLOR.yellow } }, nYellow),
        nYellow > 0 && h('span', { style: { fontSize: 9, color: 'var(--text3)' } }, 'yellow'),
        h('span', { style: { fontSize: 9, color: 'var(--text3)', marginLeft: 'auto' } }, triggers.length + ' flag' + (triggers.length === 1 ? '' : 's')))),
    div({ style: { maxHeight: 260, overflowY: 'auto' } },
      ...triggers.map((t, i) => div({ key: t.loc + '-' + t.metricId + '-' + i, style: { padding: '7px 14px', borderBottom: '.5px solid var(--bdr)' } },
        div({ style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: t.severity === 'red' ? TOL_STATUS_COLOR.red : TOL_STATUS_COLOR.yellow, flexShrink: 0 } }),
          h('div', { style: { flex: 1, fontSize: 10.5, color: 'var(--text)', fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, sName(t.loc) + ' — ' + t.report)),
        h('div', { style: { fontSize: 9.5, color: 'var(--text3)', marginTop: 2, lineHeight: 1.4, paddingLeft: 14 } }, t.reason)))),
    div({ style: { padding: '8px 14px', fontSize: 9, color: 'var(--text3)', borderTop: '.5px solid var(--bdr)' } },
      'Scroll for all ' + triggers.length + ' — see Data Manager for the full list.')
  );
}

// Home-screen "front door" widget (Task #16 / redesign Phase 3). Deliberately a thin
// preview over the SAME engine + ack store the full Needs Attention panel already uses
// (useAttentionFeed, swing-feed.js's acknowledge/pruneAcks/ATTENTION_ACK_SETTING_KEY) —
// per the "two panels disagree on one number" rule, sharing the computation is what
// keeps this tile and the full panel from ever ranking a store differently. Dismissing
// an item here IS acknowledging it there (same Supabase row), so the two surfaces never
// show contradictory state either. No separate pin mechanism in this first slice —
// owner chose "let me see it built, then decide" on widget count/depth; the existing
// Sections config (☰, moveSec/toggleSec above) already lets this tile be reordered or
// turned off, which is the "configurable front door" the owner asked for.
// attention-feed.js's item.nav ("the panel/modal id to open on click", per that file's own
// header comment) was designed for exactly this and had never been read by ANY consumer --
// confirmed by grep: neither this tile nor the full Needs Attention panel (attention-now.js)
// ever referenced item.nav before this fix, so every click fell back to one hardcoded
// destination regardless of what actually produced the item. For an item that carries a
// `loc`, the real "context supporting the claim" is that STORE's own dashboard -- not a
// cross-store panel -- so this maps nav -> the StoreDash TAB id (store-analytics.js's own
// `tabs` list) that actually shows the number behind the claim, where a direct, verified
// mapping exists; everything else (including every brief-finding item, nav:'analytics' --
// cashOS/tRedAfter/overtime/etc. all route the same way) lands on 'overview', which already
// renders that store's own findings list + KPI vitals + context strip, a safe default that is
// always real context, never a guess at a tab that doesn't exist.
const NEEDS_TODAY_NAV_TAB = { fob: 'foodcost', 'forecast-audit': 'forecast' };

// Daybreak 3rd pass (2026-12-09): checked against the hero-number shape and left alone -- this
// IS the list tile, up to 5 ranked findings with their own per-item dollar figures; there is no
// single district-wide number this tile is "about" the way VisitReadinessTile is about one
// readiness score. Forcing a hero number here would mean inventing one (a count? the top item's
// dollar amount?) that isn't what the tile is already built to show.
// Daybreak 4th pass (2026-12-09): checked for a smaller StatusPill/DateChip fit within the
// list rows -- genuinely nothing to convert. `item.severity` only colors the dollar figure
// (`sevColor`), the same colored-stat-number idiom the rest of this file uses (not a text badge);
// there is no separate severity TAG rendered anywhere in the row to swap for a pill, and inventing
// one just to have something to convert would be exactly the forced pattern the brief says not to
// add. Confirmed against the real item shape too (`src/engine/attention-feed.js`'s item builders):
// items carry `id`/`severity`/`category`/`icon`/`title`/`detail`/`dollars`/`loc`/`nav`/`kind` --
// no date field at all, so there is no structured per-item date for `DateChip` to attach to
// either (unlike a request row with a real submitted/decided date). Row separator already the
// same thin `borderBottom:'.5px solid var(--bdr)'` idiom as every other front-door tile.
function NeedsYouTodayTile({ ds, stores, dateRange, onNav, onOpenStore }) {
  // max:Infinity -- the 5-card cap is applied below by topAlertsFor (alert-quality.js), AFTER dedupe and the
  // dollars ranking, and the count behind it feeds the "see all" link; capping here would hide that count.
  const feed = useAttentionFeed({ ds, stores, dateRange, max: Infinity });
  const [acks, setAcks] = React.useState({});
  React.useEffect(() => {
    let live = true;
    loadUserSetting(ATTENTION_ACK_SETTING_KEY).then(v => { if (live && v && typeof v === 'object') setAcks(v); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const feedKeyFn = React.useCallback(item => (item && item.id) || '', []);
  const { pending: pendingAll } = React.useMemo(() => partitionAcked(feed, acks, feedKeyFn), [feed, acks, feedKeyFn]);
  // Card req-1797365100007: at most MAX_CARDS_PER_USER cards, ranked by dollars at stake, one per store per
  // cause; `hidden` is what the "See all" link opens (the full Needs Attention list).
  const { cards: pending, total: alertTotal, hidden: alertHidden } = React.useMemo(
    () => topAlertsFor({ items: pendingAll }, MAX_CARDS_PER_USER), [pendingAll]);

  const dismiss = (item) => {
    (async () => {
      let who = null;
      try { who = (await supabase?.auth?.getUser())?.data?.user?.email || null; } catch {}
      setAcks(prev => {
        const next = pruneAcks(acknowledge(prev, item, who, feedKeyFn), feed, { keyFn: feedKeyFn });
        saveUserSetting(ATTENTION_ACK_SETTING_KEY, next).catch(() => {});
        return next;
      });
    })();
  };

  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '🔴', title: 'Needs You Today', subtitle: 'Fused across food cost, sales, speed, visit readiness & more · same list as Needs Attention' });

  if (!pendingAll.length) return card(head, div({ style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'Nothing is flagged right now — every store is clear.'));

  const sevColor = s => s === 'crit' ? '#ef4444' : s === 'warn' ? '#f59e0b' : 'var(--text3)';
  // Per-item click -> real supporting context, not the generic "Needs Attention" hotlink
  // (owner, 2026-10-14: "open to actual context supporting claim, not just hot link to needs
  // attention"). A coaching-review item has no `nav` (toAttentionItem() never set one -- its
  // one real action, logging the measured verdict, only exists inside the full Needs Attention
  // panel), so that one case keeps going there; everything else with a `loc` opens that store
  // directly, on the tab that actually backs the claim.
  const openItem = (item) => {
    if (item.kind === 'coaching-review' || !item.loc) { onNav && onNav(item.nav || 'attention'); return; }
    onOpenStore && onOpenStore(item.loc, NEEDS_TODAY_NAV_TAB[item.nav] || 'overview');
  };
  // Fixed-height scroll body (2026-12-13, owner report) -- same fix + same 260px precedent as
  // ManualPullTriggersTile right below (see its comment): every pending item is reachable by
  // scrolling inside the tile now, not just the first 5, and the card's total height stops
  // growing with the queue length.
  return card(head,
    div({ style: { maxHeight: 260, overflowY: 'auto' } },
      ...pending.map(item => div({ key: item.id,
        style: { display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 14px', borderBottom: '.5px solid var(--bdr)', cursor: 'pointer' },
        onClick: () => openItem(item) },
      h('span', { style: { fontSize: 14, width: 18, textAlign: 'center', flexShrink: 0 } }, item.icon || '•'),
      div({ style: { flex: 1, minWidth: 0 } },
        div({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text,#e8eaed)' } }, item.title),
        div({ style: { fontSize: 10, color: 'var(--text3,#9aa0aa)', marginTop: 2, lineHeight: 1.4 } }, item.what || item.detail),
        item.action && div({ 'data-testid': 'alert-action', style: { fontSize: 10, color: 'var(--text2,#cbd5e1)', marginTop: 3, lineHeight: 1.4, fontWeight: 600 } }, 'Do today: ' + item.action),
        item.mergedCount > 0 && div({ style: { fontSize: 9, color: 'var(--text3,#6b7280)', marginTop: 2 } }, '+' + item.mergedCount + ' related flag' + (item.mergedCount === 1 ? '' : 's') + ' for this store folded in')),
      // Item 1, UI/UX review 2026-12-15: state what the $ figure covers (a single graded
      // day's $ at stake for a `dollarBasis:'day'` item — the findings-driven Controls/
      // Labor/Speed/Scheduling categories — never shown as a bare, period-ambiguous number)
      // and flag (don't silently inflate-or-hide) an input that looked implausible before
      // finding-rules.js's own cap was applied.
      item.dollars > 0 && div({ style: { display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0, gap: 2 } },
        h('span', {
          style: { fontSize: 10.5, fontWeight: 800, fontFamily: 'var(--mono)', color: sevColor(item.severity), whiteSpace: 'nowrap' },
          title: item.dollarBasis === 'day' ? 'Dollars at stake for the single most recent graded day — not a period total.' : undefined,
        }, '$' + Math.round(Math.abs(item.dollars)).toLocaleString() + (item.dollarBasis === 'day' ? '/day' : '')),
        item.suspect && h('span', {
          style: { fontSize: 9, fontWeight: 700, color: '#f59e0b', whiteSpace: 'nowrap' },
          title: 'This figure looked implausibly large from its source data and has been capped — treat the underlying number as unverified, not fact, until the source data is checked.',
        }, '⚠ unverified')),
      h('button', { title: 'Dismiss for now', onClick: e => { e.stopPropagation(); dismiss(item); },
          style: { fontSize: 10, background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', flexShrink: 0, padding: '0 2px' } }, '✕')
    ))),
    div({ style: { padding: '8px 14px', textAlign: 'center', cursor: 'pointer', color: 'var(--amber,#f5bc00)', fontSize: 11, fontWeight: 700 },
        onClick: () => onNav && onNav('attention') },
      alertHidden > 0 ? 'See all ' + alertTotal + ' alerts →' : 'Open Needs Attention →')
  );
}

// Visit Readiness home-screen widget (redesign Phase 3, 2026-10-08 — owner: "good, I will
// want to refine [Visit Readiness scoring] later"). Deliberately a thin preview over
// computeVisitReadiness()'s OWN output (same engine the Visit Readiness panel and
// NeedsYouTodayTile's visitRisk() detector already read) — no new scoring here, and none of
// that scoring is touched by this widget; a future scoring change flows through automatically.
function VisitReadinessTile({ ds, stores, onNav }) {
  const [gradedVisits, setGradedVisits] = React.useState(ds?.gradedVisits || null);
  React.useEffect(() => {
    let live = true;
    if (!ds?.gradedVisits) loadGradedVisits().then(v => { if (live) setGradedVisits(v || []); }).catch(() => { if (live) setGradedVisits([]); });
    return () => { live = false; };
  }, [ds]);

  const result = React.useMemo(() => {
    if (!gradedVisits) return null;
    try { return computeVisitReadiness({ ...ds, gradedVisits }); } catch { return null; }
  }, [ds, gradedVisits]);

  // View As Role scoping (owner bug report 2026-11-11) -- computeVisitReadiness always scores
  // the FULL district (result.stores is every store, sorted most-at-risk-first); this tile used
  // to always show result.stores[0] regardless of who was actually viewing, which is exactly the
  // "Holdenville" cross-store leak reported while simulating a GM at a different store.
  // AtAGlance's own `stores` prop is already narrowed to the caller's real scope (RLS for a real
  // login, or View As Role's simulated scope) -- restricting to those locs here turns "weakest
  // store in the district" into "weakest/only store in MY scope", same number, correctly scoped,
  // same "narrow the input, let the tile fall out correctly" pattern ToleranceRollupTile uses.
  const allLocs = React.useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  const scopedStores = React.useMemo(() => {
    if (!result?.stores) return null;
    if (!allLocs.length) return result.stores;
    const allowed = new Set(allLocs.map(unpadLoc));
    return result.stores.filter(s => allowed.has(unpadLoc(s.loc)));
  }, [result, allLocs]);
  const soloStore = allLocs.length === 1;

  // Daybreak 3rd pass (2026-12-09): this is the one front-door tile whose content is actually
  // the mockup's "balance card" shape -- a single dominant number (readiness/100) with a label
  // and a band sub-stat, same as the mockup's "12.5 days left / VACATION" card. Card radius was
  // upsized 12 -> 18 LOCALLY here, flagged at the time as a deliberate inconsistency against the
  // other front-door tiles pending a real decision (memory/plan-daybreak-rollout-2026-12-09.md's
  // 3rd-pass write-up). 5th pass resolves that: this now reads the shared `RC` token (18px),
  // same as every other top-level AAG card -- no longer a one-off local hardcode, no longer an
  // outlier next to its neighbors.
  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '🛡️', title: 'Visit Readiness',
    subtitle: soloStore ? "This store's readiness heading into its next graded visit" : "This week's weakest store heading into its next graded visit" });

  if (!result) return card(head, div({ style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, gradedVisits === null ? 'Loading…' : 'No graded-visit data on file yet.'));
  const weakest = (scopedStores || [])[0];
  if (!weakest) return card(head, div({ style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'No store has enough data to score yet.'));

  const bandColor = weakest.band === 'at-risk' ? '#ef4444' : weakest.band === 'watch' ? '#d97706' : '#10b981';
  const bandIcon = weakest.band === 'at-risk' ? 'x' : weakest.band === 'watch' ? 'clock' : 'check';
  const segColor = s => s == null ? 'var(--bdr)' : s >= 0.85 ? '#10b981' : s >= 0.7 ? '#d97706' : '#ef4444';
  const subs = weakest.subs || {};
  return card(head,
    // Padding upsized from the other front-door tiles' 14/16px to something closer to the
    // mockup's own 26-28px (24/20/18 here balances that against this tile's real width inside a
    // dense multi-tile grid, not the mockup's full-width card).
    div({ style: { padding: '20px 20px 18px' } },
      // Eyebrow label above the store name (mockup: small uppercase line above the hero number's
      // own context) -- real fit for Eyebrow's existing shape, not a new one.
      h(Eyebrow, null, 'VISIT READINESS'),
      div({ style: { fontSize: 14, fontWeight: 700, color: 'var(--text)', marginTop: 3 } }, (sName ? sName(weakest.loc) : weakest.loc)),
      div({ style: { display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 10 } },
        // Hero number scaled up again, 36px -> 52px/900, letterSpacing -0.03em -- the mockup's
        // own 56px/900 treatment for a card's single most important stat, read down slightly to
        // fit this tile's real grid width (min 380px) rather than the mockup's full card width.
        h('span', { style: { fontSize: 52, fontWeight: 900, letterSpacing: '-0.03em', fontFamily: 'var(--mono)', color: bandColor, lineHeight: 1 } }, Math.round(weakest.readiness)),
        // Smaller unit label beside it on the baseline, mockup-exact weight/size (16px/600).
        h('span', { style: { fontSize: 16, fontWeight: 600, color: 'var(--text3)' } }, '/100')),
      div({ style: { marginTop: 8 } },
        // Daybreak: was a plain inline string with its own band->color map duplicating bandColor's
        // tone concept above -- a real tone-carrying badge (crit/warn/good), hand-rolled rather than
        // StatusPill. tone mapping mirrors bandColor's own crit/watch=warn/good logic exactly; icon
        // mirrors it the same way (good=check, watch=clock/pending, at-risk=x), the mockup's own
        // icon+pill pairing.
        h(StatusPill, { label: weakest.band === 'at-risk' ? 'At-Risk' : weakest.band === 'watch' ? 'Watch' : 'Ready',
          tone: weakest.band === 'at-risk' ? 'crit' : weakest.band === 'watch' ? 'warn' : 'good', icon: bandIcon })),
      div({ style: { display: 'flex', gap: 3, marginTop: 12 } },
        ...['speed', 'accuracy', 'quality', 'leadership'].map(k => h('div', { key: k, style: { flex: 1, height: 8, borderRadius: 5, background: segColor(subs[k]?.score) } }))),
      div({ style: { fontSize: 9, color: 'var(--text3)', marginTop: 4 } }, 'Speed · Accuracy · Quality · Leadership'),
      div({ style: { fontSize: 12, color: 'var(--text2,#cbd5e1)', fontWeight: 600, marginTop: 10, lineHeight: 1.4, cursor: 'pointer' }, onClick: () => onNav && onNav('visit-readiness') },
        (weakest.verdict || 'Open Visit Readiness →') + ' →')));
}

// Tracking to Plan home-screen widget (redesign Phase 3, owner-requested 2026-10-08: "I would
// like to see 4 metrics though, hourly, daily, weekly and monthly...maybe even ytd"). Hourly +
// Daily reuse the real intraday DAR projection (engine/tracking-to-plan.js's intradayPace, the
// SAME function Signals' LiveOps tab calls — see that file). Weekly/Monthly/YTD are derived
// from each store's own official monthly $ target (periodPace, same file) since no separately
// uploaded weekly/YTD budget exists — `method` names that derivation so it is never read as a
// real uploaded figure.
//
// Daybreak 3rd pass (2026-12-09): checked against the hero-number shape and left alone -- this
// tile's whole point is 5 CO-EQUAL paces (hourly/daily/weekly/monthly/YTD), deliberately none
// bigger than the others (the owner's own 2026-10-08 ask was "I would like to see 4 metrics…
// maybe even ytd", not "show me the one that matters most"). Picking one to blow up to 52px
// would misrepresent which window is "the" answer when the real point is comparing all 5.
// Daybreak 4th pass (2026-12-09): re-confirmed the no-hero-number call still stands (unchanged),
// and separately checked the 5 cells' own presentation -- already consistent, nothing to convert.
// `paceColor` colors each `%` the same stat-number way every other number in this file is colored
// (good/warn/crit via inline hex, not a text badge); there is no pill-shaped element to swap for
// StatusPill. The dividers between cells are `borderRight:'.5px solid var(--bdr)'`, not
// `borderBottom` -- correctly different from the front-door tiles' list rows above, because these
// are 5 side-by-side COLUMNS in one row, not a vertical list; a right-border between adjacent
// columns is the right idiom here, not a mismatch with the mockup's row-separator convention
// (which is about rows stacked vertically).
function TrackingToPlanTile({ ds, stores, darRows, onNav }) {
  const allLocs = React.useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  // businessDate(), not a local-calendar-day string -- darRows' own `dt` is already keyed on the
  // 4am-4am business day (every writer derives it that way: QSRSoft's qsr_daily_activity pull,
  // and LifeLenz DAR's businessDateChicago(), see scripts/lifelenz-dar-pull.mjs). A plain
  // `new Date()` calendar-day string reads TOMORROW's date between local midnight and 4am, which
  // would filter out TODAY's real business-day rows and show "—" even though they're sitting
  // right there in `darRows` -- same bug class as this file's own onHand `todayStr` fix above and
  // CLAUDE.md's "THE BUSINESS DAY RUNS 4:00am → 4:00am" standing rule.
  const todayStr = React.useMemo(() => businessDate(), []);
  const todayRows = React.useMemo(() => (darRows || []).filter(r => r && r.dt === todayStr), [darRows, todayStr]);
  const intraday = React.useMemo(() => intradayPace(todayRows), [todayRows]);
  const period = React.useMemo(() => allLocs.length ? periodPace(ds, allLocs) : null, [ds, allLocs]);
  // v6.088 root-caused WHY Hourly/Daily are null (intradayPace needs QSRSoft's own
  // proj_sales_dollars/proj_total_transactions, which only tier-1 rows carry — the Nov 17
  // compliance pause means every row since is tier-2 LifeLenz or tier-3 manual fallback, neither
  // of which has ever had an hourly $ plan field) but still just rendered a bare "—", same as
  // every other "no error, no placeholder, no explanation" case this exact root cause produced
  // elsewhere (fixed on Signals/Live Ops in finding-liveops-plan-unavailable-banner-2026-12-13.md
  // via the same `_src` tag check). Owner flagged this tile specifically on 2026-12-14 without
  // that explanation having been carried over here — same fix, same tag, this component.
  const allFallback = todayRows.length > 0 && todayRows.every(r => r._src === 'lifelenz' || r._src === 'manual');
  const planPausedSub = 'QSRSoft hourly plan paused since Nov 17 — LifeLenz fallback has no $ plan field';

  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '⏱', title: 'Tracking to Plan', subtitle: 'District $ pacing vs plan — hourly, daily, weekly, monthly, YTD' });

  if (!period && !intraday) return card(head, div({ style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'No sales or projection data loaded yet.'));

  const paceColor = p => p == null ? 'var(--text3)' : p >= 100 ? '#10b981' : p >= 95 ? '#d97706' : '#ef4444';
  const cell = (label, pct, sub, display) => div({ key: label, style: { flex: '1 1 0', minWidth: 86, padding: '8px 10px', borderRight: '.5px solid var(--bdr)' } },
    div({ style: { fontSize: 9, color: 'var(--text3)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.04em' } }, label),
    div({ style: { fontSize: display ? 11 : 16, fontWeight: 800, fontFamily: display ? 'inherit' : 'var(--mono)', color: paceColor(pct), marginTop: 2 } }, display || (pct == null ? '—' : Math.round(pct) + '%')),
    sub && div({ style: { fontSize: 8.5, color: 'var(--text3)', marginTop: 1 } }, sub));

  const money = n => f$(n);
  const dailyPct = intraday && intraday.fullProj > 0 ? (intraday.projectedEOD / intraday.fullProj * 100) : null;
  return card(head,
    div({ style: { display: 'flex', flexWrap: 'wrap' } },
      cell('Hourly', intraday?.pacePct, intraday ? money(intraday.doneActual) + ' so far' : (allFallback ? planPausedSub : null), (!intraday && allFallback) ? 'paused' : null),
      cell('Daily', dailyPct, intraday ? 'proj. ' + money(intraday.projectedEOD) + ' EOD' : (allFallback ? planPausedSub : null), (dailyPct == null && allFallback) ? 'paused' : null),
      cell('Weekly', period?.weekly?.pacePct, period ? money(period.weekly.actual) + ' of ' + money(period.weekly.plan) : null),
      cell('Monthly', period?.monthly?.pacePct, period ? money(period.monthly.actual) + ' of ' + money(period.monthly.plan) : null),
      cell('YTD', period?.ytd?.pacePct, period ? money(period.ytd.actual) + ' of ' + money(period.ytd.plan) : null)),
    div({ style: { padding: '7px 14px', fontSize: 9, color: 'var(--text3)', borderTop: '.5px solid var(--bdr)' } }, period?.method || ''),
    div({ style: { padding: '8px 14px', textAlign: 'center', cursor: 'pointer', color: 'var(--amber,#f5bc00)', fontSize: 11, fontWeight: 700, borderTop: '.5px solid var(--bdr)' }, onClick: () => onNav && onNav('signals') }, 'Open Signals →'));
}

// "Did It Work?" home-screen widget (redesign Phase 3, the learning-loop candidate the
// original design notes called the single hardest-to-copy white space -- QSRSoft has no
// memory of what an operator tried, so it can never answer "did my last move work").
// Deliberately NOT a new engine: engine/coaching-loop.js's startCoachingCycle/
// recordCoachingResult/computeVerdict already auto-capture a before/after snapshot and a
// measured verdict (coaching-modal.js is the existing UI that starts/closes a cycle); this
// tile is a thin "most recently closed loop" preview over ds.coachingCycles, already loaded
// app-wide (App.js) exactly like monthlyTargets/targets -- no new fetch. Shows whichever
// verdict is real (improved/worse/no change), never only the wins -- the whole point is a
// measured answer, not a reassuring one.
//
// Daybreak 3rd pass (2026-12-09): checked against the hero-number shape and left alone -- its
// real content is a before→after TRANSITION (baseline, an arrow, result), which is the entire
// point of a "did it work?" tile. Scaling only the result number up and dropping the baseline
// would throw away the comparison the tile exists to show; it isn't a single-stat card.
// Daybreak 4th pass (2026-12-09): the hero-number call above is unchanged and still correct --
// but the verdict word (Improved/Worse/No change) right underneath WAS a real, genuinely hand-
// rolled status indicator: plain bold text colored with its own hardcoded hex (`#10b981`/
// `#ef4444`/`#d97706`), the same tone-badge shape StatusPill already exists for. Converted to
// `StatusPill` (tone good/crit/warn, icon check/x/clock -- the mockup's own icon+pill pairing),
// with "since {date}" kept as plain trailing text next to it rather than wrapped into the pill
// itself. The baseline->result pct comparison just above keeps its own coloring (now sourced from
// the same tone token the pill uses, not a second hardcoded hex) -- that pair of numbers is the
// transition the tile is about and stays a stat-number pair, not a pill. No `DateChip` here
// either: "since {date}" is a single trailing mention inside a sentence, not a list row where the
// date is the thing the eye should land on first -- same reasoning the 3rd pass used for the Lock
// Deadlines strip.
function CoachingLoopTile({ ds, onNav }) {
  const latest = React.useMemo(() => {
    const done = (ds?.coachingCycles || []).filter(c => c && c.result != null && c.verdict != null);
    if (!done.length) return null;
    return [...done].sort((a, b) => (b.coachedAt || '').localeCompare(a.coachedAt || ''))[0];
  }, [ds]);

  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const head = cardHead({ icon: '✓', title: 'Did It Work?', subtitle: "The most recently closed coaching loop — measured, not self-reported" });

  if (!latest) return card(head, div({ style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } },
    'No coaching loop has closed yet. Start one from a finding in Needs Attention, and its 30-day follow-up lands here automatically.'));

  const spec = COACHING_METRICS[latest.metric] || { label: latest.metric };
  const pct = v => v == null ? '—' : (v * 100).toFixed(2) + '%';
  const verdictMeta = latest.verdict === 'improved' ? { word: 'Improved', tone: 'good', icon: 'check' }
    : latest.verdict === 'worse' ? { word: 'Worse', tone: 'crit', icon: 'x' }
    : { word: 'No change', tone: 'warn', icon: 'clock' };
  // Same token the pill itself renders with (StatusPill's own STATUS_PILL_COLORS map) -- so the
  // result number and its verdict pill always agree on color, with no second hardcoded hex to
  // drift out of sync with the first.
  const verdictColor = { good: 'var(--good)', crit: 'var(--crit)', warn: 'var(--warn)' }[verdictMeta.tone];

  return card(head,
    div({ style: { padding: '14px 16px' } },
      div({ style: { fontSize: 13, fontWeight: 700, color: 'var(--text)' } }, (sName ? sName(latest.loc) : latest.loc) + ' — ' + spec.label),
      latest.note && div({ style: { fontSize: 11.5, color: 'var(--text2,#cbd5e1)', marginTop: 4, lineHeight: 1.4 } }, '"' + latest.note + '"'),
      div({ style: { display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 10, fontFamily: 'var(--mono)' } },
        h('span', { style: { fontSize: 14, color: 'var(--text3)' } }, pct(latest.baseline)),
        h('span', { style: { fontSize: 12, color: 'var(--text3)' } }, '→'),
        h('span', { style: { fontSize: 18, fontWeight: 800, color: verdictColor } }, pct(latest.result))),
      div({ style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 } },
        h(StatusPill, { label: verdictMeta.word, tone: verdictMeta.tone, icon: verdictMeta.icon }),
        h('span', { style: { fontSize: 10.5, color: 'var(--text3)' } }, `since ${latest.coachedAt}`)),
      div({ style: { fontSize: 10, color: 'var(--text3)', marginTop: 8, cursor: 'pointer' }, onClick: () => onNav && onNav('attention') }, 'Coaching reviews live in Needs Attention →')));
}

// Opportunity $ headline tile (memory/design-opportunity-dollars.md) — the flagship "every
// performance gap becomes recoverable dollars" figure, MTD, all stores. Click opens the
// by-driver / by-store drill-down (opportunity-dollars.js). Computed once per ds/stores
// change via districtOpportunity() (engine/opportunity-district.js), the same adapter the
// drill-down panel and the Attention Now opportunityAlerts detector both reuse.
function OpportunityTile({ ds, stores, onOpenModal }) {
  const allLocs = React.useMemo(() => (stores || []).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc), [stores]);
  const district = React.useMemo(() => {
    if (!allLocs.length) return null;
    return districtOpportunity(ds, ds?.qsrFobRows || [], allLocs, mtdRange()).district;
  }, [ds, allLocs]);
  const card = (...kids) => h('div', {
    onClick: () => onOpenModal && onOpenModal('opportunity-dollars'),
    style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden', cursor: 'pointer' },
    title: 'Open the Opportunity $ drill-down',
  }, ...kids);
  const head = cardHead({ icon: '💰', title: 'Opportunity $', subtitle: 'Recoverable this month, vs target' });
  if (!district) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  return card(head, h('div', { style: { padding: '10px 14px 14px', display: 'flex', alignItems: 'baseline', gap: 8 } },
    h('span', { style: { fontSize: 24, fontWeight: 800, color: 'var(--gold)', fontFamily: 'var(--mono)' } }, f$(district.total$)),
    h('span', { style: { fontSize: 10, color: 'var(--text3)' } }, 'Labor ' + f$(district.labor$) + ' · Food ' + f$(district.food$) + ' · GC ' + f$(district.gc$))));
}

// EOM Count-progress tile — surfaces the EOM Scoreboard front-and-center during the last 3
// days of the month (Notes 34). Computes the same buckets as the dashboard scoreboard from
// eom_count_status alone (no on-hand load); click opens the EOM Dashboard (Scoreboard tab).
// Found live 2026-11-30 (owner, mid-session, on his MacBook): this tile was frozen at "28 Not
// Started" / "imported Nov 17" for every store, 13 days running, despite real counting clearly
// happening (qsr_onhand had fresh Nov 28/29 rows for 27+ stores the same day this was found).
// Root cause: items_total/items_counted/pct_counted on eom_count_status are NOT live -- they
// were only ever recomputed by qsrsoft-onhand-pull.mjs's own upsert (that script's one and only
// writer), which is the automated QSRSoft credential-login pull paused for compliance since
// 2026-11-16 (CLAUDE.md's QSRSoft Operator Security Notice). The new local-watcher pipeline
// (qsrsoft-email-parse.mjs) keeps qsr_onhand itself genuinely fresh, but nothing was ever built
// to recompute this table's rollup from it -- eom-dashboard.js's own Scoreboard never hit this
// bug because it computes progress LIVE from qsr_onhand via computeCountProgress (allRows,
// below), never reading eom_count_status for those fields at all; only this simplified AAG tile
// (and likely eom-digest-send.mjs/resend-notify.mjs, not yet audited) took the shortcut of
// reading the now-dead write path directly. Fixed by recomputing live here with the SAME engine
// the real dashboard uses, so this tile can never show a different state than opening the
// dashboard would. diagnosisStatus/commsStatus still come from eom_count_status -- those are
// real human actions (reviewed it / sent comms) with no live equivalent, not a count-progress
// artifact of the paused pull.
function EOMScoreboardTile({ ds, onOpenModal }) {
  const now = new Date();
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const inWindow = now.getDate() >= lastDay - 2;   // last 3 days of the month
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [state, setState] = React.useState(null);   // { onHand, status } once loaded
  React.useEffect(() => {
    if (!inWindow) return;
    let live = true;
    Promise.all([loadQsrOnHand({ period }).catch(() => []), loadEomCountStatus({ period }).catch(() => [])])
      .then(([onHand, status]) => { if (live) setState({ onHand, status }); });
    return () => { live = false; };
  }, [inWindow, period]);
  if (!inWindow) return null;

  const rows = React.useMemo(() => {
    if (!state) return null;
    const byLoc = {};
    for (const r of state.onHand) (byLoc[r.loc] = byLoc[r.loc] || []).push(r);
    const statusByLoc = {};
    for (const r of state.status) statusByLoc[r.loc] = r;
    return Object.keys(byLoc).map(loc => {
      const prog = computeCountProgress(byLoc[loc], { period, asOf: new Date() });
      const st = statusByLoc[loc] || {};
      return { loc, pctCounted: prog.pctCounted, lastActivityAt: prog.lastActivityAt, diagnosisStatus: st.diagnosisStatus, commsStatus: st.commsStatus };
    });
  }, [state, period]);

  const bucketOf = r => {
    const pct = r.pctCounted ?? 0;
    if ((r.commsStatus || 'none') !== 'none') return 'comms';
    if ((r.diagnosisStatus || 'pending') !== 'pending') return 'reviewed';
    if (pct >= 0.9) return 'ready';
    if (pct > 0.01) return 'counting';
    return 'notstarted';
  };
  const PILL = { notstarted: ['Not started', '#6b7280'], counting: ['Counting', '#38bdf8'], ready: ['Ready for you', '#f5bc00'], reviewed: ['Reviewed', '#4ade80'], comms: ['Comms sent', '#a78bfa'] };
  const tally = { notstarted: 0, counting: 0, ready: 0, reviewed: 0, comms: 0 };
  for (const r of (rows || [])) tally[bucketOf(r)]++;
  const readyN = tally.ready;
  // Freshness: latest real count activity across stores (live qsr_onhand), not a script's own
  // last-run timestamp -- the thing worth showing is "when did someone last actually count",
  // which is exactly what the dot+label next to it should mean.
  const freshTs = (rows || []).reduce((m, r) => Math.max(m, r.lastActivityAt ? new Date(r.lastActivityAt).getTime() : 0), 0);
  const freshLbl = freshTs ? new Date(freshTs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

  // Daybreak solid-fill follow-up (2026-12-10): was a whole-border rgba(245,188,0,.5) wash when
  // readyN>0 -- the same "tint the whole box" anti-pattern as the Action Checklist rows before
  // their own conversion. The 'N ready' StatusPill in the header already carries this signal
  // solidly; the border now echoes it as a solid 3px left accent bar (same shape as the Scanner
  // Pulse/Today's Movers banners and shift-scoreboard-view.js's FlagBadge) instead of a second,
  // weaker wash around the whole card.
  const card = (...kids) => h('div', { onClick: () => onOpenModal && onOpenModal('eom-dashboard'), style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderLeft: readyN > 0 ? '3px solid var(--warn-fill)' : '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden', cursor: 'pointer' }, title: 'Open the EOM Dashboard scoreboard' }, ...kids);
  const head = cardHead({ icon: '📦', title: 'EOM Count Progress',
    subtitle: [freshnessDot(ds, 'onHand'), 'Last 3 days · ' + (freshLbl ? 'last count ' + freshLbl : 'tap to open the scoreboard')],
    // Daybreak: was a hand-rolled pill with its own hardcoded #111/#f5bc00 colors (shape -- 10px
    // bold label, ~pill borderRadius, '2px 8px' padding -- already matched StatusPill almost
    // exactly). tone:'warn' is the closest StatusPill tone to the original amber/accent "needs
    // your attention" framing; the card's own amber-tinted border (readyN>0 above) still carries
    // the original urgency, so this loses none of the signal. icon:'clock' added in the 3rd pass
    // (StatusPill's new icon prop) -- "N ready" is a pending-action count, the same semantic the
    // mockup's own clock icon carries on a 'warn'-toned pill.
    extra: readyN > 0 ? h(StatusPill, { label: readyN + ' ready', tone: 'warn', icon: 'clock' }) : null });
  if (rows === null) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  if (!rows.length) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'Counts populate as stores work through the last-3-day window (On-Hand exports parse in through the day).'));
  return card(head, h('div', { style: { padding: '10px 14px', display: 'flex', gap: 6, flexWrap: 'wrap' } },
    ...['ready', 'counting', 'reviewed', 'comms', 'notstarted'].map(k => h('div', { key: k, style: { flex: '1 1 70px', border: '.5px solid var(--bdr,#2a2f3a)', borderLeft: '3px solid ' + PILL[k][1], borderRadius: 8, padding: '6px 8px' } },
      h('div', { style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', letterSpacing: '.3px' } }, PILL[k][0]),
      h('div', { style: { fontSize: 18, fontWeight: 800, color: k === 'ready' && tally[k] > 0 ? '#f5bc00' : 'var(--text,#e8eaed)' } }, String(tally[k]))))));
}

// Count & FOB Pulse tile (owner req, 2026-10-12: "a new tile on AAG for Daily Weekly (toggle on
// tile) would be sweet") — a SEPARATE tile from EOMScoreboardTile above (which stays exactly as-
// is, monthly-only, EOM-close-window-gated). This one is always-on (not month-end-gated) and has
// its own Daily/Weekly toggle, mirroring the same toggle just added to the EOM Dashboard's
// Scoreboard mode (GranularityScoreboard, eom-dashboard.js) — same two engines (cycleCompliance
// for count status, fobDailyTrace for FOB%), same "no invented daily requirement" rule: Daily
// only ever reports counted-today/not, never an overdue grade, since the owner's actual rules
// (Food+Condiment weekly, Paper mid-month) have no daily cadence to grade against.
//
// Last `n` period keys up to and including `period` (oldest→newest) — same tiny copy
// eom-dashboard.js/weekly-count-status-report.js/store-cockpit.js each already carry (not worth
// a shared export for a 10-line date-math utility — see those files' own comments).
function _lastPeriods(period, n = 2) {
  const m = /^(\d{4})-(\d{2})$/.exec(period || '');
  if (!m) return period ? [period] : [];
  let y = +m[1], mo = +m[2] - 1;
  const out = [];
  for (let i = 0; i < n; i++) { const d = new Date(y, mo - i, 1); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
  return out.reverse();
}
// Small stale-dot badge for one named stream-freshness.js STREAMS entry — task #137
// (On-Hand/Variance freshness badges), reusing the exact dot-with-title pattern analytics.js's
// LaborAnalyticsPanel staleDot already renders for the Data Manager table, off the SAME
// canonical severity (not a second hand-rolled day-count color scale). Returns null (renders
// nothing) until that stream's probe has resolved into ds this session.
function freshnessDot(ds, key) {
  const s = streamByKey(ds, key);
  if (!s) return null;
  const ageLbl = s.staleDays === Infinity ? 'no usable date' : s.staleDays === 0 ? 'today' : s.staleDays + 'd old';
  return h('span', { title: `${s.label}: ${ageLbl}`, style: { display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: severityColor(s.severity), flexShrink: 0 } });
}

function CountFobPulseTile({ ds, onOpenModal }) {
  const [gran, setGran] = React.useState('weekly');
  const [onHand, setOnHand] = React.useState(null);     // null = loading
  const [prevOnHand, setPrevOnHand] = React.useState([]);
  React.useEffect(() => {
    let live = true;
    const period = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
    const prevP = _lastPeriods(period, 2)[0];
    Promise.all([loadQsrOnHand({ period }).catch(() => []), loadQsrOnHand({ period: prevP }).catch(() => [])])
      .then(([oh, poh]) => { if (live) { setOnHand(oh || []); setPrevOnHand(poh || []); } });
    return () => { live = false; };
  }, []);

  // businessDate(), not new Date().toISOString().slice(0,10) -- the UTC calendar day is already
  // tomorrow for a US timezone past 6pm CST/7pm CDT, which would read a store that counted hours
  // ago as "not counted today" for the rest of every evening (same bug class as the Daypart Pace
  // fix, 2026-11-12).
  const todayStr = businessDate();
  const newWrinsByLoc = React.useMemo(() => diffNewWrins(onHand || [], prevOnHand), [onHand, prevOnHand]);
  const locs = React.useMemo(() => [...new Set((onHand || []).map(r => String(r.loc)))], [onHand]);

  // Weekly: reuse cycleCompliance directly — the SAME basis the Weekly Count Status report and
  // the Scoreboard's own Weekly view use, so this tile can never disagree with either.
  const weeklyTally = React.useMemo(() => {
    const t = { complete: 0, overdue: 0, never: 0 };
    if (!onHand) return t;
    try {
      for (const c of cycleCompliance(onHand, { asOf: todayStr, newWrinsByLoc })) {
        t[c.daysSinceWeekly == null ? 'never' : c.daysSinceWeekly > WEEKLY_DUE_DAYS ? 'overdue' : 'complete']++;
      }
    } catch { /* leave zeroed */ }
    return t;
  }, [onHand, newWrinsByLoc, todayStr]);

  // Daily: no grading, just presence — did a (non-trivial) count touch happen today at all.
  const dailyTally = React.useMemo(() => {
    if (!onHand) return { counted: 0, notCounted: locs.length };
    const touchedToday = new Set((onHand || []).filter(r => {
      const d = r.last_counted != null ? r.last_counted : r.lastCounted;
      const ds2 = d instanceof Date ? d.toISOString().slice(0, 10) : String(d || '').slice(0, 10);
      return ds2 === todayStr;
    }).map(r => String(r.loc)));
    return { counted: touchedToday.size, notCounted: Math.max(0, locs.length - touchedToday.size) };
  }, [onHand, locs, todayStr]);

  // District FOB% for the window, dollar-weighted (never average a ratio of ratios — same rule
  // DEFAULT_TARGETS/every other aggregate in this app already follows).
  //
  // 2026-12-15 (dispatch, production data check): the fixed 1-/7-day window used to divide by
  // whatever `delta.sales` came back, including a FABRICATED zero from a "fob-contributors"
  // manual snapshot (qsrsoft-email-parse.mjs, 2026-12-01 — deliberately leaves prod_sales_amt
  // NULL rather than write a wrong proxy, see that handler's own comment). variance-trace.js's
  // fobDailyTrace now returns `delta.sales:null` for exactly that case instead of 0, so this
  // tile can tell "no usable sales this day" from "zero sales this day" — skip the former
  // rather than let it drag a real $-cost numerator over a fabricated $0 denominator, which is
  // what produced a blank/"—" FOB% here even while qsr_fob carried real cost-component rows
  // through the same window. If the requested window has NO day with a usable sales figure at
  // all (every scraped-pull day has aged out of the window, only contributors-manual snapshots
  // remain), widen the lookback — same "fall back to the most recent real snapshot" precedent
  // fobByMonth's 2026-12-10 fix already uses at the month grain — up to 60 days, rather than
  // silently reporting nothing.
  const fobPct = React.useMemo(() => {
    if (!locs.length || !ds?.qsrFobRows?.length) return null;
    const windowDays = gran === 'daily' ? 1 : 7;
    for (const lookback of [windowDays, 14, 30, 60]) {
      const sinceD = new Date(); sinceD.setDate(sinceD.getDate() - lookback);
      const since = sinceD.toISOString().slice(0, 10);
      let fob = 0, sales = 0;
      for (const loc of locs) {
        for (const t of fobDailyTrace(ds.qsrFobRows, { loc, period: null, since })) {
          if (t.delta.sales == null) continue; // no usable sales figure this day — don't fabricate a $0 denominator
          fob += t.delta.fob; sales += t.delta.sales;
        }
      }
      if (sales > 0) return fob / sales;
    }
    return null;
  }, [locs, ds?.qsrFobRows, gran]);

  const card = (...kids) => h('div', { style: { background: 'var(--surf2,#151821)', border: '.5px solid var(--bdr,#2a2f3a)', borderRadius: RC, overflow: 'hidden' } }, ...kids);
  const toggle = h('div', { style: { display: 'flex', gap: 4 } },
    ...['daily', 'weekly'].map(k => h('button', {
      key: k, onClick: (e) => { e.stopPropagation(); setGran(k); },
      style: {
        fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.03em',
        padding: '2px 8px', borderRadius: 8, border: 'none', cursor: 'pointer',
        background: gran === k ? 'var(--accent,#f5bc00)' : 'var(--surf3,#1c2029)',
        color: gran === k ? '#1a1a1a' : 'var(--text3,#6b7280)',
      },
    }, k === 'daily' ? 'Day' : 'Week')));
  const head = cardHead({ icon: '📈', title: 'Count & FOB Pulse',
    subtitle: [freshnessDot(ds, 'onHand'), gran === 'daily' ? 'Today' : 'This week'],
    onClick: () => onOpenModal && onOpenModal('eom-dashboard'), extra: toggle,
    hoverTitle: 'Open the EOM Dashboard scoreboard' });
  if (onHand === null) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  const fobLbl = fobPct == null ? '—' : (fobPct * 100).toFixed(1) + '%';
  return card(head, h('div', { style: { padding: '10px 14px', display: 'flex', gap: 10, flexWrap: 'wrap' } },
    h('div', { style: { flex: '1 1 90px' } },
      h('div', { style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', letterSpacing: '.3px' } }, 'FOB%'),
      h('div', { style: { fontSize: 20, fontWeight: 800, color: 'var(--text,#e8eaed)' } }, fobLbl)),
    gran === 'daily'
      ? h('div', { style: { flex: '1 1 140px' } },
          h('div', { style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', letterSpacing: '.3px' } }, 'Counted today'),
          h('div', { style: { fontSize: 20, fontWeight: 800, color: dailyTally.counted > 0 ? '#4ade80' : 'var(--text,#e8eaed)' } }, `${dailyTally.counted}/${locs.length}`))
      : h('div', { style: { flex: '1 1 200px', display: 'flex', gap: 6 } },
          ...[['complete', 'Complete', '#4ade80'], ['overdue', 'Overdue', '#f59e0b'], ['never', 'No full weekly', 'var(--text3,#6b7280)']].map(([k, label, col]) =>
            h('div', { key: k, style: { flex: '1 1 60px', border: '.5px solid var(--bdr,#2a2f3a)', borderLeft: `3px solid ${col}`, borderRadius: 8, padding: '5px 7px' } },
              h('div', { style: { fontSize: 8.5, color: 'var(--text3,#6b7280)' } }, label),
              h('div', { style: { fontSize: 15, fontWeight: 800, color: 'var(--text,#e8eaed)' } }, String(weeklyTally[k])))))));
}

// Items Recounted tile (Notes 45 #81) — district-wide recount rollup on the main dashboard: how
// many items stores went back and re-verified, and whether those recounts collectively pulled
// variance TOWARD zero (helped) or away (hurt). Same recount-detection engine as the Change
// Monitor (ledgerScopeDiff, eom-ledger-baseline.js).
//
// v2 (2026-09-07, owner-directed: "put it into effect for weekly counts as well"). Was gated to
// the EOM close window (last 3 days of month + first week after) with ONE district-wide window.
// Now always-on, with a SEPARATE window PER STORE, anchored to that store's own most recent
// complete weekly count (weeklyRecountWindows(), engine/count-cycle.js — reuses cycleCompliance's
// own lastWeekly, the same "genuinely complete" bar Count Cycle's own overdue-grading uses, now
// COVER_FRAC=0.95). This subsumes the EOM case rather than running alongside it: a store's
// close-window count IS also its most recent weekly count, so nothing is lost, and every store
// now gets a live read every week instead of only near month-end. Click still opens the EOM
// Dashboard → Change Monitor.
//
// v3 (2026-09-08, owner: "the different count data should be easy to get from the raw item
// detail... thought we already were"). Dropped the store-level window entirely — no more
// qsr_onhand snapshot, no inv_count_sessions log, no per-store "qualifying weekly session"
// concept for this tile at all. qsr_raw_item_detail's own per-item count history already has
// every count's real date, never overwritten (it's a genuine event log, unlike qsr_onhand's
// rolling-latest snapshot), so ledgerBaselineDiff's new `autoWindowDays` derives each item's
// recount window INTRINSICALLY from its own count-day clustering: a tight cluster of
// close-together counts (a bad count + a quick redo, any number of days apart) is one cycle,
// a gap wider than autoWindowDays (ordinary weekly cadence) is not — so a routine week-over-
// week count is never misread as a recount, without needing any store-level session source at
// all. See eom-ledger-baseline.js's itemCloseWindowRecount for the exact logic.
function ItemsRecountedTile({ onOpenModal }) {
  const now = new Date();
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  // undefined = still loading · null = genuinely no rows · {} = result
  const [diff, setDiff] = React.useState(undefined);
  // Separate from `diff`. Until v4.864 a failed read and an empty period both set
  // diff=null, so a transient 500 rendered "No ledger detail" — indistinguishable from
  // "nothing was recounted". Verified 2026-08-07: period 2026-07 held 695 rows across 27
  // stores (54 items recounted, $3,680 net recovered) while the tile showed no data.
  const [loadErr, setLoadErr] = React.useState(null);
  const [tryN, setTryN] = React.useState(0);
  React.useEffect(() => {
    let live = true;
    (async () => {
      let failed = false;
      try {
        const [rawDetail, variance] = await Promise.all([
          loadQsrRawItemDetail({ period }).catch(() => { failed = true; return []; }),
          loadQsrVarianceStat({ period }).catch(() => []),
        ]);
        if (!live) return;
        // fetchAll marks a truncated read non-enumerably rather than throwing.
        if (rawDetail && rawDetail._partial) failed = true;
        if (failed) { setLoadErr('read failed'); setDiff(undefined); return; }
        setLoadErr(null);
        if (!rawDetail || !rawDetail.length) { setDiff(null); return; }
        const norm = s => String(s || '').replace(/^0+/, '') || String(s || '');
        const rawByLoc = {}, perLoc = {};
        for (const r of rawDetail) {
          const k = norm(r.loc);
          (rawByLoc[k] || (rawByLoc[k] = [])).push({ wrin: r.wrin, descr: r.descr, history: r.history, caseSz: r.caseSz, uom: r.uom });
          if (!perLoc[k]) perLoc[k] = { statVar: {} };
        }
        for (const v of (variance || [])) {
          const k = norm(v.loc);
          if (!perLoc[k]) continue;
          if (v.dolDiff != null) perLoc[k].statVar[String(v.wrin)] = v.dolDiff;
        }
        if (!Object.keys(rawByLoc).length) { setDiff(null); return; }
        setDiff(ledgerScopeDiff(rawByLoc, perLoc, { autoWindowDays: 3 }));
      } catch { if (live) { setLoadErr('read failed'); setDiff(undefined); } }
    })();
    return () => { live = false; };
    // tryN is in the deps so a retry actually re-runs. Without it the effect's deps
    // (period) never change during a session, so ONE transient failure at cold start
    // pinned the tile to its empty state until a full reload.
  }, [period, tryN]);

  const totalRecounted = diff && diff.stores ? diff.stores.reduce((s, x) => s + (x.nRecounted || 0), 0) : 0;
  const helped = diff ? (diff.totalHelped || 0) : 0;
  const hurt = diff ? (diff.totalHurt || 0) : 0;
  const net = helped - hurt;                                     // + = collectively toward zero
  const dir = Math.abs(net) < 25 ? 'flat' : net > 0 ? 'helped' : 'hurt';
  const DIR = { helped: ['↑ Helped', '#10b981'], hurt: ['↓ Hurt', '#ef4444'], flat: ['→ Neutral', '#9aa0aa'] };
  const money = n => '$' + Math.round(Math.abs(n)).toLocaleString();
  const perLbl = now.toLocaleDateString([], { month: 'short', year: 'numeric' });

  const card = (...kids) => h('div', { onClick: () => onOpenModal && onOpenModal('eom-dashboard'),
    style: { background: 'var(--surf2,#151821)', border: '.5px solid ' + (totalRecounted > 0 ? 'rgba(96,165,250,.4)' : 'var(--bdr,#2a2f3a)'), borderRadius: RC, overflow: 'hidden', cursor: 'pointer' },
    title: 'Open the EOM Dashboard → Change Monitor' }, ...kids);
  const head = cardHead({ icon: '🔁', title: 'Items Recounted',
    subtitle: perLbl + ' · items counted again within a few days · did recounts help or hurt',
    extra: totalRecounted > 0 ? h('span', { style: { fontSize: 10, fontWeight: 800, color: DIR[dir][1], background: 'var(--surf3)', borderRadius: 10, padding: '2px 8px', border: '.5px solid ' + DIR[dir][1] } }, DIR[dir][0]) : null });
  // A failed read is NOT "no data" — say so, and offer a way out. The tile fires an
  // uncoordinated district-wide read at dashboard mount, competing with the cold-start
  // burst, so a transient 500 here is expected rather than exceptional.
  if (loadErr) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } },
    h('div', { style: { color: '#f59e0b', fontWeight: 700, marginBottom: 4 } }, 'Could not load ledger detail'),
    h('div', null, 'The read failed — this is not the same as "no recounts". '),
    h('button', {
      onClick: (e) => { e.stopPropagation(); setLoadErr(null); setDiff(undefined); setTryN(n => n + 1); },
      style: { marginTop: 8, background: 'none', border: '1px solid var(--bdr2,#3a4050)', borderRadius: 6, color: 'var(--text2,#9aa4b2)', padding: '4px 10px', cursor: 'pointer', fontSize: 11 },
    }, '↻ Retry')));
  if (diff === undefined) return card(head, h('div', { style: { padding: 16, fontSize: 11, color: 'var(--text3,#6b7280)', textAlign: 'center' } }, 'Loading…'));
  if (diff === null) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'No item-level count data on record for ' + perLbl + ' yet — this fills in as QSRSoft\'s variance pull runs this period.'));
  if (totalRecounted === 0) return card(head, h('div', { style: { padding: '16px 14px', fontSize: 11, color: 'var(--text3,#6b7280)', lineHeight: 1.5 } }, 'No recounts detected yet across ' + (diff.nStores || 0) + ' stores with item-level count data. A recount = an item counted again within a few days of an earlier count.'));
  return card(head, h('div', { style: { padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'stretch' } },
    // big number
    h('div', { style: { flex: '0 0 auto', display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 76, borderRight: '.5px solid var(--bdr,#2a2f3a)', paddingRight: 12 } },
      h('div', { style: { fontSize: 30, fontWeight: 800, color: 'var(--text,#e8eaed)', lineHeight: 1 } }, String(totalRecounted)),
      h('div', { style: { fontSize: 9, color: 'var(--text3,#6b7280)', textTransform: 'uppercase', letterSpacing: '.3px', marginTop: 3 } }, 'items · ' + (diff.active || 0) + ' stores')),
    // net + breakdown
    h('div', { style: { flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 4 } },
      h('div', { style: { fontSize: 13, fontWeight: 800, color: DIR[dir][1] } }, dir === 'flat' ? 'Net wash' : (money(net) + ' variance ' + (net > 0 ? 'recovered' : 'lost'))),
      h('div', { style: { fontSize: 10, color: 'var(--text3,#9aa0aa)', display: 'flex', gap: 10, flexWrap: 'wrap' } },
        h('span', null, h('span', { style: { color: '#10b981', fontWeight: 700 } }, money(helped)), ' toward zero'),
        h('span', null, h('span', { style: { color: '#ef4444', fontWeight: 700 } }, money(hurt)), ' away')),
      h('div', { style: { fontSize: 10, color: 'var(--text3,#6b7280)', display: 'flex', gap: 10, flexWrap: 'wrap' } },
        h('span', null, h('span', { style: { color: '#4ade80', fontWeight: 700 } }, diff.improved || 0), ' improving'),
        (diff.worsened || 0) > 0 ? h('span', null, h('span', { style: { color: 'var(--crit)', fontWeight: 700 } }, diff.worsened), ' made worse') : null,
        h('span', null, h('span', { style: { color: '#9aa0aa', fontWeight: 700 } }, diff.noAction || 0), ' no action')))));
}

// #300 — pure, exported for testing (backlog-master-2026-08-19.md / pm-handoff-2026-08-15.md):
// "6-Week District Sales Trend has no completeness guard on either window — one week reads
// +391.69% and flattens the other five". Builds the 6-week sparkline's data; a week whose
// current-side window covers fewer than half its (loc x day) cells renders as the existing
// no-data placeholder instead of a real-looking total built on a sparse window, and a week
// whose LY-side window is similarly sparse still shows its (real, complete) current sales but
// suppresses the vsLY comparison rather than dividing by a near-empty LY sum.
function computeWeeklyTrend(ds, allLocs, weekStartDay, today, opts) {
  if (!ds?.loaded || !allLocs?.length) return [];
  const wsd = weekStartDay ?? 3;
  const getWS = d => { const w = new Date(d); while (w.getDay() !== wsd) w.setDate(w.getDate() - 1); w.setHours(0, 0, 0, 0); return w; };
  // `days` = how many calendar days the window really spans (7 for a complete week, fewer for the
  // in-progress current week), so the >=50% coverage gate below measures cells actually POSSIBLE
  // in the window rather than always dividing by 7.
  // Per-WEEK roster (Duet card 5 review, risk 1): `allLocs` is the active roster; a closed store that traded
  // during a given week still counts toward THAT week (and its LY week) -- locsForWindow, not a fixed list.
  const sumSales = (range, days) => {
    let sales = 0, daysPresent = 0;
    const locs = locsForWindow(allLocs, opts && opts.closedLocs, range.s, range.e, opts && opts.lifecycle, opts && opts.openDates);
    locs.forEach(loc => {
      const series = metricSeries(ds, loc, range, 'sales');
      daysPresent += Object.keys(series).length;
      sales += Object.values(series).reduce((a, b) => a + b, 0);
    });
    return { sales, coverage: locs.length > 0 ? daysPresent / (locs.length * days) : 0 };
  };
  // Duet third-check card 13(a), 2026-12-15 (v6.146 Home: "6-week sales trend ends Dec 2, current
  // week missing"): the loop used to run w=6..1, i.e. only COMPLETE past weeks, so on Tue Dec 15
  // (week starts Wed) the newest bar was the Dec 2 week and Dec 9-14 never appeared. The newest
  // bar is now the CURRENT week to date -- Wed through the last CLOSED business day (never the
  // partial today, signature #4) -- matched against the SAME elapsed days a year ago (364d back),
  // never against a full LY week. 6 bars total: 5 complete weeks + this week so far. When no day of
  // the current week has closed yet (the first hours of a new week) it falls back to the old 6
  // complete weeks rather than showing an empty bar.
  const curWs = getWS(today);
  const lastClosed = lastClosedBusinessDay(today);
  const curDays = Math.round((lastClosed.getTime() - curWs.getTime()) / 86400000) + 1;
  const hasPartial = curDays >= 1 && curDays <= 7;
  const result = [];
  for (let w = hasPartial ? 5 : 6; w >= (hasPartial ? 0 : 1); w--) {
    const partial = hasPartial && w === 0;
    const ws = partial ? new Date(curWs) : getWS(addD(today, -(w * 7)));
    const days = partial ? curDays : 7;
    const we = addD(new Date(ws), days - 1); we.setHours(23, 59, 59, 999);
    const cur = sumSales({ s: ws, e: we }, days);
    if (!cur.sales || cur.coverage < 0.5) { result.push({ label: '—', sales: 0, vsLY: null }); continue; }
    const lyWs = addD(new Date(ws), -364), lyWe = addD(new Date(we), -364);
    const ly = sumSales({ s: lyWs, e: lyWe }, days);
    result.push({
      label: ws.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (partial ? ' WTD' : ''),
      sales: cur.sales, lySales: ly.sales,
      vsLY: (ly.sales > 0 && ly.coverage >= 0.5) ? (cur.sales - ly.sales) / ly.sales : null,
      ...(partial ? { partial: true, days } : {}),
    });
  }
  return result;
}

// Click-to-expand daily series (fresh-eyes role audit, 2026-11-11, §1/§2 Q10). Groups the SAME
// effective merged rows a tile's own avgOf() average is built from (opsScoped/ctrlScoped/
// fobScoped — never a separate metricSeries() pass, which runs its own independent auto-first
// merge in metric-source.js and could disagree with this view's bespoke field-aware merges —
// see CLAUDE.md's "when two panels disagree on one number" rule) into one point per day, with
// the SAME presence/positivity filter avgOf() itself applies, so the series' own mean always
// reconciles to the tile's displayed average by construction.
function tileDailySeries(rows, field, anyMode) {
  const byDay = new Map();
  for (const r of (rows || [])) {
    const v = r[field];
    if (v == null || isNaN(v) || (!anyMode && !(v > 0))) continue;
    const dk = r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date || '').slice(0, 10);
    if (!dk) continue;
    if (!byDay.has(dk)) byDay.set(dk, { sum: 0, n: 0 });
    const e = byDay.get(dk); e.sum += v; e.n++;
  }
  return [...byDay.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)
    .map(([date, e]) => ({ date, value: e.sum / e.n, n: e.n }));
}

// Small inline sparkline, styled consistently with trends.js's TrendSparkline (same dimensions/
// stroke approach) — kept local rather than imported since that one is unexported and keyed on a
// slightly different point shape.
function DrillSparkline({ points }) {
  if (!points?.length) return null;
  const W = 480, H = 90, pad = 10;
  const vals = points.map(p => p.value);
  const minY = Math.min(...vals), maxY = Math.max(...vals);
  const span = maxY - minY || 1;
  const xStep = points.length > 1 ? (W - pad * 2) / (points.length - 1) : 0;
  const xs = points.map((_, i) => pad + i * xStep);
  const yCoord = v => H - pad - ((v - minY) / span) * (H - pad * 2);
  const poly = points.map((p, i) => `${xs[i].toFixed(1)},${yCoord(p.value).toFixed(1)}`).join(' ');
  return h('svg', { width: '100%', height: H, viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', style: { display: 'block' } },
    h('polyline', { points: poly, fill: 'none', stroke: 'var(--amber)', strokeWidth: 1.75, strokeLinejoin: 'round' }),
    ...points.map((p, i) => h('circle', { key: i, cx: xs[i], cy: yCoord(p.value), r: 2.25, fill: 'var(--amber)' })),
  );
}

// `drill` shape: { key, title, fmt, rows, field, anyMode, tgt, goodDir, scopeLabel }
function MetricDrillModal({ drill, onClose }) {
  const series = React.useMemo(() => tileDailySeries(drill.rows, drill.field, drill.anyMode), [drill.rows, drill.field, drill.anyMode]);
  const avg = series.length ? series.reduce((a, p) => a + p.value, 0) / series.length : null;
  return h(ModalShell, {
    title: drill.title, icon: '📈', onClose, maxWidth: 560, zIndex: Z.nested,
    subtitle: span(null, (drill.scopeLabel || 'Scope') + ' daily average, same filter as the tile above' +
      (drill.tgt != null ? ' · target ' + drill.fmt(drill.tgt) : '')),
  },
    !series.length ? div({ style: { padding: '20px', textAlign: 'center', color: 'var(--text3)', fontSize: '11px' } }, 'No daily data for this period.') :
    div(null,
      div({ style: { padding: '10px 4px 4px' } }, h(DrillSparkline, { points: series })),
      div({ style: { display: 'flex', justifyContent: 'space-between', padding: '2px 6px 10px', fontSize: '9px', color: 'var(--text3)' } },
        span(null, series[0].date.slice(5)), span(null, series[series.length - 1].date.slice(5))),
      div({ style: { borderTop: '.5px solid var(--bdr)', maxHeight: 260, overflowY: 'auto' } },
        div({ style: { display: 'flex', fontSize: '9px', fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', padding: '4px 10px', position: 'sticky', top: 0, background: 'var(--surf)' } },
          span({ style: { flex: 1 } }, 'Date'), span({ style: { width: 60, textAlign: 'right' } }, 'Value'), span({ style: { width: 50, textAlign: 'right' } }, 'n stores')),
        ...series.slice().reverse().map((p, i) => {
          const clr = SCORE_CSS[scoreColor({ metric: drill.field, actual: p.value, target: drill.tgt, direction: drill.goodDir === 'low' ? 'lower' : 'higher' })] || 'var(--text)';
          return div({ key: i, style: { display: 'flex', padding: '3px 10px', fontSize: '10px', borderTop: '.5px solid var(--bdr)' } },
            span({ style: { flex: 1, color: 'var(--text2)' } }, p.date),
            span({ style: { width: 60, textAlign: 'right', fontFamily: 'var(--mono)', fontWeight: 600, color: clr } }, drill.fmt(p.value)),
            span({ style: { width: 50, textAlign: 'right', color: 'var(--text3)' } }, p.n));
        })
      )
    )
  );
}

function AtAGlance({stores, closedLocs, viewAsAltitude, ds, settings, userEvents, lockedProjections, weeklyCommittedLocs, dateRange, onOpenStore, onCoachingSaved, onPayEventSaved, onOpenProjections, onOpenPVSA, onOpenBrief, onNav, onOpenModal, darRows, perm, userRole, isDeveloper, coreReady=true, controlsReady=true, homeReady=true, allStreamsReady=true, loadStalled=false, cachedAsOf=null}) {
  // #189: extends App.js/shell.js's App-tree/AppSidebar span pattern one level deeper — this is
  // the default landing view, prime suspect for the block neither of those alone could name.
  // Reasoning + how the numbers combine: memory/project-instrument-fix-189.md.
  const _rt0 = performance.now();
  React.useLayoutEffect(() => { _traceRender('AtAGlance', 'render+commit', performance.now() - _rt0); });
  const today = new Date();
  // #369 — was a bare .filter().map() re-running (and allocating a fresh array) on every
  // render regardless of whether `stores` changed. allLocs appears in ~20 dependency-array
  // positions in this file, so an unstable identity here defeated every memo that lists it —
  // pure overhead (allocation + comparison) with none of the caching benefit. Memoizing here
  // only helps if `stores` itself is stable at its source; see App.js's #386 fix (mergedTargets
  // was forcing rawStores — and therefore `stores` — to rebuild on every raw `ds` change).
  const allLocs = React.useMemo(
    () => (stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc),
    [stores]
  );
  // Market split by store state (STORE_COORDS carries no org, so it defaulted
  // every store to MCDOK and left the FL pill empty). OK: = Oklahoma stores,
  // FL: = Florida (panhandle) stores — matching the pill labels.
  const stateOf = loc => (INV_ORG_COORDS[String(loc)]||{}).state;
  // Canonical org mapping (matches getStoreOrg in constants.js): MCDOK = Oklahoma,
  // Emerald Arches = Florida panhandle. This was previously inverted, which made the
  // projection table tag every FL store "OK" and every OK store "FL".
  const orgOf = loc => stateOf(loc)==='FL' ? 'Emerald Arches' : 'MCDOK';
  const okLocs = allLocs.filter(l=>stateOf(l)==='OK');
  const flLocs = allLocs.filter(l=>stateOf(l)==='FL');

  // ── Date range comes from the toolbar (global App state) ───────────────
  // The toolbar date picker controls the date range for all views including At a Glance.

  const inRange = (d,r) => d&&r&&r.s&&r.e&&d>=r.s&&d<=r.e;

  // ── Comment mode ─────────────────────────────────────────────
  const [commentMode,setCommentMode] = React.useState(()=>localStorage.getItem('mf_comment_mode')||'rule');
  const [aiComment,setAiComment] = React.useState(null);
  const [aiLoading,setAiLoading] = React.useState(false);

  // ── Scanner Pulse (owner, 2026-12-05: "Turn the Scanner from pull to push") ───────────────────
  // Runs the Signals panel's own auto-correlation Scanner (scanAllPairs — unmodified, same
  // effect-size floor + Benjamini-Hochberg FDR guardrails) headlessly, once per app load, and
  // surfaces it here — the de facto home screen — so a real finding doesn't require anyone to
  // remember to open Signals and click "Run scan." Reuses the live `ds` exactly as the Scanner
  // tab does: RLS already scopes `ds` to this user's accessible_locs, so a district-wide sweep
  // here sees exactly what that same user's own Scanner tab would see — no separate RBAC logic.
  // "Unusual right now" = CHANGED since this device's last check (new FDR-confirmed pair, or an
  // already-tracked one whose r moved >= SCANNER_PULSE_SHIFT_THRESHOLD) — see scanner-alert.js's
  // header for why a plain "here's what's correlated" every session would be noise, not a finding.
  // Dynamic-imported (not a static import) so signal-registry.js's ~1200 lines of Signals-only
  // machinery stay out of AtAGlance's own lazy chunk unless this effect actually runs.
  const [pulse,setPulse] = React.useState(null); // scannerPulseContent() result, or null
  const pulseRanRef = React.useRef(false);
  React.useEffect(()=>{
    // Held until Home has settled (2026-12-17 white-screen incident): scanAllPairs allocates ~600 MB of short-lived arrays and used to run
    // the moment ds.loaded flipped -- on partial data, on top of every stream still landing -- which is what pushed the JS heap past what
    // an iPhone tab survives.  It reads every stream, so waiting for allStreamsReady also makes the baseline it diffs against complete.
    if(!ds?.loaded||!allStreamsReady||pulseRanRef.current) return;
    pulseRanRef.current = true;
    let cancelled = false;
    (async () => {
      // Merge local + cloud baselines the same "newer wins" way blob-sync.js's hydrateBlob does,
      // but as a single read (not hydrateBlob's own dual-callback shape) — this effect runs the
      // scan exactly once per load, not once per source that resolves.
      const { readBlobLocal, pushBlob } = await import('../lib/blob-sync.js');
      const local = readBlobLocal('mf_scanner_pulse_v1');
      let remote = null;
      try { remote = await loadUserSetting('scanner_pulse_snapshot'); } catch {}
      if(cancelled) return;
      const prevBlob = (remote && (remote.savedAt||0) > (local?.savedAt||0)) ? remote : local;
      const prev = prevBlob?.data || null;
      // Let the home screen paint AND the load's garbage be collected first (2026-12-17: was 50 ms), then run in an idle slot -- the sweep is
      // a pure "push" nicety, never worth competing with the load or the first interactions.
      await new Promise(r=>setTimeout(r,(typeof window!=='undefined'&&window.__MF_SCANNER_PULSE_DELAY_MS!=null)?window.__MF_SCANNER_PULSE_DELAY_MS:12000));
      if(typeof requestIdleCallback==='function') await new Promise(r=>requestIdleCallback(()=>r(),{timeout:10000}));
      if(cancelled) return;
      try {
        const [{ scanAllPairsAsync }, { SCANNER_DEFAULT_MIN_ABS_R, SCANNER_DEFAULT_ALPHA }, { buildScannerPulseSnapshot, diffScannerPulse, scannerPulseContent }] =
          await Promise.all([import('../engine/signal-registry.js'), import('../engine/correlation-stats.js'), import('../engine/scanner-alert.js')]);
        // Cooperative (2026-12-18, Home white-on-scroll): ~12 ms slices with a macrotask hand-back between them instead of one 2-4 s task
        // (10x that on a phone) landing exactly when the owner scrolls; same results as the synchronous sweep.
        const scan = await scanAllPairsAsync(ds, { granularity:'daily', minAbsR:SCANNER_DEFAULT_MIN_ABS_R, alpha:SCANNER_DEFAULT_ALPHA }, { isCancelled:()=>cancelled });
        if(cancelled||!scan) return;
        const diff = diffScannerPulse(scan.results, prev);
        setPulse(scannerPulseContent(diff));
        // Re-baseline at most once per calendar day — re-running the diff against the SAME
        // snapshot on every reload the same day would just re-report yesterday's "new" finding
        // as new forever; a day boundary is the same cadence the rest of this file's daily
        // tiles already key off (`dKey`).
        const todayKey = dKey(new Date());
        if(!prev||prevBlob?.data?.asOf!==todayKey){
          pushBlob('mf_scanner_pulse_v1','scanner_pulse_snapshot',{data:buildScannerPulseSnapshot(scan.results,todayKey)});
        }
      } catch(e) { /* non-fatal — a Scanner Pulse failure never blocks the home screen */ }
    })();
    return () => { cancelled = true; };
  },[ds?.loaded,allStreamsReady]);

  // ── Section config ───────────────────────────────────────────
  const DEF_SECS=[
    // Owner decision (home-screen widgets discussion, 2026-10-08): the front door leads
    // with "find the store that needs me today" — leads the grid by default, but like
    // every other section here can be reordered (drag, or ↑/↓) or turned off via
    // ✏️ Edit Layout below (renamed from "Sections ☰" 2026-12-14, when reordering started
    // actually driving the live grid's order), which is the "configurable front door" the
    // owner asked for.
    {id:'attention',label:'Needs You Today',icon:'🔴',on:true},
    {id:'visit-readiness-today',label:'Visit Readiness',icon:'🛡️',on:true},
    {id:'tracking-to-plan',label:'Tracking to Plan',icon:'⏱',on:true},
    {id:'coaching-loop',label:'Did It Work?',icon:'✓',on:true},
    // 2026-12-10 fix (owner report: "can we make sure all sections are available to be toggled
    // on or off") -- these four tiles rendered unconditionally in the grid below with no DEF_SECS
    // entry at all, so there was no way to turn any of them off from Configure KPI Sections.
    // Defaulted on:true so nothing changes for an existing user until they explicitly toggle one.
    {id:'eom-sb',label:'EOM Count Progress',icon:'📦',on:true},
    {id:'opportunity',label:'Opportunity $',icon:'💰',on:true},
    {id:'eom-recount',label:'Items Recounted',icon:'🔁',on:true},
    {id:'count-fob-pulse',label:'Count & FOB Pulse',icon:'📈',on:true},
    {id:'sage',label:'SAGE Scheduled Runs',icon:'🧭',on:true},
    {id:'tolerance',label:'Tolerance Status',icon:'🎯',on:true},
    {id:'manual-pulls',label:'Manual Pull Needed',icon:'📋',on:true},
    {id:'intelligence',label:'Intelligence Summary',icon:'🧠',on:true},
    // Patch Heatmap/Bullseye are their own top-level grid children (not nested inside
    // Intelligence Summary), gated only by viewAsAltitude -- no toggle at all until this fix
    // (owner report, 2026-12-10). Same follow-up for Lock Deadlines/"This Week — District
    // Projection", both genuinely separable from Projections & Forecasting's own render.
    {id:'patch-heatmap',label:'Patch Heatmap',icon:'🗺',on:true},
    {id:'bullseye',label:'Bullseye',icon:'🎯',on:true},
    {id:'projections',label:'Projections & Forecasting',icon:'📈',on:true},
    {id:'lock-deadlines',label:'Lock Deadlines',icon:'🔒',on:true},
    {id:'sales',label:'Sales & Guest Counts',icon:'💰',on:true},
    {id:'digital',label:'Digital Sales',icon:'📱',on:true},
    {id:'service',label:'Service',icon:'⚡',on:true},
    // Label corrected to match the tile's own on-screen header (tileHead's real
    // label:'Controls & Integrity') -- owner report, 2026-12-10: "controls & integrity there
    // but labeled something else, just rename". Same id, so no toggle state is lost.
    {id:'controls',label:'Controls & Integrity',icon:'🔒',on:true},
    {id:'fob',label:'FOB & Food Cost',icon:'🍟',on:true},
    {id:'radar',label:'District Pulse',icon:'🎯',on:true},
    {id:'leaderboard',label:'Store Leaderboard',icon:'🏆',on:true},
    {id:'week-district-projection',label:'This Week — District Projection',icon:'📊',on:true},
    // Third round, same owner report thread (2026-12-10): "Action Checklist should also be able
    // to be toggled along with scanner pulse and today's movers... add the loaded data strip to
    // toggle also." All four were real top-level render blocks with zero gating until now --
    // the "Sections ☰" control row itself (and the Configure KPI Sections panel it opens) is
    // deliberately NOT gated by any of these, so turning off Action Checklist can never lock a
    // user out of turning it back on.
    {id:'scanner-pulse',label:'Scanner Pulse',icon:'🔎',on:true},
    {id:'todays-movers',label:"Today's Movers",icon:'📊',on:true},
    {id:'action-checklist',label:'Action Checklist',icon:'📋',on:true},
    {id:'loaded-data-strip',label:'Loaded Data',icon:'📂',on:true},
    {id:'labor',label:'Labor (standalone)',icon:'👥',on:false},
  ];
  // Drag-and-drop layout editor (owner ask, 2026-12-14): these 5 ids -- the 4 above plus
  // 'week-district-projection' -- each render as their own full-width render root OUTSIDE the
  // main tile grid (scanner-pulse/todays-movers/action-checklist/loaded-data-strip above it,
  // week-district-projection below it; see each one's own render-site comment), not as a cell
  // inside the grid's auto-fill layout. Product call for this pass: they stay on/off-togglable
  // (unchanged, via this same Configure KPI Sections panel) but NOT drag-reorderable among
  // themselves or with the grid tiles -- dragging a page strip into a grid-shaped slot has no
  // sensible layout meaning without a much bigger restructure (making every one of them a real
  // grid cell), which is out of scope here. Their ↑/↓ arrows are disabled in edit mode below for
  // the same reason moveSec() was a no-op on the grid before this dispatch: an arrow that
  // reorders `secs` but renders no visible change is worse than no arrow. Flagged explicitly in
  // the PR description as a product-judgment call, not silently decided.
  const PAGE_FURNITURE_SEC_IDS=new Set(['scanner-pulse','todays-movers','action-checklist','loaded-data-strip','week-district-projection']);
  const [secs,setSecs] = React.useState(()=>{
    try{const s=JSON.parse(localStorage.getItem('mf_kpi_secs')||'null');if(!s)return DEF_SECS;const merged=[...s];DEF_SECS.forEach(d=>{if(!merged.find(m=>m.id===d.id))merged.push(d);});return merged;}catch(e){return DEF_SECS;}
  });
  // Cross-device sync (2026-08-04) — mf_kpi_secs was localStorage-only, so tile visibility
  // (e.g. Labor on/off) silently diverged per device with no way to reconcile. Supabase is
  // the source of truth once it responds; localStorage stays as the instant-paint cache
  // (same architecture as every other client-cache-fallback-only setting per CLAUDE.md).
  React.useEffect(()=>{
    let live=true;
    loadUserSetting('kpi_secs').then(remote=>{
      if(!live||!Array.isArray(remote)||!remote.length) return;
      const merged=[...remote];DEF_SECS.forEach(d=>{if(!merged.find(m=>m.id===d.id))merged.push(d);});
      setSecs(merged);
      try{localStorage.setItem('mf_kpi_secs',JSON.stringify(merged));}catch{}
    }).catch(()=>{});
    return ()=>{live=false;};
  },[]);
  const [showSecCfg,setShowSecCfg] = React.useState(false);
  const [lbMetric,setLbMetric] = React.useState('sales'); // leaderboard selected metric
  const [pulseView,setPulseView] = React.useState('bullet'); // District Pulse selected chart view (bullet/scorecard/gauge)
  const saveSecs = s=>{setSecs(s);try{localStorage.setItem('mf_kpi_secs',JSON.stringify(s));}catch{};saveUserSetting('kpi_secs',s).catch(()=>{});};
  // ── Per-section collapse (mobile, session-only) ───────────────
  const [collapsedSecs, setCollapsedSecs] = React.useState({});
  const collapseToggle = id => setCollapsedSecs(p => ({...p, [id]: !p[id]}));
  const collBtn = id => btn({
    style:{fontSize:'12px',background:'none',border:'none',color:'var(--text3)',
      cursor:'pointer',padding:'4px 8px',borderRadius:3,flexShrink:0,
      minWidth:32,minHeight:32,display:'flex',alignItems:'center',justifyContent:'center',
      touchAction:'manipulation'},
    onClick:e=>{e.stopPropagation();collapseToggle(id);},
    title:collapsedSecs[id]?'Expand section':'Collapse section'
  },collapsedSecs[id]?'▸':'▾');
  // ── Daybreak tile-header redesign (owner follow-up, 2026-12-09) ─────────────
  // The first AAG pass (v6.021) left these ~9 identical "icon + bold label" bars untouched
  // because none of them matched the Eyebrow+PageTitle idiom cleanly. Owner then explicitly
  // authorized a real redesign here, not another opportunistic 1:1 swap -- so this is a genuine
  // structural change, not a recolor: an icon CHIP (var(--adim) tint, was a bare emoji glyph), a
  // colored left accent rule on the whole bar (var(--amber), was none), and a circular nav-arrow
  // chip (was plain "→" text). All three are real theme tokens already used elsewhere in this
  // file, so the difference shows in every theme/color-mode, not just one -- and none of them is
  // a hardcoded white-alpha color, per the standing rgba-white-alpha rule.
  // Deliberately single-row, not the two-line Eyebrow+PageTitle shape: at 9 instances in this
  // dense grid, going two-line would cost real vertical density and none of these sections has a
  // distinct "eyebrow" context string worth a second line (unlike e.g. Time Off's "Your direct
  // reports" / "My Team"). This adapts the two-line IDEA (small accent element + bold title)
  // into a compact single-row shape instead. See memory/plan-daybreak-rollout-2026-12-09.md.
  // `extra` is the per-section badges/tags (freshness tag, vs-LY delta, stale flag, etc.) that
  // already varied section to section -- passed through unchanged, only the chrome around them
  // is new. `onClick` absent (e.g. District Pulse) renders with no nav chip, same as before.
  // 5th pass (2026-12-09): delegates to the module-level `cardHead()` (added this pass for the 11
  // front-door/always-on tiles) instead of hand-rolling the identical icon-chip/accent-bar markup
  // a second time in this same file -- one render path for the icon chip + left accent, so the
  // two tile families (this single-row section-header shape, and the front-door tiles' two-line
  // title+subtitle shape) can never visually drift apart again. The collapse button and nav-arrow
  // chip are section-header-specific (collBtn closes over this component's own collapsedSecs
  // state), so they stay here, passed through as `extra`.
  const tileHead = ({icon,label,onClick,id,extra}) => cardHead({
    icon, title: label, onClick,
    extra: [...(extra||[]),
      onClick&&div({style:{width:18,height:18,borderRadius:'50%',border:'1px solid var(--amber)',
        display:'flex',alignItems:'center',justifyContent:'center',fontSize:'9px',color:'var(--amber)',flexShrink:0}},'→'),
      collBtn(id)]
  });
  const toggleSec = id=>saveSecs(secs.map(s=>s.id===id?{...s,on:!s.on}:s));
  const moveSec = (id,dir)=>{
    const idx=secs.findIndex(s=>s.id===id);if(idx<0)return;
    const n=[...secs];const to=idx+dir;if(to<0||to>=n.length)return;
    [n[idx],n[to]]=[n[to],n[idx]];saveSecs(n);
  };

  // ── Edit Layout: drag-to-reorder ───────────────────────────────
  // Owner ask (2026-12-14, verbatim): "let's make it where any panel can be arranged in any
  // order... You could use the mechanics used in the equipment layout if you can figure out how
  // to wire it." Reuses equipment-layout.js's startDrag TECHNIQUE verbatim in spirit -- pointer
  // events, a floating ghost div that follows the cursor via document.body + fixed positioning,
  // document.elementFromPoint() hit-testing under the cursor -- but the DROP LOGIC is different
  // on purpose: equipment layout drops an item into one of several FIXED named zones
  // (data-zone); this is classic LIST reorder (nearest tile + before/after by cursor position),
  // so it hit-tests `[data-sec-id]` instead and splices into `secs`' own array. Commits through
  // the exact existing saveSecs -- same mf_kpi_secs/kpi_secs round-trip moveSec/toggleSec already
  // use, no new storage mechanism. Only reachable from the drag handle this file renders in edit
  // mode (showSecCfg), on an already-`on` grid tile -- see dragWrapTile below.
  const [draggingSecId,setDraggingSecId] = React.useState(null);
  const [dragInsert,setDragInsert] = React.useState(null); // {id, before} — which tile's edge the ghost is nearest
  // Nearest-center hit test among every currently-rendered draggable tile, tie-broken by
  // reading order (same row: left/right by x; different row: by y) -- simple and good enough
  // for an auto-fill grid whose row heights vary by content, without needing to read computed
  // grid-template geometry to know which tiles share a row.
  const nearestSecSlot = (x,y,excludeId) => {
    const els = Array.from(document.querySelectorAll('[data-sec-id]'));
    let best=null, bestD=Infinity;
    for (const el of els) {
      const sid = el.getAttribute('data-sec-id');
      if (sid===excludeId) continue;
      const r = el.getBoundingClientRect();
      const cx=r.left+r.width/2, cy=r.top+r.height/2;
      const d=(cx-x)*(cx-x)+(cy-y)*(cy-y);
      if (d<bestD) { bestD=d; best={id:sid,cx,cy}; }
    }
    if (!best) return null;
    const before = Math.abs(y-best.cy)>8 ? (y<best.cy) : (x<best.cx);
    return {id:best.id, before};
  };
  const commitSecReorder = (dragId,target) => {
    if (!target || target.id===dragId) return;
    const order = secs.map(s=>s.id).filter(id=>id!==dragId);
    let idx = order.indexOf(target.id);
    if (idx<0) return;
    if (!target.before) idx+=1;
    order.splice(idx,0,dragId);
    const reordered = order.map(oid=>secs.find(s=>s.id===oid)).filter(Boolean);
    saveSecs(reordered); // save-on-drop, same immediacy as toggleSec/moveSec — no separate "Save" step
  };
  const startSecDrag = (e,id) => {
    e.preventDefault(); e.stopPropagation();
    const info = secs.find(s=>s.id===id);
    if (!info) return;
    setDraggingSecId(id);
    const ghost = document.createElement('div');
    ghost.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;opacity:.92;'
      + 'transform:translate(-50%,-130%) scale(1.03);background:var(--surf2);border:1px solid var(--bdr2);'
      + 'border-radius:6px;padding:5px 10px;font-size:11px;color:var(--text);box-shadow:0 8px 24px rgba(0,0,0,.5);'
      + 'display:flex;align-items:center;gap:6px;white-space:nowrap;';
    ghost.innerHTML = '<span>'+(info.icon||'▦')+'</span><span>'+info.label+'</span>';
    document.body.appendChild(ghost);
    const move=(x,y)=>{ghost.style.left=x+'px';ghost.style.top=y+'px';};
    move(e.clientX,e.clientY);
    let lastKey='';
    function onMove(ev) {
      move(ev.clientX,ev.clientY);
      ghost.style.display='none';
      document.elementFromPoint(ev.clientX,ev.clientY); // keep parity with equipment-layout's pattern (hides ghost before hit-testing)
      ghost.style.display='';
      const target = nearestSecSlot(ev.clientX,ev.clientY,id);
      const key = target ? target.id+(target.before?'b':'a') : '';
      if (key!==lastKey) { lastKey=key; setDragInsert(target); }
    }
    function onUp(ev) {
      document.removeEventListener('pointermove',onMove);
      document.removeEventListener('pointerup',onUp);
      ghost.remove();
      const target = nearestSecSlot(ev.clientX,ev.clientY,id);
      setDraggingSecId(null);
      setDragInsert(null);
      commitSecReorder(id,target);
    }
    document.addEventListener('pointermove',onMove);
    document.addEventListener('pointerup',onUp);
  };
  // Wraps an already-rendered grid tile with a visible drag handle + insertion-point indicator,
  // only while showSecCfg (edit mode) is on. Reads the tile's own React key as its DEF_SECS id --
  // reorderGridChildren() above guarantees every node reaching here has one. A falsy node (tile
  // toggled off) or one with no key passes through untouched.
  // Plain loading state for a grid tile whose inputs haven't all landed (third-check fix, 2026-12-15,
  // Duet cards 1/8). The page used to render every tile against whatever subset of `ds` existed at
  // that instant, so a returning load showed "$0 / 0.00% / No data loaded / ? / N stores at red model
  // health" and then re-rendered with different numbers as T1/T2/T3 landed -- different on every load.
  // Core tiles (sales/labor/controls/digital) read only T1 + T3 + the standalone labor/settings merges (`coreReady`);
  // everything else also reads T2 streams (targets/FOB/forecast/schedule/graded visits) and waits for
  // `homeReady`. The tile keeps its title + position, so the layout never jumps when it fills in.
  const gateAagTile = node => {
    if (!node || node.key==null) return node;
    const id = node.key;
    // `loadStalled` (the 150 s watchdog): stop hiding tiles -- show what ds holds, under the banner below.
    const needs = loadStalled || (AAG_CORE_TILE_IDS.has(id) ? coreReady : AAG_CONTROLS_TILE_IDS.has(id) ? (coreReady&&controlsReady) : (AAG_ALWAYS_LIVE_TILE_IDS.has(id) ? true : homeReady));
    if (needs) return node;
    // Cached-first: paint the tile from the restored ds, ALWAYS with its as-of label (never a cached number styled as
    // live); the label and wrapper vanish when the tile's own gate opens and `needs` turns true above.
    if (cachedAsOf && (stores||[]).length>0 && aagCachedTileOk(id, ds)) {
      return div({key:id,'data-aag-cached':id,style:{display:'flex',flexDirection:'column',gap:4,minWidth:0}},
        div({'data-aag-cached-label':id,style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',letterSpacing:'.3px',
          padding:'0 4px'}},'As of '+formatAsOf(cachedAsOf)+', updating'),
        node);
    }
    const info = secs.find(s=>s.id===id);
    // Calm placeholder: greyed tile with its title, no per-tile "Loading…" text (one status line says it once).
    return div({key:id,'data-aag-loading':id,'aria-busy':'true',style:{background:'var(--surf2)',border:'.5px solid var(--bdr)',borderRadius:RC,
      padding:'14px 16px',display:'flex',alignItems:'center',gap:8,color:'var(--text3)',fontSize:'11px',minHeight:64,opacity:.7,
      gridColumn:FULL_WIDTH_SEC_IDS.has(id)?'1 / -1':undefined}},
      span(null,(info&&info.icon)||'⏳'),
      span({style:{fontWeight:700,color:'var(--text2)'}},(info&&info.label)||id));
  };
  const dragWrapTile = node => {
    if (!node) return node;
    const id = node.key;
    if (id==null) return node;
    const isDragging = draggingSecId===id;
    const insBefore = dragInsert && dragInsert.id===id && dragInsert.before;
    const insAfter = dragInsert && dragInsert.id===id && !dragInsert.before;
    return div({key:id,'data-sec-id':id,style:{position:'relative',
      gridColumn:FULL_WIDTH_SEC_IDS.has(id)?'1 / -1':undefined,
      opacity:isDragging?.35:1,transition:'opacity .15s',
      outline:'1.5px dashed var(--bdr2)',outlineOffset:3,borderRadius:10}},
      insBefore&&div({style:{position:'absolute',top:-9,left:4,right:4,height:3,
        background:'var(--amber)',borderRadius:2,zIndex:6}}),
      insAfter&&div({style:{position:'absolute',bottom:-9,left:4,right:4,height:3,
        background:'var(--amber)',borderRadius:2,zIndex:6}}),
      div({style:{position:'absolute',top:-11,right:10,zIndex:6,
        background:'var(--amber)',color:'var(--navy)',fontSize:'9px',fontWeight:700,
        padding:'3px 9px',borderRadius:12,cursor:isDragging?'grabbing':'grab',
        display:'flex',alignItems:'center',gap:4,boxShadow:'0 2px 6px rgba(0,0,0,.3)',
        touchAction:'none',userSelect:'none'},
        onPointerDown:e=>startSecDrag(e,id),
        title:'Drag to reorder'},
        '⠿ Drag'),
      node
    );
  };

  // ── Action checklist ─────────────────────────────────────────
  const [cl,setCl] = React.useState(()=>{
    try{return JSON.parse(localStorage.getItem('mf_checklist_v2')||'[]');}catch(e){return [];}
  });
  const [showArchive,setShowArchive] = React.useState(false);
  const saveCl = c=>{setCl(c);localStorage.setItem('mf_checklist_v2',JSON.stringify(c));};

  // #171 — was one pooled Math.max across 5 feeds (manual laborRows included), so the
  // alert only fired once EVERY feed was stale at once. lifelenz_schedules went dark 6
  // days and sales_ledger_daily 5 days, both invisible here because a sibling feed
  // stayed fresh and the pool used its date. worstStream() checks each auto stream
  // independently and names the worst one; manual laborRows is excluded entirely (a
  // stale device-local upload must never mask an auto stream going dark) and LifeLenz
  // is clamped to <=today rather than dropped, so its forward schedule can't skew it.
  //
  // Defined here, ABOVE autoItems, and consumed by BOTH autoItems and ruleComment below —
  // a single memo, not two call sites deriving the same value from two separately-
  // maintained dep arrays (autoItems originally called worstStream(ds,today) directly with
  // a dep array that only tracked ds?.laborRows?.length — the one stream the fix
  // deliberately excludes — so the checklist alert computed once against whatever ds
  // looked like before the async ops/email streams landed, and never revisited: #171's
  // primary user-facing output could silently never fire).
  //
  // Found recurring live 2026-11-30 (owner, "LifeLenz Attendance is 9 days old" persisting
  // through a hard refresh): the fix above hand-listed 10 dsFields that existed in STREAMS at
  // the time, but STREAMS has grown to 29+ entries since (lifelenzAttendance, scheduleVariance,
  // complianceAudit, employeePerformance, lifelenzDar, forecastWeekCache, hmeDt, squadle,
  // securityEvents, and more) with none of the new ones ever added here — the exact same #171
  // bug class, reintroduced by omission rather than by design. A stream missing from this list
  // can still populate `ds` fine (its own loader is unaffected) but this memo never re-runs when
  // it does, so the checklist freezes on whatever verdict existed at the FIRST render where that
  // field happened to be stale or absent, and never updates again -- indistinguishable from a
  // real stuck auto-sync to the person looking at it. Fixed by deriving the deps from STREAMS
  // itself (same fixed-length array every render, since STREAMS is a module-level constant) so
  // a future stream addition is automatically covered and this can't drift a third time.
  //
  // `today` is deliberately NOT in the deps: it's `new Date()` (line ~239), a fresh
  // reference every render, which would defeat memoization entirely and make worstStream
  // walk all ten streams on every render. Matches the sibling latestLab/dataAge memo
  // below, which omits it for the same reason.
  //
  // 🔴 FOUND LIVE 2026-12-13 (owner report: "LifeLenz labor/schedule is 21 days old" while the
  // real pull had run successfully that same morning, confirmed via the GitHub Actions API --
  // 28/28 stores upserted fresh rows hours earlier). `.length` is the WRONG freshness signal for
  // any delta-merged stream: `_stLifelenz`'s watermark sync calls mergeLifelenzScheduleDelta(),
  // which keys its Map by `loc + '|' + date` -- a delta row for a (loc,date) pair ALREADY in the
  // cached array REPLACES it in place, and the sliding 180-day-back/30-day-fwd window means one
  // row typically ages out of the back edge for every one added at the front edge. Net result:
  // `ds.schedRows.length` is normally IDENTICAL before and after a perfectly healthy daily sync --
  // so this memo's dependency never changes, it never re-runs, and the banner freezes on whatever
  // verdict existed at the FIRST render where schedRows' length last happened to differ (21 days
  // ago, in the reported incident), silently masking every real sync since. The exact same #171/
  // 2026-11-30 bug CLASS (a dependency array that can't see a real change), a different root
  // cause (same-length in-place replacement, not a missing field) -- so the fix also has to be
  // different: depend on the array's own REFERENCE, not a derived number. `setDs` always
  // constructs a brand-new array for a field it touches (even when every element is "the same"
  // and the count doesn't move), so `Object.is` on the reference itself changes on every real
  // sync, delta or full-replace, length-changing or not -- the one signal that can't go stale this
  // way. See memory/finding-ataglance-worstauto-length-dep-2026-12-13.md.
  const worstAuto=React.useMemo(()=>worstStream(ds,today),
    [...STREAMS.map(s=>ds?.[s.dsField]), ds?.streamsLoading]);

  // Auto-generate checklist items from app state
  const autoItems = React.useMemo(()=>_mark('compute:autoItems',()=>{
    const items=[];
    // Third-check fix (2026-12-15, Duet card 8): derive NO alerts until the loader has settled --
    // before that, "N stores at red model health", "N stores missing this week's projection commit"
    // and "<stream> is an unknown amount of time old" are artifacts of streams that simply haven't
    // landed yet (measured: "27 stores at red model health" / "unknown amount of time (no usable
    // date on record) old" on a still-loading page), not findings. The stale-STREAM alert needs every
    // T2 stream (stream-freshness.js reads ~24 of them), so it waits for `allStreamsReady`.
    if(!homeReady) return items;
    const worst = allStreamsReady ? worstAuto : null;
    if(worst?.severity==='crit') items.push({id:'auto_data_stale',priority:'high',
      text:worst.label+' '+staleSentence(worst,'old')+' — auto-sync may be down',
      detail:'Check the daily pull (Signals → Sync), or upload an Operations Report as fallback.'});
    else if(worst?.severity==='warn') items.push({id:'auto_data_warn',priority:'medium',
      text:worst.label+' '+staleSentence(worst,'old')+' — verify auto-sync',detail:''});
    // Owner decision 2026-11-09 (Rolling Forecast — Commit & Drift): re-pointed from the old
    // single-overwritten-blob lockedProjections (user_settings/org_config 'locked_projections')
    // to forecast_commits -- same slot, same checklist shape, Lock→Commit label only. weekly
    // commits are keyed by the Monday of the week (schema's own convention, deliberately
    // independent of settings.weekStartDay -- see scripts/forecast-rolling-capture.mjs), so this
    // no longer needs the wsd/ws/wsKey lock-week math the old blob required.
    const committedSet=new Set(weeklyCommittedLocs||[]);
    const uncommitted=allLocs.filter(loc=>!committedSet.has(loc));
    if(uncommitted.length>0) items.push({id:'auto_locks',priority:'high',
      text:uncommitted.length+' store'+(uncommitted.length>1?'s':'')+' missing this week\'s projection commit',
      detail:uncommitted.map(l=>STORE_NAMES[l]||l).join(', ')});
    // Guard null scores: `null < 50` is true in JS, so an insufficient-data store used to
    // count as red here while the header (which skips null) didn't — the 1-vs-2 mismatch.
    const redStores=allLocs.filter(loc=>{const s=modelHealthScore(loc,ds,settings).score;return s!=null&&s<50;});
    if(redStores.length>0) items.push({id:'auto_red_health',priority:'high',
      text:redStores.length+' store'+(redStores.length>1?'s':'')+' at red model health',
      detail:redStores.map(l=>STORE_NAMES[l]||l).join(', ')});
    // "N stores need Dialed-In calibration (>30 days)" removed here (owner-directed 2026-11-09,
    // DI Calibration automation): that was purely a staleness nudge — di-calibration-run.mjs now
    // recalibrates on drift weekly and district-wide monthly regardless, so every store's
    // calibration age is already bounded without anyone needing to act on this checklist. The
    // red-model-health item right above this is a DIFFERENT, still-live signal (an actual bad
    // score, not a stale-calibration staleness clock) and stays exactly as-is — per the owner's
    // own framing, "take away references... unless something is wrong and needs to be deep
    // dived" keeps anything that means something is still wrong, drops anything that only meant
    // "this hasn't run in a while."
    return items;
  }),[worstAuto,homeReady,allStreamsReady,ds?.laborRows?.length,allLocs,settings,weeklyCommittedLocs]);

  const activeCl=cl.filter(c=>!c.archivedAt);
  const archivedCl=cl.filter(c=>c.archivedAt);
  const activeAutoItems=autoItems.filter(ai=>!cl.find(c=>c.id===ai.id&&c.archivedAt&&(today-new Date(c.archivedAt))<86400000));
  const allActiveItems=[...activeAutoItems,...activeCl.filter(c=>!c.id.startsWith('auto_'))];

  const archiveItem=id=>{
    const now=new Date().toISOString();
    // For auto items: add to cl with archivedAt
    if(id.startsWith('auto_')){
      const existing=cl.find(c=>c.id===id);
      if(existing) saveCl(cl.map(c=>c.id===id?{...c,archivedAt:now}:c));
      else saveCl([...cl,{id,archivedAt:now,text:autoItems.find(a=>a.id===id)?.text||'',isAuto:true}]);
    } else {
      saveCl(cl.map(c=>c.id===id?{...c,archivedAt:now}:c));
    }
  };
  const restoreItem=id=>saveCl(cl.map(c=>c.id===id?{...c,archivedAt:null}:c));
  const deleteItem=id=>saveCl(cl.filter(c=>c.id!==id));

  // ── Aggregation helpers ───────────────────────────────────────

  // effectiveDateRange: use toolbar period if it has data, otherwise fall
  // back to most recent 30 days of loaded data so tiles always show content.
  const effectiveDateRange = React.useMemo(()=>_mark('compute:effectiveDateRange',()=>{
    if(!dateRange?.s) return dateRange;
    // Auto-aware (Notes: Jul-2026). The old check only looked at manual laborRows, so once
    // manual uploads stopped it fell back to a 30-day window ending at the LAST MANUAL date
    // (~Jul 15) — pinning every At-A-Glance tile to "as of 7/15" even though the auto DAR /
    // emailed streams were current. Now treat the selected range as populated when ANY
    // current-window stream (manual OR auto DAR OR Daily Glimpse) has a day in it, and if it
    // genuinely has none, anchor the fallback to the FRESHEST date across all of them.
    const _t=d=>d instanceof Date?d.getTime():new Date(d).getTime();
    const inSel=r=>r.date&&_t(r.date)>=_t(dateRange.s)&&_t(r.date)<=_t(dateRange.e);
    const streams=[ds?.laborRows,ds?.qsrActSummaryRows,ds?.glimpseRows];
    const hasData=streams.some(arr=>(arr||[]).some(inSel));
    if(hasData)return{...dateRange,isFallback:false};
    const dates=streams.flatMap(arr=>(arr||[]).map(r=>r.date)).filter(Boolean).map(_t).filter(t=>!isNaN(t));
    if(!dates.length)return{...dateRange,isFallback:false};
    const maxD=new Date(Math.max(...dates));
    const minD=new Date(maxD);minD.setDate(minD.getDate()-29);minD.setHours(0,0,0,0);
    const toD=new Date(maxD);toD.setHours(23,59,59,999);
    return{s:minD,e:toD,isFallback:true,
      fallbackLabel:maxD.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})};
  }),[dateRange,ds?.laborRows?.length,ds?.qsrActSummaryRows?.length,ds?.glimpseRows?.length]);
  // WINDOW-SUM roster (Duet card 5 review, risk 1): allLocs/okLocs/flLocs above are the ACTIVE roster -- right for
  // lists, counts and "X of N". A SUM over effectiveDateRange must also include any closed store that was open on
  // some day of it (18213's Nov 1-9 sales are real November revenue). sumLocs/sumOk/sumFl = active + those, used by
  // every date-window rollup below (sales/labor/service/controls/FOB/digital + the 6-week trend).
  const sumLocs = React.useMemo(
    () => locsForWindow(allLocs, closedLocs, effectiveDateRange?.s, effectiveDateRange?.e, settings?.storeLifecycle, settings?.storeOpenDates),
    [allLocs, closedLocs, effectiveDateRange, settings?.storeLifecycle, settings?.storeOpenDates]);
  const sumOkLocs = React.useMemo(()=>sumLocs.filter(l=>stateOf(l)==='OK'),[sumLocs]);
  const sumFlLocs = React.useMemo(()=>sumLocs.filter(l=>stateOf(l)==='FL'),[sumLocs]);
  // Click-to-expand daily series behind a KPI tile (fresh-eyes role audit, 2026-11-11, §1/§2
  // Q10 — "every current-state KPI tile... shows actual vs. target with no click-through to
  // which specific days drove this... metricSeries already returns the day-by-day series every
  // tile's average is built from; the tile just doesn't expose it."). `drill` names which metric
  // tile is currently expanded; null means no modal is open.
  const [drill, setDrill] = React.useState(null);

  const labInRange = React.useMemo(()=>_mark('compute:labInRange',()=>{
    // FRESHEST-PER-DAY merge, not all-or-nothing (Notes: Jul-2026 "reverts to old date" bug).
    // The old code used ONLY manual rows whenever ANY manual row fell in the range — so a
    // range spanning the last manual upload (e.g. MTD) dropped every auto day AFTER it, and
    // on load the tile flipped from current (auto, before laborRows arrived) back to the last
    // manual date once laborRows loaded. The per-day-Map merge below (auto and manual each fill
    // by (loc,date) key, union of both) is what fixed that — it does NOT depend on which side
    // is last-write-wins, only on both sides being present at all. So (dispatch #223 / issue
    // #362): auto now fills every day AND wins on any day it also covers, per this repo's
    // standing auto-first rule (CLAUDE.md) — manual is last-resort fill only, for a (loc,date)
    // auto doesn't cover yet.
    const inR=r=>r&&r.date&&inRange(r.date,effectiveDateRange);
    const manual=(ds?.laborRows||[]).filter(inR);
    const auto=(ds?.qsrActSummaryRows||[]).filter(inR);
    const k=r=>String(r.loc)+'|'+(r.date instanceof Date?r.date.toISOString().slice(0,10):String(r.date).slice(0,10));
    const m=new Map();
    for(const r of manual) m.set(k(r),r);   // manual fills any day auto doesn't cover
    for(const r of auto)   m.set(k(r),r);   // auto wins on any day it also covers
    return [...m.values()];
  }),[ds?.laborRows?.length,ds?.qsrActSummaryRows?.length,effectiveDateRange]);

  // True during the post-reload load race: the core daily streams haven't populated ds
  // yet (App.js loads them from Supabase a beat after first paint). Lets a tile show
  // "Loading…" instead of "No data for this period" — the latter reads as "nothing
  // exists" when the data is simply still in flight (the blank-Sales-tile-on-reload report).
  // Third-check fix (2026-12-15, Duet card 8): ALSO true until App.js's startup loader has committed
  // its T1 + T3 flushes (`coreReady`). The old "all six arrays empty" test alone went false the
  // moment ANY cached/partial array appeared -- so a half-loaded ds read as "loaded" and the tiles
  // showed "No data loaded" / $0 / 0.00% against it. `coreReady` is the real "the loader has
  // delivered" signal; the empty check stays as the belt-and-braces second half.
  const coreStreamsLoading=React.useMemo(()=>{
    if(!coreReady&&!loadStalled) return true;
    const n=k=>(ds?.[k]?.length||0);
    return (n('laborRows')+n('qsrActSummaryRows')+n('opsRows')+n('glimpseRows')+n('ctrlRows')+n('salesLedgerRows'))===0;
  },[coreReady,loadStalled,ds?.laborRows?.length,ds?.qsrActSummaryRows?.length,ds?.opsRows?.length,ds?.glimpseRows?.length,ds?.ctrlRows?.length,ds?.salesLedgerRows?.length]);

  // True when labInRange is sourced from QSRSoft auto-sync rather than manual upload
  const usingQsrFallback=React.useMemo(()=>{
    const manual=(ds?.laborRows||[]).filter(r=>inRange(r.date,effectiveDateRange));
    return manual.length===0&&(ds?.qsrActSummaryRows||[]).length>0;
  },[ds?.laborRows?.length,ds?.qsrActSummaryRows?.length,effectiveDateRange]);

  const opsInRange = React.useMemo(()=>
    (ds?.opsRows||[]).filter(r=>inRange(r.date,effectiveDateRange))
  ,[ds?.opsRows?.length,effectiveDateRange]);

  const ctrlInRange = React.useMemo(()=>
    (ds?.ctrlRows||[]).filter(r=>inRange(r.date,effectiveDateRange))
  ,[ds?.ctrlRows?.length,effectiveDateRange]);

  // FOB is monthly data (dated the 1st of each month).
  // Always show the most recent available month — don't filter by the weekly dateRange.
  const fobRecent = React.useMemo(()=>_mark('compute:fobRecent',()=>{
    const rows=(ds?.fobRows||[]).filter(r=>!isBlankFobRow(r));
    if(!rows.length)return [];
    const dates=rows.map(r=>r.date).filter(Boolean);
    if(!dates.length)return [];
    const maxDate=new Date(Math.max(...dates));
    return rows.filter(r=>r.date&&
      r.date.getFullYear()===maxDate.getFullYear()&&
      r.date.getMonth()===maxDate.getMonth());
  }),[ds?.fobRows?.length]);
  // Auto FOB fallback from qsr_fob → percentages of Product Net Sales. Each FOB
  // component = component_amt / prodSalesAmt (FOB total excludes Disc/Coupon,
  // reference only). P&L Food/Paper Cost = (begin + purchases + adjustments +
  // transfers − promotions − end) / prodSalesAmt — confirmed against the report
  // (store 5985: base food 22.7%, P&L food 27.3%). NOTE: qsr_fob is month-to-date,
  // so this shows current running MTD cost. Manual FOB Report takes precedence.
  const fobAuto = React.useMemo(()=>_mark('compute:fobAuto',()=>{
    const rows=ds?.qsrFobRows||[];
    if(!rows.length) return [];
    const byLoc=new Map();
    for(const r of rows){
      const d=r.date instanceof Date?r.date:new Date(r.date+'T00:00:00');
      const ex=byLoc.get(String(r.loc));
      if(!ex||d>ex._d) byLoc.set(String(r.loc),{...r,_d:d});
    }
    const pct=(n,s)=>s>0&&n!=null?n/s:null;
    return [...byLoc.values()].map(r=>{
      const s=r.prodSalesAmt||0;
      const fobAmt=(r.rawWasteAmt||0)+(r.compWasteAmt||0)+(r.condimentsAmt||0)+(r.empMgrMealsAmt||0)+(r.statVarianceAmt||0)+(r.unexplainedAmt||0);
      const foodCost=(r.pnlFoodCostBegin||0)+(r.pnlFoodCostPurchases||0)+(r.pnlFoodCostAdjustments||0)+(r.pnlFoodCostTransfers||0)-(r.pnlFoodCostPromotions||0)-(r.pnlFoodCostEnd||0);
      const paperCost=(r.pnlPaperCostBegin||0)+(r.pnlPaperCostPurchases||0)+(r.pnlPaperCostAdjustments||0)+(r.pnlPaperCostTransfers||0)-(r.pnlPaperCostPromotions||0)-(r.pnlPaperCostEnd||0);
      return {loc:String(parseInt(r.loc,10)),date:r._d, // qsr_fob loc is zero-padded — normalize to match allLocs
        fobPct:pct(fobAmt,s), baseFoodPct:pct(r.totalBaseFood,s),
        rawWaste:pct(r.rawWasteAmt,s), compWaste:pct(r.compWasteAmt,s),
        condiment:pct(r.condimentsAmt,s), empMeal:pct(r.empMgrMealsAmt,s),
        statVar:pct(r.statVarianceAmt,s), unexplained:pct(r.unexplainedAmt,s),
        discCoupon:pct(r.discountCouponsAmt,s),
        pLFoodPct:pct(foodCost,s), pLPaperPct:pct(paperCost,s), _auto:true};
    });
  }),[ds?.qsrFobRows?.length]);
  const fobInRange = fobRecent.length?fobRecent:fobAuto; // manual FOB Report first, else auto qsr_fob (per-store)

  // Dollar-weighted FOB roll-up from qsr_fob raw amounts. The TRUE grouped average
  // is Σ(component $) / Σ(Prod Net Sales $), NOT a straight average of store %s —
  // a high-volume store must pull the average more than a low-volume one. Both the
  // current MTD and the last completed month come from qsr_fob (each month's final
  // row = that month's actual), so both periods are accurate and from one source.
  const fobByMonth = React.useMemo(()=>_mark('compute:fobByMonth',()=>{
    // 2026-12-10 fix (owner report, live production): a qsr_fob pull regression left
    // prod_sales_amt null on the newest snapshot for ~all stores (confirmed live: 27/28
    // stores null on 2026-11-30, dollar-cost fields still populated and growing normally).
    // Before this fix, "latest row wins" picked that null-sales snapshot for every store,
    // and fobAgg() below sums raw $ costs across ALL stores' latest rows independently of
    // summing prodSalesAmt — so a store's real cost dollars landed in the numerator while
    // contributing 0 to the sales denominator, which (with only the one store nationwide
    // whose feed hadn't broken) produced a false 580%+ FOB%/Base-Food% on the live tile.
    // Fix: never select a snapshot with no sales figure as a store's "latest" — fall back to
    // that store's own most recent snapshot that DOES carry a real prodSalesAmt, so whichever
    // row is chosen keeps its cost $ and its sales $ from the same consistent date. This also
    // means the tile's month-to-date figure can lag behind the true calendar MTD while the
    // upstream pull is broken (verified: falls back to day 17 here) -- less current, but
    // internally consistent, never a nonsense ratio. The upstream sales-field gap itself is a
    // separate data-pipeline issue, not fixed here -- see memory/finding-fob-null-sales-aag-2026-12-10.md.
    const m=new Map(); // loc|YYYY-MM -> latest row that month WITH a real sales figure
    for(const r of (ds?.qsrFobRows||[])){
      if(r.prodSalesAmt==null) continue;
      const d=r.date instanceof Date?r.date:new Date(r.date+'T00:00:00');
      if(isNaN(d))continue;
      const loc=String(parseInt(r.loc,10));
      const ym=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
      const k=loc+'|'+ym;const ex=m.get(k);
      if(!ex||d.getTime()>ex._ms) m.set(k,{...r,loc,_ms:d.getTime(),_ym:ym});
    }
    return [...m.values()];
  }),[ds?.qsrFobRows?.length]);
  const fobPeriods = React.useMemo(()=>_mark('compute:fobPeriods',()=>{
    if(!fobByMonth.length) return null;
    const yms=[...new Set(fobByMonth.map(r=>r._ym))].sort();
    const curYM=yms[yms.length-1],priorYM=yms.length>1?yms[yms.length-2]:null;
    const lbl=ym=>ym?new Date(ym+'-01T12:00:00').toLocaleDateString('en-US',{month:'short'}):null;
    return {curYM,priorYM,curLabel:lbl(curYM),priorLabel:lbl(priorYM),
      cur:fobByMonth.filter(r=>r._ym===curYM),
      prior:priorYM?fobByMonth.filter(r=>r._ym===priorYM):[]};
  }),[fobByMonth]);
  // Dollar-weighted aggregate over a set of qsr_fob raw rows.
  const fobAgg = (rows)=>{
    if(!rows||!rows.length) return null;
    const S=f=>rows.reduce((a,r)=>a+(r[f]||0),0);
    const sales=S('prodSalesAmt');const p=n=>sales>0?n/sales:null;
    const fobAmt=S('rawWasteAmt')+S('compWasteAmt')+S('condimentsAmt')+S('empMgrMealsAmt')+S('statVarianceAmt')+S('unexplainedAmt');
    const food=S('pnlFoodCostBegin')+S('pnlFoodCostPurchases')+S('pnlFoodCostAdjustments')+S('pnlFoodCostTransfers')-S('pnlFoodCostPromotions')-S('pnlFoodCostEnd');
    const paper=S('pnlPaperCostBegin')+S('pnlPaperCostPurchases')+S('pnlPaperCostAdjustments')+S('pnlPaperCostTransfers')-S('pnlPaperCostPromotions')-S('pnlPaperCostEnd');
    return {sales,fobPct:p(fobAmt),baseFoodPct:p(S('totalBaseFood')),
      rawWaste:p(S('rawWasteAmt')),compWaste:p(S('compWasteAmt')),condiment:p(S('condimentsAmt')),
      empMeal:p(S('empMgrMealsAmt')),statVar:p(S('statVarianceAmt')),unexplained:p(S('unexplainedAmt')),
      discCoupon:p(S('discountCouponsAmt')),pLFoodPct:p(food),pLPaperPct:p(paper)};
  };

  // Service + Controls: prefer the selected date range; fall back to the most
  // recent available week when no data exists for the current period.
  const _recentWeek = (rows) => {
    if(!rows.length) return {rows:[],isStale:false,label:null};
    const inR = rows.filter(r=>inRange(r.date,effectiveDateRange));
    if(inR.length) return {rows:inR,isStale:false,label:null};
    const maxD = new Date(Math.max(...rows.map(r=>r.date)));
    const wkStart = new Date(maxD); wkStart.setDate(maxD.getDate()-6);
    const recent = rows.filter(r=>r.date&&r.date>=wkStart&&r.date<=maxD);
    const lbl = maxD.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'2-digit'});
    return {rows:recent,isStale:true,label:'Most recent: wk of '+lbl};
  };
  const opsEffective  = React.useMemo(()=>_mark('compute:opsEffective',()=>(_recentWeek(ds?.opsRows ||[]))),[ds?.opsRows?.length,effectiveDateRange]);

  // Generic (loc, day) union merge: `primary` wins on any day it covers, `secondary`
  // fills every day `primary` doesn't cover. `primary`/`secondary` are just argument
  // names — they carry no fixed meaning of "manual" or "auto"; each call site below
  // decides which real array it passes as which, per this repo's standing auto-first
  // rule (CLAUDE.md: manual uploads are last-resort fill only, never a primary source).
  const mergeFresh = (primary, secondary) => {
    const k = r => String(r.loc)+'|'+(r.date instanceof Date?r.date.toISOString().slice(0,10):String(r.date).slice(0,10));
    const m = new Map();
    for(const r of (secondary||[])) if(r&&r.date) m.set(k(r),r);
    for(const r of (primary||[]))   if(r&&r.date) m.set(k(r),r); // primary wins on a shared day
    return [...m.values()];
  };

  // Controls: manual Controls sheet merged with the CLEAN auto-synced fields from
  // Daily Glimpse + Cash Sheet (promo, cash O/S, POS overrings, refunds, labor %),
  // since #37, the auto Operations Report cash-sheet for T-Reds Before/After % + drawer
  // opens (loadOpsCashSheet derives these net-sales-weighted, same math as discPct), and
  // since 2026-08-04, the auto DAR TPPH (real transactions ÷ actual punched hours — already
  // reconciled to QSRSoft's own Shift Manager Summary transPerPunchedHour figure, see the
  // `tpph` derivation in loadQsrActSummary/supabase.js). Act vs Need still has no clean auto
  // equivalent — DAR's `total_needed_hours` uses a different "need" methodology than the
  // Controls Report's own Act vs Need column, unverified against a real number, so it stays
  // manual-only rather than shipping an unreconciled guess.
  const ctrlAuto = React.useMemo(()=>_mark('compute:ctrlAuto',()=>{
    const byKey=new Map();
    const kk=r=>String(r.loc)+'|'+(r.date instanceof Date?r.date.toISOString().slice(0,10):String(r.date).slice(0,10));
    for(const g of (ds?.glimpseRows||[])){
      byKey.set(kk(g),{loc:g.loc,date:g.date,
        promoPct:g.promoPct,promoAmt:g.promoAmt,
        cashOSPct:g.cashOSPct,cashOSAmt:g.cashOS,
        posOverCnt:g.posOverCnt,posOverAmt:g.posOverAmt,
        laborPct:g.laborPct});
    }
    for(const c of (ds?.cashRows||[])){
      const key=kk(c);const ex=byKey.get(key)||{loc:c.loc,date:c.date};
      byKey.set(key,{...ex,
        cashOSPct:ex.cashOSPct??c.cashOSPct,cashOSAmt:ex.cashOSAmt??c.cashOS,
        posOverCnt:ex.posOverCnt??c.posOverCnt,posOverAmt:ex.posOverAmt??c.posOverAmt,
        cashRefCnt:c.cashRefCnt,cashRefAmt:c.cashRefAmt,
        cashlessRefCnt:c.cashlessRefCnt,cashlessRefAmt:c.cashlessRefAmt});
    }
    for(const o of (ds?.opsCashRows||[])){
      const key=kk(o);const ex=byKey.get(key)||{loc:o.loc,date:o.date};
      byKey.set(key,{...ex,
        tRedBPct:ex.tRedBPct??o.tRedBPct,tRedAPct:ex.tRedAPct??o.tRedAPct,
        drawerOpens:ex.drawerOpens??o.drawerOpens,
        // T-Red counts + refund counts/$ (2026-08-04) — same auto-fresh backstop pattern as the
        // T-Red percents above; these were still manual-Controls-only, reading 0 with no upload.
        tRedACnt:ex.tRedACnt??o.tRedACnt,tRedBCnt:ex.tRedBCnt??o.tRedBCnt,
        cashRefCnt:ex.cashRefCnt??o.cashRefCnt,cashRefAmt:ex.cashRefAmt??o.cashRefAmt,
        cashlessRefCnt:ex.cashlessRefCnt??o.cashlessRefCnt,cashlessRefAmt:ex.cashlessRefAmt??o.cashlessRefAmt,
        // Cash O/S % + $ (2026-08-04 follow-up) — missed in the first pass. Unlike the other
        // opsCashRows fields above, this one OVERRIDES glimpseRows/cashRows rather than only
        // filling gaps: both those layers already SET cashOSPct/cashOSAmt (often to exactly 0,
        // not undefined) whenever they have any row for the day, so the usual `ex.field??o.field`
        // gap-fill pattern would keep a stale/wrong 0 instead of the real opsCashRows number.
        // qsr_cash_sheet's cash_over_or_short is the same field EOM Supervisor's Cash +/- fix
        // (v4.796) already verified exact-to-the-penny against real QSRSoft data — treat it as
        // authoritative here too, same trust order.
        cashOSPct:o.cashOSPct??ex.cashOSPct,cashOSAmt:o.cashOSAmt??ex.cashOSAmt});
    }
    for(const q of (ds?.qsrActSummaryRows||[])){
      const key=kk(q);const ex=byKey.get(key)||{loc:q.loc,date:q.date};
      byKey.set(key,{...ex, tpph:ex.tpph??q.tpph});
    }
    // OT hours/$ (2026-08-04) — qsr_labor_summary's over_time_total_hours/_dollars, already
    // pulled by ops-pull and already aliased to otHrs/otDollar by loadOpsLaborSummary, but never
    // merged into ctrlAuto — Controls & Integrity's OT Hours read manual-ctrlRows-only (0 with
    // no upload) even with real auto OT data available.
    for(const l of (ds?.opsLaborRows||[])){
      const key=kk(l);const ex=byKey.get(key)||{loc:l.loc,date:l.date};
      byKey.set(key,{...ex, otHrs:ex.otHrs??l.otHrs,otDollar:ex.otDollar??l.otDollar});
    }
    // T-Red field-level backfill from ctrlRows (2026-12-14, owner report: T-Red showing
    // "paused" on dates well past the Nov 17 qsr_cash_sheet freeze). ctrlRows is no longer
    // manual-upload-only: since the 2026-11-30 'ops_report' email-parse HANDLER (dispatch
    // #33/#34), it's also populated automatically from the owner's emailed Operations Report
    // every day the pull runs (confirmed live: ctrl_rows max date 2026-12-13, vs qsr_cash_sheet
    // frozen at 2026-11-17) — same auto-fresh trust tier as glimpseRows/cashRows above, not the
    // lower-trust "fill a day auto doesn't cover at all" tier ctrlEffective's final
    // mergeFresh(ctrlAuto, ctrlRows) still applies for every OTHER field.
    // Without this loop, a day where glimpseRows/cashRows already produced a ctrlAuto entry (true
    // of nearly every day, since those emails never stopped) permanently loses ctrlRows' T-Red
    // data at the mergeFresh step below — mergeFresh is whole-row, so "auto already covers this
    // day" discards the whole manual/ctrlRows row for that day, T-Red fields included, even
    // though ctrlAuto's own T-Red fields are undefined (qsr_cash_sheet-sourced, dead since Nov
    // 17). Filling T-Red into ctrlAuto itself, gap-only (ex.field??c.field), fixes this without
    // changing mergeFresh's existing whole-row semantics for every other field.
    for(const c2 of (ds?.ctrlRows||[])){
      const key=kk(c2);
      // Only fill INTO a day another auto source already covers — don't create a new ctrlAuto
      // entry from a bare T-Red fill. Creating one here would make mergeFresh(ctrlAuto, ctrlRows)
      // below see this day as auto-covered and discard ctrlRows' WHOLE row (promoPct, cash O/S,
      // etc. included) for a manual-only day — the exact whole-row-override trap the dispatch
      // #223 tests guard (`src/__tests__/dispatch-223-autofirst-merge.test.js`). A day with no
      // other auto source stays uncovered here, so ctrlEffective's final mergeFresh still lets
      // ctrlRows win that day in full, T-Red included.
      if(!byKey.has(key))continue;
      const ex=byKey.get(key);
      // Every OTHER ctrlRows field, gap-only (2026-12-17, QSRSoft re-wire 2/3). The whole-row mergeFresh
      // below drops the ctrlRows row for any day ctrlAuto covers, and ctrlAuto covers every day that has a
      // DAR or Glimpse row -- so OT hours/$, Act vs Need, drawer opens, discount %, meals, act hours, promo
      // count, manual refunds (the fields the frozen opsLaborRows/opsCashRows used to supply) all read as
      // missing, and OT showed a confident 0.0h. Measured live Dec 1-16: ctrl_rows held 1,804.5 OT hours /
      // $36,541 on 147 store-days, all under a day with a Glimpse/Cash row. ex wins on any field it carries.
      const _rest={};
      for(const f in c2){ if(f!=='loc'&&f!=='date'&&ex[f]==null&&c2[f]!=null) _rest[f]=c2[f]; }
      byKey.set(key,{...ex,..._rest,
        tRedAPct:ex.tRedAPct??c2.tRedAPct,tRedACnt:ex.tRedACnt??c2.tRedACnt,
        tRedBPct:ex.tRedBPct??c2.tRedBPct,tRedBCnt:ex.tRedBCnt??c2.tRedBCnt,
        // Cash O/S (Duet third-check card 2): the Operations Report's Controls sheet is the SETTLED
        // figure; the emailed Glimpse/Cash Sheet layers above are an early snapshot taken before the
        // day's deposit is keyed in (72/84 store-days >$100 off the owner's exports, each miss ==
        // that day's deposit — see metric-source.js cashOSPct). Same precedence as the metric chain.
        cashOSPct:c2.cashOSAmt!=null?c2.cashOSPct:ex.cashOSPct,cashOSAmt:c2.cashOSAmt!=null?c2.cashOSAmt:ex.cashOSAmt});
    }
    return [...byKey.values()];
  }),[ds?.glimpseRows?.length,ds?.cashRows?.length,ds?.opsCashRows?.length,ds?.qsrActSummaryRows?.length,ds?.opsLaborRows?.length,ds?.ctrlRows?.length]);
  // Dispatch #223 / issue #362 judgment call: this was mergeFresh(manual ctrlRows, ctrlAuto) —
  // manual as primary, the identical auto-first inversion the issue named at
  // labInRange/channelRows, just unflagged. Neither ctrlAuto's own header comment above nor
  // anything else here documents manual-wins as an intentional Controls-specific choice; the
  // nearby laborSec comment ("mergeFresh's whole-row override meant that manual $0 TPPH row
  // entirely replaced the day's ctrlAuto row [with real TPPH]") shows this exact inversion
  // already causing a real bug that was worked around at the consumption site rather than
  // fixed here. Treated as the same bug and fixed in this dispatch: auto wins on a shared day,
  // manual only fills a day auto doesn't cover.
  const ctrlEffective = React.useMemo(()=>_mark('compute:ctrlEffective',()=>(_recentWeek(mergeFresh(ctrlAuto,ds?.ctrlRows)))),[ds?.ctrlRows?.length,ctrlAuto,effectiveDateRange]);

  // Service metrics (OEPE / KVS): manual Operations Report merged with auto Daily
  // Glimpse, freshest-per-day. R2P has no auto source, so it only shows from manual.
  const svcEffective = React.useMemo(()=>_mark('compute:svcEffective',()=>{
    // FIELD-AWARE merge (Notes: Jul-2026) — each metric takes its freshest available source,
    // low→high precedence: auto DAR (oepe/r2p/park/kvs derived) → emailed Glimpse (oepe/park/kvs) →
    // manual Ops (all). This lets R2P/OEPE/DT-Parked/KVS-Healthy all fill from the current DAR
    // even when the manual Ops report is stale (Ops stopped Jul 15).
    // Layering extracted to engine/service-effective.js (card 6, role front doors) so My Store Today reads the identical
    // sources and precedence (per-layer notes are on each layer there).
    const res=_recentWeek(layerServiceRows(ds));
    return {...res,auto:(ds?.opsRows||[]).length===0};
  }),[ds?.opsRows?.length,ds?.glimpseRows?.length,ds?.qsrActSummaryRows?.length,ds?.opsServiceRows?.length,ds?.qsrMcpServiceTimeStatsRows,effectiveDateRange]);

  // #dispatch11 — opsSalesMixRows (auto-pulled qsr_sales_mix, COLS_SALES_MIX in
  // qsrsoft-ops-pull.mjs) carries the same channel breakdown as Sales Ledger but was pulled
  // into ds and read by nothing — the Digital Sales tile fell back to "upload an Operations
  // Report" while the real numbers already sat in the browser. Measured 2026-08-16: for
  // Aug 12-16, sales_ledger_daily has ZERO rows in that window (the currently-wired auto
  // source) while qsr_sales_mix has 135 (27 stores x 5 days, fully populated) — that gap is
  // exactly why the tile was blank, not a missing pull. _loadOpsTable spreads the row's
  // `metrics` JSONB directly, so the raw field names are qsr_sales_mix's own snake_case
  // (kiosk_amt, net_sales_dthru_amt, ...), not this file's dtSales/bfSales/... convention —
  // map them onto the SAME shape salesLedgerRows already produces so the existing
  // mergeFresh/consumer code needs no changes downstream of this mapping.
  const mixToChannelShape = r => ({
    loc: r.loc, date: r.date,
    sales: r.product_sales_amt, allNetSales: r.net_sales_amt,
    dtSales: r.net_sales_dthru_amt, dtGC: r.net_sales_dthru_qty,
    bfSales: r.net_sales_bfast_amt, bfGC: r.net_sales_bfast_qty,
    delivSales: r.delivery_amt, delivGC: r.delivery_qty,
    mopSales: r.mobile_amt, mopGC: r.mobile_qty,
    kioskSales: r.kiosk_amt, kioskGC: r.kiosk_qty,
    eatInSales: r.net_sales_eatin_amt, eatInGC: r.net_sales_eatin_qty,
  });

  // Channel sales mix: two auto sources (Sales Ledger, then Sales Mix filling whatever
  // Ledger doesn't cover), freshest-per-day, with manual labor channel rows as last-resort
  // fill only (dispatch #223 / issue #362 — was inverted: manual used to win same-day over
  // fresh auto) — the auto-combined layer wins on any day it covers; manual only fills a
  // day neither auto source reaches yet.
  const opsChan = React.useMemo(()=>opsSalesChannelRows(ds),[ds]);
  const channelRows = React.useMemo(()=>_mark('compute:channelRows',()=>{
    const lab=(ds?.laborRows||[]).filter(r=>r.dtSales||r.bfSales||r.mopSales||r.kioskSales);
    const led=(ds?.salesLedgerRows||[]);
    const mix=(ds?.opsSalesMixRows||[]).map(mixToChannelShape);
    // ops_sales_daily (Operations Report Sales sheet, settled) layered AFTER the Ledger and the frozen Sales Mix, BEFORE manual
    // labor rows (2026-12-17 re-wire; mapping + measurement in engine/ops-sales-channel.js).
    const ops=opsChan;
    const merged=mergeFresh(mergeFresh(mergeFresh(led,mix),ops),lab).filter(r=>inRange(r.date,effectiveDateRange));
    return {rows:merged,auto:lab.length===0&&(led.length>0||mix.length>0||ops.length>0)};
  }),[ds?.laborRows?.length,ds?.salesLedgerRows?.length,ds?.opsSalesMixRows?.length,opsChan,effectiveDateRange]);

  // anyMode=true keeps 0 (and negative) values — for SIGNED/zero-legitimate fields (Cash O/S %,
  // T-Reds %, Discount %, Promo %: a real 0% is good news, not "no data"), matching
  // metric-source.js's own 'any' vs 'pos' mode split. Default (false) is unchanged everywhere
  // else — a genuine 0 for OEPE/TPPH/Labor%/etc. really does mean no data for an operating store.
  // 2026-08-04: was blanket-excluding 0 for ALL fields — a store with 0 T-Red incidents (great!)
  // showed a blank "—" instead of "0.00%", which is exactly what "still missing a lot of data"
  // on the AAG Controls & Integrity tile turned out to be (T-Red After Count showed 0 correctly
  // via sumOf, which never filtered zeros, while T-Red After % showed "—" via this function).
  const avgOf=(rows,field,anyMode)=>{const v=rows.map(r=>r[field]).filter(x=>x!=null&&!isNaN(x)&&(anyMode||x>0));return v.length?v.reduce((a,b)=>a+b,0)/v.length:null;};
  const sumOf=(rows,field)=>rows.reduce((a,r)=>a+(r[field]||0),0);
  const pctOf=(a,b)=>b>0?((a/b-1)*100).toFixed(2)+'%':null;

  // ── "As of" tile freshness ────────────────────────────────────
  // Each tile states its timeframe from its OWN source rows (not the toolbar
  // selection), so the label can never claim a period the tile isn't showing.
  // Timeframe tag (v4.837). This used to render "as of 8/5" — the newest date only.
  // That answers "how fresh is this?" but not the owner's actual question about the
  // AAG tiles: "what am I looking at, time-frame-wise — MTD? a rolling 30? one day?"
  // Now it renders the real SPAN of the rows being aggregated (the end of which is
  // still the as-of date), in the same footprint, and says out loud when the tile has
  // silently fallen off the selected period onto the 30-day fallback window.
  const _spanTag = (rows) => {
    const info = spanTagInfo(rows, today, {
      isFallback: !!(effectiveDateRange&&effectiveDateRange.isFallback),
      fallbackLabel: dateRange&&dateRange.label,
    });
    if(!info) return null;
    return span({
      style:{fontSize:'8px',color:info.isFallback?'#f59e0b':'var(--text3)',fontStyle:'italic',whiteSpace:'nowrap'},
      title:info.tip},
      info.text);
  };

  const labByLoc=loc=>labInRange.filter(r=>r.loc===String(loc));
  const opsByLoc=loc=>opsInRange.filter(r=>r.loc===String(loc));
  const ctrlByLoc=loc=>ctrlInRange.filter(r=>r.loc===String(loc));
  const fobByLoc=loc=>fobInRange.filter(r=>r.loc===String(loc));

  // ── Data status ────────────────────────────────────────────────
  const latestLab=React.useMemo(()=>_mark('compute:latestLab',()=>{
    // Newest actual business date across manual labor AND every auto-synced feed
    // (DAR summary, FOB, Daily Glimpse, Cash Sheet). Max so a stale manual upload
    // can't mask fresh auto data; clamp to today so LifeLenz's forward schedule
    // (or any future-dated row) can't skew it.
    const tMs=today.getTime();
    const pick=arr=>(arr||[]).map(r=>r.date).filter(Boolean)
      .map(d=>d instanceof Date?d.getTime():new Date(d).getTime());
    const all=[...pick(ds?.laborRows),...pick(ds?.qsrActSummaryRows),...pick(ds?.qsrFobRows),
      ...pick(ds?.glimpseRows),...pick(ds?.cashRows)].filter(ms=>!isNaN(ms)&&ms<=tMs);
    return all.length?new Date(Math.max(...all)):null;
  // 🔴 Same 2026-12-13 fix as worstAuto's own dep array above, applied here for the same
  // reason: `qsrActSummaryRows` is populated by mergeQsrActSummaryDelta() (App.js ~3528), a
  // same-key-replace delta merge whose array length is normally unchanged by a healthy sync --
  // a `.length` dependency would freeze this "Data: X (Nd ago)" headline the same way worstAuto
  // froze, just for the DAR stream instead of LifeLenz. The other four fields here are plain
  // full-replace loads (no delta-merge call site touches them), so this is a defensive fix for
  // qsrActSummaryRows specifically, not a measured second incident -- but the array-reference
  // dependency is correct and no more expensive for all five regardless.
  }),[ds?.laborRows,ds?.qsrActSummaryRows,ds?.qsrFobRows,ds?.glimpseRows,ds?.cashRows]);
  const dataAge=latestLab?Math.floor((today-latestLab)/864e5):999;
  const ageClr=dataAge<=3?'#10b981':dataAge<=7?'var(--warn)':'var(--crit)';
  // #171 — latestLab/dataAge above answer "what's the freshest data we have" (a pooled
  // max is the right tool for THAT question); worstAuto (defined near autoItems, above,
  // and consumed by both autoItems and ruleComment below) answers "is anything dark right
  // now", which a pool can't — see stream-freshness.js's header for the incident history.

  // Sales reconciliation (accuracy layer, Workstream A): cross-check period sales across
  // independent sources for the active scope. DAR-summary's `sales` = Σ product_sales
  // (product basis); Sales-Ledger has no separate Product Net Sales column at all (the
  // report only carries All Net Sales), so `allNetSales` is this source's one sales total
  // -- NOT the same basis as DAR's product_sales, so a flagged mismatch here can be real
  // basis drift, not just a data error. Labor's single `sales` is also a net/total basis
  // with no product split — shown for reference in the tooltip, NOT reconciled (mixing
  // bases would false-alarm). Flags when the two totals differ >2%.
  //
  // 🔴 Found 2026-12-02: this read `'prodSales'`, a field that has NEVER existed on
  // ds.salesLedgerRows (loadSalesLedger/parseSalesLedger both only ever set `sales`/
  // `allNetSales` — confirmed by reading both). sumOf's `r[field]||0` silently turned every
  // row into 0, so ledTot was ALWAYS 0 and `if(ledTot>0) src.Ledger=...` never fired —
  // the Ledger side of this reconciliation has been permanently dead since it shipped, and
  // since that also kept `count` from ever reaching 2, the "✓ Sales reconciled" / "⚠ Sales
  // sources differ" indicator itself has never once rendered. See
  // memory/finding-sales-ledger-prodsales-phantom-field-2026-12-02.md.
  // v6.248: reconcile ONLY over the (store, day) pairs BOTH sources cover. The ledger is an emailed report
  // that lags the DAR by a day or more; summing each source over the whole window made "2 days vs 1 day"
  // read as a ~52% disagreement (measured 2026-12-18). Intersect first, then sum; an empty intersection
  // leaves count<2, so the pill and the print card show "insufficient sources" rather than "differs".
  const salesRecon = React.useMemo(()=>_mark('compute:salesRecon',()=>{
    const inScope = r => r && r.loc && r.date && sumLocs.includes(String(r.loc)) && inRange(r.date, effectiveDateRange); // window sum -> sumLocs (closed store's traded days)
    const keyOf = r => String(r.loc)+'|'+dKey(r.date);
    const byKey = (rows,field) => { const m=new Map(); for(const r of rows){ const v=r[field]||0; if(v>0) m.set(keyOf(r),(m.get(keyOf(r))||0)+v); } return m; };
    const dar = byKey((ds?.qsrActSummaryRows||[]).filter(inScope),'sales');
    const led = byKey((ds?.salesLedgerRows||[]).filter(inScope),'allNetSales');
    let darTot=0, ledTot=0, labTot=0, pairs=0, lo=null, hi=null;
    const both=new Set();
    for(const [k,v] of dar){ if(led.has(k)){ both.add(k); darTot+=v; ledTot+=led.get(k); pairs++; const d=k.slice(k.indexOf('|')+1); if(lo==null||d<lo)lo=d; if(hi==null||d>hi)hi=d; } }
    for(const r of (ds?.laborRows||[]).filter(inScope)) if(both.has(keyOf(r))) labTot+=(r.sales||0);
    const src = {};
    if(darTot>0) src.DAR = darTot;
    if(ledTot>0) src.Ledger = ledTot;
    return { r:_recon(src, {tolerance:0.02}), count:Object.keys(src).length, darTot, ledTot, labTot, pairs, span:lo?{from:lo,to:hi}:null };
  }),[ds?.qsrActSummaryRows, ds?.salesLedgerRows, ds?.laborRows, effectiveDateRange, stores, sumLocs]);

  // ── Today's movers (auto-first: DAR, else Sales Ledger + LifeLenz DAR) ─────────
  // Surfaces what changed since you last looked, straight from the freshest
  // auto-synced/emailed daily-activity data — the "something new when I open the app".
  //
  // Found live 2026-11-30 (owner screenshot): this strip read qsrActSummaryRows (QSRSoft
  // DAR) ONLY, which has been paused for compliance since 2026-11-16/17 (CLAUDE.md's
  // QSRSoft Operator Security Notice) -- so it was permanently frozen at "Nov 17", the exact
  // day the pause took effect, captioned as if it were a routine fresh pull. This file used
  // to reason "none of the live auto/emailed streams carry this per-store YoY+DT shape" and
  // flag it instead of rewiring -- re-measured 2026-12-02 and that premise was wrong:
  // sales_ledger_daily (emailed, never subject to the credential-scraping pause -- that notice
  // targets browser-automation LOGIN scraping, not an emailed report QSRSoft itself sends) has
  // a real same-date LY column (allNetSalesLY), and lifelenz_dar (hourly pull, also
  // unaffected) has avg_dt_service_time. Rewired below through this app's own shared
  // auto-first helpers -- vs-ly.js's matchedVsLY (now with a salesLedgerRows leg added the
  // same day) and metric-source.js's metricDaily (whose 'oepe' chain already fell back to
  // lifelenzDarDailyRows since 2026-11-18) -- rather than reading either raw table directly,
  // per CLAUDE.md's "source data through the shared helpers" standing rule. No more special
  // "frozen" state: this strip now degrades the same way every other auto-first metric in the
  // app does, one source quietly covering for another, and says which source actually
  // answered instead of implying a single, uninterrupted feed.
  const moversClosed=React.useMemo(()=>_mark('compute:moversStrip',()=>{
    const ms=d=>d instanceof Date?d.getTime():new Date(d).getTime();
    const darRows=(ds?.qsrActSummaryRows||[]).filter(r=>allLocs.includes(String(r.loc))&&r.date);
    const ledRows=(ds?.salesLedgerRows||[]).filter(r=>allLocs.includes(String(r.loc))&&r.date);
    const allMs=[...darRows.map(r=>ms(r.date)),...ledRows.map(r=>ms(r.date))];
    if(!allMs.length) return null;
    const maxMs=Math.max(...allMs);
    const dayDate=new Date(maxMs);
    const perStore=allLocs.map(loc=>{
      const v=matchedVsLY(ds,loc,{s:dayDate,e:dayDate},'sales');
      return {loc, salesVsLYPct: v.days>0 ? v.pct*100 : null, lySales: v.ly, dt: metricDaily(ds,loc,dayDate,'oepe')};
    });
    // Comp guard: a store only ranks as a "mover" if it had a real last-year
    // baseline that day (≥$1k) and a sane YoY swing (≤200%). Without this a new
    // store with a near-zero LY baseline pins the top with a nonsense "+2390%".
    const ly=perStore.filter(r=>r.salesVsLYPct!=null&&r.lySales>=1000&&Math.abs(r.salesVsLYPct)<=200).sort((a,b)=>b.salesVsLYPct-a.salesVsLYPct);
    const dt=perStore.filter(r=>r.dt!=null&&r.dt>0&&r.dt<1200).sort((a,b)=>b.dt-a.dt);
    if(!ly.length&&!dt.length) return null;
    const up=ly.slice(0,3).filter(r=>r.salesVsLYPct>0);
    const down=ly.slice(-3).reverse().filter(r=>r.salesVsLYPct<0);
    // refreshedAt: real wall-clock pull/send time for this day, whichever source actually
    // covers it -- DAR's own rollup write time when DAR has the day, else Sales Ledger's
    // updatedAt. `source` drives the caption below.
    const darDay=darRows.filter(r=>ms(r.date)===maxMs);
    const ledDay=ledRows.filter(r=>ms(r.date)===maxMs);
    const refreshedMs=Math.max(0,
      ...darDay.filter(r=>r.refreshedAt).map(r=>r.refreshedAt.getTime()),
      ...ledDay.filter(r=>r.updatedAt).map(r=>new Date(r.updatedAt).getTime()));
    return {date:dayDate,refreshedAt:refreshedMs>0?new Date(refreshedMs):null,up,down,slowDT:dt.slice(0,2),
      behind:ly.filter(r=>r.salesVsLYPct<0).length,total:ly.length,activeCount:allLocs.length,excluded:perStore.filter(r=>!ly.includes(r)).map(r=>({loc:r.loc,reason:r.salesVsLYPct==null?'no last-year match':!(r.lySales>=1000)?'last-year sales under $1,000':'swing over 200% (comp guard)'})),source:darDay.length>0?'dar':'ledger'};
  }),[ds?.qsrActSummaryRows?.length,ds?.salesLedgerRows?.length,ds?.lifelenzDarDailyRows?.length,ds?.qsrActLyRows?.length,allLocs]);

  // ── Movers: TODAY SO FAR (v6.249) ────────────────────────────────────────────────────────────
  // Owner ask 2026-12-18: Movers was designed as a current-day snapshot. Once enough of the current 4am business day
  // has landed in LifeLenz DAR (>= MIN_THROUGH_HOUR complete hours; see engine/movers-today.js for the exact definition
  // of a complete hour), each store's sales through the last complete hour are compared with the same weekday last
  // year (364 days back) through the SAME hour. Earlier than that it falls back to the last closed day, labeled
  // Yesterday. The "N of M behind LY" count stays on closed days (moversClosed) -- unchanged.
  const [lyHourly,setLyHourly]=React.useState({date:null,rows:[]});
  const todayBiz=businessDate();
  const hasTodayLL=React.useMemo(()=>(ds?.lifelenzDarRows||[]).some(r=>r&&String(r.dt).slice(0,10)===todayBiz),[ds?.lifelenzDarRows,todayBiz]);
  React.useEffect(()=>{
    if(!hasTodayLL) return;
    const lyDate=lyDayFor(todayBiz); if(!lyDate||lyHourly.date===lyDate) return;
    let live=true;
    loadDailyActivityRange(lyDate,lyDate).then(rows=>{ if(live) setLyHourly({date:lyDate,rows:rows||[]}); }).catch(()=>{});
    return ()=>{live=false;};
  },[hasTodayLL,todayBiz]);
  const todaySnap=React.useMemo(()=>_mark('compute:moversToday',()=>{
    if(!hasTodayLL||!lyHourly.rows.length) return null;
    try{ return todaySoFar({llRows:ds.lifelenzDarRows,lyRows:lyHourly.rows,locs:allLocs,now:new Date()}); }catch(e){ return null; }
  }),[hasTodayLL,lyHourly,ds?.lifelenzDarRows,allLocs]);
  const moversStrip=React.useMemo(()=>{
    if(todaySnap&&todaySnap.mode==='today'){
      const rows=todaySnap.perStore;
      const ly=rows.filter(r=>r.salesVsLYPct!=null).sort((a,b)=>b.salesVsLYPct-a.salesVsLYPct);
      const dtr=rows.filter(r=>r.dt!=null&&r.dt>0&&r.dt<1200).sort((a,b)=>b.dt-a.dt);
      const llToday=(ds?.lifelenzDarRows||[]).filter(r=>String(r.dt).slice(0,10)===todaySnap.dt&&r.updatedAt).map(r=>new Date(r.updatedAt).getTime());
      const lyD=new Date(todaySnap.lyDate+'T00:00:00');
      const base=moversClosed||{behind:0,total:0,activeCount:allLocs.length,excluded:[]};
      return {...base,mode:'today',date:new Date(todaySnap.dt+'T00:00:00'),through:todaySnap.through,asOfLabel:todaySnap.asOfLabel,
        caption:'Today through '+todaySnap.asOfLabel+' vs '+lyD.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:'numeric'})+' through '+todaySnap.asOfLabel,
        refreshedAt:llToday.length?new Date(Math.max(...llToday)):null,source:'lifelenz',
        up:ly.slice(0,3).filter(r=>r.salesVsLYPct>0),down:ly.slice(-3).reverse().filter(r=>r.salesVsLYPct<0),slowDT:dtr.slice(0,2)};
    }
    return moversClosed?{...moversClosed,mode:'yesterday'}:null;
  },[todaySnap,moversClosed,ds?.lifelenzDarRows,allLocs]);

  // ── Model health ───────────────────────────────────────────────
  const hlth=React.useMemo(()=>_mark('compute:hlth',()=>{
    let g=0,y=0,r=0;const unscored=[];
    allLocs.forEach(loc=>{const h=modelHealthScore(loc,ds,settings);if(h.score==null){unscored.push(loc);return;}if(h.score>=75)g++;else if(h.score>=50)y++;else r++;});
    // unscored/unscoredNames (Duet card 5): green+yellow+red used to be shown under an "N locations"
    // label while silently summing to fewer (a New Store / recentOnly exemption scores null) -- the
    // card now names who is not scored so the three dots always reconcile to the roster count.
    return{green:g,yellow:y,red:r,unscored:unscored.length,unscoredNames:unscored.map(l=>sNameC(l)).join(', ')};
  }),[allLocs,ds?.laborRows?.length,settings?.dialedIn]);

  // ── Rule-based state comment ───────────────────────────────────
  const ruleComment=React.useMemo(()=>_mark('compute:ruleComment',()=>{
    // Plain loading state, not a verdict (third-check fix, 2026-12-15, Duet card 8) -- see autoItems.
    if(!homeReady) return{tone:'loading',color:'var(--text3)',text:loadStalled
      ?'Still loading — some data has not arrived yet, so no district summary is shown. Figures below may be incomplete.'
      :'Loading your data… the district summary appears once everything has synced.'};
    const issues=[];const good=[];
    // #171 — was the same pooled dataAge>14/>7 check as autoItems (same bug, same fix):
    // named per-stream via worstAuto instead of a pooled max that only alarms once every
    // feed is stale simultaneously.
    if(allStreamsReady&&worstAuto?.severity==='crit')issues.push({lvl:'critical',msg:worstAuto.label+' '+staleSentence(worstAuto,'old')});
    else if(allStreamsReady&&worstAuto?.severity==='warn')issues.push({lvl:'warning',msg:worstAuto.label+' '+staleSentence(worstAuto,'stale')});
    else good.push(dataAge===0?'data loaded today':'data is '+dataAge+'d old');
    // Re-pointed to forecast_commits -- see the matching comment on the auto_locks checklist
    // item above.
    const nCommitted=new Set(weeklyCommittedLocs||[]).size;
    if(nCommitted===allLocs.length&&allLocs.length>0)good.push('all '+allLocs.length+' projection commits complete');
    else if(allLocs.length-nCommitted>5)issues.push({lvl:'warning',msg:(allLocs.length-nCommitted)+' projection commits still needed'});
    if(hlth.red>0)issues.push({lvl:'warning',msg:hlth.red+' store'+(hlth.red>1?'s':'')+' at red model health'});
    else if(hlth.green>=allLocs.length*.75&&allLocs.length>0)good.push(hlth.green+' stores at trusted health');
    if(!ds?.loaded||(!ds.laborRows?.length&&!ds.qsrActSummaryRows?.length))issues.push({lvl:'critical',msg:'no data loaded — check connection or upload Operations Report'});
    if(issues.some(i=>i.lvl==='critical'))
      return{tone:'critical',color:'var(--crit)',text:'🚨 Action required — '+issues.map(i=>i.msg).join('; ')+'.'};
    if(issues.length>0)
      return{tone:'warning',color:'#f59e0b',text:'⚠️  A few items need attention: '+issues.map(i=>i.msg).join(', ')+'.'};
    return{tone:'good',color:'#10b981',text:'✅ Things are looking up! '+(good.length?good.join(', ').replace(/^./,s=>s.toUpperCase())+'.':"District is on track.")};
  }),[homeReady,allStreamsReady,loadStalled,dataAge,worstAuto,hlth,allLocs,weeklyCommittedLocs,ds?.loaded,settings?.weekStartDay]);

  const fetchAIComment=async()=>{
    setAiLoading(true);
    try{
      const summary={dataAge,healthGreen:hlth.green,healthYellow:hlth.yellow,healthRed:hlth.red,
        totalStores:allLocs.length,lockedStores:allLocs.filter(l=>(lockedProjections||{})[l+'_'+dKey(new Date())]).length,
        ruleComment:ruleComment.text};
      const text = await callSageOnce(
        [{role:'user', content:'Data: '+JSON.stringify(summary)+'. Keep it concise and actionable.'}],
        'You are an assistant for a McDonald\'s district operations tool. Write ONE short paragraph (2-3 sentences, plain English, warm but professional tone) summarizing the state of the district for the operator\'s morning dashboard.',
      );
      setAiComment(text||'No narrative generated.');
    }catch(e){setAiComment('AI narrative unavailable: '+e.message);}
    setAiLoading(false);
  };

  // ── Helpers ────────────────────────────────────────────────────
  // Daybreak solid-fill follow-up (2026-12-10) -- one shared helper, ~15+ call sites across the
  // Sales/Labor/Service/Controls/FOB/Digital sections, all fixed here at once rather than at each
  // site (CLAUDE.md's "check whether a helper exists before writing one" -- it already is one).
  // Was a .15-alpha text-on-wash pair (blue/green). OK/FL are a STATE identity, not a severity --
  // same reasoning Task Queue's TypeBadge/the Four Decks' scopeTag write-ups used for declining a
  // StatusPill tone -- so this stays its own hardcoded identity-color pair (OK=blue, FL=green),
  // same colors this file's org-identity tags already use elsewhere (StoreRow's org pill, the
  // District Projections table), not promoted into the good/warn/crit/muted severity ladder.
  // FL's existing green IS literally --good-fill's own base color, so it reuses that shipped
  // pair verbatim; OK's blue needed a darker shade for a solid fill to clear AA at this font size
  // -- measured (not assumed) before picking it: #2563eb/white = 5.17:1, #3b82f6/white (the
  // original wash's own base hex) would have been 3.68:1, below the 4.5:1 floor for 9px text.
  const MktBadge=({ok,fl,fmt})=>div({style:{display:'flex',gap:6,marginTop:4,flexWrap:'wrap'}},
    ok!=null&&span({style:{fontSize:'9px',fontWeight:700,background:'#2563eb',color:'#fff',borderRadius:3,padding:'1px 5px'}},
      'OK: '+(fmt?fmt(ok):ok.toFixed(1))),
    fl!=null&&span({style:{fontSize:'9px',fontWeight:700,background:'var(--good-fill)',color:'var(--on-good-fill)',borderRadius:3,padding:'1px 5px'}},
      'FL: '+(fmt?fmt(fl):fl.toFixed(1)))
  );

  const SecCard=({id,label,icon,children})=>div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden',marginBottom:10}},
    div({style:{display:'flex',alignItems:'center',gap:8,padding:'8px 12px',background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)'}},
      span({style:{fontSize:14}},icon),
      span({style:{fontSize:'11px',fontWeight:700,color:'var(--text)',letterSpacing:'.3px'}}),
      span({style:{fontSize:'11px',fontWeight:700,color:'var(--text)'}},label)
    ),
    div({style:{padding:'10px 12px'}},children)
  );

  // ── Projection section ─────────────────────────────────────────
  const projSec=React.useMemo(()=>_mark('compute:projSec',()=>{
    const mapeFn=loc=>{const di=settings.dialedIn?.[loc];return di?.mape6w??di?.mape4w??di?.mape;};
    const mapeVals=allLocs.map(mapeFn).filter(v=>v!=null);
    const avgMape=mapeVals.length?mapeVals.reduce((a,b)=>a+b,0)/mapeVals.length:null;
    const okMapeVals=okLocs.map(mapeFn).filter(v=>v!=null);
    const flMapeVals=flLocs.map(mapeFn).filter(v=>v!=null);
    const okMape=okMapeVals.length?okMapeVals.reduce((a,b)=>a+b,0)/okMapeVals.length:null;
    const flMape=flMapeVals.length?flMapeVals.reduce((a,b)=>a+b,0)/flMapeVals.length:null;
    // Re-pointed to forecast_commits -- see the matching comment on the auto_locks checklist
    // item above. `locked` field name kept as-is (every consumer below reads projSec.locked) --
    // only the user-facing label changes, Lock→Commit.
    const locked=new Set(weeklyCommittedLocs||[]).size;
    return{avgMape,okMape,flMape,locked,total:allLocs.length,health:hlth};
  }),[allLocs,okLocs,flLocs,settings?.dialedIn,weeklyCommittedLocs,hlth]);

  // ── Sales section ─────────────────────────────────────────────
  const salesSec=React.useMemo(()=>_mark('compute:salesSec',()=>{
    // totSales/totGC/avgChk + every vs-LY leg below go through the shared auto-first helpers
    // (metric-source.js's metricSumCoverage, vs-ly.js's matchedVsLY) instead of filtering
    // labInRange directly -- the exact "never filter raw rows for a metric in a panel" standing
    // rule, and the same bug class the Movers strip above (dispatch, 2026-12-02) and tasks
    // #54/#55 already fixed elsewhere in this file. labInRange's own auto-first merge
    // (laborRows ∪ qsrActSummaryRows, both off `ds`) is missing 2-3 of metric-source.js's own declared
    // sales/gc tiers entirely (lifelenzDarDailyRows, darManualDailyRows, and for gc also
    // glimpseRows) -- so a window with real data in one of THOSE, but nothing in
    // laborRows/qsrActSummaryRows, read as a bare "$0 / —" tile here while sibling tiles sourced
    // through the full chain (FOB, Controls) showed real numbers for the same window (owner
    // screenshot, 2026-12-15, supervisor-scoped patch view, 12/9-12/14). metricSumCoverage walks
    // METRIC_SOURCES' full declared chain for 'sales'/'gc' and sums across every loc passed in.
    const salesCov=metricSumCoverage(ds,sumLocs,effectiveDateRange,'sales');
    const gcCov=metricSumCoverage(ds,sumLocs,effectiveDateRange,'gc');
    const totSales=salesCov.sum, totGC=gcCov.sum;
    const avgChk=totGC>0?totSales/totGC:0;
    if(!(totSales>0)&&!(totGC>0))return null; // genuinely nothing resolved anywhere in range
    const channels=[
      {key:'dtSales',pctKey:'dtPctTotal',label:'Drive-Thru'},
      {key:'bfSales',pctKey:'bfPctTotal',label:'Breakfast'},
      {key:'delivSales',pctKey:'delivPctTotal',label:'McDelivery'},
      {key:'mopSales',pctKey:'mopPctTotal',label:'MOP'},
      {key:'kioskSales',pctKey:'kioskPctTotal',label:'Kiosk'},
      {key:'eatInSales',pctKey:null,label:'Eat-In'},
    ];
    // Channel splits: manual labor rows when present, else auto-synced Sales Ledger (already
    // auto-first per its own comment on channelRows' construction -- verified, left as-is).
    // % must divide by the SAME source's total sales (not totSales, which comes
    // from a different array) or the ratios blow up.
    const chScoped=channelRows.rows.filter(r=>sumLocs.includes(String(r.loc)));
    const chTot=sumOf(chScoped,'allNetSales')||sumOf(chScoped,'sales')||totSales;
    const chData=channels.map(ch=>{
      const s=sumOf(chScoped,ch.key);
      const pct=chTot>0&&s>0?s/chTot:null;
      return{...ch,sales:s,pct,okAvgPct:null,flAvgPct:null};
    });
    // vs-LY (matched-day, auto-first) via vs-ly.js's shared matchedVsLY -- replaces the
    // hand-rolled mCurS/mLyS/mCurG/mLyG block that used to live here, which filtered
    // laborRows/labInRange directly (off `ds`) per the same standing-rule violation as totSales/totGC
    // above. matchedVsLY already does the day-matching this needed (v4.508's own fix, preserved
    // intact inside the shared helper); `flagged` (lyQuality's young-restaurant check) replaces
    // the old ad hoc "LY ≥ 20% of current" comp-guard with the engine's own documented
    // mechanism -- re-run once more with any flagged loc dropped, matching vs-ly.js's own
    // "caller filters locs using flagged" contract. This is also the suspected #340 fix (see
    // SHOW_VSLY_COMP_340 above): the old code summed via allLocs.includes(loc) against
    // laborRows directly (off `ds`), where a loc present there but absent from allLocs could
    // silently vanish from the comp; matchedVsLY iterates the passed-in loc list itself, so
    // that specific class of mismatch can't happen here. Still gated behind
    // SHOW_VSLY_COMP_340 pending its own re-verification against real DAR data -- not
    // re-enabled by this fix, which is scoped to totSales/totGC/avgChk and the leaderboard.
    const _matchedVsLYClean=(locs,kind)=>{
      const first=matchedVsLY(ds,locs,effectiveDateRange,kind);
      if(!first.flagged.length)return first;
      const flaggedSet=new Set(first.flagged.map(f=>String(f.loc)));
      return matchedVsLY(ds,locs.filter(l=>!flaggedSet.has(String(l))),effectiveDateRange,kind);
    };
    const salesLY=_matchedVsLYClean(sumLocs,'sales');
    const okSalesLY=_matchedVsLYClean(sumOkLocs,'sales');
    const flSalesLY=_matchedVsLYClean(sumFlLocs,'sales');
    const gcLY=_matchedVsLYClean(sumLocs,'gc');
    const salesVsLY=salesLY.days?salesLY.pct:null;
    const okSalesVsLY=okSalesLY.days?okSalesLY.pct:null;
    const flSalesVsLY=flSalesLY.days?flSalesLY.pct:null;
    const gcVsLY=gcLY.days?gcLY.pct:null;
    // Display totals stay FULL current-window sums (these are actuals, not comps).
    const okSales=metricSumCoverage(ds,sumOkLocs,effectiveDateRange,'sales').sum;
    const flSales=metricSumCoverage(ds,sumFlLocs,effectiveDateRange,'sales').sum;
    // Avg check vs LY — per-guest ratio, both sides over their own metric's matched days
    // (same independently-matched-per-metric shape the prior hand-rolled version used).
    const avgChkMatched=gcLY.cur>0?salesLY.cur/gcLY.cur:avgChk;
    const avgCheckLY=gcLY.ly>0?salesLY.ly/gcLY.ly:0;
    const avgCheckVsLY=avgCheckLY>0?(avgChkMatched-avgCheckLY)/avgCheckLY:null;
    return{totSales,totGC,avgChk,channels:chData,salesVsLY,gcVsLY,avgCheckVsLY,okSales,flSales,okSalesVsLY,flSalesVsLY};
  }),[ds,channelRows,sumLocs,sumOkLocs,sumFlLocs,effectiveDateRange]);

  // ── Labor section ─────────────────────────────────────────────
  const laborSec=React.useMemo(()=>_mark('compute:laborSec',()=>{
    // Labor productivity metrics (TPPH, labor%, OT, Act vs Need) live in the
    // Controls sheet (ctrlRows/Billable Sales group) — NOT the Sales sheet (labInRange).
    // Use the merged controls source (manual + auto Glimpse) so Labor % fills from
    // the auto feed on days without a manual upload. Fall back to labInRange.
    const cRows=ctrlEffective.rows.length?ctrlEffective.rows:[];
    const lRows=labInRange;
    const cScoped=cRows.filter(r=>sumLocs.includes(String(r.loc)));
    const lScoped=lRows.filter(r=>sumLocs.includes(String(r.loc)));
    // Labor %/TPPH now auto-first per-day via metric-source.js (2026-08-06) instead of pooling
    // ALL rows into one flat avgOf — that pooled-average approach silently returned "--" for
    // TPPH whenever the current window's MANUAL ctrlRows upload existed but its sheet format
    // predates a TPPH column: parseCtrlData defaults the field to `0` (not null) when the Excel
    // column is missing, and mergeFresh's whole-row override meant that manual $0 TPPH row
    // entirely replaced the day's ctrlAuto row (which DID have real TPPH from qsr_act_summary),
    // even though avgOf itself correctly excludes 0 (v>0 filter) — the auto DATA never reached
    // cScoped in the first place. metricAvg resolves per-day, per-source, treating a 0/missing
    // manual value as "keep looking" (mode:'pos') rather than letting one blank column block
    // every other source for that day. Root-caused investigating the AAG Controls & Integrity
    // TPPH "--" gap first reported 2026-08-04 (v4.808's fix didn't fully close it).
    const laborPct=metricAvg(ds,sumLocs,effectiveDateRange,'laborPct');
    // tpph via metricRate, not metricAvg (dispatch #155) — effectiveDateRange is the
    // toolbar's own selected period (falls back to a 30-day window anchored on the freshest
    // data, but otherwise honors whatever the user picked, e.g. "This Week"/MTD), which can
    // genuinely include today's still-open business day. metricSumRatio's Σ/Σ rollup keeps
    // an in-progress day from blending in at full weight; laborPct is ALSO a `kind:'ratio'`
    // metric but is out of this dispatch's scope (oepe/r2p/tpph only) — left on metricAvg.
    const tpph=metricRate(ds,sumLocs,effectiveDateRange,'tpph');
    // #303/2026-08-15 review: this gate used to run BEFORE laborPct/tpph existed, on raw
    // cRows/lRows presence alone -- a device with real auto-pulled data (glimpse/cash/DAR
    // rollup, all reachable via metricAvg's own auto-first chain) but zero manual ctrlRows
    // upload and zero labInRange rows would fail this check and show "No labor data for this
    // period" while Labor Analytics (already auto-first via the same metricAvg) showed a real
    // number for the identical range. Gate on whether ANY of the raw rows or the auto-first
    // resolutions found something, not on raw-row presence alone.
    if(!cRows.length&&!lRows.length&&laborPct==null&&tpph==null)return null;
    // #303/2026-08-15 review: was avgOf(cScoped,'actVsNeed')||avgOf(lScoped,'actVsNeed') --
    // avgOf's default x>0 filter (see its definition) drops every negative AND zero reading.
    // actVsNeed is a SIGNED hour difference (actual-needed) where negative = understaffed and
    // 0 = dead on target -- both real, both dropped by that filter, per metric-source.js:178's
    // own "mode:'any' is load-bearing" comment. The result was silently biased positive, which
    // is also why the tile's color (line ~2134, `clr:(laborSec.avn||0)>=0?...`) almost always
    // painted its "good" branch -- not a color-token bug, a data bug wearing one.
    const avn=metricAvg(ds,sumLocs,effectiveDateRange,'actVsNeed');
    const otHrs=sumOf(cScoped,'otHrs')||sumOf(lScoped,'otHrs');
    const actHrs=sumOf(cScoped,'actHrs')||sumOf(lScoped,'actHrs');
    const crewHrs=sumOf(cScoped,'crewHrs');
    const avgRate=avgOf(cScoped,'avgRate')||avgOf(lScoped,'avgRate');
    // Market averages — sales-weighted Σ(pct×sales)/Σsales, NOT mktAvg's average-of-
    // per-store-averages (2026-08-06, cleanup-backlog Class 1 — widest-blast-radius item:
    // this fed every AAG OK-vs-FL market comparison tile with a number where a low-volume
    // store's % counted exactly as much as a high-volume one, and each store's OWN daily
    // average was itself unweighted). cRows (Controls) carries the preferred Punched Labor %/
    // TPPH but has no sales column of its own, so weight it via a same-(loc,date) lookup into
    // lRows (labInRange), which always carries `sales` (the app's established master sales
    // source — project-data-redundancy.md).
    const _dk=d=>d instanceof Date?d.toISOString().slice(0,10):String(d||'').slice(0,10);
    const salesByKey=new Map();
    for(const r of lRows){ if(r.sales>0) salesByKey.set(String(r.loc)+'|'+_dk(r.date),r.sales); }
    const wMkt=(locs,field)=>{
      let n=0,d=0;
      for(const r of cRows){
        if(!locs.includes(String(r.loc)))continue;
        const v=r[field];if(v==null||isNaN(v))continue;
        const s=salesByKey.get(String(r.loc)+'|'+_dk(r.date));if(!(s>0))continue;
        n+=v*s;d+=s;
      }
      if(d>0)return n/d;
      // No Controls row matched a sales figure (e.g. cRows empty this period) — weight lRows directly.
      let n2=0,d2=0;
      for(const r of lRows){
        if(!locs.includes(String(r.loc)))continue;
        const v=r[field],s=r.sales;
        if(v==null||isNaN(v)||!(s>0))continue;
        n2+=v*s;d2+=s;
      }
      return d2>0?n2/d2:null;
    };
    const okLaborAvg=wMkt(sumOkLocs,'laborPct');
    const flLaborAvg=wMkt(sumFlLocs,'laborPct');
    const okTpphAvg=wMkt(sumOkLocs,'tpph');
    const flTpphAvg=wMkt(sumFlLocs,'tpph');
    // Panel-disagreement audit (2026-12-15): this used to be avgOf(cr,'laborPct')||avgOf(lr,'laborPct')
    // — a raw per-store average straight off cRows/lRows, bypassing metric-source.js entirely
    // (the exact "never filter raw rows for a metric" standing-rule violation; it also skipped
    // lifelenzDarDailyRows, one of laborPct's real auto sources). The district-level `laborPct`
    // computed two lines above already routes through metricAvg correctly — this per-store
    // ranking was the one thing in this section that didn't, and it's what fed a per-store
    // number (e.g. a store's own Labor % card/alert) that could disagree with the same store's
    // Store Dashboard figure (pipeline.js's compute6wk, which has always used metricAvg). Now
    // both read the identical resolver for the identical window.
    const ranked=[...sumLocs].map(loc=>({loc,
      laborPct:metricAvg(ds,[loc],effectiveDateRange,'laborPct'),
      tpph:metricRate(ds,[loc],effectiveDateRange,'tpph'),
    })).filter(x=>x.laborPct!=null).sort((a,b)=>a.laborPct-b.laborPct);
    // Labor target for the tile's color (scoring rulebook): each store's own resolved target, sales-weighted by
    // the store's matched-period sales (equal weights if any store has no sales figure yet), never a plain mean.
    const _lbRows=[...sumLocs].map(loc=>{const t=tolMergedTarget(ds,loc,settings);const st=(stores||[]).find(s=>String(unpadLoc(s.loc))===String(unpadLoc(loc)));return{value:resolveLaborTarget(t),sales:st&&st.pSales>0?st.pSales:0};}).filter(r=>r.value>0);
    const _lbEq=_lbRows.some(r=>!(r.sales>0));
    const laborTgt=rollupValue('labor',_lbRows.map(r=>({value:r.value,sales:_lbEq?1:r.sales})));
    return{laborPct,laborTgt,tpph,avn,otHrs,actHrs,crewHrs,avgRate,okLaborAvg,flLaborAvg,okTpphAvg,flTpphAvg,ranked};
  }),[labInRange,ctrlEffective,sumLocs,sumOkLocs,sumFlLocs,ds,effectiveDateRange,stores,settings]);

  // ── Service section ───────────────────────────────────────────
  const serviceSec=React.useMemo(()=>_mark('compute:serviceSec',()=>{
    const {rows:opsEff,isStale:opsSt,label:opsStaleLbl,auto:svcAuto}=svcEffective;
    if(!opsEff.length)return null;
    const opsScoped=opsEff.filter(r=>sumLocs.includes(String(r.loc)));
    const oepe=avgOf(opsScoped,'oepe');
    const park=avgOf(opsScoped,'park');
    const kvst=avgOf(opsScoped,'kvst');
    const kvsu=avgOf(opsScoped,'kvsu');
    const r2p=avgOf(opsScoped,'r2p');
    // Market averages — GC-weighted Σ(metric×GC)/ΣGC, NOT mktAvg's average-of-per-store-
    // averages (2026-08-06, cleanup-backlog Class 1). These are per-transaction SERVICE TIME
    // metrics (seconds/fractions), not %-of-sales, so the natural weight is guest count
    // (transactions), not dollars — opsEff has no GC column of its own, so weight via a
    // same-(loc,date) lookup into labInRange's `gc` (STW GC).
    const _dk=d=>d instanceof Date?d.toISOString().slice(0,10):String(d||'').slice(0,10);
    const gcByKey=new Map();
    for(const r of labInRange){ if(r.gc>0) gcByKey.set(String(r.loc)+'|'+_dk(r.date),r.gc); }
    const wMkt=(locs,field)=>{
      let n=0,d=0;
      for(const r of opsEff){
        if(!locs.includes(String(r.loc)))continue;
        const v=r[field];if(v==null||isNaN(v)||v<=0)continue;
        const g=gcByKey.get(String(r.loc)+'|'+_dk(r.date));if(!(g>0))continue;
        n+=v*g;d+=g;
      }
      return d>0?n/d:null;
    };
    return{
      oepe,okOepe:wMkt(sumOkLocs,'oepe'),flOepe:wMkt(sumFlLocs,'oepe'),
      park,okPark:wMkt(sumOkLocs,'park'),flPark:wMkt(sumFlLocs,'park'),
      kvst,okKvst:wMkt(sumOkLocs,'kvst'),flKvst:wMkt(sumFlLocs,'kvst'),
      kvsu,okKvsu:wMkt(sumOkLocs,'kvsu'),flKvsu:wMkt(sumFlLocs,'kvsu'),
      r2p,okR2p:wMkt(sumOkLocs,'r2p'),flR2p:wMkt(sumFlLocs,'r2p'),
      isStale:opsSt,staleLabel:opsStaleLbl,auto:svcAuto,
      rows:opsScoped, // click-to-expand (§1/§2 Q10) reads the SAME rows avgOf() above used
    };
  }),[svcEffective,sumLocs,sumOkLocs,sumFlLocs,labInRange]);

  // ── Controls section ─────────────────────────────────────────
  const ctrlSec=React.useMemo(()=>_mark('compute:ctrlSec',()=>{
    const {rows:ctrlEff,isStale:ctrlSt,label:ctrlStaleLbl}=ctrlEffective;
    if(!ctrlEff.length)return null;
    const ctrlScoped=ctrlEff.filter(r=>sumLocs.includes(String(r.loc)));
    const a=(f,anyMode)=>avgOf(ctrlScoped,f,anyMode);
    const s=f=>sumOf(ctrlScoped,f);
    // Field names match exactly what parseCtrlData stores. T-Reds/Promo/Cash O/S are SIGNED,
    // zero-legitimate fields (anyMode=true) — a real 0% is a good result, not "no data" (2026-08-04).
    // 🔴 FOUND LIVE 2026-12-14 (owner report: Controls & Integrity showing T-Red After/Before %
    // AND Count all blank/zero at once). Root cause: qsr_cash_sheet (ctrlAuto's original ONLY
    // source for tRedAPct/tRedBPct/tRedACnt/tRedBCnt — the opsCashRows layer above) has zero rows
    // after 2026-11-17, same QSRSoft-ops-pull compliance pause as qsr_daily_activity.
    // ✅ FIXED same day: ctrlAuto now also fills T-Red fields from ctrlRows (the ops_report
    // email-parse HANDLER's Controls sheet, confirmed fresh through 2026-12-13 — see the
    // dedicated ctrlRows loop above, right before this useMemo's `return`). `hasTRed` below still
    // guards the render layer for the rare day NEITHER source has T-Red (reads "paused" instead
    // of a confident false "0"), but that should now be uncommon rather than every day.
    const hasTRed=ctrlScoped.some(r=>r.tRedAPct!=null||r.tRedACnt!=null||r.tRedBPct!=null||r.tRedBCnt!=null);
    return{
      hasTRed,
      // T-Reds (correct field names)
      tRedBPct:a('tRedBPct',true),tRedBCnt:s('tRedBCnt'),
      tRedAPct:a('tRedAPct',true),tRedACnt:s('tRedACnt'),
      // Promo — now correctly mapped to Promo Pct group (separate from Discount)
      promoPct:a('promoPct',true),promoCnt:s('promoCnt'),promoAmt:s('promoAmt'),
      // Cash — Duet third-check card 2: the tile's own range, graded by the SAME dollar-weighted,
      // Operations-Report-confirmed-first resolver every alert card uses (cash-integrity.js), over the
      // toolbar window clipped to the last CLOSED business day, and LABELLED with that window so a
      // December toolbar can never read as November. The old figure was a mean of per-store-day %s
      // (a('cashOSPct')) over ctrlEffective, whose rows lead with the early emailed snapshot.
      ...(()=>{
        const _lc=lastClosedBusinessDay();
        const _e=effectiveDateRange&&effectiveDateRange.e&&effectiveDateRange.e>_lc?_lc:(effectiveDateRange&&effectiveDateRange.e);
        if(!effectiveDateRange||!effectiveDateRange.s||!_e||effectiveDateRange.s>_e) return {cashOSPct:a('cashOSPct',true),cashOSAmt:s('cashOSAmt'),cashWindow:null};
        const cd=evaluateCashIntegrityDistrict(ds,sumLocs,{range:{s:effectiveDateRange.s,e:_e}});
        if(cd.pct==null) return {cashOSPct:a('cashOSPct',true),cashOSAmt:s('cashOSAmt'),cashWindow:null};
        return {cashOSPct:cd.pct,cashOSAmt:cd.amt,cashWindow:formatCashWindow(cd.from,cd.to)};
      })(),
      // Refunds — separate cash and cashless in parseCtrlData
      cashRefCnt:s('cashRefCnt'),cashRefAmt:s('cashRefAmt'),
      cashlessRefCnt:s('cashlessRefCnt'),cashlessRefAmt:s('cashlessRefAmt'),
      manualRefAmt:s('manualRefAmt'),
      // POS Overrings — stored as posOverCnt/posOverAmt
      overringCnt:s('posOverCnt'),overringAmt:s('posOverAmt'),
      drawerOpens:s('drawerOpens'),
      // Meals
      empMealAmt:s('empMealAmt'),mgrMealAmt:s('mgrMealAmt'),
      // Labor (Controls Billable Sales group — the right source)
      discPct:a('discPct',true),tpph:a('tpph'),laborPct:a('laborPct'),
      actVsNeed:a('actVsNeed'),otHrs:s('otHrs'),actHrs:s('actHrs'),
      // Market averages — sales-weighted Σ($ ÷ sales × sales)/Σsales, NOT mktAvg's
      // average-of-per-store-averages (2026-08-06, cleanup-backlog Class 1). ctrlEff has no
      // sales column of its own (same gap as laborSec's cRows) — weight via a same-(loc,date)
      // lookup into labInRange, which always carries `sales`. anyMode fields (0 is real data,
      // not "missing") — only the weight (sales>0) gates inclusion, never the value itself.
      ...(()=>{
        const _dk=d=>d instanceof Date?d.toISOString().slice(0,10):String(d||'').slice(0,10);
        const salesByKey=new Map();
        for(const r of labInRange){ if(r.sales>0) salesByKey.set(String(r.loc)+'|'+_dk(r.date),r.sales); }
        const wMkt=(locs,field)=>{
          let n=0,d=0;
          for(const r of ctrlEff){
            if(!locs.includes(String(r.loc)))continue;
            const v=r[field];if(v==null||isNaN(v))continue;
            const sKey=salesByKey.get(String(r.loc)+'|'+_dk(r.date));if(!(sKey>0))continue;
            n+=v*sKey;d+=sKey;
          }
          return d>0?n/d:null;
        };
        return {
          okTRedAPct:wMkt(sumOkLocs,'tRedAPct'),flTRedAPct:wMkt(sumFlLocs,'tRedAPct'),
          okTRedBPct:wMkt(sumOkLocs,'tRedBPct'),flTRedBPct:wMkt(sumFlLocs,'tRedBPct'),
          okPromoPct:wMkt(sumOkLocs,'promoPct'),flPromoPct:wMkt(sumFlLocs,'promoPct'),
          okCashOSPct:wMkt(sumOkLocs,'cashOSPct'),flCashOSPct:wMkt(sumFlLocs,'cashOSPct'),
        };
      })(),
      isStale:ctrlSt,staleLabel:ctrlStaleLbl,
    };
  }),[ds,effectiveDateRange,ctrlEffective,sumLocs,sumOkLocs,sumFlLocs,labInRange]);

  // ── FOB section ───────────────────────────────────────────────
  const fobSec=React.useMemo(()=>_mark('compute:fobSec',()=>{
    // Prefer the dollar-weighted qsr_fob roll-up (TRUE grouped average + both
    // periods from one consistent source). Fall back to the manual FOB Report
    // (straight-average %s) only when qsr_fob is unavailable.
    if(fobPeriods){
      const scope=(rows,locs)=>rows.filter(r=>locs.includes(String(r.loc)));
      const mtd=fobAgg(scope(fobPeriods.cur,sumLocs));
      if(!mtd) return null;
      const prior=fobAgg(scope(fobPeriods.prior,sumLocs));
      const mtdOk=fobAgg(scope(fobPeriods.cur,sumOkLocs)),mtdFl=fobAgg(scope(fobPeriods.cur,sumFlLocs));
      const pr=f=>prior?prior[f]:null;
      // Disc/Coupon district total — verified 2026-08-04 the direct mtd.discCoupon computation
      // (same fobAgg() call that already produces real fobPct/pLFoodPct/baseFoodPct for the SAME
      // scoped rows) sometimes came back blank/zero even though the underlying qsr_fob data and
      // the OK/FL regional splits were provably correct (district total ≈0.51% cross-checked
      // against Supabase directly). Rather than ship an unexplained direct fix, backstop it with
      // the dollar-weighted combination of the two regional splits — mathematically identical to
      // the district figure by construction (Σdistrict = ΣOK + ΣFL), correct regardless of what
      // causes the direct path to miss. Falsy check (not `??`) is deliberate — the first attempt
      // used `??` and stayed broken because the direct path was landing on a literal 0, not
      // null/undefined, so `??` never triggered the fallback; discCoupon is always ≥0 in practice
      // (a discount amount), so treating 0 as "use the fallback" is safe here.
      const discCouponTotal = mtd.discCoupon || ((mtdOk||mtdFl) ?
        (((mtdOk?.discCoupon||0)*(mtdOk?.sales||0) + (mtdFl?.discCoupon||0)*(mtdFl?.sales||0)) /
         (((mtdOk?.sales||0) + (mtdFl?.sales||0)) || 1)) : null);
      // Sales-weighted targets across the scope (owner: pass targets to the AAG tile like the
      // diagnosis strip). Σ(target × store sales) / Σsales, per component.
      const _curS=scope(fobPeriods.cur,sumLocs);
      // 2026-08-31 fix -- DEFAULT_TARGETS alone is a hardcoded constants.js seed that never
      // reflects a fresh Monthly Targets upload; layer this period's monthly_targets override
      // on top, same ds.allMonthlyTargets source eom-supervisor.js's computeStoreEOM() already
      // reads (App.js:1523 loads it once for the whole app). Keyed by fobPeriods.curYM (the
      // period THIS tile is actually showing), not any other period.
      const _ymM=/^(\d{4})-0?(\d{1,2})$/.exec(fobPeriods.curYM||'');
      const _mtBucket=_ymM?ds?.allMonthlyTargets?.[`${_ymM[1]}-${+_ymM[2]}`]:null;
      const wTgt=(tk)=>{let n=0,d=0;for(const r of _curS){const loc=String(parseInt(r.loc,10));const t=(_mtBucket?.[loc]?.[tk]!=null?_mtBucket[loc][tk]:DEFAULT_TARGETS[loc]?.[tk]);const s=r.prodSalesAmt||0;if(t!=null&&s){n+=t*s;d+=s;}}return d?n/d:null;};
      const tgts={fobPct:wTgt('tFOBTarget'),unexplained:wTgt('tUnex'),compWaste:wTgt('tCompWaste'),rawWaste:wTgt('tRawWaste'),condiment:wTgt('tCondiment'),empMeal:wTgt('tEmpFood'),statVar:wTgt('tStatLoss'),baseFoodPct:wTgt('tFOBBase'),pLFoodPct:wTgt('tFOBTotal')};
      return {
        tgts,
        fobPct:mtd.fobPct,baseFoodPct:mtd.baseFoodPct,unexplained:mtd.unexplained,
        compWaste:mtd.compWaste,rawWaste:mtd.rawWaste,condiment:mtd.condiment,
        empMeal:mtd.empMeal,statVar:mtd.statVar,discCoupon:discCouponTotal,
        pLFoodPct:mtd.pLFoodPct,pLPaperPct:mtd.pLPaperPct,
        primaryIsMTD:true,curMonth:fobPeriods.curLabel,priorMonth:fobPeriods.priorLabel,
        okFobPct:mtdOk&&mtdOk.fobPct,flFobPct:mtdFl&&mtdFl.fobPct,
        okPLFoodPct:mtdOk&&mtdOk.pLFoodPct,flPLFoodPct:mtdFl&&mtdFl.pLFoodPct,
        okBaseFoodPct:mtdOk&&mtdOk.baseFoodPct,flBaseFoodPct:mtdFl&&mtdFl.baseFoodPct,
        okUnexp:mtdOk&&mtdOk.unexplained,flUnexp:mtdFl&&mtdFl.unexplained,
        okCompWaste:mtdOk&&mtdOk.compWaste,flCompWaste:mtdFl&&mtdFl.compWaste,
        okRawWaste:mtdOk&&mtdOk.rawWaste,flRawWaste:mtdFl&&mtdFl.rawWaste,
        okCondiment:mtdOk&&mtdOk.condiment,flCondiment:mtdFl&&mtdFl.condiment,
        okEmpMeal:mtdOk&&mtdOk.empMeal,flEmpMeal:mtdFl&&mtdFl.empMeal,
        okStatVar:mtdOk&&mtdOk.statVar,flStatVar:mtdFl&&mtdFl.statVar,
        okDiscCoupon:mtdOk&&mtdOk.discCoupon,flDiscCoupon:mtdFl&&mtdFl.discCoupon,
        priorFobPct:pr('fobPct'),priorBaseFoodPct:pr('baseFoodPct'),priorPLFoodPct:pr('pLFoodPct'),priorPLPaperPct:pr('pLPaperPct'),
        priorUnexplained:pr('unexplained'),priorCompWaste:pr('compWaste'),priorRawWaste:pr('rawWaste'),
        priorCondiment:pr('condiment'),priorEmpMeal:pr('empMeal'),priorStatVar:pr('statVar'),priorDiscCoupon:pr('discCoupon'),
      };
    }
    // Fallback: manual FOB Report only (no auto qsr_fob). fobRecent rows here are the
    // MANUAL upload's already-computed per-store-day %s (no raw $ amounts to re-sum the
    // way fobAgg does for the auto MTD path above) — but they DO carry `sales`, so this
    // can still be a real Σ(pct×sales)/Σsales weighted average instead of mktAvg's
    // average-of-per-store-averages (2026-08-06, cleanup-backlog Class 1).
    if(!fobRecent.length)return null;
    const scoped=fobRecent.filter(r=>sumLocs.includes(String(r.loc)));
    const a=f=>avgOf(scoped,f);
    const wAvg=(rows,f)=>{let n=0,d=0;for(const r of rows){const v=r[f],s=r.sales||0;if(v!=null&&!isNaN(v)&&s>0){n+=v*s;d+=s;}}return d?n/d:null;};
    const wScope=(locs,f)=>wAvg(fobRecent.filter(r=>locs.includes(String(r.loc))),f);
    return{
      fobPct:a('fobPct'),baseFoodPct:a('baseFoodPct'),unexplained:a('unexplained'),
      compWaste:a('compWaste'),rawWaste:a('rawWaste'),condiment:a('condiment'),
      empMeal:a('empMeal'),statVar:a('statVar'),discCoupon:a('discCoupon'),
      pLFoodPct:a('pLFoodPct'),pLPaperPct:a('pLPaperPct'),primaryIsMTD:false,
      okFobPct:wScope(sumOkLocs,'fobPct'),flFobPct:wScope(sumFlLocs,'fobPct'),
      okPLFoodPct:wScope(sumOkLocs,'pLFoodPct'),flPLFoodPct:wScope(sumFlLocs,'pLFoodPct'),
      okBaseFoodPct:wScope(sumOkLocs,'baseFoodPct'),flBaseFoodPct:wScope(sumFlLocs,'baseFoodPct'),
      okUnexp:wScope(sumOkLocs,'unexplained'),flUnexp:wScope(sumFlLocs,'unexplained'),
      okCompWaste:wScope(sumOkLocs,'compWaste'),flCompWaste:wScope(sumFlLocs,'compWaste'),
      okRawWaste:wScope(sumOkLocs,'rawWaste'),flRawWaste:wScope(sumFlLocs,'rawWaste'),
      okCondiment:wScope(sumOkLocs,'condiment'),flCondiment:wScope(sumFlLocs,'condiment'),
      okEmpMeal:wScope(sumOkLocs,'empMeal'),flEmpMeal:wScope(sumFlLocs,'empMeal'),
      okStatVar:wScope(sumOkLocs,'statVar'),flStatVar:wScope(sumFlLocs,'statVar'),
      okDiscCoupon:wScope(sumOkLocs,'discCoupon'),flDiscCoupon:wScope(sumFlLocs,'discCoupon'),
    };
  }),[fobPeriods,fobRecent,sumLocs,sumOkLocs,sumFlLocs,ds]);
  // FOB tile color: the rulebook's answer for the tile's own FOB% against its sales-weighted target.
  const _fobScore=fobSec&&fobSec.tgts?scoreColor({metric:'fob',actual:fobSec.fobPct,target:fobSec.tgts.fobPct,cutoffs:ds&&ds.scoringCutoffs}):null;

  // ── Intelligence Summary (Morning Brief) ─────────────────────────
  const intelSec=React.useMemo(()=>_mark('compute:intelSec',()=>{
    if(!stores.length) return null;
    // Weighted district targets (sales-weighted where possible, else simple avg)
    const getTgt=(tKey,dflt)=>{
      const vals=allLocs.map(l=>{const t=tolMergedTarget(ds,l,settings);return t[tKey]??dflt;});
      return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:dflt;
    };
    // #164: laborTgt routes through resolveLaborTarget (tCrewLabor), not the generic
    // getTgt('tLabor', ...) — same field the score/findings/other panels now all cite.
    const laborTgt=(()=>{const vals=allLocs.map(l=>{const t=tolMergedTarget(ds,l,settings);return resolveLaborTarget(t)??0.22;});return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:0.22;})();
    const fobTgt=getTgt('tFOBTotal',0.279);
    const oepeTgt=getTgt('tOepe',140);
    const tpphTgt=getTgt('tTpph',5.5);
    const parkTgt=getTgt('tPark',0.12);
    // District Pulse radar (dispatch: panel-disagreement audit, 2026-12-15) reused to replace
    // that tile's own hardcoded ≤0.30%/≤4.0% literals — these two match the EXACT fields its
    // T-Red/FOB wedges score against (tRedAPct, tFOBBase), NOT fobTgt above (tFOBTotal, the
    // ~28% total-food-cost field — a different metric at a different scale, so fobTgt itself
    // must stay un-reused for that wedge).
    const tRedTgt=getTgt('tRedAPct',0.003);
    const fobBaseTgt=getTgt('tFOBBase',0.04);
    // Per-store alert analysis
    const diMap=settings.dialedIn||{};
    const storeAlerts=allLocs.map(loc=>{
      const t=tolMergedTarget(ds,loc,settings);
      const locLabor=laborSec?.ranked?.find(r=>r.loc===String(loc))?.laborPct;
      const locMape=diMap[loc]?.mape6w??diMap[loc]?.mape4w??diMap[loc]?.mape;
      const s=stores.find(st=>st.loc===String(loc));
      const p=s?.p||{};
      const issues=[];
      if(p.t4w!=null&&p.t4w<-0.05) issues.push('sales↓');
      if(locLabor!=null&&locLabor>(resolveLaborTarget(t)||laborTgt)+0.02) issues.push('labor↑');
      if(locMape!=null&&locMape>10) issues.push('mape↑');
      return{loc,issues};
    }).filter(x=>x.issues.length>0);
    const declineSt=storeAlerts.filter(x=>x.issues.includes('sales↓')).length;
    const laborSt=storeAlerts.filter(x=>x.issues.includes('labor↑')).length;
    const mapeSt=storeAlerts.filter(x=>x.issues.includes('mape↑')).length;
    // Which of the three Intelligence-Summary targets are REAL (>=1 store has one set) vs the hardcoded
    // 22% / 27.9% / 140s fallback getTgt/laborTgt fall to when NO store does. The status badges name the
    // target they graded against, so a fallback must say "default", never pose as a store's own target.
    const _real=(fn)=>allLocs.some(l=>{const t=tolMergedTarget(ds,l,settings);const v=fn(t);return v!=null&&v>0;});
    // NOTE: `real` = at least ONE in-scope store has an owner-set target for the field (the shown number is then the
    // district average of the real ones, with the hardcoded default only filling stores that lack one). `false` =
    // NO store has one, so the number shown is purely the hardcoded fallback.
    const tgtReal={labor:_real(t=>resolveLaborTarget(t)),fob:_real(t=>t.tFOBTotal),oepe:_real(t=>t.tOepe),tred:_real(t=>t.tRedAPct),fobBase:_real(t=>t.tFOBBase)};
    return{laborTgt,fobTgt,oepeTgt,tpphTgt,parkTgt,tRedTgt,fobBaseTgt,tgtReal,storeAlerts,declineSt,laborSt,mapeSt};
  }),[allLocs,stores,settings,laborSec,ds]);

  // ── Existing district projection (reuse existing data) ────────
  const [deepStore,setDeepStore]=React.useState(null);
  const [projPeriod,setProjPeriod]=React.useState('week');

  const userName=settings.userName||'';
  const hour=today.getHours();
  const greetWord=hour<12?'Good morning':hour<17?'Good afternoon':'Good evening';

  const [headerScrolled, setHeaderScrolled] = React.useState(false);
  const handleAAGScroll = React.useCallback((e) => {
    setHeaderScrolled(e.currentTarget.scrollTop > 60);
  }, []);

  const pF=v=>v!=null?fP(v):'—';
  const pFn=(v,d=1)=>v!=null?((v*100).toFixed(d)+'%'):'—';
  const sFmt=v=>v!=null?f$(Math.round(v)):'—';
  const tFmt=v=>v!=null?Math.round(v)+'s':'—';

  // ── Weekly trend (last 6 completed weeks, for Projections sparkline) ─
  // ── Deferred CI + Drift (Enhancement 3+4) ────────────────────────────────
  // Computed asynchronously after initial render to avoid blocking the page
  // load with 2,000+ forecastDay calls. Yields to the event loop between each
  // store so no single macrotask exceeds ~150ms.
  const [ciAndDrift,setCiAndDrift]=React.useState(null);
  React.useEffect(()=>{
    if(!ds||!ds.loaded||!stores||!stores.length){setCiAndDrift(null);return;}
    let cancelled=false;
    const Y=()=>new Promise(r=>setTimeout(r,0)); // yield helper
    const run=async()=>{
      try{
        const nextWeekStart=mwStart();
        const cfg={...settings,_userEvents:userEvents||{}};

        // computeStoreSigma inlined with per-row yields (every 5 forecastDay calls)
        // prevents any single macrotask from exceeding ~40ms
        const sigmas=[];
        for(const s of stores){
          const loc=s.loc;
          const anchor=ds.lastActual&&ds.lastActual[loc]?ds.lastActual[loc]:new Date();
          const cutoff=addD(anchor,-42);
          const _locLab=locRows(ds.laborByLoc,ds.laborRows,loc);
          const rows=_locLab.filter(r=>r.date>=cutoff&&r.date<=anchor&&r.sales>0);
          if(rows.length<7){sigmas.push(0.07);await Y();continue;}
          const errs=[];
          for(let i=0;i<rows.length;i++){
            if(i>0&&i%5===0){await Y();if(cancelled)return;}
            try{
              const fc=forecastDay(loc,rows[i].date,ds,cfg,null,null);
              if(fc&&!fc.isFuture&&fc.actual&&fc.actual>0){
                const e=(fc.actual-fc.forecast)/fc.actual;
                if(Math.abs(e)<0.40) errs.push(e);
              }
            }catch{}
          }
          if(errs.length>=5){
            const mean=errs.reduce((a,b)=>a+b,0)/errs.length;
            sigmas.push(+Math.sqrt(errs.reduce((a,b)=>a+(b-mean)**2,0)/errs.length).toFixed(4));
          }else sigmas.push(0.07);
          await Y();
        }
        if(cancelled)return;

        const avgSigma=sigmas.reduce((a,b)=>a+b,0)/sigmas.length||0.07;

        // forecastDay for next week projection — yield between stores
        const dayFcs=[];
        for(const s of stores){
          try{const r=forecastDay(s.loc,nextWeekStart,ds,settings);dayFcs.push(r&&!r.noLYData?(r.forecast||0):0);}catch{dayFcs.push(0);}
          await Y();
        }
        if(cancelled)return;

        const weekFcTotal=dayFcs.reduce((a,b)=>a+b,0)*7;
        const ciLow=weekFcTotal>0?Math.round(weekFcTotal*(1-1.645*avgSigma)):0;
        const ciHigh=weekFcTotal>0?Math.round(weekFcTotal*(1+1.645*avgSigma)):0;

        // computeMAPEDrift inlined with per-row yields
        const driftStores=[];
        for(const s of stores){
          const loc=s.loc;
          const anchor=ds.lastActual&&ds.lastActual[loc]?ds.lastActual[loc]:new Date();
          const cut2=addD(anchor,-14),cut6=addD(anchor,-42);
          const _locLab=locRows(ds.laborByLoc,ds.laborRows,loc);
          const rows6=_locLab.filter(r=>r.date>=cut6&&r.date<=anchor&&r.sales>0);
          if(rows6.length<7){await Y();continue;}
          const rows2=rows6.filter(r=>r.date>=cut2);
          const errOf=async(rowsToProcess)=>{
            const errs=[];
            for(let i=0;i<rowsToProcess.length;i++){
              if(i>0&&i%5===0){await Y();if(cancelled)return null;}
              try{
                const fc=forecastDay(loc,rowsToProcess[i].date,ds,cfg,null,null);
                if(!fc||fc.isFuture||!fc.actual||fc.actual<=0||!fc.forecast) continue;
                errs.push(Math.abs(fc.actual-fc.forecast)/fc.actual*100);
              }catch{}
            }
            return errs;
          };
          const err6=await errOf(rows6);if(err6===null||cancelled)return;
          if(!err6.length){await Y();continue;}
          const err2=await errOf(rows2);if(err2===null||cancelled)return;
          const mape6=err6.reduce((a,b)=>a+b,0)/err6.length;
          const mape2=err2.length?err2.reduce((a,b)=>a+b,0)/err2.length:mape6;
          const drift=Math.abs(mape2-mape6);
          const d={mape2w:+mape2.toFixed(1),mape6w:+mape6.toFixed(1),drift:+drift.toFixed(1),
            status:drift>=5?'recalibrate':drift>=2?'warn':'ok'};
          if(d.status!=='ok'&&d.drift>=2) driftStores.push({s,d});
          await Y();
        }
        if(cancelled)return;
        setCiAndDrift({ciLow,ciHigh,driftStores,avgSigma});
      }catch(e){if(!cancelled)setCiAndDrift(null);}
    };
    run();
    return()=>{cancelled=true;};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[ds&&ds.laborRows&&ds.laborRows.length,stores&&stores.length]);

  // Auto-first (data-integrity sweep signature #2, MEDIUM item) — was ds.laborRows only,
  // manual-only; sits next to code elsewhere in this view that already migrated OEPE/Labor/
  // T-Reds for the same reason.
  const weeklyTrend=React.useMemo(()=>_mark('compute:weeklyTrend',()=>
    computeWeeklyTrend(ds,allLocs,settings?.weekStartDay,today,{closedLocs,lifecycle:settings?.storeLifecycle,openDates:settings?.storeOpenDates})
  ),[ds,allLocs,closedLocs,settings?.storeLifecycle,settings?.storeOpenDates,settings?.weekStartDay]);

  // ── Leaderboard store rankings ────────────────────────────────────────
  const lbData=React.useMemo(()=>_mark('compute:lbData',()=>{
    const META={
      // Auto-first via metric-source.js's shared metricSumCoverage (METRIC_SOURCES' full 'sales'
      // chain: qsrActSummaryRows -> lifelenzDarDailyRows -> laborRows -> darManualDailyRows) --
      // was labInRange only (manual laborRows merged with qsrActSummaryRows alone, missing the
      // lifelenzDarDailyRows/darManualDailyRows tiers), the one leaderboard tab not yet migrated
      // to the same auto+manual merged-source treatment oepe/labor/tred (just below) already
      // got. Owner screenshot, 2026-12-15: Store Leaderboard's Sales tab read "No data for this
      // period" for a window where FOB/Controls tiles had real numbers.
      sales:{getVal:loc=>{const v=metricSumCoverage(ds,loc,effectiveDateRange,'sales').sum;return v>0?v:null;},
        fmt:v=>f$(Math.round(v)),higherBetter:true,label:'Net Sales',unit:'$'},
      // OEPE/Labor/T-Reds read the AUTO+manual merged effective sources (svcEffective/ctrlEffective) so
      // they populate from the cloud DAR/Glimpse feeds — not just manual Ops/Controls uploads, which
      // stopped mid-July and left these three tabs blank. Fall back to the raw in-range arrays if empty.
      oepe:{getVal:loc=>avgOf((svcEffective.rows||[]).filter(r=>r.loc===String(loc)),'oepe') ?? avgOf(opsInRange.filter(r=>r.loc===String(loc)),'oepe'),
        fmt:v=>Math.round(v)+'s',higherBetter:false,label:'OEPE W/O Parked',unit:'s'},
      labor:{getVal:loc=>avgOf((ctrlEffective.rows||[]).filter(r=>r.loc===String(loc)),'laborPct') ?? avgOf(labInRange.filter(r=>r.loc===String(loc)),'laborPct'),
        fmt:v=>((v||0)*100).toFixed(2)+'%',higherBetter:false,label:'Labor %',unit:'%'},
      tred:{getVal:loc=>avgOf((ctrlEffective.rows||[]).filter(r=>r.loc===String(loc)),'tRedAPct',true) ?? avgOf(ctrlInRange.filter(r=>r.loc===String(loc)),'tRedAPct',true),
        fmt:v=>((v||0)*100).toFixed(2)+'%',higherBetter:false,label:'T-Red After %',unit:'%'},
    };
    const m=META[lbMetric]||META.sales;
    const data=allLocs.map(loc=>({loc,name:STORE_NAMES[String(loc)]||loc,
      value:m.getVal(loc),org:flLocs.includes(String(loc))?'FL':'OK'}))
      .filter(x=>x.value!=null)
      .sort((a,b)=>m.higherBetter?b.value-a.value:a.value-b.value);
    const avg=data.length?data.reduce((a,s)=>a+s.value,0)/data.length:null;
    return{data,avg,fmt:m.fmt,label:m.label,higherBetter:m.higherBetter};
  }),[lbMetric,labInRange,opsInRange,ctrlInRange,svcEffective,ctrlEffective,allLocs,flLocs,ds,effectiveDateRange]);

  // Digital sales section useMemo
  const digitalSec=React.useMemo(()=>_mark('compute:digitalSec',()=>{
    // Channel breakdown (deliv/mop/kiosk) comes from channelRows = manual labor MERGED with the
    // emailed Sales Ledger and the auto-pulled Sales Mix — NOT labInRange (labor + DAR), because
    // the DAR has no channel split, so once manual labor stopped the tile read 0% digital (Notes:
    // Jul-2026). #dispatch11: Sales Ledger alone had gone empty for a real window (0 rows,
    // 2026-08-12..16) while Sales Mix stayed fully populated for the same dates — Sales Mix is
    // now the auto backstop for exactly the days Ledger doesn't cover.
    const chRows=channelRows.rows||[];
    if(!chRows.length)return null;
    const sm=sumLocs.map(loc=>{
      const rows=chRows.filter(r=>r.loc===String(loc));
      const tot=rows.reduce((a,r)=>a+(r.allNetSales||r.sales||0),0);
      if(!tot)return null;
      const deliv=rows.reduce((a,r)=>a+(r.delivSales||0),0);
      const mop=rows.reduce((a,r)=>a+(r.mopSales||0),0);
      const kiosk=rows.reduce((a,r)=>a+(r.kioskSales||0),0);
      const dt=rows.reduce((a,r)=>a+(r.dtSales||0),0);
      const eatIn=rows.reduce((a,r)=>a+(r.eatInSales||0),0);
      return{loc,tot,deliv,mop,kiosk,dig:deliv+mop+kiosk,dt,eatIn,org:sumFlLocs.includes(String(loc))?'FL':'OK'};
    }).filter(Boolean);
    if(!sm.length)return null;
    const distTot=sm.reduce((a,s)=>a+s.tot,0);
    if(!distTot)return null;
    const distDig=sm.reduce((a,s)=>a+s.dig,0);
    const distDeliv=sm.reduce((a,s)=>a+s.deliv,0);
    const distMop=sm.reduce((a,s)=>a+s.mop,0);
    const distKiosk=sm.reduce((a,s)=>a+s.kiosk,0);
    const pct=v=>distTot>0?v/distTot:null;
    const mktPct=(locs,field)=>{const ms=sm.filter(s=>locs.includes(String(s.loc)));const t=ms.reduce((a,s)=>a+s.tot,0);const v=ms.reduce((a,s)=>a+s[field],0);return t>0?v/t:null;};
    return{digitalPct:pct(distDig),delivPct:pct(distDeliv),mopPct:pct(distMop),kioskPct:pct(distKiosk),
      digitalSales:distDig,delivSales:distDeliv,mopSales:distMop,kioskSales:distKiosk,totSales:distTot,
      okDigPct:mktPct(sumOkLocs,'dig'),flDigPct:mktPct(sumFlLocs,'dig'),
      okDelivPct:mktPct(sumOkLocs,'deliv'),flDelivPct:mktPct(sumFlLocs,'deliv'),
      okMopPct:mktPct(sumOkLocs,'mop'),flMopPct:mktPct(sumFlLocs,'mop'),
      okKioskPct:mktPct(sumOkLocs,'kiosk'),flKioskPct:mktPct(sumFlLocs,'kiosk'),
      digStoreCount:sm.filter(s=>s.dig>0).length,storeCount:sm.length};
  }),[channelRows,sumOkLocs,sumFlLocs,sumLocs]);

  // ── No data state ─────────────────────────────────────────────
  // noData is false when either manual laborRows OR auto-synced qsrActSummaryRows are present
  const noData=!ds?.laborRows?.length&&!ds?.qsrActSummaryRows?.length;

  // ── District weekly projections — memoized so 189 forecastDay calls only fire
  // when ds/stores/settings/userEvents actually change, not on every render
  // (opening Data Manager, state updates, etc. previously re-ran all 189 calls).
  //
  // Dispatch22, Workstream A: those 189 calls were still 76,503 ms of 82,221 ms measured
  // render time (93%) even memoized, because every ds/settings/userEvents change re-ran the
  // whole thing — up to 4.3s just to close a modal. scripts/forecast-week-precompute.mjs now
  // runs forecastDay() for the current week server-side, daily, and writes
  // ds.forecastWeekCache (forecast_week_cache table). A store whose current week is FULLY
  // covered by the cache skips its 7 forecastDay() calls entirely and reads the cached
  // {forecast,ly} instead — forecastDay's OWN computation is unchanged, this only changes
  // where it runs. A store with a partial/missing cache (precompute hasn't run yet, a new
  // store, a failed run) falls back to the exact live computation this used unconditionally
  // before, so a stale or absent cache degrades to today's behavior rather than blanking
  // the panel. The cloud-actuals same-day patch below (freshest-wins for TODAY's sales) is
  // unchanged and still runs on every day regardless of which path produced the forecast —
  // it exists specifically because actuals move faster than a once-daily cache should.
  const weekProjections=React.useMemo(()=>_mark('compute:weekProjections',()=>{
    // Only rendered once homeReady (the tile is gated on it): computing before that ran 189 forecastDay calls for every partial flush.
    if(!homeReady||!ds||!ds.loaded||!stores||!stores.length)return null;
    const _today=new Date();
    const wsd=settings.weekStartDay!=null?settings.weekStartDay:3;
    const ws=new Date(_today);while(ws.getDay()!==wsd)ws.setDate(ws.getDate()-1);
    const weekDays=Array.from({length:7},(_,i)=>addD(new Date(ws.getFullYear(),ws.getMonth(),ws.getDate(),12),i));
    const wsKey=dKey(new Date(ws.getFullYear(),ws.getMonth(),ws.getDate(),12));
    const weekDayKeys=weekDays.map(dKey);
    // computeEventFactors called ONCE here — not 189× inside the loop
    const _eventFactors=_mark('compute:weekProjections:eventFactors',()=>(
      settings.useEventRegistry!==false?computeEventFactors(ds,userEvents||{}):{}));
    const cfg={...settings,_userEvents:userEvents||{},_eventFactors};
    const _allLocs=(stores||[]).filter(s=>/^\d+$/.test(s.loc)).map(s=>s.loc);
    // Precomputed cache lookup: {loc}_{dayKey} -> {forecast,ly} — see the useMemo's own
    // comment above. Only forecast/ly are read from the cache; actual is ALWAYS recomputed
    // live below (a once-daily cache would show a stale in-progress day's sales, exactly
    // what the cloud-actuals patch beneath this already exists to keep fresh).
    const _cache={};
    _mark('compute:weekProjections:cacheIndex',()=>{
      for(const r of (ds.forecastWeekCache||[])){
        if(!r||r.loc==null||!r.date)continue;
        _cache[String(r.loc)+'_'+dKey(r.date)]={forecast:r.forecast,ly:r.ly};
      }
    });
    // Cloud actuals supplement: the forecast engine reads actuals ONLY from manually
    // uploaded laborRows (laborIdx), so the current partial week — whose actuals arrive
    // in the auto-synced qsrActSummaryRows (DAR) — showed blank Actual/vs LY/Acc% all
    // week. Index the cloud daily sales/LY per (normLoc, dayKey) and fill any day the
    // manual path left at 0 (freshest-wins: manual is never overridden). ly is upgraded
    // to the cloud row's REAL last-year sales when present (fixes vs-LY on filled days).
    const _nl=l=>String(parseInt(String(l).replace(/\D/g,''),10)||'');
    const _cloudAct={}, _cloudLY={};
    _mark('compute:weekProjections:cloudActualsIndex',()=>{
      for(const r of (ds.qsrActSummaryRows||[])){
        if(!r||r.loc==null||!r.date)continue;
        const k=_nl(r.loc)+'|'+dKey(r.date);
        const s=(r.allNetSales||r.sales)||0;
        if(s>0&&_cloudAct[k]==null)_cloudAct[k]=s;
        if(r.lySales>0&&_cloudLY[k]==null)_cloudLY[k]=r.lySales;
      }
    });
    // Dispatch #31: real click-trace data showed compute:weekProjections costing ~1.25s/call
    // even though a same-session Supabase check found forecast_week_cache 100% complete for
    // the current week — i.e. the cost isn't (always) live forecastDay fallback. The two marks
    // below turn "cache coverage vs. everything-else" from a guess into a measured split, and
    // the count() calls answer "how many of the 27 stores hit the cache THIS render" directly
    // (mark()'s 1ms floor would silently drop that as a timing — a cache hit is a few object
    // lookups, not real work — so it needs its own untimed counter).
    const storeProjs=_allLocs.map(loc=>{
      // #1221: was ds.targets[loc]||DEFAULT_TARGETS[loc] -- the #153/#167 defect-1 pattern
      // (ds.targets is {} on every cloud-load path). forecastDay's only read off this is
      // t.tGrowth, so a Targets-panel/v2 growth-rate override was silently ignored.
      const t=(settings.targets&&settings.targets[loc])||(ds.targets&&ds.targets[loc])||DEFAULT_TARGETS[loc]||{};
      // Cache hit only when EVERY day this week is present for this store — a partial
      // cache (mid-backfill, a store added after the last precompute run) falls all the
      // way back to live for the whole store rather than mixing cached and live forecast
      // numbers within one week's row, which would make wkTotal an inconsistent blend.
      const _cacheHit=weekDayKeys.every(dk=>_cache[loc+'_'+dk]);
      _count(_cacheHit?'weekProjections:storeCacheHit':'weekProjections:storeCacheMiss');
      const rowDays=weekDays.map(d=>{
        const dk=dKey(d);
        let fc,ly,act;
        if(_cacheHit){
          const c=_cache[loc+'_'+dk];
          fc=c.forecast||0; ly=c.ly||0;
          // Same "most-recent-actual" lookup every forecastDay model branch does internally
          // (manual laborRows first, DAR fallback) — exported as fetchRecentActual() so a
          // cache-hit day (which skipped calling forecastDay at all) still gets a correct,
          // live-fresh actual instead of a second hand-copy of that lookup drifting from it.
          act=_mark('compute:weekProjections:cacheReadDay',()=>fetchRecentActual(ds,loc,d));
        }else{
          const r=_mark('compute:weekProjections:liveForecastDay',()=>forecastDay(loc,d,ds,cfg,null,t));
          fc=r.forecast||0; act=r.actual||0; ly=r.lyAdj||0;
        }
        if(act<=0){ const ck=_nl(loc)+'|'+dk; const ca=_cloudAct[ck]; if(ca>0){ act=ca; const cly=_cloudLY[ck]; if(cly>0)ly=cly; } }
        return{fc,act,ly};
      });
      const wkTotal=rowDays.reduce((a,r)=>a+r.fc,0);
      const lyTotal=rowDays.reduce((a,r)=>a+r.ly,0);
      const actualTotal=rowDays.reduce((a,r)=>a+r.act,0);
      const vsLY=lyTotal>0?((wkTotal-lyTotal)/lyTotal*100).toFixed(2):null;
      return{loc,name:STORE_NAMES[String(loc)]||loc,wkTotal,lyTotal,actualTotal,vsLY,org:orgOf(loc),rowDays};
    }).sort((a,b)=>b.wkTotal-a.wkTotal);
    return{storeProjs,weekDays,wsKey};
  }),[homeReady,ds?.laborRows?.length,ds?.qsrActSummaryRows?.length,ds?.forecastWeekCache?.length,stores,settings,userEvents]);

  // ── Print / Export (dispatch #143) ──────────────────────────────
  // Design call: see the module-level comment above leaderboardExportSpec/buildAtAGlancePrintHtml
  // for why this is a curated summary (state comment + KPI snapshot + full movers + full store
  // leaderboard), not a reproduction of all 12 configurable dashboard sections. scopeStr reflects
  // whatever location scope App.js already narrowed `stores` to (the FL/OK pill, or all) — this
  // panel takes no location scope of its own, so "whatever's currently in view given the active
  // location scope" is exactly what allLocs/okLocs/flLocs already encode.
  const scopeStr = React.useMemo(() => {
    if (!allLocs.length) return 'No Locations';
    if (flLocs.length === allLocs.length) return 'Florida';
    if (okLocs.length === allLocs.length) return 'Oklahoma';
    return `All Locations (${allLocs.length} stores)`;
  }, [allLocs.length, okLocs.length, flLocs.length]);
  const rangeStr = dateRange && dateRange.s
    ? dateRange.s.toLocaleDateString('en-US',{month:'short',day:'numeric'}) + ' – ' + dateRange.e.toLocaleDateString('en-US',{month:'short',day:'numeric'})
    : 'This Week';

  const exportSpec = React.useMemo(() => leaderboardExportSpec(lbData, scopeStr, rangeStr), [lbData, scopeStr, rangeStr]);

  const handlePrintReport = React.useCallback(() => {
    const html = buildAtAGlancePrintHtml({ scopeStr, rangeStr, ruleComment, dataAge, latestLab, digitalSec, hlth, salesRecon, moversStrip, lbData });
    printHtml(html, { autoPrint: false });
  }, [scopeStr, rangeStr, ruleComment, dataAge, latestLab, digitalSec, hlth, salesRecon, moversStrip, lbData]);

  // ── RENDER ────────────────────────────────────────────────────
  // #225: was overflowY:'auto' with onScroll here AND flex:1/overflowY:'auto' on the
  // scroll region below — nested scrollers, and this outer one had no actual content
  // of its own to scroll (everything but the header was pinned flexShrink:0 above the
  // real scroller). Outer is now hidden; the scroll listener lives on the one real
  // scroller below, and the six pinned blocks (heatmap/movers/checklist/section-config/
  // Loaded Data) moved inside it as normal flow so a phone viewport has somewhere to go.
  return div({style:{display:'flex',flexDirection:'column',height:'100%',overflowY:'hidden'}},

    // ── WELCOME HEADER ─────────────────────────────────────────
    // Daybreak hero rewrite (2026-12-10, owner: "i want the app to look as close as possible,
    // preferably match the mockup... Please make sure this is done right!" + explicit go-ahead
    // for a full rewrite if needed). Previously a hardcoded-always-dark gradient (#090e18),
    // justified across 5 prior Daybreak passes as a deliberate "this background never changes
    // with theme/mode" exception -- which is exactly why its own text then needed a PARALLEL set
    // of hardcoded white-alpha patches (the 2026-12-10 greeting stopgap, the pre-existing badge
    // backgrounds) just to stay legible against it. That reasoning is the opposite of what the
    // real mockup is -- a light-first, theme-driven surface, same as the app's own shipped
    // default (CLAUDE.md: "LIGHT is the shipped default; dark is a selectable mode") and every
    // other Daybreak-converted surface in this app.
    //
    // DECISION (hero identity): rebuilt as a real token-driven surface, `var(--surf2)` -- the
    // SAME elevated-bar tier `cardHead()` already uses for the 9 section headers rendered below
    // it -- rather than either (a) a plain `var(--surf)` card indistinguishable from the content
    // below, or (b) a new invented tint. This was a deliberate choice between those three, not a
    // default: `var(--surf2)` reuses a tier this redesign already established as "this is a
    // header bar, not body content" everywhere else on this exact page, so the hero reads as
    // distinct from the scrolling content beneath it without introducing a fourth visual idiom.
    // It inverts correctly in dark mode automatically, unlike the gradient it replaces. The
    // 36px icon chip below (bigger than cardHead's 24px, for a page-level hero rather than a
    // section card) is the other half of that same chip-plus-accent-title vocabulary.
    //
    // Every hardcoded white-alpha color this header used to carry -- the greeting (x2), the
    // AI Narrative comment text, the date-range chip, and the Rule-Based/AI Narrative toggle's
    // background pair -- is gone with it; none of them were a real design choice, each was only
    // ever load-bearing because the background behind it couldn't use theme tokens. See
    // light-mode-white-alpha.test.js's lowered ceiling (43 → 38) for the measured count.
    // Header-condensing pass (2026-12-13, owner, live, looking at this exact block right below
    // the topbar: "make sure to include this for a rework as well" -- same "buy back some real
    // estate... a lot of wasted space in prime location" ask as the topbar/Swing-alarm pass right
    // above it, folded into the same dispatch). Outer padding tightened 18/14 -> 14/10 (unscrolled)
    // -- a real, modest reduction, not a redesign of the hero identity block itself (the
    // 2026-12-10 Daybreak rewrite above is otherwise untouched: var(--surf2) surface, 36px icon
    // chip, PageTitle, scroll-collapse). The bigger win is below: 3 stacked rows merged into 1.
    // Mobile real-estate pass (owner, live, 2026-12-14 — follow-up to the 2026-12-13 condensing
    // dispatch, looking at this exact header on a phone: "it still takes up a lot of real
    // estate"). Two targeted, CSS-only changes (no new JS/isMb state — matches this file's
    // existing convention of flexWrap/clamp over window-width tracking):
    //  1. Horizontal padding now `clamp(12px,4vw,24px)` instead of a flat 24px — unchanged at
    //     desktop widths (4vw already exceeds 24px past ~600px, so it clamps to the same 24px
    //     this app has always used there) but genuinely tighter on a phone (≈16px at 390px).
    //  2. The title row below gained `flexWrap:'wrap'` — previously this row's two ends (the
    //     icon+title on the left, the date-range chip+export+print on the right) were forced
    //     onto one line by `justifyContent:'space-between'` with no wrap, which on a narrow
    //     phone squeezed "At a Glance" itself into 2 lines ("At a"/"Glance") to make room. With
    //     wrap, the right cluster simply drops to its own line when it doesn't fit, freeing the
    //     title to stay on one line — the same wrap convention the comment/toggle row two blocks
    //     below this one already uses for an identical squeeze.
    div({style:{background:'var(--surf2)',borderBottom:'1px solid var(--bdr)',
      padding:headerScrolled?'6px 24px':'14px clamp(12px,4vw,24px) 10px',
      flexShrink:0,transition:'padding .2s ease'}},

      // Title row — always visible, compact when scrolled
      div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',
        rowGap:4,marginBottom:headerScrolled?0:6}},
        div({style:{display:'flex',alignItems:'center',gap:10,minWidth:0}},
          // Icon chip in a tinted square — the exact `cardHead()` vocabulary (var(--adim)
          // background, scaled up here: 36px vs cardHead's 24px, for a page-level hero rather
          // than a section card). Hidden when scrolled, same as the info icon/greeting beside
          // it — the 6px-tall collapsed bar has no room for it.
          !headerScrolled&&div({style:{width:36,height:36,borderRadius:10,background:'var(--adim)',
            flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:18}},'📊'),
          div({style:{minWidth:0}},
            // #225's scroll-collapse (22px → 14px via headerScrolled) is unchanged -- a real,
            // independent UX win (more room for data once scrolled past the greeting) that this
            // rewrite had no reason to touch. The amber title color is also unchanged -- it was
            // never actually dependent on the dark background (amber reads correctly on
            // var(--surf2) in every one of the 8 theme/mode blocks too; it's this app's brand
            // accent, not a contrast hack that only worked against black), so there was no reason
            // to drop it just because the surface behind it became a real token.
            div({style:{display:'flex',alignItems:'center',gap:6,letterSpacing:'-0.5px',lineHeight:1.1}},
              h(PageTitle,{size:headerScrolled?14:22,color:'var(--amber)'},'At a Glance'),
              !headerScrolled&&h(InfoIcon,{articleKey:'home_at_a_glance'})),
            // Greeting — was the 2026-12-10 stopgap's own hardcoded white-alpha patch,
            // needed only because the surface behind it was hardcoded dark. Undone, not kept, now
            // that the surface is a real token: var(--text2)/var(--text3) are correct again in
            // both light and dark, per this dispatch's own explicit instruction.
            !headerScrolled&&(userName
              ?div({style:{fontSize:'13px',color:'var(--text2)',marginTop:2,fontWeight:500}},
                  greetWord+', '+userName+'!')
              // Mobile real-estate pass (2026-12-14): shortened from "(Add your name in
              // Settings ✎)" -- on a narrow phone that sentence alone wrapped across 2-3 lines,
              // the single biggest avoidable cost in this header for any signed-in user with no
              // name set yet. The full explanation isn't lost -- it's still the `title` tooltip,
              // same pattern as the recon badge's own tooltip two blocks below.
              :div({style:{fontSize:'12px',color:'var(--text3)',marginTop:2}},
                  greetWord+'!  ',
                  span({style:{fontSize:'10px',color:'var(--amber)',cursor:'pointer'},
                    onClick:()=>{}/* Settings is a separate nav */,
                    title:'Go to Settings → Your Name to personalize your greeting'},
                    '(Add your name ✎)')))
          )
        ),
        // Period label + print/export controls — always visible
        div({style:{display:'flex',alignItems:'center',gap:6,flexShrink:0}},
          // Pill-shaped chip on real tokens — was a hardcoded white-alpha (.18) / #fff pair on
          // a 4px rounded rect (the "always dark" exception); now var(--surf3)/var(--bdr)/
          // var(--text2), and rounded into a true pill (999px) matching the mockup's own chip
          // shape rather than the old rounded-rect. No tone/severity meaning here (it's a period
          // label, not a status), so this stays a plain chip rather than a forced StatusPill —
          // same "identity tag, not a state" reasoning the Task Queue/Four Decks passes already
          // used for their own non-severity pills.
          div({style:{fontSize:'10px',padding:'4px 10px',borderRadius:999,
            background:'var(--surf3)',border:'.5px solid var(--bdr)',
            color:'var(--text2)',fontWeight:600,letterSpacing:'.2px',whiteSpace:'nowrap'}},
            dateRange&&dateRange.s?
              dateRange.s.toLocaleDateString('en-US',{month:'short',day:'numeric'})+
              ' – '+dateRange.e.toLocaleDateString('en-US',{month:'short',day:'numeric'}):
              'This Week'),
          // Dispatch #143 — CSV/JSON export (full store leaderboard, current metric tab) + a
          // curated print report (state + KPI snapshot + full movers + full leaderboard). Hidden
          // while there's no leaderboard data to export, matching every other panel's convention.
          !noData&&lbData.data.length>0&&h(React.Suspense,{
            fallback:btn({className:'btn btn-sm',style:{opacity:.5,fontSize:'9px'},disabled:true},'⬇')},
            h(LazyExportDropdown,{rows:exportSpec.rows,columns:exportSpec.columns,title:exportSpec.title,filename:exportSpec.filename})),
          !noData&&lbData.data.length>0&&btn({className:'btn btn-sm',style:{fontSize:'9px',padding:'3px 8px'},
            onClick:handlePrintReport,title:'Print a district summary report'},'🖨'),
        )
      ),

      // State comment + freshness + toggle — hidden when scrolled. Header-condensing pass
      // (2026-12-13): this used to be 3 stacked rows (comment+toggle / "● Data: …" / the
      // sales-recon StatusPill, each on its own line) -- now ONE wrapping flex row. Nothing that
      // was visible is gone or demoted behind a click: the decision line (ruleComment/aiComment),
      // its supporting metric ("● Data: … (Nd ago)") and its comparison basis (the recon badge's
      // DAR-vs-Ledger tooltip) all stay exactly as visible as before, per CLAUDE.md's "Voice by
      // role" rule ("the supporting metric... stays visible next to it — never replaced") — only
      // the ROW COUNT changed, by laying them out side by side with wrap instead of stacked.
      // The toggle keeps its same far-right position; on a narrow viewport the left cluster
      // wraps under it rather than squeezing, same flexWrap convention this page's other
      // multi-control rows already use.
      !headerScrolled&&div({style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:10}},
        div({style:{display:'flex',alignItems:'baseline',flexWrap:'wrap',gap:'3px 10px',flex:'1 1 320px',minWidth:0}},
          div({style:{fontSize:'11px',lineHeight:1.5,display:'flex',alignItems:'center',gap:5,
            // Same stopgap-undo as the greeting above -- var(--text) is correct again now that
            // the surface behind it is a real token, not a parallel white-alpha patch.
            color:commentMode==='ai'&&aiComment?'var(--text)':ruleComment.color}},
            span(null,commentMode==='rule'?ruleComment.text:
              aiLoading?'Generating...':(aiComment||ruleComment.text)),
            // AI-disclosure ask (2026-12-14): the AI Narrative reads this district's own real
            // numbers (see the summary built in fetchAIComment) and writes the sentence — a tiny
            // hover affordance rather than a full sentence inline, since this is a one-line
            // dashboard comment, not a saved document.
            commentMode==='ai'&&aiComment&&!aiLoading&&span({
              title:'Assembled from this district’s real data; AI wrote this sentence and can make mistakes — verify before acting.',
              style:{fontSize:'8px',color:'var(--text3)',cursor:'default',flexShrink:0}},'ⓘ')),
          div({style:{fontSize:'9px',color:ageClr,whiteSpace:'nowrap',flexShrink:0}},
            '● Data: '+(latestLab?latestLab.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+' ('+dataAge+'d ago)':'Not loaded')),
          // Sales-reconciliation badge — a genuine good/warn StatusPill fit (reconciled vs.
          // diverged is exactly the two-tone concept StatusPill exists for), previously hand-rolled
          // with its own hardcoded #10b981/#f59e0b color pair. StatusPill gained an optional
          // `title` passthrough (backward-compatible -- every other call site passes none, so
          // nothing else changes) so the real multi-line DAR-vs-Ledger reconciliation detail isn't
          // lost in the conversion.
          homeReady&&salesRecon.count>=2&&h(StatusPill,{
            tone:salesRecon.r.ok?'good':'warn',
            label:salesRecon.r.ok?'✓ Sales reconciled':'⚠ Sales sources differ '+((salesRecon.r.relative||0)*100).toFixed(2)+'%',
            title:(salesRecon.r.ok?'Sales sources agree within 2%':'Sales sources disagree by '+((salesRecon.r.relative||0)*100).toFixed(2)+'% (>2%)')
              +'\nCompared over '+salesRecon.pairs+' store-days both sources cover'+(salesRecon.span?' ('+salesRecon.span.from+(salesRecon.span.to!==salesRecon.span.from?' to '+salesRecon.span.to:'')+')':'')+' -- a day only one source has is not counted'
              +'\nDAR (Σ product sales): $'+Math.round(salesRecon.darTot).toLocaleString()
              +'\nSales Ledger (all net sales — no product-sales column on this report): $'+Math.round(salesRecon.ledTot).toLocaleString()
              +(salesRecon.labTot>0?'\nLabor (net basis — reference only, not reconciled): $'+Math.round(salesRecon.labTot).toLocaleString():'')})
        ),
        // Rule-Based/AI Narrative toggle — was two individually-styled buttons, each carrying
        // its own hardcoded white-alpha (.18) inactive / amber-alpha (.35) active background
        // (the "always dark" exception again). Structurally this already WAS CapsuleToggle's
        // exact shape -- one shared container, borderless options, only the active one
        // filled -- just never built on the shared component because nothing here could use
        // real tokens before. Converted to it, using CapsuleToggle's own default
        // var(--text)/var(--surf) active fill rather than inventing a one-off amber variant:
        // that exact pair is the one already checked across all 8 theme/mode blocks for real
        // contrast when the component was first built (its own PersonBadge.js doc comment), and
        // it's the same fill the App top bar's scope-filter conversion (v6.027) already uses
        // immediately above this view -- reusing it keeps this toggle consistent with that one
        // instead of adding a third, unverified "selected" color onto the same page. (Measured
        // directly against PersonBadge.js before starting: CapsuleToggle does NOT carry
        // optional activeBg/activeFg props as of this dispatch, despite an earlier claim that
        // it already did -- not added here since nothing in this dispatch's scope would have
        // exercised them; see memory/plan-daybreak-rollout-2026-12-09.md for the correction.)
        h(CapsuleToggle,{
          options:[{id:'rule',label:'Rule-Based'},{id:'ai',label:'AI Narrative'}],
          value:commentMode,
          onChange:m=>{setCommentMode(m);if(m==='ai'&&!aiComment)fetchAIComment();}})
      )
    ),

    // #225: the single scroll region. Everything below the pinned greeting header —
    // heatmap, movers, action checklist, section config, Loaded Data — is normal
    // flow content inside here now, not pinned flexShrink:0 siblings above it. The
    // scroll listener lives here too, since this is the only element that scrolls.
    div({style:{flex:1,overflowY:'auto',padding:'12px 24px'},onScroll:handleAAGScroll},

      // ── SCANNER PULSE ─────────────────────────────────────────
      // Renders nothing when there's nothing new/shifted since this device's last check — same
      // "silent when healthy, loud when not" contract worstStream()/moversStrip already use on
      // this exact screen. Gated on the same perm the Signals route itself requires
      // (panel-registry.js: 'analytics.store') — never shows a role a finding it can't click
      // through to.
      // Solid-fill pass (Daybreak, 2026-12-10, owner go-ahead on "Pastel vs Pop": "Pop, all day.
      // Looks great") -- was a full-width low-opacity gradient wash (rgba(192,132,252,.08)); now
      // a neutral surface + a solid left accent bar, the mockup's "neutral row + solid chip/bar"
      // shape. #c084fc is left as the text/accent color on purpose -- it's this app's existing,
      // already-hardcoded Scanner/signal-engine identity color (same hex used in constants.js's
      // small_biz_sat icon, signal-registry.js's product_mix category, labor-tools.js's EWMA
      // series, store-dash.js's LifeLenz-forecast line, etc.) -- a feature-identity color, not a
      // severity token, so it doesn't belong in the good/warn/crit theme ladder.
      secs.find(s=>s.id==='scanner-pulse'&&s.on)&&homeReady&&pulse&&perm?.('analytics.store')&&div({
        style:{background:'var(--surf2)',borderLeft:'3px solid #c084fc',
          borderBottom:'.5px solid var(--bdr)',padding:'9px 24px',
          display:'flex',alignItems:'flex-start',gap:12,flexWrap:'wrap',fontSize:'11px',cursor:'pointer'},
        onClick:()=>onOpenModal&&onOpenModal('scanner'),
        title:'Open Signals → Scanner for the full data behind this'},
        span({style:{fontWeight:700,whiteSpace:'nowrap',color:'#c084fc'}},'🔎 Scanner Pulse'),
        div({style:{display:'flex',flexDirection:'column',gap:2,flex:1,minWidth:200}},
          div({style:{fontWeight:600,color:'var(--text)'}},pulse.title+(pulse.total>pulse.lines.length?' ('+pulse.lines.length+' shown)':'')),
          ...pulse.lines.map((line,i)=>div({key:i,style:{color:'var(--text2)',fontSize:'10px'}},line))
        ),
        span({style:{fontSize:'9px',color:'#c084fc',whiteSpace:'nowrap',alignSelf:'center',fontWeight:600}},'Open Scanner →')
      ),

      // ── TODAY'S MOVERS (auto-fresh) ─────────────────────────────
      // Owner bug report 2026-11-11 + follow-up design guidance ("fewer tiles... store specific
      // at that level"): a cross-store up/down/slowest-DT ranking is meaningless at N=1 store --
      // hidden rather than shown with a degenerate single-row "ranking", same treatment as the
      // heatmap/bullseye/leaderboard below. Not a leak fix (moversStrip is already filtered to
      // allLocs, which is itself the already-scoped `stores` prop) -- purely a display call.
      // Solid-fill pass (Daybreak, 2026-12-10, same "Pastel vs Pop" go-ahead as Scanner Pulse
      // above) -- was a full-width low-opacity gold wash (rgba(245,188,0,.06)); now a neutral
      // surface + a solid left accent bar in var(--amber), the same real per-theme gold token
      // this strip's own "Today's Movers" label already renders in.
      viewAsAltitude!=='store'&&secs.find(s=>s.id==='todays-movers'&&s.on)&&(homeReady||loadStalled)&&moversStrip&&(moversStrip.up.length>0||moversStrip.down.length>0||moversStrip.slowDT.length>0)&&div({
        style:{background:'var(--surf2)',borderLeft:'3px solid var(--amber)',
          borderBottom:'.5px solid var(--bdr)',padding:'7px 24px',
          display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',fontSize:'11px',minWidth:0,maxWidth:'100%',boxSizing:'border-box'}},
        span({style:{fontWeight:700,whiteSpace:'nowrap',color:'var(--amber)'}},moversStrip.mode==='today'?'📊 Today so far':(dKey(moversStrip.date)===dKey(lastClosedBusinessDay())?'📊 Yesterday’s Movers':'📊 Latest-day Movers')),
        span({style:{fontSize:'8px',whiteSpace:'normal',minWidth:0,maxWidth:'100%',overflowWrap:'anywhere',color:'var(--text3)'},
            // v6.250: the caption may wrap -- with nowrap the "Today through 11 AM vs Fri, Dec 19, 2025 ..." caption ran off a phone screen.
            // End-user-facing gate (owner report, live, 2026-12-13): the "which backend system
            // is sourcing this, and why" half of this tooltip is internal pipeline commentary --
            // admin/developer-only, same canSeePipelineDetail gate as signals.js/
            // dt-speedofservice.js's identical sentence. Everyone still gets a plain freshness
            // timestamp; only the technical "why" is hidden.
            title:(canSeePipelineDetail(userRole, isDeveloper)
              ? (moversStrip.source==='dar'?'QSRSoft DAR (qsr_daily_activity_rollup).':
                  'QSRSoft DAR has been paused for compliance since 2026-11-16 -- sourced instead from the Sales Ledger email + LifeLenz DAR pull, neither of which is affected by that pause.')
                  +(moversStrip.refreshedAt?' Data pulled/sent '+moversStrip.refreshedAt.toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):' Pull/send time unavailable for this data path')
              : (moversStrip.refreshedAt?'As of '+moversStrip.refreshedAt.toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Update time unavailable'))},
          (moversStrip.mode==='today'?moversStrip.caption+' · LifeLenz DAR, complete hours only':'sales vs LY & DT speed · as of '+moversStrip.date.toLocaleDateString('en-US',{month:'short',day:'numeric'})
            +(moversStrip.source==='dar'?'':' · via Sales Ledger + LifeLenz DAR'))
            +(moversStrip.refreshedAt?' · updated '+moversStrip.refreshedAt.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}):'')),
        (moversStrip.up.length>0||moversStrip.down.length>0)&&span({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px',whiteSpace:'nowrap'}},'Sales vs LY'),
        ...moversStrip.up.map((r,i)=>span({key:'u'+i,style:{color:'#10b981',whiteSpace:'nowrap',fontWeight:600},title:'Net sales vs last year'},
          '▲ '+(STORE_NAMES[r.loc]||r.loc)+' '+(r.salesVsLYPct>=0?'+':'')+r.salesVsLYPct.toFixed(2)+'%')),
        ...moversStrip.down.map((r,i)=>span({key:'d'+i,style:{color:'var(--crit)',whiteSpace:'nowrap',fontWeight:600},title:'Net sales vs last year'},
          '▼ '+(STORE_NAMES[r.loc]||r.loc)+' '+r.salesVsLYPct.toFixed(2)+'%')),
        moversStrip.slowDT.length>0&&span({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.3px',whiteSpace:'nowrap'}},(moversStrip.mode==='today'?'Slowest DT · today so far':'Slowest DT · '+moversStrip.date.toLocaleDateString('en-US',{month:'short',day:'numeric'})+' only')),
        // Card 4 (Duet third-check): Lindsay read 211s here vs 245s on the Bullseye. Diffed: this is ONE business day
        // (the strip's own as-of date, metricDaily oepe); the Bullseye is each store's trailing ~6-wk average
        // (store.p.oepe). Both are right -- the caption now names this one's window so they can't be read as the same thing.
        ...moversStrip.slowDT.map((r,i)=>span({key:'dt'+i,style:{color:'var(--text2)',whiteSpace:'nowrap'},title:'Drive-thru OEPE for that single business day only. The Bullseye and store pages show a trailing ~6-week average, which can differ a lot.'},
          '🚗 '+(STORE_NAMES[r.loc]||r.loc)+' '+Math.round(r.dt)+'s')),
        moversStrip.total>0&&span({style:{color:'var(--text3)',whiteSpace:'normal',overflowWrap:'anywhere',minWidth:0,flex:'1 1 240px',textAlign:'right',marginLeft:'auto'},title:'Stores with net sales below last year today. Only stores with a real last-year baseline (>= $1,000 that day) are compared; any store left out is named here.'},
          moversBehindLabel(moversStrip))
      ),

      // ── ACTION CHECKLIST ───────────────────────────────────────
      div({style:{background:'var(--surf)',borderBottom:'.5px solid var(--bdr)',
        padding:'6px 24px',display:'flex',alignItems:'center',justifyContent:'flex-end',gap:6}},
        archivedCl.length>0&&btn({style:{fontSize:'9px',color:'var(--text3)',background:'none',border:'none',cursor:'pointer'},
          onClick:()=>setShowArchive(!showArchive)},
          (showArchive?'Hide':'Show')+' archive ('+archivedCl.length+')'),
        // Renamed from "Sections ☰" (owner ask, 2026-12-14: "a place to enter edit screen layout
        // mode... adjust how they want and save setting then back to live"). Same boolean
        // (showSecCfg) now doubles as the edit-mode flag for the grid's drag handles below, not
        // just this panel's own visibility -- one toggle, one mental model ("I'm editing the
        // layout" / "I'm done"), not two separately-tracked states that could drift apart.
        btn({style:{fontSize:'10px',color:showSecCfg?'var(--navy)':'var(--text3)',
          background:showSecCfg?'var(--amber)':'none',cursor:'pointer',
          padding:'2px 8px',borderRadius:3,fontWeight:showSecCfg?700:400,
          border:showSecCfg?'none':'.5px solid var(--bdr)'},
          onClick:()=>setShowSecCfg(!showSecCfg),
          title:showSecCfg?'Exit layout editing':'Reorder, add, or remove KPI tiles'},
          showSecCfg?'✓ Done Editing':'✏️ Edit Layout')
      ),

      // Daybreak 3rd pass (2026-12-09) left this as a full bordered/tinted card per row,
      // reasoning that the whole-row wash WAS the priority signal and removing it without
      // replacing it elsewhere would be a real information loss -- true at the time, but the
      // owner's follow-up "Pastel vs Pop" mockup comparison (2026-12-10, "Pop, all day. Looks
      // great") is exactly that replacement: a neutral row + a small solid-filled severity chip,
      // not a tidy-up that drops the signal. Row background/border are now ALWAYS neutral
      // (var(--surf2)/var(--bdr), same as the old "low priority" case) -- the priority now lives
      // entirely in the chip below, same fixed --crit-fill/--warn-fill/--muted-fill tokens
      // StatusPill's own solid-fill pass just adopted (meridian.css), not the theme's own
      // --crit/--warn (which fails AA contrast as a fill in Daybreak light -- see that file's
      // comment next to --good-fill).
      secs.find(s=>s.id==='action-checklist'&&s.on)&&allActiveItems.length>0&&div({style:{background:'var(--surf)',borderBottom:'.5px solid var(--bdr)',
        padding:'10px 24px'}},
        div({style:{fontSize:'11px',fontWeight:700,color:'var(--amber)',marginBottom:6}},
          '📋 Action Checklist ('+allActiveItems.length+' active)'),
        div({style:{display:'flex',flexDirection:'column',gap:4}},
          allActiveItems.map(item=>{
            const chipFill=item.priority==='high'?'var(--crit-fill)':item.priority==='medium'?'var(--warn-fill)':'var(--muted-fill)';
            const chipFg=item.priority==='high'?'var(--on-crit-fill)':item.priority==='medium'?'var(--on-gold-fill)':'var(--on-muted-fill)';
            return div({key:item.id,style:{display:'flex',alignItems:'flex-start',gap:8,padding:'5px 8px',
              borderRadius:8,background:'var(--surf2)',border:'.5px solid var(--bdr)'}},
              btn({style:{flexShrink:0,width:16,height:16,borderRadius:3,
                border:'.5px solid var(--bdr)',background:'transparent',cursor:'pointer',
                display:'flex',alignItems:'center',justifyContent:'center',marginTop:1},
                onClick:()=>archiveItem(item.id)},''),
              div({style:{flex:1,minWidth:0}},
                div({style:{fontSize:'10px',fontWeight:500,color:'var(--text)'}},item.text),
                item.detail&&div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2,wordBreak:'break-all'}},item.detail)
              ),
              span({style:{width:16,height:16,borderRadius:5,flexShrink:0,marginTop:1,
                display:'flex',alignItems:'center',justifyContent:'center',
                fontSize:9,fontWeight:800,background:chipFill,color:chipFg}},
                item.priority==='high'?'!':item.priority==='medium'?'!':'·')
            );
          })
        ),
        showArchive&&archivedCl.length>0&&div({style:{marginTop:8,borderTop:'.5px solid var(--bdr)',paddingTop:8}},
          div({style:{fontSize:'9px',fontWeight:700,color:'var(--text3)',marginBottom:4}},'ARCHIVED'),
          archivedCl.map(item=>
            div({key:item.id,style:{display:'flex',alignItems:'center',gap:8,padding:'3px 6px',opacity:.6}},
              div({style:{flex:1,fontSize:'9px',color:'var(--text3)',textDecoration:'line-through'}},item.text),
              btn({style:{fontSize:'9px',color:'var(--amber)',background:'none',border:'none',cursor:'pointer'},
                onClick:()=>restoreItem(item.id)},'Restore'),
              btn({style:{fontSize:'9px',color:'var(--crit)',background:'none',border:'none',cursor:'pointer'},
                onClick:()=>deleteItem(item.id)},'✕')
            )
          )
        )
      ),

      // ── SECTION CONFIG / EDIT LAYOUT PANEL ────────────────────
      // Owner ask (2026-12-14): "a place to enter edit screen layout mode, then allow user to
      // adjust how they want and save setting then back to live with updated placements and
      // selections." This panel still does the on/off + ↑/↓ reorder it always did (now actually
      // wired to the live grid's order, not just this list's own) -- the NEW part is that
      // showSecCfg also puts the grid itself into drag mode below (dragWrapTile), so a user who'd
      // rather drag tiles directly in place than use these arrows can do either, side by side.
      // Saves on every change (toggle, arrow, or drop), same as moveSec/toggleSec always did --
      // no separate unsaved-draft state to lose track of, stated plainly in the instruction line.
      showSecCfg&&div({style:{background:'var(--surf2)',borderBottom:'.5px solid var(--bdr)',
        padding:'10px 24px'}},
        div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8,flexWrap:'wrap',gap:8}},
          div(null,
            div({style:{fontSize:'11px',fontWeight:700,color:'var(--amber)'}},'✏️ Edit Layout'),
            div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},
              'Drag any tile below by its ⠿ handle to reorder it, or use ↑/↓ here. Toggle a tile on/off with the chip. Changes save immediately.')
          ),
          btn({style:{fontSize:'10px',padding:'4px 12px',borderRadius:5,cursor:'pointer',fontWeight:700,
            background:'var(--amber)',color:'var(--navy)',border:'none',flexShrink:0},
            onClick:()=>setShowSecCfg(false)},'✓ Done — Back to Live')
        ),
        div({style:{display:'flex',flexWrap:'wrap',gap:6}},
          secs.map((s,i)=>{
            // Page-furniture ids (see PAGE_FURNITURE_SEC_IDS's own comment, above DEF_SECS):
            // still toggle on/off here, but the arrows are disabled -- each renders in its own
            // fixed full-width spot outside the grid, so reordering them in this array has no
            // visible effect, the exact silent-no-op moveSec() used to be for EVERY section
            // before this dispatch. Marked with 📌 rather than just quietly disabling, so it
            // reads as "fixed on purpose," not "broken."
            const fixed=PAGE_FURNITURE_SEC_IDS.has(s.id);
            return div({key:s.id,style:{display:'flex',alignItems:'center',gap:6,padding:'4px 8px',
              borderRadius:5,background:s.on?'rgba(245,158,11,.12)':'var(--surf3)',
              border:'.5px solid '+(s.on?'rgba(245,158,11,.3)':'var(--bdr)')}},
              btn({style:{fontSize:'9px',background:'none',border:'none',
                cursor:fixed?'default':'pointer',color:'var(--text3)',opacity:fixed?.3:1},
                onClick:()=>moveSec(s.id,-1),disabled:fixed||i===0},'↑'),
              btn({style:{fontSize:'9px',background:'none',border:'none',
                cursor:fixed?'default':'pointer',color:'var(--text3)',opacity:fixed?.3:1},
                onClick:()=>moveSec(s.id,1),disabled:fixed||i===secs.length-1},'↓'),
              span({style:{fontSize:'12px'}},s.icon),
              span({style:{fontSize:'10px',color:s.on?'var(--amber)':'var(--text3)'}},s.label),
              fixed&&span({style:{fontSize:'8px',color:'var(--text3)'},
                title:'Always renders in its own fixed spot on the page — not part of the draggable tile grid'},'📌'),
              btn({style:{fontSize:'9px',padding:'1px 6px',borderRadius:3,cursor:'pointer',
                background:s.on?'var(--amber)':'var(--surf3)',
                color:s.on?'var(--navy)':'var(--text3)',border:'none'},
                onClick:()=>toggleSec(s.id)},s.on?'On':'Off')
            );
          })
        )
      ),

      // ── LOADED DATA SUMMARY ────────────────────────────────────
      // #225: was collapsed via headerScrolled+maxHeight to reclaim pinned screen
      // space while scrolled. Now that this is normal flow content that scrolls away
      // on its own, that JS-driven collapse no longer serves a purpose — always
      // render at full height.
      secs.find(s=>s.id==='loaded-data-strip'&&s.on)&&allStreamsReady&&div({style:{background:'var(--surf)',borderBottom:'.5px solid var(--bdr)',
        padding:'8px 24px',display:'flex',alignItems:'center',gap:16,flexWrap:'wrap'}},
        div({style:{fontSize:'10px',fontWeight:700,color:'var(--text3)',
          letterSpacing:'.5px',textTransform:'uppercase',flexShrink:0,
          display:'flex',alignItems:'center',gap:4}},
          'Loaded Data',
          span({
            onClick:()=>onOpenModal&&onOpenModal('data-manager'),
            title:'Open Data Manager for the full per-stream freshness table',
            style:{cursor:'pointer',fontSize:'10px',fontWeight:400,color:'var(--text3)'},
          },'ⓘ'),
        ),
        ...(()=>{
          // Driven by engine/stream-freshness.js's groupFreshness() (task #94, 2026-11-05) —
          // the SAME canonical STREAMS registry Data Manager's own per-stream table and the
          // Action Checklist's worstStream() banner already read, not a second hand-maintained
          // bucket list. That old list only covered 5 of the now ~24 real automated streams and
          // showed a merged date range that could hide a dead stream behind a fresh sibling —
          // see groupFreshness()'s own header for the full "why" (same #171 pooling bug, one
          // layer up). worstSeverity below is the WORST member of the category, never masked.
          // Daybreak solid-fill follow-up (2026-12-10, memory/plan-daybreak-rollout-2026-12-09.md):
          // was a .08-alpha wash + .2/.3-alpha border per tone, colored text only for warn/crit --
          // the exact pre-StatusPill "pale wash" shape. 'ok' has nothing wrong to flag, so it's now
          // plain neutral chrome (no color at all); warn/crit are real solid fills using the SAME
          // shipped --warn-fill/--crit-fill + --on-*-fill pair StatusPill itself uses, not a new
          // token, so a stream-freshness badge can never land on a contrast pairing StatusPill's
          // own measurement didn't already clear.
          const SEV_STYLE={
            ok:{bg:'var(--surf2)',bdr:'var(--bdr)',fg:'var(--text3)'},
            warn:{bg:'var(--warn-fill)',bdr:'transparent',fg:'var(--on-gold-fill)'},
            crit:{bg:'var(--crit-fill)',bdr:'transparent',fg:'var(--on-crit-fill)'},
          };
          const fmt=d=>d?d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'2-digit'}):'?';
          return groupFreshness(ds).map(g=>{
            const sty=SEV_STYLE[g.worstSeverity]||SEV_STYLE.ok;
            // A stream can be LOADED (the array is present) but legitimately empty this session
            // (nothing synced yet) -- rowCount===0 means minDate/maxDate are both null, which
            // 'fmt' alone would render as the confusing "? – ?". Say so plainly instead.
            const range=g.rowCount>0?fmt(g.minDate)+' – '+fmt(g.maxDate)+' ('+g.rowCount.toLocaleString()+' rows, '+g.storeCount+' stores)':'no rows synced yet';
            return div({key:g.group,style:{fontSize:'9px',color:sty.fg,padding:'2px 8px',
              borderRadius:3,background:sty.bg,border:'.5px solid '+sty.bdr},
              title:g.worstSeverity!=='ok'?'At least one '+g.label+' stream is behind schedule — see Data Manager':undefined},
              g.icon+' '+g.label+': '+range+
              (g.worstSeverity!=='ok'?' ⚠':''));
          });
        })()
      ),

      // Third-check fix (2026-12-15, Duet card 8): "No data loaded -- Upload Operations Report" is a
      // statement about what the user HAS, so it may only render once the loader has delivered
      // (`coreReady`). Before that it read as "nothing exists" for ~40s of a perfectly healthy load.
      // Watchdog banner (reviewer finding, 2026-12-15): after ~150 s without the loader finishing, the per-tile
      // "Loading..." placeholders drop away so the page is never stuck -- but ONLY behind this banner, and the
      // alert/verdict surfaces (checklist alerts, red-model-health, the rule comment) stay suppressed until the
      // real settle flags arrive. Re-enabling them on a timer would just move the Card 8 symptom to 150 s.
      loadStalled&&!(homeReady&&controlsReady&&allStreamsReady)&&div({'data-aag-stalled':'1',style:{padding:'8px 24px',background:'var(--surf2)',
        borderLeft:'3px solid var(--amber)',borderBottom:'.5px solid var(--bdr)',fontSize:'11px',color:'var(--text2)'}},
        'Still loading some data — it has taken longer than 2½ minutes. The figures below are whatever has arrived so far and may be incomplete; alerts stay off until everything has loaded.'),
      noData&&!coreReady&&!loadStalled&&div({style:{padding:'24px',textAlign:'center',color:'var(--text3)',fontSize:'12px'}},
        div({style:{fontSize:'24px',marginBottom:8}},'⏳'),
        div({style:{fontWeight:600,color:'var(--text)',marginBottom:4}},'Loading your data…'),
        div(null,'Sales, service, controls and labor load first; the rest of the dashboard follows.')
      ),
      noData&&(coreReady||loadStalled)&&div({style:{padding:'24px',textAlign:'center',color:'var(--text3)',fontSize:'12px'}},
        div({style:{fontSize:'24px',marginBottom:8}},'📂'),
        div({style:{fontWeight:600,color:'var(--text)',marginBottom:4}},'No data loaded'),
        div(null,'Upload Operations Report to see your At a Glance dashboard.')
      ),

      // Daybreak solid-fill follow-up (2026-12-10): was a .08-alpha wash + .25-alpha border, and
      // the whole banner's TEXT (not just the accent) was a hardcoded light-blue hex (#93c5fd) --
      // a latent light-mode-contrast risk of its own (not caught by the white-alpha ratchet test,
      // since the hardcode wasn't a white-on-white value, but the same "built for one dark
      // background" bug class). Now a neutral surface + a solid 3px left accent bar in this file's existing
      // digital/auto-sync identity blue (#60a5fa, the same hex Digital Sales uses below -- a
      // feature-identity color, not a severity token), same shape as the Scanner Pulse/Today's
      // Movers banners just above. Body copy moves onto real text tokens.
      !noData&&usingQsrFallback&&div({style:{
        margin:'0 0 10px',padding:'8px 12px',borderRadius:6,
        background:'var(--surf2)',border:'.5px solid var(--bdr)',borderLeft:'3px solid #60a5fa',
        display:'flex',alignItems:'center',gap:8,fontSize:'10px',color:'var(--text2)',
      }},
        span({style:{fontSize:'14px'}},'⚡'),
        div(null,
          span({style:{fontWeight:700,color:'#60a5fa'}},'Showing auto-synced QSRSoft data'),
          span({style:{color:'var(--text3)'}},' — sales & guest counts from daily QSRSoft sync (last 35 days). Upload an Operations Report to add labor, service, and controls data.')
        )
      ),

      // Gap widened 10->14 (5th pass) -- closer to the mockup's own 20px KPI-row gap, read down
      // to fit this grid's real density (up to 11 tiles, not the mockup's 2-3 per row).
      !noData&&div({style:{display:'grid',gridTemplateColumns:'repeat(auto-fill,minmax(min(380px,100%),1fr))',gap:14}},
        // Drag-and-drop layout editor's prerequisite refactor (see reorderGridChildren's own
        // header comment, module scope, above): every child below this line is UNCHANGED --
        // same content, same props, same conditionals, same altitude-gating, same _mark
        // wrapping, in the exact same fixed document order as before this dispatch. The only
        // new thing is that this whole array is now re-sequenced to match `secs`' live order
        // (by id) before it renders, and -- only in edit mode -- each tile gets wrapped with a
        // drag handle. Do not reorder these lines to "match" a desired layout; the grid's
        // ACTUAL visible order comes from `secs` now, not from this array's source order.
        ...reorderGridChildren(secs,GRID_ORDER_IDS,[

        // ── NEEDS YOU TODAY (front door, leads by owner decision) ──
        secs.find(s=>s.id==='attention'&&s.on)&&h(NeedsYouTodayTile,{key:'attention',ds,stores,dateRange,onNav,onOpenStore}),
        secs.find(s=>s.id==='visit-readiness-today'&&s.on)&&h(VisitReadinessTile,{key:'visit-readiness-today',ds,stores,onNav}),
        secs.find(s=>s.id==='tracking-to-plan'&&s.on)&&h(TrackingToPlanTile,{key:'tracking-to-plan',ds,stores,darRows,onNav}),
        secs.find(s=>s.id==='coaching-loop'&&s.on)&&h(CoachingLoopTile,{key:'coaching-loop',ds,onNav}),

        // ── SAGE SCHEDULED RUNS TILE (first) ───────────────────
        secs.find(s=>s.id==='eom-sb'&&s.on)&&h(EOMScoreboardTile,{key:'eom-sb',ds,onOpenModal}),
        secs.find(s=>s.id==='opportunity'&&s.on)&&h(OpportunityTile,{key:'opportunity',ds,stores,onOpenModal}),
        secs.find(s=>s.id==='eom-recount'&&s.on)&&h(ItemsRecountedTile,{key:'eom-recount',onOpenModal}),
        secs.find(s=>s.id==='count-fob-pulse'&&s.on)&&h(CountFobPulseTile,{key:'count-fob-pulse',ds,onOpenModal}),
        secs.find(s=>s.id==='sage'&&s.on)&&h(SageRunsTile,{key:'sage'}),
        secs.find(s=>s.id==='tolerance'&&s.on)&&h(ToleranceRollupTile,{key:'tolerance',ds,stores,settings}),
        secs.find(s=>s.id==='manual-pulls'&&s.on)&&h(ManualPullTriggersTile,{key:'manual-pulls',ds,stores}),

        // ── PROJECTIONS SECTION ──
        // ── INTELLIGENCE SUMMARY TILE ──────────────────────────
        secs.find(s=>s.id==='intelligence'&&s.on)&&_mark('build:intelligence',()=>((()=>{
          const sl=salesSec,lb=laborSec,fb=fobSec,sv=serviceSec,it=intelSec;
          const noData=!sl&&!lb&&!fb&&!sv;
          // Badge target text: a REAL target reads "target X"; the hardcoded fallback reads "default target X" (card 13f).
          const _tgtLabel=(real,val)=>(real?'target ':'default target ')+val;
          // Signal row helper
          const sigRow=(icon,label,valStr,subStr,col,statusDot,navFn,tgtStr)=>
            div({key:label,style:{display:'flex',alignItems:'center',gap:8,padding:'6px 12px',
              borderBottom:'.5px solid var(--bdr)',cursor:navFn?'pointer':'default'},
              onClick:navFn||undefined},
              span({style:{fontSize:'14px',width:20,textAlign:'center'}},icon),
              div({style:{flex:1,minWidth:0}},
                div({style:{fontSize:'9px',fontWeight:600,color:'var(--text)',letterSpacing:'.2px'}},''+label),
                div({style:{fontSize:'8px',color:'var(--text3)',marginTop:1,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}},''+subStr)
              ),
              div({style:{textAlign:'right',flexShrink:0}},
                div({style:{fontSize:'13px',fontWeight:800,fontFamily:'var(--mono)',color:col,lineHeight:1}},valStr),
                // Item 6, UI/UX review 2026-12-15: "On Track" is a verdict against a real target
                // — it must not render when there IS data but nothing to grade it against.
                // `statusDot===null` is that exact case (Sales/Guest Count below, with the vs-LY
                // comp flag off: a real period total, but no target or comp to call it "on
                // track" against) — distinct from `'—'` (no data loaded at all, which still
                // reads "No Data"). Previously both Sales and Guest Count forced `dot:'🟢'`
                // whenever ANY data existed, so a plain period total with zero comparison basis
                // showed "▲ On Track" regardless.
                statusDot!=null&&div({style:{fontSize:'8px',color:statusDot==='🟢'?'#10b981':statusDot==='🟡'?'#f59e0b':statusDot==='🔴'?'#ef4444':'var(--text3)',fontWeight:700,marginTop:1}},
                  // Duet third-check card 13(f), 2026-12-15: a verdict badge names what it was graded
                  // against (tgtStr) -- "▲ On Track" alone didn't say on track vs what.
                  (statusDot==='🟢'?'▲ On Track':statusDot==='🟡'?'△ Watch':statusDot==='🔴'?'⚠ Attention':'— No Data')
                    +(tgtStr&&(statusDot==='🟢'||statusDot==='🟡'||statusDot==='🔴')?' · '+tgtStr:''))
              )
            );

          // Build signals
          // #340 — svLY/gcVLY/avgCheckVsLY forced null while SHOW_VSLY_COMP_340 is off (see
          // that flag's comment, top of file): these comps are a measured false alarm, not
          // real data. Raw totals (sl.totSales/totGC/avgChk) are untouched and still shown.
          const svLY=SHOW_VSLY_COMP_340?sl?.salesVsLY:null;
          const gcVLY=SHOW_VSLY_COMP_340?sl?.gcVsLY:null;
          const avgChkVLY=SHOW_VSLY_COMP_340?sl?.avgCheckVsLY:null;
          const labor=lb?.laborPct;
          const _laborScore=labor!=null?scoreColor({metric:'labor',actual:labor,target:(it?.laborTgt||0.22),cutoffs:ds&&ds.scoringCutoffs}):null;
          const fobFC=fb?.pLFoodPct;
          const mape=projSec?.avgMape;
          const oepe=sv?.oepe;
          const park=sv?.park;

          const signals=[
            {icon:'💰',label:SHOW_VSLY_COMP_340?'Sales vs LY (comp)':'Sales (Period)',
             // #340: while the vs-LY comp is off, this row's VALUE+STATUS used to also collapse
             // to '—'/No Data even when sl (real period totals) existed -- the sub-line right
             // next to it was already showing "$1677K total · N guests" at the same time,
             // which read as the tile contradicting itself (owner report, 2026-12-14). The
             // period total itself is real, trusted data (it's not the vs-LY comp #340 flagged
             // as a false alarm), so it's the right thing to show here once the flag is off.
             // Item 5, UI/UX review 2026-12-15: was `'$'+(sl.totSales/1000).toFixed(0)+'K'` — no
             // decimal, no comma inside the number, and inconsistent with the full "$1,677,178"
             // the Store Leaderboard tile right below shows for the same kind of figure. Shared
             // fmtCompact$ (src/utils/fmt.js) now used both here and in the sub-line.
             val:SHOW_VSLY_COMP_340
               ?(svLY!=null?(svLY>=0?'+':'')+(svLY*100).toFixed(2)+'%':'—')
               :(sl?fmtCompact$(sl.totSales):'—'),
             sub:sl?fmtCompact$(sl.totSales)+' total · '+(sl.totGC||0).toLocaleString()+' guests':'Load Operations Report',
             col:SHOW_VSLY_COMP_340
               ?(svLY==null?'var(--text3)':svLY>=0.01?'#10b981':svLY>=-0.03?'#f59e0b':'#ef4444')
               :(sl?'var(--text)':'var(--text3)'),
             // Item 6, UI/UX review 2026-12-15: a period TOTAL has no target/comp to be "on
             // track" against — `null` (not '🟢') so sigRow renders no status line at all,
             // rather than claiming a verdict with nothing behind it (see sigRow's own comment).
             dot:SHOW_VSLY_COMP_340
               ?(svLY==null?'—':svLY>=0?'🟢':svLY>=-0.03?'🟡':'🔴')
               :(sl?null:'—'),
             tgt:SHOW_VSLY_COMP_340?'vs last year':null,
             nav:()=>onOpenModal&&onOpenModal('ranking:t2w')},
            {icon:'👥',label:SHOW_VSLY_COMP_340?'Guest Count vs LY (comp)':'Guest Count (Period)',
             val:SHOW_VSLY_COMP_340
               ?(gcVLY!=null?(gcVLY>=0?'+':'')+(gcVLY*100).toFixed(2)+'%':'—')
               :(sl?(sl.totGC||0).toLocaleString():'—'),
             sub:sl?'Check Avg: $'+(sl.avgChk||0).toFixed(2)+(avgChkVLY!=null?' ('+(avgChkVLY>=0?'+':'')+(avgChkVLY*100).toFixed(2)+'% vs LY)':''):'No guest count data',
             col:SHOW_VSLY_COMP_340
               ?(gcVLY==null?'var(--text3)':gcVLY>=0?'#10b981':gcVLY>=-0.03?'#f59e0b':'#ef4444')
               :(sl?'var(--text)':'var(--text3)'),
             // Same fix as Sales above — a period total alone is not a target comparison.
             dot:SHOW_VSLY_COMP_340
               ?(gcVLY==null?'—':gcVLY>=0?'🟢':gcVLY>=-0.03?'🟡':'🔴')
               :(sl?null:'—'),
             tgt:SHOW_VSLY_COMP_340?'vs last year':null,
             nav:()=>onOpenModal&&onOpenModal('ranking:gc')},
            {icon:'👷',label:'Labor %',
             val:labor!=null?(labor*100).toFixed(2)+'%':'—',
             sub:it&&labor!=null?(it.tgtReal?.labor?'Target ':'Default target ')+((it.laborTgt||0)*100).toFixed(2)+'% · '+(labor-(it.laborTgt||0)>=0?'+':'')+((labor-(it.laborTgt||0))*100).toFixed(2)+'pts vs target'+(it.laborSt>0?' · ⚠ '+it.laborSt+' loc over':''):'No labor data',
             col:SCORE_CSS[_laborScore]||'var(--text3)',
             dot:_laborScore?{green:'🟢',yellow:'🟡',red:'🔴'}[_laborScore]:'—',
             tgt:_tgtLabel(it?.tgtReal?.labor,(((it?.laborTgt)||0.22)*100).toFixed(2)+'%'),
             nav:()=>onOpenModal&&onOpenModal('labor-analytics')},
            {icon:'🥗',label:'Total Food Cost %',
             val:fobFC!=null?(fobFC*100).toFixed(2)+'%':'—',
             sub:it&&fobFC!=null?(it.tgtReal?.fob?'Target ':'Default target ')+((it.fobTgt||0)*100).toFixed(2)+'% · '+(fobFC-(it.fobTgt||0)>=0?'+':'')+((fobFC-(it.fobTgt||0))*100).toFixed(2)+'pts vs target'+(fb?.unexplained>0.001?' · ❓ Unexplained: '+(fb.unexplained*100).toFixed(2)+'%':''):'Load FOB data',
             col:fobFC==null?'var(--text3)':fobFC>(it?.fobTgt||0.279)+0.005?'#ef4444':fobFC>(it?.fobTgt||0.279)?'#f59e0b':'#10b981',
             dot:fobFC==null?'—':fobFC>(it?.fobTgt||0.279)+0.005?'🔴':fobFC>(it?.fobTgt||0.279)?'🟡':'🟢',
             tgt:_tgtLabel(it?.tgtReal?.fob,(((it?.fobTgt)||0.279)*100).toFixed(2)+'%'),
             nav:()=>onOpenModal&&onOpenModal('fob-analysis')},
            {icon:'🎯',label:'Forecast Accuracy (MAPE)',
             val:mape!=null?mape.toFixed(2)+'%':'—',
             sub:mape!=null?(projSec.locked||0)+'/'+allLocs.length+' committed · '+(projSec.locked===allLocs.length?'All projections committed':'Commits pending')+'  · Model health: 🟢'+projSec.health.green+' 🟡'+projSec.health.yellow+' 🔴'+projSec.health.red+(projSec.health.unscored?' ('+projSec.health.unscored+' of '+allLocs.length+' not scored: '+projSec.health.unscoredNames+')':''):'Run Dialed-In calibration to compute MAPE',
             col:mape==null?'var(--text3)':mape<5?'#10b981':mape<8?'#f59e0b':'#ef4444',
             dot:mape==null?'—':mape<5?'🟢':mape<8?'🟡':'🔴',
             // MAPE thresholds are the fixed ones in col/dot above: green < 5%, watch < 8%, else attention.
             tgt:'target < 5.00% MAPE (watch < 8%)',
             nav:()=>onOpenModal&&onOpenModal('forecast-reports')}, // dispatch #106 Phase B: fcst-accuracy merged into forecast-reports
            // Panel-disagreement audit (2026-12-15): `oepe` here is serviceSec.oepe, sourced
            // from the "OEPE W/O Parked" column everywhere in the app (parsers/index.js) — the
            // same figure the Service tile explicitly labels "OEPE W/O Parked". Labeling it
            // bare "OEPE / Drive-Thru Speed" implied the fuller (parked-cars-included) figure,
            // which runs meaningfully higher — an independent district measurement for Dec 9-13
            // put true OEPE at 174.2s against this tile's own ~162s for the same days.
            oepe!=null&&{icon:'⚡',label:'OEPE (w/o Parked)',
             val:Math.round(oepe)+'s',
             sub:it?(it.tgtReal?.oepe?'Total-day target ':'Default total-day target ')+Math.round(it.oepeTgt||140)+'s · DT Parked: '+((park||0)*100).toFixed(2)+'%'+(park>(it.parkTgt||0.12)?' ⚠ Over target':''):'No service data',
             col:oepe<(it?.oepeTgt||140)?'#10b981':oepe<(it?.oepeTgt||140)+15?'#f59e0b':'#ef4444',
             dot:oepe<(it?.oepeTgt||140)?'🟢':oepe<(it?.oepeTgt||140)+15?'🟡':'🔴',
             tgt:_tgtLabel(it?.tgtReal?.oepe,Math.round(it?.oepeTgt||140)+'s'),
             nav:()=>onOpenModal&&onOpenModal('ranking:oepe')},
          ].filter(Boolean);

          // Daybreak solid-fill follow-up (2026-12-10): the inset highlight was a .3-alpha gold
          // wash on the whole card's top edge, and the header behind it was a .06-alpha gold
          // gradient fading into var(--surf2) -- both the same "wash the whole surface" shape the
          // Scanner Pulse/Today's Movers banners already moved off of. Now a solid 3px left
          // accent bar (var(--amber), the real per-theme token, same as Today's Movers) carries
          // the "command center" visual weight instead, and the header is flat var(--surf2).
          return div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',
            borderLeft:'3px solid var(--amber)',borderRadius:RC,overflow:'hidden'}},
            // Header
            div({style:{display:'flex',alignItems:'center',gap:6,padding:'8px 12px',
              background:'var(--surf2)',
              borderBottom:'.5px solid var(--bdr)'}},
              span({style:{fontSize:'14px'}},'🧠'),
              div({style:{flex:1}},
                div({style:{fontSize:'11px',fontWeight:800,color:'var(--gold)',letterSpacing:'-.2px'}},'Intelligence Summary'),
                div({style:{fontSize:'8px',color:'var(--text3)',marginTop:1}},
                  'District morning brief · '+dateRange.label+' · '+(noData?'Load data files to populate':''+allLocs.length+' locations'))
              ),
              noData&&span({style:{fontSize:'9px',color:'var(--text3)',fontStyle:'italic'}},'No data loaded'),
              // Daybreak solid-fill follow-up (2026-12-10): was 3 hand-rolled .12-alpha-wash
              // badges, each with its own hardcoded hex pair (red/amber/purple) -- exactly the
              // StatusPill-shaped badge StatusPill itself now exists for. 'declining' is the
              // genuinely worst signal (crit); 'labor'/'MAPE' both collapse onto 'warn' the same
              // lossy-but-net-positive way Task Queue's StatusBadge already maps >2 states onto
              // StatusPill's 4-tone enum -- the label text still carries which is which, only the
              // (purple vs amber) color distinction is lost.
              !noData&&it&&(it.declineSt+it.laborSt+it.mapeSt>0)&&
                div({style:{display:'flex',gap:4}},
                  it.declineSt>0&&h(StatusPill,{label:it.declineSt+' declining',tone:'crit'}),
                  it.laborSt>0&&h(StatusPill,{label:it.laborSt+' labor ↑',tone:'warn'}),
                  it.mapeSt>0&&h(StatusPill,{label:it.mapeSt+' MAPE ↑',tone:'warn'})
                ),
              collBtn('intelligence')
            ),
            !collapsedSecs['intelligence']&&h(React.Fragment,null,
            // Signal rows
            div(null,...signals.map(s=>sigRow(s.icon,s.label,s.val,s.sub,s.col,s.dot,s.nav,s.tgt))),
            // Footer — clickable alert chips
            !noData&&it&&it.storeAlerts.length>0&&div({style:{padding:'6px 12px',borderTop:'.5px solid var(--bdr)',
              background:'var(--surf2)',display:'flex',gap:6,flexWrap:'wrap',alignItems:'center'}},
              span({style:{fontSize:'8px',color:'var(--text3)',marginRight:2}},'Needs attention:'),
              // Daybreak solid-fill follow-up (2026-12-10): was a .08-alpha crit wash per chip --
              // found in the same Intelligence Summary card already being touched above, so
              // fixed here too rather than leaving one corner of the same card still washed.
              // This one keeps the left-accent-bar shape (not a full solid chip) since it carries
              // several independently-colored nested spans (the store name in gold, the issue
              // list in plain text) that a solid crit fill would need to re-derive contrast for;
              // the accent bar carries the severity signal without touching those.
              it.storeAlerts.slice(0,8).map(a=>
                div({key:a.loc,style:{fontSize:'8px',padding:'2px 7px',borderRadius:3,cursor:'pointer',
                  background:'var(--surf2)',border:'.5px solid var(--bdr)',borderLeft:'3px solid var(--crit-fill)',
                  color:'var(--text2)',display:'flex',gap:4,alignItems:'center'},
                  onClick:()=>onOpenStore&&onOpenStore(a.loc),title:'Click to open '+a.loc},
                  span({style:{fontWeight:700,color:'var(--gold)'}},sName(a.loc).split(',')[0].trim()),
                  span({style:{color:'var(--text3)'}},'·'),
                  span(null,a.issues.join(', '))
                )
              ),
              it.storeAlerts.length>8&&span({style:{fontSize:'8px',color:'var(--text3)'}},'+'+( it.storeAlerts.length-8)+' more'),
              btn({style:{marginLeft:'auto',fontSize:'8px',padding:'2px 9px',borderRadius:4,
                background:'rgba(245,158,11,.1)',border:'.5px solid rgba(245,158,11,.25)',
                color:'var(--amber)',cursor:'pointer',flexShrink:0},
                onClick:()=>onOpenModal&&onOpenModal('priority-brief')},
                '🎯 Priority Brief →')
            )
            )
          );
        })())),

        // Owner request 2026-11-02: moved here from the top of the page (above Today's Movers) —
        // "drop the patch heat map and bullseye sections on AAG to below the card tiles but
        // before the district projections." Wrapped in a gridColumn:'1 / -1' div (neither
        // component takes a style prop itself) to keep them full-row-width (27-store heatmap/
        // distribution view) even though they now live inside the auto-fill tile grid alongside
        // the narrower cards — without it they'd be squeezed into one ~380px column like
        // Intelligence Summary above, same as every other grid child here.
        // #201 — Patch Heatmap: all 27 stores as a status grid. h(PatchHeatmap,...) returns null
        // internally if stores hasn't loaded yet (empty cells array), so no separate loading
        // guard is needed at this call site. #231 — does NOT take dateRange: every dimension is
        // a fixed rolling window (see the component's own header comment), never the page's
        // date-range selector.
        // Owner bug report 2026-11-11 + follow-up design guidance: both components are
        // inherently a MULTI-store distribution view (a grid of every store's status, a
        // scatter of every store's position) -- at store altitude `stores` is narrowed to the
        // one store being simulated, which would render as a degenerate single-cell/single-dot
        // "distribution." Hidden rather than shown empty of the comparison that's the whole
        // point of either component.
        viewAsAltitude!=='store'&&secs.find(s=>s.id==='patch-heatmap'&&s.on)&&div({ key: 'patch-heatmap', style: { gridColumn: '1 / -1' } },
          h(PatchHeatmap, { ds, stores, onOpenStore, onCoachingSaved, onPayEventSaved })),

        // #274 — Bullseye: distribution-gestalt companion to the heatmap above (gestalt, not
        // lookup — see the component's own header).
        viewAsAltitude!=='store'&&secs.find(s=>s.id==='bullseye'&&s.on)&&div({ key: 'bullseye', style: { gridColumn: '1 / -1' } },
          h(BullseyeTile, { stores, onOpenStore })),

        // ── PROJECTIONS SECTION ──
        secs.find(s=>s.id==='projections'&&s.on)&&_mark('build:projections',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'📈',label:'Projections & Forecasting',onClick:onOpenProjections,id:'projections'}),
          !collapsedSecs['projections']&&h(React.Fragment,null,
          div({style:{padding:'10px 12px',display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:8}},
            div({style:{textAlign:'center'}},
              div({style:{fontSize:'18px',fontWeight:800,fontFamily:'var(--mono)',
                color:projSec.avgMape!=null?(projSec.avgMape<8?'#10b981':projSec.avgMape<12?'var(--warn)':'var(--crit)'):'var(--text3)'}},
                projSec.avgMape!=null?projSec.avgMape.toFixed(2)+'%':'—'),
              div({style:{fontSize:'8px',color:'var(--text3)',letterSpacing:'.5px',textTransform:'uppercase'}},'Avg MAPE (6W)'),
              MktBadge({ok:projSec.okMape,fl:projSec.flMape,fmt:v=>v.toFixed(2)+'%'})
            ),
            div({style:{textAlign:'center'}},
              div({style:{fontSize:'18px',fontWeight:800,fontFamily:'var(--mono)',
                color:projSec.locked===projSec.total?'#10b981':projSec.locked>projSec.total*.5?'var(--warn)':'var(--crit)'}},
                projSec.locked+'/'+projSec.total),
              div({style:{fontSize:'8px',color:'var(--text3)',letterSpacing:'.5px',textTransform:'uppercase'}},'Commits Complete')
            ),
            div({style:{textAlign:'center'},
              title:'Model Health: Each store scored 0-100 on 4 factors — Data Freshness (30pts), Calibration Quality (30pts), Recent Accuracy/MAPE (20pts), Sample Size (20pts). Green ≥75 | Yellow 50-74 | Red <50. Hover individual store models for breakdown.'},
              div({style:{display:'flex',justifyContent:'center',gap:4}},
                [['🟢',projSec.health.green,'≥75'],['🟡',projSec.health.yellow,'50-74'],['🔴',projSec.health.red,'<50']].map(([e,n,range])=>
                  span({key:e,style:{fontSize:'10px'},title:e+' = '+n+' stores scoring '+range},e+n)
                ),
                projSec.health.unscored>0&&span({key:'unscored',style:{fontSize:'10px'},title:'Not scored (new store / too little history): '+projSec.health.unscoredNames},'⚪'+projSec.health.unscored)
              ),
              div({style:{fontSize:'8px',color:'var(--text3)',letterSpacing:'.5px',textTransform:'uppercase',marginTop:2}},'Model Health ⓘ')
            )
          ),
          // ── Confidence Interval + Drift row ─────────────────
          ciAndDrift&&(()=>{
            const{ciLow,ciHigh,driftStores}=ciAndDrift;
            if(!ciLow&&!ciHigh) return null;
            return div({style:{padding:'6px 12px 8px',borderTop:'.5px solid var(--bdr)',
              display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'}},
              div({style:{flex:1}},
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px',marginBottom:2}},'Next Week · 90% Confidence'),
                // Item 5, same pass: shared fmtCompact$ in place of a local no-decimal/no-comma K.
                div({style:{fontSize:'11px',fontFamily:'var(--mono)',fontWeight:700,color:'var(--text)'}},
                  fmtCompact$(ciLow),span({style:{color:'var(--text3)',fontWeight:400}},' – '),
                  fmtCompact$(ciHigh))
              ),
              driftStores.length>0&&div({style:{display:'flex',gap:4,flexWrap:'wrap'}},
                driftStores.slice(0,4).map(({s,d})=>{
                  const col=d.status==='recalibrate'?'var(--crit)':'var(--warn)';
                  // dispatch #127: was sNameC(s.loc).split(' ').pop() — last-whitespace-word
                  // truncation. Measured against real STORE_NAMES it's inconsistent (a name with
                  // no space, e.g. "Ardmore-Broadway", returns the WHOLE name; "Durant-US Hwy
                  // 70/22" returns the meaningless fragment "70/22"; "Defuniak Springs" returns
                  // "Springs") and, worse, ambiguous — two different stores ("Ardmore-Broadway"
                  // and "Ardmore-Cooper/12th") can share a truncated word. Show the real name and
                  // let CSS ellipsis truncate consistently; the full name is still in `title`.
                  return span({key:s.loc,title:(STORE_NAMES[s.loc]||s.loc)+' — MAPE drift: '+d.mape2w.toFixed(2)+'% (2wk) vs '+d.mape6w.toFixed(2)+'% (6wk)',
                    style:{fontSize:'8px',padding:'1px 5px',borderRadius:3,background:col+'22',
                      color:col,border:'.5px solid '+col+'44',fontWeight:600,cursor:'default',
                      maxWidth:100,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},
                    sNameC(s.loc)+' ⚠')})
              )
            );
          })(),
          // ── 6-week sparkline trend ──────────────────────────────
          weeklyTrend.some(w=>w.sales>0)&&div({style:{padding:'8px 12px 10px',borderTop:'.5px solid var(--bdr)'}},
            div({style:{fontSize:'8px',color:'var(--text3)',letterSpacing:'.5px',textTransform:'uppercase',marginBottom:4}},
              '6-Week District Sales Trend'+(weeklyTrend[weeklyTrend.length-1]&&weeklyTrend[weeklyTrend.length-1].partial?' · latest bar = this week to date':'')),
            (()=>{
              const maxS=Math.max(...weeklyTrend.map(w=>w.sales).filter(x=>x>0))||1;
              const bw=34,gap=6,tot=weeklyTrend.length;
              const svgW=tot*(bw+gap)-gap;
              // dispatch #127: reproduced at 375px width — the old fixed y-coordinates
              // (date label y=54 fontSize6, vs-LY% label y=58 fontSize8, svgH=60, CSS
              // height:76) put the date and vs-LY% labels' glyph boxes only 4 SVG units
              // apart, well inside each other's ascent/descent — they visibly overlapped on
              // EVERY bar, independent of container width or preserveAspectRatio (measured:
              // it's a fixed-coordinate spacing bug, not a responsive-scaling one). The
              // tallest bar's value label also bled above y=0 into the section header via
              // overflow:'visible'. Rebuilt with named vertical bands that give each label
              // enough room for its own font size, and an explicit aspectRatio (instead of a
              // hardcoded CSS height) so the rendered box always matches the viewBox — no
              // stretch/letterbox distortion regardless of container width or bar count.
              const padTop=12,barMaxH=40,baseline=padTop+barMaxH,dateY=baseline+8,vsLYY=baseline+19,svgH=vsLYY+6;
              return h('svg',{viewBox:'0 0 '+(svgW+4)+' '+svgH,
                style:{width:'100%',height:'auto',aspectRatio:(svgW+4)+'/'+svgH,overflow:'visible'}},
                weeklyTrend.map((wk,i)=>{
                  const barH=Math.max(3,Math.round((wk.sales/maxS)*barMaxH));
                  const x=i*(bw+gap)+2, y=baseline-barH;
                  const clr=wk.vsLY==null?'var(--text3)':wk.vsLY>=0?'#10b981':wk.vsLY>-.05?'var(--warn)':'var(--crit)';
                  return h('g',{key:i},
                    h('rect',{x,y,width:bw,height:barH,rx:2,style:{fill:clr},fillOpacity:.8}),
                    // Item 5, same pass: shared fmtCompact$ instead of a local no-decimal K.
                    wk.sales>0&&h('text',{x:x+bw/2,y:y-2,textAnchor:'middle',fontSize:'9',fontWeight:'700',style:{fill:'var(--text)'}},
                      fmtCompact$(wk.sales)),
                    // textLength pins a long label ("Dec 9 WTD") inside its 34-unit bar instead of clipping/overlapping its neighbour.
                    h('text',{x:x+bw/2,y:dateY,textAnchor:'middle',fontSize:'6',style:{fill:'var(--text2)'},
                      ...((wk.label||'').length>7?{textLength:bw-2,lengthAdjust:'spacingAndGlyphs'}:{})},
                      wk.label||'—'),
                    wk.vsLY!=null&&h('text',{x:x+bw/2,y:vsLYY,textAnchor:'middle',fontSize:'8',fontWeight:'600',
                      fill:wk.vsLY>=0?'#10b981':'var(--crit)'},
                      (wk.vsLY>=0?'+':'')+((wk.vsLY*100).toFixed(2))+'%')
                  );
                })
              );
            })()
          )
          )
        ))),

        // ── LOCK DEADLINE COUNTDOWN ──────────────────────────────────────
        secs.find(s=>s.id==='lock-deadlines'&&s.on)&&(()=>{
          const t=new Date();
          // Weekly deadline: 10 days before next work-week start (next Wed)
          const nextWed=new Date(t);nextWed.setDate(t.getDate()+(3-t.getDay()+7)%7+7);
          const wkLeft=Math.ceil((nextWed-t)/864e5)-10;
          // Monthly deadline: 15th of next month
          const moDeadline=new Date(t.getFullYear(),t.getMonth()+1,15);
          const moLeft=Math.ceil((moDeadline-t)/864e5);
          // Yearly deadline: ~30 days before new year
          const yrDeadline=new Date(t.getFullYear(),11,1); // Dec 1
          const yrLeft=Math.ceil((yrDeadline-t)/864e5);
          const deadlines=[
            {l:'Weekly Lock',days:wkLeft,note:'lock by '+(new Date(nextWed.getTime()-10*864e5)).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})},
            {l:'Monthly Lock',days:moLeft,note:'lock by '+moDeadline.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})},
            yrLeft>0&&yrLeft<60&&{l:'Yearly Lock',days:yrLeft,note:'lock by '+yrDeadline.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})},
          ].filter(Boolean);
          const col=d=>d<=0?'var(--crit)':d<=3?'#f97316':d<=7?'var(--warn)':'#34d399';
          const label=d=>d<=0?'OVERDUE':d===1?'Tomorrow':d+'d';
          const urgent=deadlines.some(d=>d.days<=3);
          if(!urgent&&deadlines.every(d=>d.days>10)) return null; // hide when all comfortable
          // Daybreak 3rd pass (2026-12-09) — closest candidate found anywhere in this file for
          // DateChip (each deadline really is a dated event, "lock by Wed Dec 10"), and declined:
          // this renders as one dense horizontal strip, not vertical rows, so there's no row to
          // drop a 40px two-line box into without either wrapping the strip onto multiple lines
          // (the exact mobile-density regression the panel-contract mobile rule warns against)
          // or shrinking the chip below its own readable minimum. Stays plain text.
          return div({style:{
            background:urgent?'rgba(249,115,22,.06)':'rgba(52,211,153,.04)',
            border:'.5px solid '+(urgent?'rgba(249,115,22,.25)':'rgba(52,211,153,.18)'),
            borderRadius:'var(--r)',padding:'8px 12px',margin:'8px 0',
            display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',cursor:'pointer'},
            onClick:()=>onOpenProjections&&onOpenProjections(),
            title:'Click to open Projection Workflow'},
            span({style:{fontSize:'11px'}},'🔒'),
            div({style:{fontSize:'8px',fontWeight:700,color:'var(--text2)',textTransform:'uppercase',letterSpacing:'.4px',flexShrink:0}},'Lock Deadlines'),
            ...deadlines.map((d,i)=>div({key:i,style:{display:'flex',gap:4,alignItems:'center'}},
              div({style:{fontSize:'8px',color:'var(--text3)'}},(d.l)+':'),
              div({style:{fontSize:'10px',fontWeight:800,fontFamily:'var(--mono)',color:col(d.days)}},(label(d.days))),
              div({style:{fontSize:'7px',color:'var(--text3)',fontStyle:'italic'}},'('+d.note+')')
            )),
            div({style:{marginLeft:'auto',fontSize:'8px',color:urgent?'#f97316':'#34d399',fontStyle:'italic'}},
              urgent?'⚠ Action needed':'→ Open Projections')
          );
        })(),

        // ── SALES SECTION ──
        secs.find(s=>s.id==='sales'&&s.on)&&_mark('build:sales',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'💰',label:'Sales & Guest Counts',onClick:()=>onOpenModal&&onOpenModal('ranking'),id:'sales',extra:[
            _spanTag(labInRange),
            SHOW_VSLY_COMP_340&&salesSec&&salesSec.salesVsLY!=null&&span({style:{fontSize:'10px',fontFamily:'var(--mono)',
              color:(salesSec.salesVsLY*100)>=0?'#10b981':'var(--crit)'}},
              ((salesSec.salesVsLY*100)>=0?'+':'')+((salesSec.salesVsLY||0)*100).toFixed(2)+'% vs LY'),
          ]}),
          !collapsedSecs['sales']&&(salesSec?div({style:{padding:'10px 12px'}},
            // Top metrics
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:8,marginBottom:8}},
              div({style:{textAlign:'center'}},
                div({style:{fontSize:'16px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--amber)'}},
                  sFmt(salesSec.totSales)),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'Net Sales'),
                SHOW_VSLY_COMP_340&&salesSec.salesVsLY!=null&&div({style:{fontSize:'9px',fontFamily:'var(--mono)',fontWeight:600,
                  color:salesSec.salesVsLY>=0?'#10b981':'var(--crit)',marginTop:2}},
                  (salesSec.salesVsLY>=0?'+':'')+(salesSec.salesVsLY*100).toFixed(2)+'% vs LY'),
                SHOW_VSLY_COMP_340&&MktBadge({ok:salesSec.okSalesVsLY!=null?(salesSec.okSalesVsLY*100):null,
                          fl:salesSec.flSalesVsLY!=null?(salesSec.flSalesVsLY*100):null,
                          fmt:v=>(v>=0?'+':'')+v.toFixed(2)+'%'})
              ),
              div({style:{textAlign:'center'}},
                div({style:{fontSize:'16px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--text)'}},
                  salesSec.totGC>0?Math.round(salesSec.totGC).toLocaleString():'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'Guest Count')
              ),
              div({style:{textAlign:'center'}},
                div({style:{fontSize:'16px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--text)'}},
                  salesSec.avgChk>0?('$'+salesSec.avgChk.toFixed(2)):'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'Avg Check')
              )
            ),
            // Channel breakdown
            salesSec.channels.some(c=>c.sales>0)&&div({style:{borderTop:'.5px solid var(--bdr)',paddingTop:8}},
              div({style:{fontSize:'9px',fontWeight:600,color:'var(--text3)',marginBottom:4,letterSpacing:'.5px'}},'CHANNEL MIX'),
              div({style:{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:4}},
                salesSec.channels.filter(c=>c.sales>0).map(ch=>
                  div({key:ch.key,style:{textAlign:'center',padding:'4px 2px',borderRadius:4,background:'var(--surf2)'}},
                    div({style:{fontSize:'11px',fontWeight:700,fontFamily:'var(--mono)',color:'var(--text)'}},
                      ch.pct!=null?(ch.pct*100).toFixed(2)+'%':'—'),
                    div({style:{fontSize:'8px',color:'var(--text3)',lineHeight:1.2}},ch.label)
                  )
                )
              )
            )
          ):div({style:{padding:'12px',textAlign:'center',color:'var(--text3)',fontSize:'10px'}},coreStreamsLoading?'Loading…':'No sales data for this period'))
        ))),

        // ── LABOR SECTION ──
        secs.find(s=>s.id==='labor'&&s.on)&&_mark('build:labor',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'👥',label:'Labor',onClick:()=>onOpenModal&&onOpenModal('ranking'),id:'labor',extra:[_spanTag(labInRange)]}),
          !collapsedSecs['labor']&&(laborSec?div({style:{padding:'10px 12px'}},
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:8}},
              div({style:{textAlign:'center'}},
                div({style:{fontSize:'18px',fontWeight:800,fontFamily:'var(--mono)',
                  color:SCORE_CSS[scoreColor({metric:'labor',actual:laborSec.laborPct,target:laborSec.laborTgt,cutoffs:ds&&ds.scoringCutoffs})]||'var(--text3)'},
                  title:laborSec.laborTgt!=null?'vs '+(laborSec.laborTgt*100).toFixed(2)+'% sales-weighted labor target':undefined},
                  laborSec.laborPct!=null?((laborSec.laborPct||0)*100).toFixed(2)+'%':'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'Labor %'),
                MktBadge({ok:laborSec.okLaborAvg,fl:laborSec.flLaborAvg,fmt:v=>((v||0)*100).toFixed(2)+'%'})
              ),
              div({style:{textAlign:'center'}},
                div({style:{fontSize:'18px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--text)'}},
                  laborSec.tpph!=null?laborSec.tpph.toFixed(1):'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'TPPH'),
                MktBadge({ok:laborSec.okTpphAvg,fl:laborSec.flTpphAvg,fmt:v=>(v||0).toFixed(1)})
              )
            ),
            // Daybreak solid-fill follow-up (2026-12-10): both cells were a .08-alpha good/crit
            // wash across the WHOLE cell -- the same shape the Action Checklist rows carried
            // before their own conversion. Background is now always neutral var(--surf2); the
            // status lives in a solid 3px left accent bar (var(--good-fill)/var(--crit-fill)),
            // same pattern as the EOM Scoreboard card's readyN border just above.
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}},
              div({style:{textAlign:'center',padding:'6px',borderRadius:5,background:'var(--surf2)',
                borderLeft:'3px solid '+(laborSec.avn!=null?(laborSec.avn>=-2?'var(--good-fill)':'var(--crit-fill)'):'var(--bdr)')}},
                div({style:{fontSize:'14px',fontWeight:700,fontFamily:'var(--mono)',
                  color:laborSec.avn!=null?(laborSec.avn>=-2?'#10b981':'var(--crit)'):'var(--text3)'}},
                  laborSec.avn!=null?(laborSec.avn>0?'+':'')+laborSec.avn.toFixed(1):'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'Avg Act vs Need')
              ),
              div({style:{textAlign:'center',padding:'6px',borderRadius:5,background:'var(--surf2)',
                borderLeft:'3px solid '+(laborSec.otHrs>0?'var(--crit-fill)':'var(--good-fill)')}},
                div({style:{fontSize:'14px',fontWeight:700,fontFamily:'var(--mono)',
                  color:laborSec.otHrs>0?'var(--crit)':'#10b981'}},
                  laborSec.otHrs.toFixed(1)+'h'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'OT Hours')
              )
            )
          ):div({style:{padding:'12px',textAlign:'center',color:'var(--text3)',fontSize:'10px'}},coreStreamsLoading?'Loading…':'No labor data for this period'))
        ))),

        // ── SERVICE SECTION ──
        secs.find(s=>s.id==='service'&&s.on)&&_mark('build:service',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'⚡',label:'Service',onClick:()=>onOpenModal&&onOpenModal('ranking'),id:'service',extra:[
            _spanTag(svcEffective.rows),
            serviceSec?.isStale&&span({style:{fontSize:'8px',color:'var(--text3)',fontStyle:'italic'}},serviceSec.staleLabel),
          ]}),
          !collapsedSecs['service']&&(serviceSec?div({style:{padding:'10px 12px'}},
            [
              {label:'OEPE W/O Parked',kb:'oepe',field:'oepe',val:serviceSec.oepe,ok:serviceSec.okOepe,fl:serviceSec.flOepe,fmt:v=>Math.round(v)+'s',goodDir:'low',tgt:160},
              {label:'DT Parked %',field:'park',val:serviceSec.park,ok:serviceSec.okPark,fl:serviceSec.flPark,fmt:v=>((v||0)*100).toFixed(2)+'%',goodDir:'low',tgt:.10},
              {label:'KVS Time Per GC',field:'kvst',val:serviceSec.kvst,ok:serviceSec.okKvst,fl:serviceSec.flKvst,fmt:v=>Math.round(v)+'s',goodDir:'low',tgt:55},
              {label:'KVS Healthy Usage',field:'kvsu',val:serviceSec.kvsu,ok:serviceSec.okKvsu,fl:serviceSec.flKvsu,fmt:v=>((v||0)*100).toFixed(2)+'%',goodDir:'high',tgt:.90},
              {label:'R2P',kb:'r2p',field:'r2p',val:serviceSec.r2p,ok:serviceSec.okR2p,fl:serviceSec.flR2p,fmt:v=>Math.round(v)+'s',goodDir:'low',tgt:90},
            ].map((row,i)=>{
              const clr=SCORE_CSS[scoreColor({metric:row.field,actual:row.val,target:row.tgt,direction:row.goodDir==='low'?'lower':'higher',cutoffs:ds&&ds.scoringCutoffs})]||'var(--text)';
              // Click-to-expand (§1/§2 Q10) — only when there's a real daily series to show.
              const canDrill=row.val!=null&&(serviceSec.rows||[]).length>0;
              return div({key:i,title:canDrill?'Click to see the daily series':undefined,
                onClick:canDrill?()=>setDrill({title:row.label,fmt:row.fmt,rows:serviceSec.rows,field:row.field,tgt:row.tgt,goodDir:row.goodDir,scopeLabel:'Service'}):undefined,
                style:{display:'flex',alignItems:'center',gap:8,padding:'4px 0',cursor:canDrill?'pointer':'default',
                borderBottom:i<4?'.5px solid var(--bdr)':'none'}},
                div({style:{fontSize:'9px',color:'var(--text3)',width:130,flexShrink:0,display:'flex',alignItems:'center'}},row.label,row.kb&&h(InfoIcon,{articleKey:row.kb})),
                div({style:{fontSize:'11px',fontFamily:'var(--mono)',fontWeight:600,color:clr,width:48}},
                  row.val!=null?row.fmt(row.val):'—'),
                div({style:{flex:1}},MktBadge({ok:row.ok,fl:row.fl,fmt:row.fmt})),
                canDrill&&span({style:{fontSize:'9px',color:'var(--text3)'}},'📈')
              );
            })
          ):div({style:{padding:'12px',textAlign:'center',color:'var(--text3)',fontSize:'10px'}},coreStreamsLoading?'Loading…':'No service data for this period'))
        ))),

        // ── CONTROLS SECTION ──
        secs.find(s=>s.id==='controls'&&s.on)&&_mark('build:controls',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'🔒',label:'Controls & Integrity',onClick:()=>onNav&&onNav('district'),id:'controls',extra:[
            _spanTag(ctrlEffective.rows),
            ctrlSec?.isStale&&span({style:{fontSize:'8px',color:'var(--text3)',fontStyle:'italic'}},ctrlSec.staleLabel),
          ]}),
          !collapsedSecs['controls']&&(ctrlSec?div({style:{padding:'10px 12px'}},
            // ── Labor sub-section ─────────────────────────────────────
            laborSec&&div({style:{marginBottom:10,paddingBottom:8,borderBottom:'.5px solid var(--bdr)'}},
              div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',letterSpacing:'.5px',
                textTransform:'uppercase',marginBottom:5}},'Labor Metrics'),
              div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:4}},
                [
                  {lbl:'Labor %',v:laborSec.laborPct,ok:laborSec.okLaborAvg,fl:laborSec.flLaborAvg,
                   fmt:v=>((v||0)*100).toFixed(2)+'%',clr:(laborSec.laborPct||0)<.22?'#10b981':(laborSec.laborPct||0)<.26?'var(--warn)':'var(--crit)'},
                  {lbl:'TPPH',v:laborSec.tpph,ok:laborSec.okTpphAvg,fl:laborSec.flTpphAvg,
                   fmt:v=>(v||0).toFixed(1),clr:(laborSec.tpph||0)>=5?'#10b981':(laborSec.tpph||0)>=4?'var(--warn)':'var(--crit)'},
                  {lbl:'Act vs Need',v:laborSec.avn,ok:null,fl:null,
                   fmt:v=>(v>=0?'+':'')+((v||0).toFixed(1)),
                   clr:(laborSec.avn||0)>=0?'var(--text)':'var(--crit)'}, // #296 step 2: was rgba(255,255,255,.8) -- literally the light themes' own text-on-surface identity, invisible
                  {lbl:'OT Hours',v:laborSec.otHrs,ok:null,fl:null,
                   fmt:v=>(v||0).toFixed(1)+'h',
                   clr:(laborSec.otHrs||0)<20?'#10b981':(laborSec.otHrs||0)<50?'var(--warn)':'var(--crit)'},
                ].map((r,i)=>div({key:'lm'+i,style:{padding:'4px 5px',borderRadius:3,background:'var(--surf2)'}},
                  div({style:{display:'flex',justifyContent:'space-between',alignItems:'baseline'}},
                    span({style:{fontSize:'8px',color:'var(--text3)'}},r.lbl),
                    span({style:{fontSize:'10px',fontFamily:'var(--mono)',fontWeight:700,color:r.clr}},
                      r.v!=null?r.fmt(r.v):'--')),
                  (r.ok!=null||r.fl!=null)&&div({style:{marginTop:1}},MktBadge({ok:r.ok,fl:r.fl,fmt:r.fmt}))))
              )
            ),
            // ── Integrity metrics ──────────────────────────────────────
            div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',letterSpacing:'.5px',
              textTransform:'uppercase',marginBottom:5}},'Integrity Metrics'),
            [
              {label:'T-Red After %',val:ctrlSec.tRedAPct,ok:ctrlSec.okTRedAPct,fl:ctrlSec.flTRedAPct,fmt:v=>((v||0)*100).toFixed(2)+'%',goodDir:'low',unavailable:!ctrlSec.hasTRed},
              {label:'T-Red After Count',val:ctrlSec.tRedACnt,ok:null,fl:null,fmt:v=>Math.round(v)+'',goodDir:'low',unavailable:!ctrlSec.hasTRed},
              {label:'T-Red Before %',val:ctrlSec.tRedBPct,ok:ctrlSec.okTRedBPct,fl:ctrlSec.flTRedBPct,fmt:v=>((v||0)*100).toFixed(2)+'%',goodDir:'low',unavailable:!ctrlSec.hasTRed},
              {label:'Promo/Disc %',val:ctrlSec.promoPct,ok:ctrlSec.okPromoPct,fl:ctrlSec.flPromoPct,fmt:v=>((v||0)*100).toFixed(2)+'%',goodDir:'low'},
              {label:'Cash O/S %'+(ctrlSec.cashWindow?' · '+ctrlSec.cashWindow:''),val:ctrlSec.cashOSPct,ok:ctrlSec.okCashOSPct,fl:ctrlSec.flCashOSPct,fmt:v=>((v||0)*100).toFixed(2)+'%',goodDir:'low'},
              {label:'Cash O/S $'+(ctrlSec.cashWindow?' · '+ctrlSec.cashWindow:''),val:ctrlSec.cashOSAmt,ok:null,fl:null,fmt:v=>fmtMoney(v),goodDir:'low'},
              {label:'Cash Refunds',val:ctrlSec.cashRefCnt,ok:null,fl:null,fmt:v=>Math.round(v)+'',goodDir:'low'},
              {label:'POS Overrings',val:ctrlSec.overringCnt,ok:null,fl:null,fmt:v=>Math.round(v)+'',goodDir:'low'},
              // 'OT Hours' used to repeat here as a 2nd row (Duet third-check card 13(b), 2026-12-15:
              // 161.4h under Labor Metrics vs 0.0h down here on the SAME tile). Two different sums --
              // Labor Metrics falls back ctrlRows -> labInRange when the Controls sheet carries no OT
              // (laborSec.otHrs), this row read ctrlRows only (ctrlSec.otHrs = 0). OT is a labor
              // metric, so the one shown (and the one that has the labInRange fallback) is the Labor
              // Metrics cell above; ctrlSec.otHrs stays on the memo for any other reader.
            ].map((row,i)=>
              div({key:i,style:{display:'flex',alignItems:'center',gap:8,padding:'3px 0',
                borderBottom:i<7?'.5px solid var(--bdr)':'none'}},
                div({style:{fontSize:'9px',color:'var(--text3)',width:130,flexShrink:0}},row.label),
                div({style:{fontSize:'10px',fontFamily:'var(--mono)',fontWeight:600,
                  color:row.unavailable?'var(--text3)':'var(--text)',width:64}},
                  row.unavailable?'paused':(row.val!=null?row.fmt(row.val):'—')),
                div({style:{flex:1}},row.unavailable
                  ?span({style:{fontSize:'8px',color:'var(--text3)',fontStyle:'italic'}},
                    'QSRSoft Cash Sheet pull paused since Nov 17 — no T-Red data from any source')
                  :MktBadge({ok:row.ok,fl:row.fl,fmt:row.fmt}))
              )
            )
          ):div({style:{padding:'12px',textAlign:'center',color:'var(--text3)',fontSize:'10px'}},'No controls data — upload Operations Report'))
        ))),

        // ── FOB SECTION ──
        secs.find(s=>s.id==='fob'&&s.on)&&_mark('build:fob',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'🍟',label:'FOB & Food Cost',onClick:()=>onOpenBrief&&onOpenBrief(),id:'fob',extra:[_spanTag(fobAuto)]}),
          !collapsedSecs['fob']&&(fobSec?div({style:{padding:'10px 12px'}},
            // Big FOB%, Food Cost%, Base Food%
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:6,marginBottom:8}},
              // Daybreak solid-fill follow-up (2026-12-10): was a 3-tier .08-alpha whole-cell
              // wash (good/warn/crit); now a neutral var(--surf2) cell with the tier carried by a
              // solid 3px left accent bar, same conversion as the Labor section cells above.
              div({style:{textAlign:'center',padding:'8px',borderRadius:5,background:'var(--surf2)',
                borderLeft:'3px solid '+(SCORE_FILL[_fobScore]||'var(--bdr)')}},
                div({style:{fontSize:'16px',fontWeight:800,fontFamily:'var(--mono)',
                  color:SCORE_CSS[_fobScore]||'var(--text3)'}},
                  fobSec.fobPct!=null?((fobSec.fobPct||0)*100).toFixed(2)+'%':'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px',display:'flex',alignItems:'center',justifyContent:'center'}},'FOB %'+(fobSec.primaryIsMTD?' · MTD':''),h(InfoIcon,{articleKey:'fob_pct'})),
                (fobSec.tgts&&fobSec.tgts.fobPct!=null&&fobSec.fobPct!=null)&&(()=>{const dp=(fobSec.fobPct-fobSec.tgts.fobPct)*100;return div({style:{fontSize:'8px',fontWeight:700,fontFamily:'var(--mono)',marginTop:1,color:SCORE_CSS[_fobScore]||'var(--text3)'},title:'vs sales-weighted FOB target'},`${dp>=0?'+':''}${dp.toFixed(2)} vs tgt ${(fobSec.tgts.fobPct*100).toFixed(2)}%`);})(),
                fobSec.priorFobPct!=null&&div({style:{fontSize:'8px',color:'var(--text3)',fontFamily:'var(--mono)',marginTop:1},title:'Last completed month (final)'},((fobSec.priorFobPct||0)*100).toFixed(2)+'% '+(fobSec.priorMonth||'')),
                MktBadge({ok:fobSec.okFobPct,fl:fobSec.flFobPct,fmt:v=>((v||0)*100).toFixed(2)+'%'})
              ),
              div({style:{textAlign:'center',padding:'8px',borderRadius:5,background:'var(--surf2)'}},
                div({style:{fontSize:'16px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--text)'}},
                  fobSec.pLFoodPct!=null?((fobSec.pLFoodPct||0)*100).toFixed(2)+'%':'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'P&L Food Cost %'+(fobSec.primaryIsMTD?' · MTD':'')),
                fobSec.priorPLFoodPct!=null&&div({style:{fontSize:'8px',color:'var(--text3)',fontFamily:'var(--mono)',marginTop:1},title:'Last completed month (final)'},((fobSec.priorPLFoodPct||0)*100).toFixed(2)+'% '+(fobSec.priorMonth||'')),
                MktBadge({ok:fobSec.okPLFoodPct,fl:fobSec.flPLFoodPct,fmt:v=>((v||0)*100).toFixed(2)+'%'})
              ),
              div({style:{textAlign:'center',padding:'8px',borderRadius:5,background:'var(--surf2)'}},
                div({style:{fontSize:'16px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--text)'}},
                  fobSec.baseFoodPct!=null?((fobSec.baseFoodPct||0)*100).toFixed(2)+'%':'—'),
                div({style:{fontSize:'8px',color:'var(--text3)',textTransform:'uppercase',letterSpacing:'.5px'}},'Base Food %'+(fobSec.primaryIsMTD?' · MTD':'')),
                fobSec.priorBaseFoodPct!=null&&div({style:{fontSize:'8px',color:'var(--text3)',fontFamily:'var(--mono)',marginTop:1},title:'Last completed month (final)'},((fobSec.priorBaseFoodPct||0)*100).toFixed(2)+'% '+(fobSec.priorMonth||'')),
                MktBadge({ok:fobSec.okBaseFoodPct,fl:fobSec.flBaseFoodPct,fmt:v=>((v||0)*100).toFixed(2)+'%'})
              )
            ),
            // Waste components
            div({style:{borderTop:'.5px solid var(--bdr)',paddingTop:8}},
              div({style:{fontSize:'9px',fontWeight:600,color:'var(--text3)',marginBottom:4,letterSpacing:'.5px'}},
                'FOB COMPONENTS'+(fobSec.primaryIsMTD?' · '+(fobSec.curMonth||'MTD')+' MTD vs '+(fobSec.priorMonth||'prior'):'')),
              div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:3}},
                [
                  {l:'Unexplained',metric:'unex',v:fobSec.unexplained,ok:fobSec.okUnexp,fl:fobSec.flUnexp,prior:fobSec.priorUnexplained,tgt:fobSec.tgts&&fobSec.tgts.unexplained,alert:(fobSec.unexplained||0)>.003},
                  {l:'Comp Waste',metric:'compW',v:fobSec.compWaste,ok:fobSec.okCompWaste,fl:fobSec.flCompWaste,prior:fobSec.priorCompWaste,tgt:fobSec.tgts&&fobSec.tgts.compWaste},
                  {l:'Raw Waste',metric:'rawW',v:fobSec.rawWaste,ok:fobSec.okRawWaste,fl:fobSec.flRawWaste,prior:fobSec.priorRawWaste,tgt:fobSec.tgts&&fobSec.tgts.rawWaste},
                  // Task #75 -- the only one of these 6 siblings with a written KB article
                  // (condiment_pct); articleKey is per-item and data-driven, not a visual
                  // singling-out of this one tile, so the other 5 simply render with no icon.
                  {l:'Condiment',metric:'cond',v:fobSec.condiment,ok:fobSec.okCondiment,fl:fobSec.flCondiment,prior:fobSec.priorCondiment,tgt:fobSec.tgts&&fobSec.tgts.condiment,articleKey:'condiment_pct'},
                  {l:'Emp Meal',metric:'empMl',v:fobSec.empMeal,ok:fobSec.okEmpMeal,fl:fobSec.flEmpMeal,prior:fobSec.priorEmpMeal,tgt:fobSec.tgts&&fobSec.tgts.empMeal},
                  {l:'Stat Var',metric:'statV',v:fobSec.statVar,ok:fobSec.okStatVar,fl:fobSec.flStatVar,prior:fobSec.priorStatVar,tgt:fobSec.tgts&&fobSec.tgts.statVar},
                ].map((item,i)=>
                  // Daybreak solid-fill follow-up (2026-12-10): was a boolean .08-alpha crit wash
                  // on the whole row; now a neutral row + a solid 3px left accent bar when alert.
                  div({key:i,style:{display:'flex',flexDirection:'column',
                    padding:'2px 5px',borderRadius:3,background:'var(--surf2)',
                    borderLeft:item.alert?'3px solid var(--crit-fill)':'none'}},
                    div({style:{display:'flex',justifyContent:'space-between',alignItems:'center'}},
                      span({style:{fontSize:'8px',color:'var(--text3)',display:'flex',alignItems:'center',gap:2}},item.l,item.articleKey&&h(InfoIcon,{articleKey:item.articleKey})),
                      span({style:{fontSize:'9px',fontFamily:'var(--mono)',fontWeight:600,
                        color:item.alert?'var(--crit)':'var(--text)'}},
                        item.v!=null?((item.v||0)*100).toFixed(2)+'%':'—')
                    ),
                    (item.tgt!=null&&item.v!=null)&&(()=>{const dp=(item.v-item.tgt)*100;return div({style:{fontSize:'7px',fontFamily:'var(--mono)',fontWeight:700,textAlign:'right',color:SCORE_CSS[scoreColor({metric:item.metric,actual:item.v,target:item.tgt,cutoffs:ds&&ds.scoringCutoffs})]||'var(--text3)'},title:'vs sales-weighted target'},`${dp>=0?'+':''}${dp.toFixed(2)} (tgt ${(item.tgt*100).toFixed(2)}%)`);})(),
                    fobSec.primaryIsMTD&&item.prior!=null&&div({style:{fontSize:'7px',color:'var(--text3)',fontFamily:'var(--mono)',textAlign:'right'},title:'Last completed month (final)'},
                      ((item.prior||0)*100).toFixed(2)+'% '+(fobSec.priorMonth||'')),
                    (item.ok!=null||item.fl!=null)&&div({style:{marginTop:1}},
                      MktBadge({ok:item.ok,fl:item.fl,fmt:v=>((v||0)*100).toFixed(2)+'%'}))
                  )
                )
              ),
              // Disc/Coupon — tracked but not included in FOB calculation
              div({style:{marginTop:4,paddingTop:4,borderTop:'.5px dashed var(--bdr)'}},
                div({style:{display:'flex',flexDirection:'column',
                  padding:'2px 5px',borderRadius:3,background:'var(--surf2)'}},
                  div({style:{display:'flex',justifyContent:'space-between',alignItems:'center'}},
                    span({style:{fontSize:'8px',color:'var(--text)',fontWeight:600}},
                      'Disc/Coupon ',
                      span({style:{fontSize:'7px',color:'var(--amber)',fontWeight:600},
                        title:'Disc/Coupon is tracked for awareness but is NOT included in the FOB calculation.'},'*')),
                    span({style:{fontSize:'9px',fontFamily:'var(--mono)',fontWeight:600,color:'var(--text2)'}},
                      fobSec.discCoupon!=null?((fobSec.discCoupon||0)*100).toFixed(2)+'%':'—')
                  ),
                  (fobSec.okDiscCoupon!=null||fobSec.flDiscCoupon!=null)&&div({style:{marginTop:1}},
                    MktBadge({ok:fobSec.okDiscCoupon,fl:fobSec.flDiscCoupon,fmt:v=>((v||0)*100).toFixed(2)+'%'})),
                  div({style:{fontSize:'7px',color:'var(--text3)',marginTop:2}},
                    '* Not included in FOB calculation — monitored for trend only')
                )
              )
            )
          ):div({style:{padding:'12px',textAlign:'center',color:'var(--text3)',fontSize:'10px'}},'No FOB data — upload Operations Report with FOB sheet'))
        ))),

        // ── DIGITAL SALES SECTION ──────────────────────────────────
        secs.find(s=>s.id==='digital'&&s.on)&&_mark('build:digital',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'\uD83D\uDCF1',label:'Digital Sales',onClick:()=>onOpenModal&&onOpenModal('ranking'),id:'digital',extra:[
            _spanTag(channelRows.rows),
            digitalSec&&span({style:{fontSize:'9px',color:'#60a5fa',fontWeight:600}},'McDelivery + MOP + Kiosk'),
          ]}),
          !collapsedSecs['digital']&&(digitalSec?div({style:{padding:'10px 12px'}},
            // ── Hero metric: Digital Mix ──────────────────────────────
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:10}},
              div({style:{textAlign:'center',padding:'8px',borderRadius:6,
                background:'rgba(96,165,250,.1)',border:'.5px solid rgba(96,165,250,.2)'}},
                div({style:{fontSize:'22px',fontWeight:900,fontFamily:'var(--mono)',color:'#60a5fa'}},
                  digitalSec.digitalPct!=null?((digitalSec.digitalPct||0)*100).toFixed(2)+'%':'--'),
                div({style:{fontSize:'8px',color:'rgba(96,165,250,.7)',letterSpacing:'.5px',
                  textTransform:'uppercase',marginTop:2}},'Digital Mix'),
                MktBadge({ok:digitalSec.okDigPct,fl:digitalSec.flDigPct,fmt:v=>((v||0)*100).toFixed(2)+'%'})
              ),
              div({style:{textAlign:'center',padding:'8px',borderRadius:6,background:'var(--surf2)'}},
                div({style:{fontSize:'18px',fontWeight:800,fontFamily:'var(--mono)',color:'var(--text)'}},
                  digitalSec.digitalSales>0?f$(Math.round(digitalSec.digitalSales)):'--'),
                div({style:{fontSize:'8px',color:'var(--text3)',letterSpacing:'.5px',
                  textTransform:'uppercase',marginTop:2}},'Digital Revenue'),
                // Card 4 (Duet third-check): "Net Sales $1,966,602" (Home) vs this "of $1,957,434 total" over the SAME
                // date range. Diffed: Net Sales walks metric-source.js's full 'sales' chain (DAR -> LifeLenz -> manual);
                // this denominator is the Sales Ledger / Sales Mix "All Net Sales" column (channelRows) -- a
                // different source, so a small gap is expected. Said in plain words instead of an unlabeled "total".
                div({style:{fontSize:'8px',color:'var(--text3)',marginTop:2},
                  title:'Channel-mix basis: the Sales Ledger / Sales Mix All-Net-Sales column for the selected range. The Net Sales tile uses the DAR sales chain over the same range, so the two can differ slightly.'},
                  'of '+f$(Math.round(digitalSec.totSales))+' channel-mix sales (Ledger/Sales Mix basis)'),
                div({style:{fontSize:'8px',color:'rgba(96,165,250,.6)',marginTop:2}},
                  digitalSec.digStoreCount+'/'+digitalSec.storeCount+' stores reporting digital')
              )
            ),
            // ── Digital Mix Bar ───────────────────────────────────────
            div({style:{marginBottom:10}},
              div({style:{display:'flex',justifyContent:'space-between',fontSize:'8px',
                color:'var(--text3)',marginBottom:3}},
                span(null,'Digital'),span(null,'Traditional')),
              div({style:{background:'var(--surf3)',borderRadius:4,height:12,overflow:'hidden',
                display:'flex'}},
                div({style:{width:((digitalSec.digitalPct||0)*100).toFixed(1)+'%',
                  background:'linear-gradient(90deg,#60a5fa,#818cf8)',height:'100%',
                  borderRadius:'4px 0 0 4px',transition:'width .8s ease',
                  display:'flex',alignItems:'center',justifyContent:'center',
                  fontSize:'7px',color:'#fff',fontWeight:700,overflow:'hidden'}},
                  ((digitalSec.digitalPct||0)*100)>8?((digitalSec.digitalPct||0)*100).toFixed(2)+'%':''),
                div({style:{flex:1,display:'flex',alignItems:'center',justifyContent:'center',
                  fontSize:'7px',color:'var(--text2)'}},
                  (((1-(digitalSec.digitalPct||0))*100).toFixed(2))+'%')
              )
            ),
            // ── Channel breakdown ─────────────────────────────────────
            div({style:{fontSize:'8px',fontWeight:700,color:'var(--text3)',letterSpacing:'.5px',
              textTransform:'uppercase',marginBottom:5}},'Digital Channels'),
            div({style:{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:5,marginBottom:8}},
              [
                {icon:'\uD83D\uDE9A',label:'McDelivery',pct:digitalSec.delivPct,ok:digitalSec.okDelivPct,fl:digitalSec.flDelivPct,clr:'#f59e0b'},
                {icon:'\uD83D\uDCF2',label:'MOP',pct:digitalSec.mopPct,ok:digitalSec.okMopPct,fl:digitalSec.flMopPct,clr:'#34d399'},
                {icon:'\u2328\uFE0F',label:'Kiosk',pct:digitalSec.kioskPct,ok:digitalSec.okKioskPct,fl:digitalSec.flKioskPct,clr:'#a78bfa'},
              ].map((ch,i)=>div({key:'ch'+i,style:{padding:'6px',borderRadius:5,textAlign:'center',
                background:'var(--surf2)',border:'.5px solid var(--bdr)'}},
                div({style:{fontSize:'10px',marginBottom:2}},ch.icon),
                div({style:{fontSize:'12px',fontWeight:800,fontFamily:'var(--mono)',color:ch.clr}},
                  ch.pct!=null?((ch.pct||0)*100).toFixed(2)+'%':'--'),
                div({style:{fontSize:'7px',color:'var(--text3)',marginBottom:3}},ch.label),
                MktBadge({ok:ch.ok,fl:ch.fl,fmt:v=>((v||0)*100).toFixed(2)+'%'})
              ))
            ),
            // ── Strategy note ──────────────────────────────────────────
            // Daybreak solid-fill follow-up (2026-12-10): was a .05-alpha wash with .15-alpha
            // border and .7-alpha blue text -- the alpha text itself risked the same "built for
            // one dark background" contrast trap the usingQsrFallback banner above just had
            // fixed. Neutral surface + solid left accent bar in the same digital-blue identity
            // hex, body text onto a real token.
            div({style:{padding:'5px 8px',borderRadius:4,background:'var(--surf2)',
              border:'.5px solid var(--bdr)',borderLeft:'3px solid #60a5fa'}},
              div({style:{fontSize:'8px',color:'var(--text2)',lineHeight:1.5}},
                '\uD83D\uDCA1 McDonald\'s digital strategy targets 40%+ digital mix system-wide. '+
                'MOP & Kiosk drive higher avg check. McDelivery expands trade area beyond 3-mile radius.')
            )
          ):div({style:{padding:'12px',textAlign:'center',color:'var(--text3)',fontSize:'10px'}},
            'No channel data — upload Operations Report with Sales sheet'))
        ))),

        // ── DISTRICT PULSE RADAR ──
        secs.find(s=>s.id==='radar'&&s.on)&&_mark('build:radar',()=>((()=>{
          // Scores: 0-1 where 1.0 = at or better than target, 0 = significantly below
          const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v||0));
          const METRICS=[
            // #340 — treat as no-data (neutral score, '—' display) while SHOW_VSLY_COMP_340
            // is off, same as the Sales tile and Intelligence Summary: this comp is a
            // measured false alarm, and a wedge scored near-zero from it is exactly the
            // "wrong number that's trusted" this flag exists to prevent.
            {label:'Sales vs LY',short:'Sales',icon:'💰',angle:270,
              score:(SHOW_VSLY_COMP_340&&salesSec?.salesVsLY!=null)?clamp(0.5+(salesSec.salesVsLY*10),0,1):0.5,
              display:(SHOW_VSLY_COMP_340&&salesSec?.salesVsLY!=null)?((salesSec.salesVsLY*100)>=0?'+':'')+((salesSec.salesVsLY||0)*100).toFixed(2)+'%':'—',
              hint:'Target: flat or better vs last year'},
            // Panel-disagreement audit (2026-12-15): this wedge used to hardcode a flat "≤150s"
            // literal that matched no real per-store or district target anywhere else in the
            // app (the real district-wide avg tOepe is ~141s — see Intelligence Summary right
            // above on this same page, which already computed it correctly via intelSec).
            // Reusing intelSec.oepeTgt here instead means this wedge's score and hint now agree
            // with the one other place on this exact screen that shows an OEPE target, and with
            // settings.targets/Monthly-Targets overrides when set, instead of a number nobody
            // configured. Label also corrected: `serviceSec.oepe` is sourced from the "OEPE W/O
            // Parked" column (parsers/index.js) everywhere in the app — the same figure the
            // Service tile explicitly labels "OEPE W/O Parked" — so showing it here as bare
            // "OEPE" overstates what's measured (true OEPE, parked cars included, runs higher).
            {label:'Service',short:'OEPE (w/o Park)',icon:'⚡',angle:342,
              score:serviceSec?.oepe?clamp((intelSec?.oepeTgt||140)/serviceSec.oepe,0,1):0.5,
              display:serviceSec?.oepe?Math.round(serviceSec.oepe)+'s':'—',
              hint:(intelSec?.tgtReal?.oepe?'Target: ≤':'Default target: ≤')+Math.round(intelSec?.oepeTgt||140)+'s OEPE (w/o Parked)'},
            {label:'Labor',short:'Labor%',icon:'👥',angle:54,
              score:laborSec?.laborPct?clamp((intelSec?.laborTgt||0.22)/Math.max(0.01,laborSec.laborPct),0,1):0.5,
              display:laborSec?.laborPct?((laborSec.laborPct||0)*100).toFixed(2)+'%':'—',
              hint:(intelSec?.tgtReal?.labor?'Target: ≤':'Default target: ≤')+((intelSec?.laborTgt||0.22)*100).toFixed(2)+'% labor'},
            {label:'T-Reds',short:'T-Red',icon:'🔒',angle:126,
              score:ctrlSec?.tRedAPct?clamp((intelSec?.tRedTgt||0.003)/Math.max(0.001,ctrlSec.tRedAPct),0,1):0.5,
              display:ctrlSec?.tRedAPct?((ctrlSec.tRedAPct||0)*100).toFixed(2)+'%':'—',
              hint:(intelSec?.tgtReal?.tred?'Target: ≤':'Default target: ≤')+((intelSec?.tRedTgt||0.003)*100).toFixed(2)+'% T-Red After'},
            {label:'FOB',short:'FOB%',icon:'🍟',angle:198,
              score:fobSec?.fobPct?clamp((intelSec?.fobBaseTgt||0.04)/Math.max(0.005,fobSec.fobPct),0,1):0.5,
              display:fobSec?.fobPct?((fobSec.fobPct||0)*100).toFixed(2)+'%':'—',
              hint:(intelSec?.tgtReal?.fobBase?'Target: ≤':'Default target: ≤')+((intelSec?.fobBaseTgt||0.04)*100).toFixed(2)+'% FOB'},
          ];
          const overallScore=Math.round(METRICS.reduce((a,m)=>a+m.score,0)/METRICS.length*100);
          const scoreClr=overallScore>=75?'#10b981':overallScore>=50?'var(--warn)':'var(--crit)';
          // Daybreak solid-fill follow-up (2026-12-10): scoreBg was a 3-tier .12-alpha wash behind
          // the center-score circle; now the circle itself is a real solid fill, using the same
          // shipped tone-fill + on-fill-text pair StatusPill uses, so the number inside stays
          // legible against the stronger background rather than keeping scoreClr-on-wash.
          const scoreTone=overallScore>=75?'good':overallScore>=50?'warn':'crit';
          const scoreFill={good:'var(--good-fill)',warn:'var(--warn-fill)',crit:'var(--crit-fill)'}[scoreTone];
          const scoreFillText={good:'var(--on-good-fill)',warn:'var(--on-gold-fill)',crit:'var(--on-crit-fill)'}[scoreTone];
          // Dispatch #237 (2026-12-14): the radar forced five different-unit metrics onto one
          // shared ring (a missing metric just dented the polygon instead of reading as "no
          // data"), so three alternatives were mocked up for comparison
          // (memory artifact "District Pulse — chart alternatives"). Owner call: use all three,
          // user-selectable, rather than pick a single winner — so this is a tab switcher, not a
          // replacement-by-one. All three read off the same METRICS/overallScore computed above;
          // none of them re-derive the numbers.
          const barRow=(m,i,compact)=>{
            const pct=Math.round(m.score*100);
            const barClr=pct>=75?'#10b981':pct>=50?'var(--warn)':'var(--crit)';
            return div({key:'row'+i,style:{display:'flex',alignItems:'center',gap:compact?8:10,
              padding:compact?'6px 0':'8px 0',
              borderBottom:i<METRICS.length-1?'.5px dashed var(--bdr)':'none'}},
              div({style:{width:compact?18:96,flex:'none',fontSize:'10px'}},
                compact?span({style:{display:'inline-block',width:8,height:8,borderRadius:'50%',background:barClr}})
                       :(m.icon+' '+m.label)),
              compact&&div({style:{width:72,flex:'none',fontSize:'9px',fontWeight:700,color:'var(--text)'}},m.short),
              div({style:{flex:1,position:'relative',height:compact?8:10,background:'var(--surf3)',
                borderRadius:compact?4:5,overflow:'hidden'}},
                div({style:{position:'absolute',left:0,top:0,height:'100%',width:pct+'%',
                  background:barClr,borderRadius:compact?4:5,transition:'width .6s ease'}})
              ),
              div({style:{width:compact?112:132,flex:'none',textAlign:'right',fontSize:'9px',fontFamily:'monospace'}},
                span({style:{color:barClr,fontWeight:700}},m.display),
                span({style:{color:'var(--text3)',marginLeft:4,fontFamily:'inherit'}},m.hint.replace('Target: ',''))
              )
            );
          };
          const kpiCard=(m,i)=>{
            const pct=Math.round(m.score*100);
            const barClr=pct>=75?'#10b981':pct>=50?'var(--warn)':'var(--crit)';
            return div({key:'kpi'+i,style:{padding:'10px 12px',borderLeft:'3px solid '+barClr,
              background:'var(--surf2)',borderRadius:6}},
              div({style:{fontSize:'8px',color:'var(--text3)',fontWeight:700,letterSpacing:'.5px',
                textTransform:'uppercase'}},m.icon+' '+m.label),
              div({style:{fontSize:'18px',fontWeight:800,marginTop:4,fontFamily:'monospace',color:barClr}},m.display),
              div({style:{fontSize:'7px',color:'var(--text3)',marginTop:3}},m.hint)
            );
          };
          const PULSE_TABS=[['bullet','📊 Bullet Graph'],['scorecard','🗂 Scorecard'],['gauge','🎯 Gauge']];
          return div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
            tileHead({icon:'🎯',label:'District Pulse',id:'radar',extra:[
              // The underlying numbers composite five metrics off FOUR different sources
              // (sales/labor = labInRange, OEPE = svcEffective, T-Reds = ctrlEffective,
              // FOB = fobAuto), which can span different windows. Tag their union — the honest
              // outer span of everything feeding the score — rather than picking one and
              // implying the rest match it. Unchanged by the chart-view switch below.
              _spanTag([...labInRange,...(svcEffective.rows||[]),...(ctrlEffective.rows||[]),...(fobAuto||[])]),
              span({style:{fontSize:'9px',color:'var(--text3)',marginRight:4}},'Performance vs Targets'),
            ]}),
            !collapsedSecs['radar']&&div({style:{padding:'12px'}},
              div({style:{display:'flex',gap:3,marginBottom:10,flexWrap:'wrap'}},
                PULSE_TABS.map(([k,l])=>
                  btn({key:k,style:{fontSize:'9px',padding:'3px 8px',borderRadius:4,cursor:'pointer',fontWeight:600,
                    background:pulseView===k?'var(--amber)':'var(--surf3)',
                    color:pulseView===k?'var(--navy)':'var(--text3)',border:'none'},
                    onClick:()=>setPulseView(k)},l)
                )
              ),
              pulseView==='bullet'&&div(null,
                ...METRICS.map((m,i)=>barRow(m,i,false)),
                div({style:{marginTop:8,paddingTop:8,borderTop:'.5px solid var(--bdr)',
                  display:'flex',justifyContent:'space-between',alignItems:'center'}},
                  div({style:{fontSize:'9px',color:'var(--text3)'},title:'Average of the five District Pulse metrics above, each scored vs target over the date range selected up top. District View\'s "District Score" is a different measure: the average store Ops+Controls score over a trailing ~4-6 week window.'},'Overall District Health · 5 metrics vs target · '+(dateRange&&dateRange.label?dateRange.label:'selected range')),
                  div({style:{fontSize:'14px',fontWeight:800,fontFamily:'monospace',color:scoreClr}},overallScore+'/100')
                )
              ),
              pulseView==='scorecard'&&div({style:{display:'grid',
                gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:8}},
                ...METRICS.map((m,i)=>kpiCard(m,i)),
                div({style:{padding:'10px 12px',borderLeft:'3px solid '+scoreClr,
                  background:'var(--surf2)',borderRadius:6}},
                  div({style:{fontSize:'8px',color:'var(--text3)',fontWeight:700,letterSpacing:'.5px',
                    textTransform:'uppercase'}},'🎯 Overall'),
                  div({style:{fontSize:'22px',fontWeight:800,marginTop:4,fontFamily:'monospace',color:scoreClr}},
                    overallScore,span({style:{fontSize:'10px',color:'var(--text3)',fontWeight:600}},'/100')),
                  div({style:{fontSize:'7px',color:'var(--text3)',marginTop:3}},'composite of 5 metrics vs target · '+(dateRange&&dateRange.label?dateRange.label:'selected range'))
                )
              ),
              pulseView==='gauge'&&div({style:{display:'flex',gap:16,alignItems:'center',flexWrap:'wrap'}},
                div({style:{flex:'0 0 auto',textAlign:'center',width:180}},
                  div({style:{position:'relative',width:180,height:100}},
                    h('svg',{viewBox:'0 0 200 120',width:180,height:108,style:{position:'absolute',left:0,top:0}},
                      h('path',{d:'M20 100 A80 80 0 0 1 180 100',fill:'none',stroke:'var(--surf3)',
                        strokeWidth:16,strokeLinecap:'round'}),
                      h('path',{d:'M20 100 A80 80 0 0 1 180 100',fill:'none',stroke:scoreClr,
                        strokeWidth:16,strokeLinecap:'round',strokeDasharray:'251.33',
                        strokeDashoffset:(251.33*(1-overallScore/100)).toFixed(2)})
                    ),
                    div({style:{position:'absolute',left:0,right:0,top:40,textAlign:'center'}},
                      div({style:{fontSize:'32px',fontWeight:800,color:'var(--text)',lineHeight:1,
                        fontFamily:'monospace'}},overallScore),
                      div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},'/ 100')
                    )
                  ),
                  div({style:{fontSize:'9px',fontWeight:700,color:'var(--text2)',marginTop:4}},'Overall District Health'),
                  div({style:{fontSize:'8px',color:'var(--text3)'}},'5 metrics vs target · '+(dateRange&&dateRange.label?dateRange.label:'selected range'))
                ),
                div({style:{flex:1,minWidth:220}},
                  ...METRICS.map((m,i)=>barRow(m,i,true))
                )
              )
            )
          );
        })())),
        // ── STORE LEADERBOARD ──
        // Owner follow-up design guidance 2026-11-11: a leaderboard ranking every store is
        // inherently a multi-store comparison -- degenerate (one row) at store altitude, where
        // `stores` has been narrowed to the one store being simulated. Hidden, same treatment as
        // the heatmap/bullseye/movers-strip above.
        viewAsAltitude!=='store'&&secs.find(s=>s.id==='leaderboard'&&s.on)&&_mark('build:leaderboard',()=>(div({style:{background:'var(--surf)',border:'.5px solid var(--bdr)',borderRadius:RC,overflow:'hidden'}},
          tileHead({icon:'🏆',label:'Store Leaderboard',onClick:()=>onOpenModal&&onOpenModal('ranking'),id:'leaderboard',extra:[
            // Metric-aware: each leaderboard tab reads a different source (Sales = labInRange,
            // OEPE = svcEffective, Labor%/T-Reds = ctrlEffective), and those sources can span
            // different windows. Tag the one the SELECTED tab actually uses.
            _spanTag(lbMetric==='oepe'?svcEffective.rows
                    :(lbMetric==='labor'||lbMetric==='tred')?ctrlEffective.rows
                    :labInRange),
          ]}),
          !collapsedSecs['leaderboard']&&div({style:{padding:'8px 12px'}},
            // Metric tabs
            div({style:{display:'flex',gap:3,marginBottom:8,flexWrap:'wrap'}},
              [['sales','💰 Sales'],['oepe','⚡ OEPE'],['labor','👥 Labor%'],['tred','🔒 T-Reds']].map(([k,l])=>
                btn({key:k,style:{fontSize:'9px',padding:'3px 8px',borderRadius:4,cursor:'pointer',fontWeight:600,
                  background:lbMetric===k?'var(--amber)':'var(--surf3)',
                  color:lbMetric===k?'var(--navy)':'var(--text3)',border:'none'},
                  onClick:()=>setLbMetric(k)},l)
              )
            ),
            lbData.data.length===0?div({style:{textAlign:'center',color:'var(--text3)',fontSize:'10px',padding:'16px 0'}},'No data for this period'):
            (()=>{
              const {data,avg,fmt,label,higherBetter}=lbData;
              const top3=data.slice(0,3),bot3=data.slice(-3).reverse();
              const maxV=Math.max(...data.map(s=>s.value));
              // Daybreak 3rd pass (2026-12-09): checked against the mockup's thin border-top row
              // separator and left as its own bordered/tinted card per row -- same reasoning as
              // the Action Checklist above: the green/red background wash is what visually groups
              // "top 3" vs "bottom 3" at a glance, on top of the medal/arrow glyph already doing
              // that job. Removing the per-row card in favor of a plain top-border would strip
              // that grouping cue, not just restyle it.
              const StoreRow=({s,rank,isTop})=>{
                const medal=['🥇','🥈','🥉'];
                const vsAvg=avg&&avg>0?((s.value-avg)/avg*100):null;
                const barPct=maxV>0?Math.min(100,s.value/maxV*100):0;
                const clr=isTop?(rank===0?'var(--warn)':rank===1?'var(--text2)':'rgba(180,120,60,.9)'):'var(--crit)';
                // 5th pass: radius 5->8 (the shared --r token's own value) and the thin progress
                // bar 3px/2px-radius -> 4px/3px-radius, both read down from VisitReadinessTile's
                // own mockup-spec bar upsize (6->8px tall / 3->5px radius) to this much smaller
                // per-row context. The tint itself (green/red wash) is UNCHANGED -- it's the real
                // top-3/bottom-3 grouping signal, per the 3rd pass's own reasoning above.
                return div({className:'flip-row',style:{marginBottom:5,padding:'4px 6px',borderRadius:8,
                  background:isTop?'rgba(16,185,129,.06)':'rgba(244,63,94,.06)',
                  border:'.5px solid '+(isTop?'rgba(16,185,129,.15)':'rgba(244,63,94,.15)')}},
                  div({style:{display:'flex',alignItems:'center',gap:5,marginBottom:3}},
                    // Item 6, UI/UX review 2026-12-15: this used to be `rank<3?medal[rank]:...` —
                    // true for EVERY row in both 3-row lists (top3 and bot3 both pass rank 0-2),
                    // so the worst-performing stores got gold/silver/bronze medals too. Medals are
                    // reserved for the actual top performers; the bottom list gets a plain down
                    // arrow regardless of its own internal rank.
                    span({style:{fontSize:isTop?'13px':'11px',flexShrink:0}},isTop?medal[rank]:'↓'),
                    span({style:{fontSize:'9px',color:'var(--text)',fontWeight:600,flex:1,
                      overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',maxWidth:120}},
                      s.name),
                    span({style:{marginLeft:'auto',fontSize:'7px',
                      background:s.org==='FL'?'rgba(52,211,153,.15)':'rgba(96,165,250,.15)',
                      color:s.org==='FL'?'#34d399':'#60a5fa',
                      padding:'1px 4px',borderRadius:2,fontWeight:700,flexShrink:0}},s.org),
                    span({style:{fontSize:'10px',fontFamily:'monospace',fontWeight:700,
                      color:isTop?'#10b981':'var(--crit)',marginLeft:4,flexShrink:0}},fmt(s.value))
                  ),
                  div({style:{display:'flex',gap:4,alignItems:'center'}},
                    div({style:{flex:1,background:'var(--surf3)',borderRadius:3,height:4}},
                      div({style:{width:barPct.toFixed(0)+'%',height:'100%',
                        background:isTop?'rgba(16,185,129,.6)':'rgba(244,63,94,.5)',borderRadius:3}})
                    ),
                    vsAvg!=null&&span({style:{fontSize:'7px',fontFamily:'monospace',flexShrink:0,
                      color:((higherBetter&&vsAvg>=0)||(!higherBetter&&vsAvg<=0))?'rgba(16,185,129,.7)':'rgba(244,63,94,.7)'}},
                      (vsAvg>=0?'+':'')+vsAvg.toFixed(2)+'% vs avg')
                  )
                );
              };
              return div(null,
                div({style:{fontSize:'8px',color:'#10b981',fontWeight:700,letterSpacing:'.5px',
                  textTransform:'uppercase',marginBottom:4}},'▲ Top 3 — '+label),
                // Keyed by metric too (not just loc) so switching the metric tab -- the
                // leaderboard's own "redraw" moment -- remounts every row and replays flip-row.
                ...top3.map((s,i)=>h(StoreRow,{key:'t'+s.loc+':'+lbMetric,s,rank:i,isTop:true})),
                avg!=null&&div({style:{textAlign:'center',fontSize:'8px',color:'var(--text3)',
                  padding:'4px 0',borderTop:'.5px dashed var(--bdr)',
                  borderBottom:'.5px dashed var(--bdr)',margin:'4px 0'}},
                  'District Avg: '+fmt(avg)+' ('+data.length+' stores)'),
                div({style:{fontSize:'8px',color:'var(--crit)',fontWeight:700,letterSpacing:'.5px',
                  textTransform:'uppercase',margin:'4px 0'}},'▼ Bottom 3 — '+label),
                ...bot3.map((s,i)=>h(StoreRow,{key:'b'+s.loc+':'+lbMetric,s,rank:i,isTop:false}))
              );
            })()
          )
        ))),
        ]).map(n=>n&&showSecCfg?dragWrapTile(gateAagTile(n)):gateAagTile(n)), // re-sequence by secs' order, then (edit mode only) add drag handles
      ), // end grid

      // ── DISTRICT PROJECTIONS MINI TABLE ────────────────────────
      // 2026-12-10 fix (owner report): this whole block sat outside the tile grid entirely
      // (its own top-level sibling after "// end grid" above), so it had never had a Configure
      // KPI Sections entry at all -- not a gating oversight inside an existing section, a
      // genuinely separate render root with no toggle mechanism until now.
      !noData&&homeReady&&weekProjections&&secs.find(s=>s.id==='week-district-projection'&&s.on)&&(()=>{
        // weekProjections useMemo computed the projections above — no forecastDay calls here
        const {storeProjs,weekDays,wsKey}=weekProjections;
        const lp=lockedProjections||{};
        const DOWabbr=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
        const distTotal=storeProjs.reduce((a,s)=>a+s.wkTotal,0);
        const distLY=storeProjs.reduce((a,s)=>a+s.lyTotal,0);
        const distVsLY=distLY>0?((distTotal-distLY)/distLY*100).toFixed(2):null;
        return div({style:{marginTop:16,borderTop:'.5px solid var(--bdr)',paddingTop:12}},
          // Header row
          div({style:{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:8}},
            div(null,
              div({style:{fontSize:'12px',fontWeight:700,color:'var(--text)'}},'📊 This Week — District Projection'),
              div({style:{fontSize:'9px',color:'var(--text3)',marginTop:2}},
                'Week of '+weekDays[0].toLocaleDateString('en-US',{month:'short',day:'numeric'})+
                ' – '+weekDays[6].toLocaleDateString('en-US',{month:'short',day:'numeric'})+
                '  ·  District Total: '+f$(Math.round(distTotal))+
                (distVsLY!=null?'  ·  vs LY: '+(+distVsLY>=0?'+':'')+distVsLY+'%':''))
            ),
            btn({style:{fontSize:'10px',padding:'4px 12px',borderRadius:5,cursor:'pointer',
              background:'rgba(245,158,11,.15)',color:'var(--amber)',
              fontWeight:600,border:'.5px solid rgba(245,158,11,.3)'},
              onClick:onOpenProjections},'Full Projections →')
          ),
          // Store list
          div({style:{overflowX:'auto'}},
            h('table',{style:{width:'max-content',minWidth:'100%',borderCollapse:'collapse',fontSize:'10px'}},
              h('thead',null,
                h('tr',null,
                  h('th',{style:{textAlign:'left',padding:'4px 6px',color:'var(--text3)',fontWeight:600,fontSize:'9px',
                    borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'}},'Store'),
                  weekDays.map((d,i)=>h('th',{key:i,style:{textAlign:'right',padding:'4px 6px',color:'var(--text3)',
                    fontWeight:600,fontSize:'9px',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'}},
                    DOWabbr[d.getDay()])),
                  h('th',{style:{textAlign:'right',padding:'4px 8px',color:'var(--amber)',fontWeight:700,
                    fontSize:'9px',borderBottom:'.5px solid var(--bdr)',borderLeft:'.5px solid var(--bdr)',
                    whiteSpace:'nowrap'}},'Proj'),
                  h('th',{style:{textAlign:'right',padding:'4px 6px',color:'#34d399',fontWeight:700,
                    fontSize:'9px',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'}},'Actual'),
                  h('th',{style:{textAlign:'right',padding:'4px 6px',color:'var(--text3)',fontWeight:600,
                    fontSize:'9px',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'},
                    title:'vs LY (actual days only): actual sales for completed days vs the same days last year. Partial weeks compare only days where data exists.'},'vs LY'),
                  h('th',{style:{textAlign:'right',padding:'4px 6px',color:'var(--text3)',fontWeight:600,
                    fontSize:'9px',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'},
                    title:'Acc% (completed days only): |actual minus projected| / actual for days where actuals exist. Green <5%, Yellow 5-10%, Red >=10%. Blank for future days.'},'Acc%'),
                  h('th',{style:{textAlign:'center',padding:'4px 6px',color:'var(--text3)',fontWeight:600,
                    fontSize:'9px',borderBottom:'.5px solid var(--bdr)',whiteSpace:'nowrap'}},'Lock',h(InfoIcon,{articleKey:'locked_projections'}))
                )
              ),
              h('tbody',null,
                storeProjs.map((sp,si)=>{
                  const isLocked=!!(lp[sp.loc+'_'+wsKey]);
                  const rowDays=sp.rowDays;
                  const actualTotal=sp.actualTotal;
                  const hasActuals=actualTotal>0;
                  const lyForActualDays=rowDays.reduce((a,r)=>a+(r.act>0?r.ly:0),0);
                  const vsLYAct=lyForActualDays>0&&hasActuals?((actualTotal-lyForActualDays)/lyForActualDays*100).toFixed(2):null;
                  const projForActualDays=rowDays.reduce((a,r)=>a+(r.act>0?r.fc:0),0);
                  const accPct=hasActuals&&projForActualDays>0?(Math.abs(actualTotal-projForActualDays)/actualTotal*100).toFixed(2):null;
                  const accClr=accPct==null?'var(--text3)':parseFloat(accPct)<5?'#10b981':parseFloat(accPct)<10?'var(--warn)':'var(--crit)';
                  const vsLYNum=sp.vsLY!=null?parseFloat(sp.vsLY):null;
                  const vsClr=vsLYNum==null?'var(--text3)':vsLYNum>=0?'#10b981':'var(--crit)';
                  const vsLYActNum=vsLYAct!=null?parseFloat(vsLYAct):null;
                  const vsActClr=vsLYActNum==null?'var(--text3)':vsLYActNum>=0?'#10b981':'var(--crit)';
                  return h('tr',{key:sp.loc,style:{borderBottom:'.5px solid var(--bdr)',
                    background:si%2===0?'transparent':'var(--surf2)'}},
                    h('td',{style:{padding:'4px 6px',color:'var(--text)',whiteSpace:'nowrap',maxWidth:160,overflow:'hidden',textOverflow:'ellipsis',fontSize:'10px'}},
                      span({style:{marginRight:4,fontSize:'7px',color:sp.org==='MCDOK'?'#60a5fa':'#34d399'}},sp.org==='MCDOK'?'OK':'FL'),
                      sp.name),
                    rowDays.map((d,i)=>h('td',{key:i,style:{textAlign:'right',padding:'4px 6px',
                      fontFamily:'var(--mono)',fontSize:'9px',
                      color:d.act>0?'#34d399':'var(--text3)'}},
                      d.act>0?f$(Math.round(d.act)):d.fc>0?f$(Math.round(d.fc)):'—')),
                    h('td',{style:{textAlign:'right',padding:'4px 8px',fontFamily:'var(--mono)',
                      fontWeight:700,fontSize:'10px',color:'var(--amber)',
                      borderLeft:'.5px solid var(--bdr)'}},
                      sp.wkTotal>0?f$(Math.round(sp.wkTotal)):'—'),
                    h('td',{style:{textAlign:'right',padding:'4px 6px',fontFamily:'var(--mono)',
                      fontSize:'9px',color:'#34d399'}},
                      hasActuals?f$(Math.round(actualTotal)):'—'),
                    h('td',{style:{textAlign:'right',padding:'4px 6px',fontFamily:'var(--mono)',
                      fontSize:'9px',color:vsActClr}},
                      vsLYAct!=null?(vsLYActNum>=0?'+':'')+vsLYAct+'%':'—'),
                    h('td',{style:{textAlign:'right',padding:'4px 6px',fontFamily:'var(--mono)',
                      fontSize:'9px',color:accClr}},
                      accPct!=null?accPct+'%':'—'),
                    h('td',{style:{textAlign:'center',padding:'4px 6px',fontSize:'10px'}},
                      isLocked?'🔒':'⬜')
                  );
                }),
                // District total row
                h('tr',{style:{borderTop:'.5px solid var(--amber)',background:'rgba(245,158,11,.05)'}},
                  h('td',{style:{padding:'5px 6px',fontWeight:700,fontSize:'10px',color:'var(--amber)'}},'District Total'),
                  weekDays.map((_,i)=>h('td',{key:i,style:{}})),
                  h('td',{style:{textAlign:'right',padding:'5px 8px',fontFamily:'var(--mono)',
                    fontWeight:800,fontSize:'11px',color:'var(--amber)',borderLeft:'.5px solid var(--bdr)'}},
                    f$(Math.round(distTotal))),
                  h('td',{style:{textAlign:'right',padding:'5px 6px',fontFamily:'var(--mono)',
                    fontSize:'10px',color:'#34d399'}},
                    (()=>{const da=storeProjs.reduce((a,s)=>a+(s.actualTotal||0),0);return da>0?f$(Math.round(da)):'—';})()),
                  h('td',{style:{textAlign:'right',padding:'5px 6px',fontFamily:'var(--mono)',
                    fontSize:'10px',color:distVsLY!=null?(+distVsLY>=0?'#10b981':'var(--crit)'):'var(--text3)'}},
                    distVsLY!=null?((+distVsLY>=0?'+':'')+distVsLY+'%'):'—'),
                  h('td',{style:{textAlign:'right',padding:'5px 6px',fontFamily:'var(--mono)',
                    fontSize:'10px',color:'var(--text3)'}},'—'),
                  h('td',null)
                )
              )
            )
          )
        );
      })()

    ), // end main scroll

    // Quick Links footer — outside the scroll region so it's always reachable without
    // scrolling through whatever sections are configured above.
    div({style:{flexShrink:0,display:'flex',alignItems:'center',gap:14,padding:'6px 24px',
      borderTop:'.5px solid var(--bdr)',background:'var(--surf)',overflowX:'auto'}},
      span({style:{fontSize:9,color:'var(--text3)',textTransform:'uppercase',letterSpacing:.4,flexShrink:0}},'Quick Links'),
      QUICK_LINKS.map((l,i)=>{
        const prevGroup = i>0 ? QUICK_LINKS[i-1].group : undefined;
        const divider = l.group && l.group!==prevGroup
          ? h('span',{key:l.label+'-div',style:{color:'var(--bdr)',flexShrink:0}},'│') : null;
        return [divider, h('a',{key:l.label,href:quickLinkHref(l,stores),target:'_blank',rel:'noopener noreferrer',
          title:l.title,style:{fontSize:10,color:'var(--amber)',textDecoration:'none',whiteSpace:'nowrap',flexShrink:0}},
          l.label)];
      })
    ),

    // Click-to-expand daily series modal (§1/§2 Q10) — mounted once at the AtAGlance root so any
    // tile can open it via setDrill(), rather than each section hand-rolling its own.
    drill&&h(MetricDrillModal,{drill,onClose:()=>setDrill(null)})
  ); // end AtAGlance
}


export { AtAGlance, computeWeeklyTrend, QUICK_LINKS, quickLinkHref, reorderGridChildren, GRID_ORDER_IDS };
