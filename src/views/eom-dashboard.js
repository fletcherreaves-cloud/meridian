// @ts-nocheck
// ── EOM Dashboard ─────────────────────────────────────────────────────────────
// All-stores End-Of-Month view (Notes 29): each location's inventory count
// progress + finalization status, its FOB $/% snapshot, a diagnosis status, and
// communication-verification. Count progress is engine-derived from the auto-pulled
// qsr_onhand stream (last_counted/last_submitted inside the last-3-days window);
// FOB comes from the qsr_fob stream (dollar-weighted, MTD). Diagnosis + comms state
// persist to eom_count_status so the owner can track who was told what.
import { confirmAction } from '../components/ConfirmDialog.js';
import { realLocs } from '../engine/accessible-locs.js';
import * as React from 'react';
import { STORE_NAMES, getStoreOrg, supervisorGroups, groupsAt, operatorGroups, DEFAULT_TARGETS, INV_ORG_COORDS, isStoreActive, activeStoreLocs } from '../constants.js';
import { RoutePanelShell, ModalShell } from '../components/ModalShell.js';
import { ClosedStoreNote } from '../components/ClosedStoreNote.js';
import { InfoIcon } from '../engine/forecast.js';
import { PanelChrome } from '../components/PanelChrome.js';
import { EOMDataRefreshButton } from '../components/EOMDataRefreshButton.js';
import { EOMReportChecklist } from './eom-report-checklist.js';
import { monthInfo } from '../engine/report-checklist.js';
import { LocationSelector, ActionMenus, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';
import {
  loadQsrOnHand, loadQsrFob, loadEomCountStatus, saveEomCountStatus, loadEomPeriods,
  loadQsrVarianceStat, loadQsrVarianceHistory, loadQsrVarianceHistoryAll, loadQsrWaste, loadQsrWastePeriods, loadQsrWasteEntries, loadVarianceFiles, loadQsrTransfers, loadQsrRawItemDetail, loadQsrRawItemInfo, loadPmixSalesByItems,
  loadEomDiagConfig, saveEomDiagConfig, triggerSync,
  loadEomDigestConfig, saveEomDigestConfig,
  saveEomItemDisposition, loadEomItemDisposition, loadSelfServeTowerLocs,
  saveEomSnapshots, loadEomSnapshots, saveEomSecondaryReview, loadEomSecondaryReview,
  saveEomCountException, deleteEomCountException, loadEomCountExceptions,
  createEomShareLink, loadEomShareLinks, revokeEomShareLink, supabase,
} from '../lib/supabase.js';
import { shareOrCopy } from '../utils/share.js';
import { diffScope } from '../engine/eom-change-monitor.js';
import { ledgerScopeDiff, ledgerBaselineDiff, closeWindowStartFor, itemCloseWindowRecount, recountVerdictText, formatRecountReport, crossStoreRecountConsistency } from '../engine/eom-ledger-baseline.js';
import { storeVarianceProgressions } from '../engine/eom-variance-progression.js';
import { recountImpactByStore, fobConsistencyByStore } from '../engine/fob-recount-analysis.js';
import { buildFobReport } from '../engine/fob-report.js';
import { fountainShortTotal, fountainBaseline } from '../engine/fountain-yield.js';
import { latestVarianceByWrin } from '../engine/eom-variance-raw.js';
import { scanWaste } from '../engine/eom-waste-scan.js';
import { WASTE_PERIOD_CHECK, mergeWasteForScan, diagnosisSources, dropEmployeeIds } from '../engine/manual-inventory-detail.js';
import { WasteEntriesCard } from './waste-entries-card.js';
import { classifyItemPattern, buildItemSeries, scanChronicOffenders, scanCountReliability, scanRubberBand, PATTERN_META } from '../engine/eom-item-pattern.js';
import {
  computeCountProgress, periodKey, daysInPeriod, countWindowStart, lastDayOfPeriod, BELIEVES_DONE_PCT, CLASS_DONE_PCT,
  buildIncompleteCountMessage, diagnoseIncompleteCount, fobSnapshotByStore, normClass, recommendationForItem,
  scoreboardRowFields, mergeManualGapFill,
} from '../engine/eom-inventory.js';
import { currentFobRows } from '../engine/fob-current.js';
import { runDiagnosis, formatDiagnosisReport, applyChecksConfig, checksConfig, fobComponentDeltas } from '../engine/eom-diagnosis.js';
import { buildEomLevels, levelForAltitude, openItems, packHistory, plainText } from '../engine/eom-levels.js';
import { altitudeForRole } from '../engine/curated-home.js';
import { EomLevels, openedPages, pagesText, pagesToCopy } from './eom-levels-view.js';
import { indexHistory, everywhereItems, screenStore, districtShortList, priorPeriods, SCREEN } from '../engine/food-cost-screen.js';
import { ScreenSwitch, DistrictListModal, districtCsvRows, districtPrintHtml } from './food-cost-screen-view.js';
import { buildSupervisorRecaps } from '../engine/supervisor-recap.js';
import { SupervisorRecapModal, recapsPrintHtml } from './supervisor-recap-view.js';
import { metricSeries, metricSumRatio } from '../engine/metric-source.js';
import { streamByKey, severityColor } from '../engine/stream-freshness.js';
import { buildEomDigest, classStatusesFromProgress, DIGEST_CLASS_ORDER, DIGEST_CLASS_LABELS, UNASSIGNED_KEY } from '../engine/eom-digest.js';
import { CountTimingReportModal } from './count-timing-report.js';
import { MissedCountReportModal } from './missed-count-report.js';
import { resolveDigestRecipients, contactDirectoryHealth, subscribeContactDirectory } from '../engine/contact-directory.js';
import { flagUnmatchedTransfers } from '../engine/eom-parsers.js';
import { parseExternalFob, reconcileFob } from '../engine/fob-crosscheck.js';
import { buildDistrictSummary, COMP_META, CLASS_META } from '../engine/eom-district-summary.js';
import { mdToHtml } from '../utils/markdown.js';
import { buildItemJourney, buildStoreJourneys, storeSwingLedger, reconstructMissingProducts, computeCountTiming, fmtDurationHMS, LANE_META } from '../engine/eom-item-journey.js';
import { weeklyExceptions, WEEKDAY_NAMES, itemVarianceWindows } from '../engine/weekly-cadence.js';
import { detectSessions, cycleCompliance, isActive as isActiveOnHand, COVER_FRAC, diffNewWrins, WEEKLY_DUE_DAYS } from '../engine/count-cycle.js';
import { dowOf, weekStartOf, dKey, businessDate, utcHourToCtLabel } from '../utils/date.js';
import { printHtml } from '../utils/print-html.js';
import { ReportExportMenu } from '../components/ReportExportMenu.js';
import { fobDailyTrace, annotateTouchpoints, biggestJumpDay, lastCountAnchor } from '../engine/variance-trace.js';
// Dispatch #189 — Count Cycle folded in as a tab (harvested from the retired standalone
// count-cycle.js route/panel; see count-cycle-panel.js's own header for the full story).
import { CountCycleSection } from './count-cycle-panel.js';
// Dispatch #202 — EOM Supervisor Summary folded in as a "Supervisor Rollup" tab (harvested from
// the retired standalone eom-summary route/panel; see eom-supervisor.js's own header for the
// full story, including the print-CSS class-hook and permission-scoping notes).
import { EOMSupervisorPanel, openPrintWindow } from './eom-supervisor.js';
// Dispatch #227 — three new read-facing report tabs (owner requests, 2026-08-30): a district-wide
// missing/uncounted-items report, a simplified "send to teams" EOM Count snapshot, and a
// recount-impact report. Same "harvest into a sibling file, render as a tab" shape as
// EOMSupervisorPanel/CountCycleSection above — no new engine math, these only present data this
// hub already computes (see each file's own header for exactly which fields it reuses).
import { EOMMissingItemsReportPanel } from './eom-missing-items-report.js';
import { EOMTeamSnapshotPanel } from './eom-team-snapshot.js';
import { EOMRecountImpactPanel } from './eom-recount-report.js';
// Report 4 (owner request, 2026-08-31) — the month's count-swing ledger: every material
// count-event correction across the whole period (not just the EOM close window), classified
// locked (the item's last count, before the window — nothing left to recover) vs recovered (a
// later count this period superseded it), with manager attribution and case-formatted quantities.
// storeSwingLedger() (eom-item-journey.js) is a pure flatten of buildStoreJourneys() — no new pull.
import { EOMSwingLedgerReportPanel } from './eom-swing-ledger-report.js';
import { fmtMoney } from '../utils/fmt.js';

const { useState, useEffect, useMemo, useCallback } = React;
const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

// On-Hand / Variance pull freshness badge (task #137) — same stale-dot visual language as
// analytics.js's Data Manager staleDot / fob-eom.js's freshBadge, off stream-freshness.js's own
// STREAMS/severityColor so this panel can never disagree with the Data Manager's own verdict
// for the same stream. `null` (nothing rendered) until that stream's lightweight freshness
// probe has resolved into ds.
export function freshBadge(ds, key, label) {
  const s = streamByKey(ds, key);
  if (!s) return null;
  const ageLbl = s.staleDays === Infinity ? 'no usable date' : s.staleDays === 0 ? 'today' : s.staleDays + 'd ago';
  return span({
    title: `${s.label} last updated ${ageLbl}`,
    style: { display: 'inline-flex', alignItems: 'center', gap: 4 },
  },
    span({ style: { display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: severityColor(s.severity), flexShrink: 0 } }),
    label + ': ' + ageLbl);
}

// Last `n` period keys up to and including `period` (oldest→newest) — the look-back window
// for Action-Items provenance (per-item month-over-month variance history). Exported so other
// reports needing "the period before this one" (e.g. spot-check-ruler-report.js's newWrinsByLoc
// diff) reuse this month-math instead of re-deriving it a second time.
export function lastPeriods(period, n = 6) {
  const m = /^(\d{4})-(\d{2})$/.exec(period || '');
  if (!m) return period ? [period] : [];
  let y = +m[1], mo = +m[2] - 1; // 0-based month of the current period
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(y, mo - i, 1);
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  return out.reverse();
}

// Small toolbar button (Save CSV / Print) shared by the scan modals.
const MODAL_TOOLBTN = { fontFamily: 'ui-monospace,Menlo,monospace', fontSize: '11px', fontWeight: 600, color: 'var(--text2)', background: 'var(--surf3)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '4px 9px', cursor: 'pointer' };

// dispatch #217 — utcHourToCtLabel() (the "⚙️ Scheduled send" hour-picker label, e.g.
// utcHourToCtLabel(23) -> "6:00 PM CT") now lives in src/utils/date.js — moved there so the
// Email Digests panel can reuse the same label logic instead of a second copy. Imported above.

// ── Save / print helpers (dependency-free) ────────────────────────────────────
const _csvCell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const toCsv = (headers, rows) => [headers.map(_csvCell).join(','), ...rows.map(r => r.map(_csvCell).join(','))].join('\n');
function downloadText(filename, text, mime = 'text/csv;charset=utf-8') {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (e) { console.warn('[eom] download failed', e); }
}
const unpad = loc => String(loc || '').replace(/^0+/, '') || String(loc || '');
const nm = loc => STORE_NAMES[unpad(loc)] || unpad(loc);
// Look a loc up in a {loc→...} map tolerant of the unpadded/padded-NSN ambiguity between qsr_*
// tables (openMonitor's own local `pick` before dispatch #227 hoisted it here; Report 3's
// recount-impact rollup needs the identical lookup against the same rawByLoc/varByLoc maps).
const pickByLoc = (map, loc) => map[unpad(loc)] ?? map[String(loc)] ?? map[String(loc).padStart(7, '0')] ?? null;
// fobTgtOf() (the old raw DEFAULT_TARGETS[loc].tFOBTarget helper) was deleted 2026-08-31 -- it
// went dead once its last call site was moved onto the monthly_targets-aware `mergedTgts` map
// (see the "2026-08-31 fix" comments on the Scoreboard FOB column below). Do not re-add it.
const pct = v => (v == null || isNaN(v)) ? '—' : (v * 100).toFixed(2) + '%';
const pct2 = v => (v == null || isNaN(v)) ? '—' : (v * 100).toFixed(2) + '%'; // FOB % — 2 decimals

// Trigger a client-side file download (matches the app's export pattern).
function downloadFile(content, filename, mime = 'text/csv') {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 300);
  } catch (e) { console.error('download failed', e); }
}
const csvCell = v => v == null ? '""' : (typeof v === 'number' ? v : '"' + String(v).replace(/"/g, '""') + '"');

// Open the diagnosis report in a print window (→ PDF via the browser print dialog).
// `pages` = pagesText(): each depth starts on its own sheet. The short ones already open with the store and month, so only the full report gets the banner.
function printDiagnosis(name, period, pages) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Render the SAME markdown the on-screen modal shows (mdToHtml) instead of dumping raw
  // markdown into a <pre> — so Print/PDF matches the formatted report incl. tables + chips
  // (Notes 36). Light-theme print CSS mirrors the modal's structure with print-safe colors.
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>EOM Diagnosis — ${esc(name)} ${esc(period)}</title>
    <style>body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1a1a1a;margin:28px;line-height:1.5;font-size:12.5px}
    h1{font-size:18px;margin:0 0 2px;color:#111} .sub{color:#666;font-size:12px;margin-bottom:16px}
    .rpt h1{font-size:15px;border-bottom:2px solid #111;padding-bottom:3px;margin:18px 0 8px}
    .rpt h2{font-size:12.5px;text-transform:uppercase;letter-spacing:.4px;color:#333;margin:16px 0 6px;border-bottom:1px solid #ccc;padding-bottom:2px}
    .rpt h3{font-size:12px;margin:10px 0 4px}
    .rpt table{border-collapse:collapse;width:100%;margin:6px 0;font-size:11px}
    .rpt th{background:#f0f0f0;border:1px solid #ccc;padding:4px 7px;text-align:left}
    .rpt td{border:1px solid #ddd;padding:4px 7px}
    .rpt ul,.rpt ol{margin:5px 0;padding-left:20px} .rpt li{margin:2px 0}
    .rpt code{background:#f2f2f2;border-radius:3px;padding:0 4px;font-size:11px}
    .chip{display:inline-block;font-size:10px;font-weight:700;padding:1px 7px;border-radius:9px;margin:0 2px;border:1px solid}
    .chip-warn{background:#fff7e6;border-color:#f0b400;color:#8a6400}
    .chip-bad{background:#fdecec;border-color:#e05555;color:#a12020}
    .chip-good{background:#eafaf0;border-color:#4caf78;color:#1f7a44}
    .chip-info{background:#eef4fb;border-color:#5b9bd5;color:#2f5f8f}
    @media print{@page{margin:0.6in}}</style></head><body>
    ${pages.map((g, n) => `<section${n ? ' style="break-before:page"' : ''}>${g.id !== 'everything' ? '' : `<h1>EOM Food-Cost Diagnosis — ${esc(name)}</h1>
    <div class="sub">Period ${esc(period)} · generated ${new Date().toLocaleString()}</div>`}
    <div class="rpt">${mdToHtml(g.md)}</div></section>`).join('')}</body></html>`;
  printHtml(html);
}
const money = v => fmtMoney(v, { cents: 'never' });

// Recent period options (current month + prior 3), as 'YYYY-MM'.
// Two modes (Notes 29 owner idea): 'eom' = count-completion tracking (only
// meaningful in the last-3-day window); 'progress' = year-round view emphasizing
// last-count freshness + FOB/diagnosis results. Default: EOM only when we're
// actually in the current month's count window, else Progress.
function defaultModeFor(period) {
  const now = new Date();
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  if (period !== cur) return 'progress';
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  // In the count window default to the Scoreboard checklist (the owner's EOM triage view);
  // the detailed EOM Count table is one click away.
  return now.getDate() >= lastDay - 2 ? 'scoreboard' : 'progress';
}
const daysAgo = (dt) => {
  if (!dt) return null;
  const t = typeof dt === 'number' ? dt : Date.parse(dt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86400000));
};

// The date to attribute a store's count to: the APPROVED early-count date (exception) wins, else the
// bulk-count day (mode, prog.fullCountDate), else the latest activity. Keeps the dashboard honest about
// WHEN a store actually counted — not a stray last-touch or the close date (owner: PDL counted 07/28).
const preferredCountDate = (r) => {
  const iso = (r && r.exception && r.exception.acceptedDate) || (r && r.prog && r.prog.fullCountDate) || null;
  if (iso) return new Date(iso + 'T00:00:00');
  return (r && r.prog && r.prog.lastActivityAt) ? new Date(r.prog.lastActivityAt) : null;
};

function recentPeriods(n = 4) {
  const out = [];
  const now = new Date();
  for (let i = 0; i < n; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(periodKey(d));
  }
  return out;
}
// The EOM count/close runs into the first days of the NEXT month, so early in a month you are still
// closing the PRIOR month's EOM — default the dashboard there (else Progression/EOM read the brand-new
// month, which has no count data yet and shows blank). Mid-month, the current month is the active period.
// Exported for src/__tests__/dispatch-225-location-month-picker.test.js -- that test's fake
// loadQsrOnHand() needs to know which period the REAL component will actually request "today"
// (a hardcoded '2026-08' string broke the moment the calendar crossed into September, since
// this function's own day<=6 cutover then resolves to the current month instead) rather than
// re-deriving this same day-cutover logic a second time, which would just drift the same way.
export function defaultPeriod() {
  const now = new Date();
  const d = now.getDate() <= 6
    ? new Date(now.getFullYear(), now.getMonth() - 1, 1)
    : new Date(now.getFullYear(), now.getMonth(), 1);
  return periodKey(d);
}

export const SHOW_CASH_CONTROLS = false;   // Cash Controls section on the Food-Cost Diagnosis; see diagOptsFor
const DIAG_OPTS = ['pending', 'in_review', 'diagnosed', 'cleared'];
const COMMS_OPTS = ['none', 'drafted', 'sent', 'verified'];
const DIAG_LABEL = { pending: 'Pending', in_review: 'In review', diagnosed: 'Diagnosed', cleared: 'Cleared' };
const COMMS_LABEL = { none: 'Not sent', drafted: 'Drafted', sent: 'Sent', verified: 'Verified' };
const statusColor = (v) => ({
  pending: '#64748b', in_review: '#f5bc00', diagnosed: '#38bdf8', cleared: '#4ade80',
  none: '#64748b', drafted: '#f5bc00', sent: '#38bdf8', verified: '#4ade80',
}[v] || '#64748b');

// FOB $/% per store for the period — the LATEST daily snapshot, NOT a sum (see fobSnapshotByStore).
const fobByStore = fobSnapshotByStore;

// Count Cycle mode's "By class" needs a DIFFERENT completion basis than Scoreboard/EOM Count —
// those two read r.prog.byClass from computeCountProgress, which is scoped to the EOM close
// window (the period's last 3 days) by design. Mid-month, a store's real WEEKLY Food+Condiment
// count (the thing Count Cycle exists to track) always falls outside that window, so the EOM
// chips read blank/0% even right after a genuine full weekly count — not a data-pull bug, but a
// mismatched basis for this specific tab (found 2026-08-05, owner: "Class Count totals below
// still don't show the count completion"). Build byClass from the cadence engine's own
// classTotals + the most recent WEEKLY (full) session instead — same numbers CadenceMonitor
// above already displays as "Last full count", so the two sections agree.
function weeklyByClassFor(cadence) {
  if (!cadence || !cadence.weeklySessions || !cadence.weeklySessions.length) return {};
  const last = cadence.weeklySessions[cadence.weeklySessions.length - 1];
  const byClass = {};
  for (const cls of Object.keys(cadence.classTotals || {})) {
    const total = cadence.classTotals[cls] || 0;
    if (!total) continue;
    const counted = (last.counts && last.counts[cls]) || 0;
    const pct = counted / total;
    byClass[cls] = { total, counted, pct, done: counted >= total };
  }
  return byClass;
}

// Dispatch #97 — Weekly Count Cadence's completeness/date determination, adapted onto
// detectSessions() over qsr_onhand (src/engine/count-cycle.js), the SAME full-item-universe,
// Condiment-fixed session grouping Count Cycle uses (dispatch #96). The OLD basis here was
// analyzeCountCadence() (weekly-cadence.js) over qsr_raw_item_detail — a table dollar-filtered to
// each store's top ~50 variance items (widened from 20, dispatch #179), with ZERO Condiment rows
// district-wide (condiments are cheap, so never selected — count-cycle.js's own header comment
// already measured this). That silently made the Condiment leg of "full Food + Condiment" never
// fire, and graded the Food leg
// against a tiny arbitrary subset where a real, comprehensive count (qsr_onhand's full active-item
// universe) could read Overdue by missing 1-2 of ~29 tracked items.
//
// Scope addition (owner, 2026-08-24, after this fix was already in progress) — grade weekly
// completion the same way EOM already grades count completion, not at count-cycle.js's own
// COVER_FRAC (that constant is Count Cycle's). Uses detectSessions()'s RAW per-session item
// counts + per-store active-item classTotals.
//
// ✅ UNIFIED (owner-directed 2026-10-11) — this used to grade "covered" itself at a SECOND,
// independent threshold (eom-inventory.js's CLASS_DONE_PCT=0.98), deliberately different from
// Count Cycle's own COVER_FRAC=0.95 (dispatch #97's own scoped decision, preserved in this
// comment's prior wording for history). The owner has now asked for ONE shared near-100% bar
// (with a narrow new-WRIN exception) wherever "did they complete the required weekly count" is
// asked, so this no longer recomputes its own threshold at all — it reads `s.covered` straight
// off detectSessions(), the exact same array Count Cycle's own satisfiesWeekly uses, so the two
// panels can never grade the same store/week differently again. eom-inventory.js's
// CLASS_DONE_PCT itself is UNTOUCHED — it still independently grades Paper/Non-Product's
// monthly EOM-close completion (ClassChips), a different, deliberately-kept-lenient job.
//
// itemVarianceWindows (the click-to-expand FOB variance-trace drill-down, just below in this file)
// is UNCHANGED — it stays on rawByLoc/qsr_raw_item_detail, the right source for "when did this
// item's variance happen," a genuinely different question from "did they complete the count."
export function cadenceFromOnHand(onHandRows, { asOf = new Date(businessDate() + 'T00:00:00'), newWrinsByLoc = {} } = {}) {
  const rows = onHandRows || [];
  let sessionsByLoc = {}, classTotalsByLoc = {};
  try { ({ sessions: sessionsByLoc, classTotals: classTotalsByLoc } = detectSessions(rows, { newWrinsByLoc })); } catch { /* leave empty */ }
  const asOfStr = asOf instanceof Date ? asOf.toISOString().slice(0, 10) : String(asOf).slice(0, 10);
  const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);
  const curPeriod = periodKey(asOf);

  // Dispatch #112 — reuse count-cycle.js's own cycleCompliance() for real, tested mid-month-
  // Paper tracking (paperMissing) and per-class counted/active tallies (perClass), rather than
  // reimplementing either. It calls detectSessions(rows) again internally (same `rows`/
  // `newWrinsByLoc`, so the same session grouping as sessionsByLoc/classTotalsByLoc above) — a
  // small duplicated computation, not a duplicated ALGORITHM.
  let complianceByLoc = {};
  try { for (const c of cycleCompliance(rows, { asOf, newWrinsByLoc })) complianceByLoc[c.loc] = c; } catch { /* leave empty */ }

  const m = {};
  for (const loc of Object.keys(sessionsByLoc)) {
    const totals = classTotalsByLoc[loc] || {};
    // detectSessions returns sessions oldest→newest already, already graded `covered` per
    // class at the SAME unified COVER_FRAC bar Count Cycle's own satisfiesWeekly uses (see
    // this function's header comment) — read it straight off, don't re-derive a second time.
    const graded = sessionsByLoc[loc].map(s => ({
      date: s.date, counts: s.counts,
      weeklyDone: s.covered.includes('Food') && s.covered.includes('Condiment'),
      touchedWeekly: (s.counts.Food || 0) > 0 || (s.counts.Condiment || 0) > 0,
    }));
    const lastWeekly = [...graded].reverse().find(s => s.weeklyDone) || null;
    // The store's REAL count effort this period to grade a still-missing list against — the
    // session with the most combined Food+Condiment items touched, not merely the most recent
    // date with ANY touch. qsr_onhand's last_counted is rolling-latest-state (count-cycle.js's
    // own documented limitation), so a handful of unrelated items re-touched days after a real
    // ~150-item count session (a routine spot recount, a late correction) land on their OWN
    // later date and would otherwise masquerade as "the current attempt" — a 2-item stray touch
    // outranking the real count by recency alone. Size, not recency, picks the real attempt;
    // ties break to the more recent date.
    const attemptSize = s => (s.counts.Food || 0) + (s.counts.Condiment || 0);
    const lastAttempt = graded.filter(s => s.touchedWeekly)
      .sort((a, b) => attemptSize(b) - attemptSize(a) || (b.date > a.date ? 1 : -1))[0] || null;

    // Dispatch #112 item 2 — "Last Count": the literal most-recent date ANY count activity
    // happened, however small, no size/quality filter at all. Measured live (2026-08-25,
    // qsr_onhand period 2026-08, service-role read) against the two other candidate readings
    // already in this codebase: lastAttempt (above, size-picked) and cycleCompliance's lastAny
    // (chronologically last NON-SPOT session) — 19/27 real stores disagreed among the three,
    // e.g. store 6972 (lastAttempt=lastAny=08-20 vs. a real 08-25 touch neither one surfaces).
    // The owner's ask was explicit ("even if incomplete") — this is the reading that actually
    // answers "when did this store last touch inventory at all," so it's the one shown here;
    // lastAttempt/lastAny stay as they were for their own existing purposes.
    const lastCount = graded.length ? graded.map(s => s.date).sort().slice(-1)[0] : null;

    // #97's own status-grading count, UNCHANGED — still weeklyDone-basis, not touched by item 1's
    // day-detection broadening below.
    const weeklyDays = graded.filter(s => s.weeklyDone);
    // Dispatch #112 item 1 — day-of-week detection uses ANY real Food/Condiment attempt
    // (touchedWeekly), not only fully-weeklyDone sessions. Measured live 2026-08-25 against real
    // qsr_onhand (period 2026-08, single-period-scoped, service-role read — 27 stores): the OLD
    // weeklyDone-only basis populated detectedWeekdayName for 2/27 stores (7.4%); this broadened
    // touchedWeekly basis populates 27/27 (100%), and every newly-populated store's touched dates
    // hand-checked to an obviously real, mostly single-dominant-weekday pattern (e.g. store 6972:
    // Thu 07/30, 08/06, 08/13, 08/20 — a clean weekly Thursday cadence the old basis never saw
    // because no single session there ever reached the 98% Food+Condiment bar). Status grading
    // below (weeklyDone/lastWeekly/Overdue) is completely UNTOUCHED — dispatch #97's deliberate bar.
    //
    // 2026-09-01 — deliberately NOT shared with count-cycle.js's own detectWeeklyCountDay()
    // anymore (a same-day v5.302 change had unified them, then was reverted): that function was
    // made STRICT (satisfiesWeekly-basis, "the same way we do for eom") on owner instruction,
    // specifically because the automation it gates (the weekly-count-day pull window, the digest
    // email) needs precision over population — cross-checked against the real ground truth
    // (Organization Structure's "Weekly Inventory Count Day"), the strict basis is right far more
    // often than this broad one. THIS panel's job is different: showing *some* signal for every
    // store beats a blank "Counts on" column, so it keeps its own dense, always-populated basis.
    // Two intentionally different precision/recall tradeoffs for two different jobs, not a stray
    // duplicate — see detectWeeklyCountDay()'s own doc comment for the full history.
    const dayDetectionSessions = graded.filter(s => s.touchedWeekly);
    const dayFreq = {};
    for (const s of dayDetectionSessions) {
      // R3 (ratchet-week-day-arithmetic.test.js) — via the shared dowOf helper (src/utils/date.js),
      // not a bare getDay call; this is DOW-bucketing an already-resolved count date, not week-
      // start/business-day boundary math, same category the ratchet's own dispatch #68 note allows.
      const wd = dowOf(s.date + 'T00:00:00');
      dayFreq[wd] = (dayFreq[wd] || 0) + 1;
    }
    const detectedWeekday = Object.keys(dayFreq).length
      ? Number(Object.keys(dayFreq).sort((a, b) => dayFreq[b] - dayFreq[a])[0]) : null;

    // Scope addition — the still-uncounted list, so a below-threshold store can be told EXACTLY
    // what's left, not just a percentage. Reuses EOM's own diagnoseIncompleteCount()
    // (eom-inventory.js) with the CURRENT attempt's own date as the completion window's start —
    // qsr_onhand's last_counted is rolling-latest-state (count-cycle.js's own documented
    // limitation), so an item with an earlier lastCounted genuinely wasn't touched in this
    // attempt. Gated on `!lastWeekly` (not just `!lastAttempt.weeklyDone`) — if a MORE RECENT,
    // smaller session already cleared the bar (lastWeekly is set), the store is genuinely
    // compliant and an older, larger-but-partial attempt has nothing left worth notifying.
    let missing = null;
    const storeRows = rows.filter(r => unpad(r.loc) === loc);
    if (!lastWeekly && lastAttempt && !lastAttempt.weeklyDone) {
      try {
        const diag = diagnoseIncompleteCount(storeRows, {
          period: curPeriod, asOf, windowStart: new Date(lastAttempt.date + 'T00:00:00'),
        });
        missing = (diag.byClass || []).filter(b => b.cls === 'food' || b.cls === 'condiment');
      } catch { missing = null; }
    }

    // Dispatch #112 item 3/4 — Paper's uncounted count + missed-item list. The GATE (is Paper
    // even due right now) is fully reused from cycleCompliance()'s own paperMissing, exactly as
    // instructed — that mid-month-Paper detection (satisfiesMidPaper/paperExpected/
    // paperThisMonth) is NOT reimplemented here. Unlike Food/Condiment above, Paper's due-ness
    // follows its own floating mid-month cadence, independent of the Food+Condiment weekly bar,
    // so it's gated separately: a Paper uncounted count/list only ever shows when cycleCompliance
    // says Paper is actually due and not yet satisfied this month — never a misleading 0 or a
    // stale count outside that window.
    //
    // The COUNT/item-list itself does NOT reuse perClassCounted()'s active-minus-counted, though
    // the dispatch's own writeup suggested it — measured live (2026-08-25, real qsr_onhand, 7
    // paperMissing=true stores) and found perClassCounted's pure-recency "most recent session
    // touching Paper, whatever its size" pick two real ways wrong for a "how much is left"
    // number: (a) CROSS-PERIOD LEAKAGE — it has no month boundary, so a store that touched Paper
    // last period but not at all this period (e.g. loc 43701: last Paper touch 07-31, nothing in
    // 08) reads as partially counted instead of 0/76 for the current period; (b) MULTI-SESSION
    // UNDERCOUNTING — Paper counting can legitimately span more than one date within a period
    // (e.g. loc 38609: 16 items on 08-13 + 13 more on 08-20), and a single-session pick (by
    // recency OR by size) only ever sees one of those dates, understating real progress by the
    // other session's items entirely. diagnoseIncompleteCount(), windowed at the CURRENT period's
    // start, evaluates each item's OWN last_counted independently, so it naturally unions every
    // session within the period and never reaches back into a prior one — both bugs measured
    // fixed against the same 7 live stores (e.g. 38609's true progress: 29/74, the 16+13 union).
    // Pre-filtered to isActive() (count-cycle.js, now exported for this reuse) because
    // diagnoseIncompleteCount has no active/recipeItem filtering of its own — unfiltered, its
    // byClass counts ran ABOVE the store's own active-Paper universe on several live stores.
    const cc = complianceByLoc[loc] || null;
    const paperMissing = !!(cc && cc.paperMissing);
    let paperMissingRow = null, uncountedPaper = null;
    if (paperMissing) {
      try {
        const paperActiveRows = storeRows.filter(r => r.cls === 'Paper' && isActiveOnHand(r));
        const diag = diagnoseIncompleteCount(paperActiveRows, {
          period: curPeriod, asOf, windowStart: new Date(`${curPeriod}-01T00:00:00`),
        });
        paperMissingRow = (diag.byClass || []).find(b => b.cls === 'paper') || null;
        uncountedPaper = paperMissingRow ? paperMissingRow.count : 0;
      } catch { paperMissingRow = null; uncountedPaper = null; }
    }
    const combinedMissing = [...(missing || []), ...(paperMissingRow ? [paperMissingRow] : [])];

    m[loc] = {
      // CadenceMonitor's table + the variance-trace touchpoints (annotateTouchpoints/
      // lastCountAnchor, src/engine/variance-trace.js) both key on { day, kind }.
      sessions: graded.map(s => ({ day: s.date, kind: s.weeklyDone ? 'weekly' : 'spot' })),
      lastWeekly: lastWeekly ? lastWeekly.date : null,
      daysSinceWeekly: lastWeekly ? daysBetween(lastWeekly.date, asOfStr) : null,
      detectedWeekday,
      detectedWeekdayName: detectedWeekday != null ? WEEKDAY_NAMES[detectedWeekday] : null,
      nWeekly: weeklyDays.length,
      nSpot: graded.filter(s => !s.weeklyDone).length,
      lastAttempt: lastAttempt ? lastAttempt.date : null,
      lastCount,   // item 2 — literal most-recent count activity, any size, any class
      missing: combinedMissing.length ? combinedMissing : null,   // Food/Condiment (+ Paper when due)
      paperMissing, uncountedPaper,
      // weeklyByClassFor's "By class" chip basis (Count Cycle mode) — Food/Condiment only, the
      // same two classes the old engine's own default `classes` param ever populated — from the
      // SAME last-qualifying session used above for lastWeekly/daysSinceWeekly.
      classTotals: { food: totals.Food || 0, condiment: totals.Condiment || 0 },
      weeklySessions: lastWeekly ? [{
        day: lastWeekly.date,
        counts: { food: lastWeekly.counts.Food || 0, condiment: lastWeekly.counts.Condiment || 0 },
      }] : [],
      // New-this-period WRINs (owner-directed 2026-10-11) — excluded from the coverage math
      // above, surfaced here so CadenceMonitor can show "new item -- still needs counting"
      // instead of making it silently invisible. Same cycleCompliance() row count-cycle.js's
      // own Count Cycle panel already reads this field from, so the two panels agree.
      newItems: (complianceByLoc[loc] && complianceByLoc[loc].newItems) || [],
    };
    // Item 3 Food/Condiment uncounted counts — dispatch #98's own cycleClassCoverage() (below in
    // this file) already derives {total,counted} per class off exactly this record shape
    // (lastWeekly/weeklySessions/missing/classTotals); reuse it instead of re-deriving a third
    // time. uncounted = total - counted, floored at 0 (a vacuous 0-total class reads 0, not N/A —
    // Food/Condiment are always "due", unlike Paper's own mid-month gate above).
    // IMPORTANT: pass the food/condiment-only `missing` here, NOT m[loc].missing (which may now
    // carry a Paper-only row when Food/Condiment were never attempted at all this period —
    // cycleClassCoverage's `else if (c.missing)` branch reads "class absent from this array" as
    // "that class was fully covered", which is only true when the array came from a real
    // Food/Condiment diagnosis).
    const cov = cycleClassCoverage({ ...m[loc], missing });
    m[loc].uncountedFood = Math.max(0, (cov.food.total || 0) - (cov.food.counted || 0));
    m[loc].uncountedCondiment = Math.max(0, (cov.condiment.total || 0) - (cov.condiment.counted || 0));
  }
  return m;
}

// Overdue/On-track/Never bucket for a cadenceByLoc[loc] record — the SAME thresholds
// CadenceMonitor's own per-store status column already uses (8d = Overdue, 14d = critical,
// no lastWeekly ever this period = Never). Extracted so the top summary tiles (dispatch #98)
// and CadenceMonitor's subtitle line grade every store identically instead of drifting.
const cadenceStatusOf = c => c.daysSinceWeekly == null ? 3 : (c.daysSinceWeekly >= 14 ? 2 : c.daysSinceWeekly >= 8 ? 1 : 0);

// Dispatch #98 — Food/Condiment coverage for ONE store's CURRENT weekly attempt, on the same
// basis cadenceFromOnHand() already computed (no new fetch, no re-derivation from raw rows).
// A compliant store (lastWeekly set) reports its real weeklySessions counts; a short attempt
// (missing set) derives counted = total - stillMissing from diagnoseIncompleteCount's own
// byClass rows (which don't carry `total`, so classTotals — already on the record — supplies
// it); a store with no attempt this period at all reports 0 counted against its full universe.
function cycleClassCoverage(c) {
  if (!c) return null;
  const totals = c.classTotals || {};
  const out = {};
  for (const cls of ['food', 'condiment']) {
    const total = totals[cls] || 0;
    let counted = 0;
    if (c.lastWeekly && c.weeklySessions && c.weeklySessions.length) {
      counted = (c.weeklySessions[0].counts && c.weeklySessions[0].counts[cls]) || 0;
    } else if (c.missing) {
      const row = c.missing.find(b => b.cls === cls);
      counted = total - (row ? row.count : 0);
    }
    out[cls] = { total, counted };
  }
  return out;
}

// Count Cycle's own summary basis (dispatch #98) — the tab's top tiles + By-Class row were
// rendering EOM's summary/classSummary/inWindow unconditionally, so switching to Count Cycle
// showed EOM's frozen (often-zero) numbers instead of anything about weekly-count completion.
// This mirrors the shape EOM's own summary/classSummary use one section down (same {n,label,
// pct,doneStores,n} class shape) so the render JSX can pick a source array by `mode` without a
// second render path — but the SOURCE is cadenceByLoc (qsr_onhand-basis, dispatch #97), not
// r.prog (EOM-window-basis), and "done"/"on track" use cadence's own 8d/98% bars, not EOM's
// believesDone/90%. Item-weighted like EOM's own avg (owner 2026-08-06 rule: total items
// counted ÷ total items, not a mean of per-store percentages).
export function cycleSummaryFor(rows, cadenceByLoc) {
  const data = (rows || []).map(r => cadenceByLoc[String(r.loc)]).filter(Boolean);
  const n = data.length;
  const nOnTrack = data.filter(c => cadenceStatusOf(c) === 0).length;
  const nOverdue = data.filter(c => cadenceStatusOf(c) >= 1 && c.daysSinceWeekly != null).length;
  const nNever = data.filter(c => c.daysSinceWeekly == null).length;
  const classAgg = { food: { total: 0, counted: 0, n: 0, doneStores: 0 }, condiment: { total: 0, counted: 0, n: 0, doneStores: 0 } };
  let cnt = 0, tot = 0;
  for (const c of data) {
    const cov = cycleClassCoverage(c);
    if (!cov) continue;
    for (const cls of ['food', 'condiment']) {
      const cc = cov[cls];
      if (!cc.total) continue;
      classAgg[cls].total += cc.total; classAgg[cls].counted += cc.counted; classAgg[cls].n++;
      // Unified (2026-10-11) onto the SAME near-100% bar cadenceFromOnHand's own weeklyDone
      // uses (COVER_FRAC, count-cycle.js) — this used to re-derive at CLASS_DONE_PCT (0.98),
      // a second, different threshold for the identical Food/Condiment weekly question.
      if (cc.counted >= cc.total * COVER_FRAC) classAgg[cls].doneStores++;
      cnt += cc.counted; tot += cc.total;
    }
  }
  const avg = tot > 0 ? cnt / tot : null;
  const classSummary = [['food', 'Food · weekly'], ['condiment', 'Condiment · weekly']].map(([k, label]) => {
    const a = classAgg[k];
    return { k, label, fob: true, pct: a.total ? a.counted / a.total : null, doneStores: a.doneStores, n: a.n };
  });
  return { n, nOnTrack, nOverdue, nNever, avg, classSummary };
}

export function ClassChips({ byClass, uncounted, npDueToday }) {
  // Food/Condiment/Paper are due to 100% by EOD; Non-Product ('N') isn't due until tomorrow — UNLESS
  // today is the last day of the month, when it's due too (owner Notes 38). Muted "tmrw" tag only when
  // it's genuinely not-yet-due.
  const order = [['food', 'F'], ['condiment', 'C'], ['paper', 'P'], ['nonproduct', 'N']];
  return div({ style: { display: 'flex', gap: '4px' } },
    order.map(([k, label]) => {
      const b = byClass[k];
      if (!b || !b.total) return null;
      const isLate = k === 'nonproduct' && !npDueToday;  // due tomorrow — not part of today's 100% (except last day)
      const isFC = k === 'food' || k === 'condiment';
      // Food/Condiment need 100% — a SINGLE uncounted profit-driver item must flag, even at 99%+
      // (owner: Holdenville had one food item not counted → should flag). Paper/Non-Product keep the
      // 98% "done" threshold. So FC is only "done" (green) when every item is counted in the window.
      const done = isFC ? (b.total > 0 && b.counted >= b.total) : b.done;
      const color = isLate ? 'var(--text3)' : done ? '#4ade80' : (isFC && !done) ? '#fb923c' : b.pct >= 0.5 ? '#f5bc00' : '#64748b';
      // When a class isn't done, hover reveals EXACTLY which items are still uncounted (top by $).
      // Only what the store still owes, so the number beside the percentage matches it (the rest is "verify & clear", in the diagnosis).
      const items = ((uncounted && uncounted[k]) || []).filter(u => u.owed !== false);
      const nearDone = !isLate && !done && items.length > 0;
      const stTag = u => u.state === 'never' ? 'NEVER counted' : u.state === 'stale' ? `stale (last ${u.lastCounted || '?'})` : `early (${u.lastCounted || '?'})`;
      const title = isLate
        ? `${label} (Non-Product): ${b.counted}/${b.total} counted (${pct(b.pct)}) — NOT due until the last day of the month, so uncounted here today is expected (not part of today's 100%).`
        : nearDone
        ? `${label}: ${b.counted}/${b.total} counted (${pct(b.pct)}) — due by EOD — items not counted in the final window:\n` +
          items.slice(0, 12).map(u => `• ${u.descr || u.wrin}${u.valueAtRisk ? ` ($${Math.round(u.valueAtRisk)})` : ''} — ${stTag(u)}`).join('\n') +
          (items.length > 12 ? `\n…+${items.length - 12} more` : '') +
          `\n(NEVER = true blank · early = counted earlier this period · stale = prior period / likely obsolete / discontinued / inactive)`
        : `${label}: ${b.counted}/${b.total} counted (${pct(b.pct)})${k === 'paper' ? ' — due by EOD (completeness, not cost-control)' : ''}`;
      return span({
        key: k, title,
        style: { fontSize: '10px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', border: `1px solid ${color}`, color, opacity: isLate ? 0.75 : 1, cursor: (nearDone || isLate) ? 'help' : 'default' },
      }, `${label} ${pct(b.pct)}${isLate ? ' EOM' : nearDone ? ` ·${items.length}` : ''}`);
    }));
}

// FOB component strip (owner req) — FOB %/$ + each component's $, % of sales, and ± vs its own
// target. Shared by the diagnosis panel AND the store-message draft so they read identically.
// `monthlyOverride` -- this month's uploaded monthly_targets row for `loc` (already tXxx-shaped
// by loadMonthlyTargets(), spread on TOP of DEFAULT_TARGETS below) so a mid-month target upload
// (Monthly Targets workbook) actually changes what this chip shows. Previously read
// DEFAULT_TARGETS[loc] alone -- the hardcoded constants.js snapshot never updates after a fresh
// monthly upload, so this silently showed a stale target for any store/field the owner had since
// overridden (found 2026-08-30: Tishomingo's real August FOB target is 3.95%, this was showing
// the stale 4.00% seed -- confirmed live against monthly_targets, not assumed). Never override
// with a present-but-null field -- loadMonthlyTargets() already strips those via _stripNullTargets.
function FobStrip({ fob, loc, monthlyOverride }) {
  const f = fob || {};
  // Owner req 2026-11-30 — this used to `return null` here, so a store with real variance/waste/
  // transfer data (hasDiagData true, enabling the "🔬 Diagnose" button) but no FOB actuals yet
  // (components.sales null -- buildDiagResult's own `fob: c.sales ? {...} : null`) opened the
  // Diagnose modal with the whole FOB strip simply absent. Nothing on screen distinguished that
  // from "FOB is fine" -- a reader would have no way to tell "no data to judge" from "clean bill
  // of health" for the one section this modal exists to report on. Show it explicitly instead.
  if (f.fob == null && f.fobPct == null) {
    return div({ style: { marginBottom: '10px', padding: '7px 10px', background: 'var(--surf3)',
      border: '1px dashed var(--bdr)', borderRadius: '6px', fontSize: '11px', color: 'var(--text3)' } },
      '🍟 No FOB data yet for this period — once product sales / food-cost actuals land, this strip fills in.');
  }
  const tg = { ...(DEFAULT_TARGETS[unpad(loc)] || {}), ...(monthlyOverride || {}) };
  const fobTgt = tg.tFOBTarget;
  const $ = v => { const n = Math.round(v || 0); return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString()}`; };
  const box = { padding: '3px 9px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '1px' };
  const lab = { fontSize: '8px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap' };
  const big = c => ({ fontSize: '12px', fontWeight: 700, color: c || 'var(--text)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
  const simple = (label, val, color) => div({ style: box }, span({ style: lab }, label), span({ style: big(color) }, val));
  const comp = (label, amt, tgtFrac) => {
    const p = f.sales ? amt / f.sales : null;
    const dPp = (tgtFrac != null && p != null) ? (p - tgtFrac) * 100 : null;
    const over = dPp != null && dPp > 0.001;
    return div({ style: box },
      span({ style: lab }, label),
      span({ style: big() }, $(amt)),
      p != null ? span({ style: { fontSize: '8.5px', fontWeight: 600, color: dPp == null ? 'var(--text3)' : over ? 'var(--crit)' : '#4ade80', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
        `${(p * 100).toFixed(2)}%${dPp != null ? ` · ${dPp >= 0 ? '+' : ''}${dPp.toFixed(2)}` : ''}${tgtFrac != null ? ` (tgt ${(tgtFrac * 100).toFixed(2)}%)` : ''}`) : null);
  };
  const fobOver = fobTgt != null && f.fobPct != null && f.fobPct > fobTgt;
  return div({ style: { marginBottom: '10px' } },
    div({ style: { display: 'flex', gap: '5px', flexWrap: 'wrap', alignItems: 'stretch' } },
      div({ style: box },
        span({ style: lab }, 'FOB'),
        span({ style: big(fobOver ? 'var(--crit)' : '#f5bc00') }, `${f.fobPct != null ? (f.fobPct * 100).toFixed(2) + '%' : '—'} · ${$(f.fob)}`),
        fobTgt != null ? span({ style: { fontSize: '8.5px', fontWeight: 600, color: fobOver ? 'var(--crit)' : '#4ade80', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
          `${f.fobPct != null ? `${f.fobPct >= fobTgt ? '+' : ''}${((f.fobPct - fobTgt) * 100).toFixed(2)} vs ` : ''}tgt ${(fobTgt * 100).toFixed(2)}%`) : null),
      comp('Comp Waste', f.comp, tg.tCompWaste), comp('Raw Waste', f.raw, tg.tRawWaste), comp('Condiments', f.cond, tg.tCondiment),
      comp('Emp Meals', f.emp, tg.tEmpFood), comp('Stat Var', f.statv, tg.tStatLoss), comp('Unexplained', f.unex, tg.tUnex),
      f.sales ? simple('Prod Sales', $(f.sales)) : null),
    f.asOf ? div({ style: { fontSize: '9px', color: 'var(--text3)', marginTop: '3px' } }, `FOB as of ${f.asOf} · MTD, dollar-weighted · % = component ÷ prod sales, ± = pp vs target`) : null);
}

// Says which files are behind the item list and the waste checks. An older item list is normal mid-close (the owner holds a store's
// Variance Stat until its count is done), so this states the gap and the next step without reading as an error.
export function DiagSourceNote({ itemsThrough, itemsLoadedAt, waiting, wasteThrough, daysBehind }) {
  const md = { month: 'short', day: 'numeric' };
  const dt = iso => new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', md);
  const behind = daysBehind >= 2;
  const items = itemsThrough ? `Item list: Variance Stat file through ${dt(itemsThrough)}` : itemsLoadedAt ? `Item list: loaded ${new Date(itemsLoadedAt).toLocaleDateString('en-US', md)}` : 'Item list: no Variance Stat file this month';
  const waste = wasteThrough ? `Waste: file through ${dt(wasteThrough)}` : 'Waste: no file this month';
  return div({ style: { fontSize: '11px', color: 'var(--text2)', marginBottom: '12px', padding: '6px 10px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: '6px' } },
    div(null, `${items} · ${waste}`),
    behind ? div({ style: { fontWeight: 600, color: 'var(--text)', marginTop: '2px' } },
      waiting ? `A newer Variance Stat file through ${dt(waiting)} is loading. The item list updates when it lands.`
        : `The item list is from ${daysBehind} days before the FOB numbers above. Load this store's new Variance Stat once its count is done.`) : null);
}

function ProgressBar({ value }) {
  const p = Math.max(0, Math.min(1, value || 0));
  const color = p >= BELIEVES_DONE_PCT ? '#4ade80' : p >= 0.5 ? '#f5bc00' : 'var(--crit)';
  return div({ style: { display: 'flex', alignItems: 'center', gap: '8px', minWidth: '140px' } },
    div({ style: { flex: 1, height: '8px', background: 'var(--bdr)', borderRadius: '4px', overflow: 'hidden' } },
      div({ style: { width: `${p * 100}%`, height: '100%', background: color } })),
    span({ style: { fontSize: '12px', fontWeight: 700, color, minWidth: '34px', textAlign: 'right' } }, pct(p)));
}

// Variance Trace chart (Notes 56 #1, 2026-08-06) — the store-aggregate companion to
// windowsFor's item-level list below. Plots cumulative FOB % day-by-day across the period
// (from qsr_fob's own MTD-cumulative snapshots — no invented theoretical-usage model), with
// count touchpoints marked, and auto-flags the single biggest day-over-day jump + the
// look-back window (bracketed to the nearest prior real count) it must have happened in.
function VarianceTraceChart({ trace, jump }) {
  const pts = (trace || []).filter(p => p.cumulative.fobPct != null);
  if (pts.length < 2) return div({ style: { fontSize: '11px', color: 'var(--text3)', padding: '6px 0' } }, 'Not enough daily FOB snapshots yet to trace a trend for this period.');
  const ys = pts.map(p => p.cumulative.fobPct);
  const minY = Math.min(...ys, 0) * (Math.min(...ys) < 0 ? 1.1 : 0.9);
  const maxY = Math.max(...ys) * 1.15 || 0.01;
  const W = 640, H = 120, pX = 12, pYt = 14, pYb = 20;
  const xOf = i => pX + (i / Math.max(pts.length - 1, 1)) * (W - pX * 2);
  const yOf = v => pYt + (1 - (v - minY) / (maxY - minY || 1)) * (H - pYt - pYb);
  const poly = pts.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.cumulative.fobPct).toFixed(1)}`).join(' ');
  const areaStr = poly + ` ${xOf(pts.length - 1).toFixed(1)},${(H - pYb).toFixed(1)} ${xOf(0).toFixed(1)},${(H - pYb).toFixed(1)}`;
  const idxOf = d => pts.findIndex(p => p.date === d);
  const jIdx = jump ? idxOf(jump.date) : -1;
  const wIdx = jump ? idxOf(jump.windowStart) : -1;
  const TP_STYLE = { weekly: { r: 4.5, fill: '#f5bc00', stroke: 'var(--surf2)' }, spot: { r: 2.5, fill: '#38bdf8', stroke: 'var(--surf2)' }, eom: { r: 5.5, fill: '#a78bfa', stroke: 'var(--surf2)' } };
  const dLbl = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch { return d; } };
  return div(null,
    jump && Math.abs(jump.delta) >= 25 ? div({ style: { fontSize: '11px', color: 'var(--text2)', marginBottom: '6px' } },
      span({ style: { fontWeight: 700, color: jump.delta > 0 ? 'var(--crit)' : '#4ade80' } }, `${jump.delta > 0 ? '+' : ''}$${Math.round(jump.delta).toLocaleString()}`),
      ` biggest single-pull jump landed on `, span({ style: { fontWeight: 700, color: 'var(--text)' } }, dLbl(jump.date)),
      ' — look-back window: ', span({ style: { fontWeight: 600 } }, dLbl(jump.windowStart)), ' → ', span({ style: { fontWeight: 600 } }, dLbl(jump.date)),
      wIdx < 0 ? ' (no earlier count on record — could be anywhere before this)' : '.') : null,
    h('svg', { viewBox: `0 0 ${W} ${H}`, style: { width: '100%', height: H, display: 'block', overflow: 'visible' } },
      h('defs', null, h('linearGradient', { id: 'lg_vt', x1: '0', y1: '0', x2: '0', y2: '1' },
        h('stop', { offset: '0%', stopColor: '#f5bc00', stopOpacity: .16 }), h('stop', { offset: '100%', stopColor: '#f5bc00', stopOpacity: 0 }))),
      jIdx >= 0 && wIdx >= 0 && h('rect', { x: xOf(wIdx), y: pYt, width: Math.max(xOf(jIdx) - xOf(wIdx), 1), height: H - pYt - pYb, fill: 'rgba(244,63,94,.10)' }),
      h('polygon', { points: areaStr, fill: 'url(#lg_vt)' }),
      h('polyline', { points: poly, fill: 'none', stroke: '#f5bc00', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round' }),
      jIdx >= 0 && h('line', { x1: xOf(jIdx), y1: pYt, x2: xOf(jIdx), y2: H - pYb, stroke: 'var(--crit)', strokeWidth: 1, strokeDasharray: '4,3' }),
      ...pts.map((p, i) => {
        const tp = p.touchpoint && TP_STYLE[p.touchpoint];
        const px = xOf(i), py = yOf(p.cumulative.fobPct);
        return h('circle', { key: i, cx: px, cy: py, r: tp ? tp.r : 1.6, fill: tp ? tp.fill : '#f5bc00', stroke: tp ? tp.stroke : 'none', strokeWidth: tp ? 1.2 : 0 },
          h('title', null, `${dLbl(p.date)} — ${pct2(p.cumulative.fobPct)} FOB${p.touchpoint ? ` · ${p.touchpoint} count` : ''}`));
      }),
      pts.length <= 12 ? pts.map((p, i) => h('text', { key: 'x' + i, x: xOf(i), y: H, textAnchor: 'middle', fontSize: 7, fill: 'var(--text3)' }, dLbl(p.date))) : null,
    ),
    div({ style: { display: 'flex', gap: '10px', fontSize: '9px', color: 'var(--text3)', marginTop: '2px' } },
      span(null, span({ style: { display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: '#f5bc00', marginRight: '3px' } }), 'Weekly count'),
      span(null, span({ style: { display: 'inline-block', width: 5, height: 5, borderRadius: '50%', background: '#38bdf8', marginRight: '3px' } }), 'Spot count'),
      span(null, span({ style: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: '#a78bfa', marginRight: '3px' } }), 'EOM count'),
      span(null, 'Line = cumulative FOB % (MTD), from the auto qsr_fob pulls — no manual input needed.')));
}

// Weekly-count cadence monitor (Count Cycle view) — is each store running its weekly full Food+Condiment
// count? Detected weekly day, last full count + days-since, weekly-vs-spot session mix. Overdue first.
export function CadenceMonitor({ rows, cadenceByLoc, rawByLoc, fobRows, period, nm }) {
  const [open, setOpen] = useState(null);   // loc expanded to its between-count variance windows
  const data = (rows || []).map(r => ({ loc: r.loc, name: r.name, c: cadenceByLoc[String(r.loc)] })).filter(x => x.c);
  if (!data.length) return null;
  const statusOf = cadenceStatusOf;
  data.sort((a, b) => statusOf(b.c) - statusOf(a.c) || ((b.c.daysSinceWeekly || 0) - (a.c.daysSinceWeekly || 0)) || a.name.localeCompare(b.name));
  const nOverdue = data.filter(x => statusOf(x.c) >= 1 && x.c.daysSinceWeekly != null).length;
  const nNever = data.filter(x => x.c.daysSinceWeekly == null).length;
  const fmtDay = d => { try { return new Date(d + 'T00:00:00').toLocaleDateString(); } catch { return d; } };
  const $ = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString();
  const th = (t) => h('th', { key: t, style: { padding: '4px 10px', borderBottom: '1px solid var(--bdr)', whiteSpace: 'nowrap' } }, t);
  // Scope addition (owner, 2026-08-24) — c.missing is EOM-shaped byClass rows (from
  // diagnoseIncompleteCount, eom-inventory.js). Dispatch #112 item 3/4 broadened this from
  // Food/Condiment-only to also carry a Paper row when Paper is actually due (c.paperMissing).
  // Roll it up to a one-line "N items left ($X)" so a below-98% store is actionable at a glance,
  // not just red.
  const missingSummary = c => {
    if (!c.missing || !c.missing.length) return null;
    const n = c.missing.reduce((s, b) => s + b.count, 0);
    const v = c.missing.reduce((s, b) => s + b.valueAtRisk, 0);
    return n ? { n, v } : null;
  };
  // Dispatch #112 item 3 — compact per-class uncounted-item chips, matching ClassChips'
  // existing color coding (green=done, amber=uncounted, gray-dash=not-due) and hover-detail
  // pattern (missingSummary's own item list, same as ClassChips' `title` tooltips) rather than
  // inventing a new visual language. Paper is N/A (dash) whenever it isn't currently due
  // (c.uncountedPaper == null) — never a misleading 0.
  const fcpChip = (loc, key, label, n, missingRows) => {
    const na = n == null;
    const color = na ? 'var(--text3)' : n > 0 ? '#fb923c' : '#4ade80';
    const row = (missingRows || []).find(b => b.cls === key);
    const title = na
      ? `${label}: not due this period`
      : n > 0 && row
      ? `${label}: ${n} uncounted — ${row.items.slice(0, 10).map(u => u.descr || u.wrin).join(', ')}${row.items.length > 10 ? ` …+${row.items.length - 10} more` : ''}`
      : `${label}: fully counted`;
    return span({
      key: `${loc}-${key}`, title,
      style: { fontSize: '10px', fontWeight: 700, padding: '1px 5px', borderRadius: '4px', border: `1px solid ${color}`, color, marginRight: '3px', cursor: (!na && n > 0) ? 'help' : 'default' },
    }, na ? `${label} —` : `${label} ${n}`);
  };
  const UncountedFCP = ({ loc, c }) => div({ style: { display: 'flex' } },
    fcpChip(loc, 'food', 'F', c.uncountedFood, c.missing),
    fcpChip(loc, 'condiment', 'C', c.uncountedCondiment, c.missing),
    fcpChip(loc, 'paper', 'P', c.uncountedPaper, c.missing));

  // Between-count variance windows for a store: per item, the biggest |delta| between consecutive
  // counts — that window localizes WHEN the product moved (Notes: the powerful part of the engine).
  const windowsFor = (loc) => (rawByLoc[String(loc)] || [])
    .map(it => { const w = itemVarianceWindows(it.history); return w.biggest ? { descr: it.descr || it.wrin, ...w.biggest } : null; })
    .filter(Boolean).filter(w => Math.abs(w.delta) >= 50)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 8);

  return div({ style: { marginBottom: '18px', border: '1px solid var(--bdr)', borderRadius: '10px', padding: '12px 14px', background: 'var(--surf2)' } },
    div({ style: { fontWeight: 700, color: 'var(--text)', marginBottom: '2px' } }, '🗓 Weekly Count Cadence'),
    div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '10px' } },
      `Every store runs a full Food + Condiment count weekly. ${nOverdue ? `⚠ ${nOverdue} overdue (≥8 days)` : '✓ all current'}${nNever ? ` · ${nNever} with no full weekly on record` : ''}. Click a store to see which count window each item's variance happened in.`),
    // Panel-contract standing rule (memory/panel-contract.md, 2026-08-25) — a table this dispatch
    // is already widening (5 -> 7 columns) must scroll horizontally on mobile, not clip. Matches
    // the same overflowX:'auto' + width:'max-content'/minWidth:'100%' pattern already used
    // elsewhere in this file (e.g. the FOB-report tables above).
    div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '12.5px' } },
      h('thead', null, h('tr', { style: { textAlign: 'left', color: 'var(--text3)', fontSize: '10px', textTransform: 'uppercase' } },
        ['Store', 'Counts on', 'Last full count', 'Last count', 'This window', 'Uncounted F/C/P', 'Status'].map(th))),
      h('tbody', null, data.flatMap(({ loc, name, c }) => {
        const st = statusOf(c);
        const col = st >= 2 ? 'var(--crit)' : st === 1 ? '#f5bc00' : '#4ade80';
        const label = c.daysSinceWeekly == null ? 'No full weekly' : c.daysSinceWeekly >= 8 ? `Overdue · ${c.daysSinceWeekly}d` : 'On track';
        const isOpen = open === loc;
        const missSum = missingSummary(c);
        const wins = isOpen ? windowsFor(loc) : [];
        // Notes 58 #2: the loopback starts at the last ACTUAL PHYSICAL COUNT, not the
        // calendar-month boundary. lastCountAnchor walks back until the window is at
        // least a week wide, so a count taken yesterday doesn't collapse the chart to a
        // single point. It clamps to the period start — qsr_fob is month-to-date
        // cumulative, so the curve cannot cross a month boundary without showing the
        // reset as a cliff.
        const anchor = isOpen ? lastCountAnchor(c.sessions, { asOf: c.lastWeekly || undefined }) : null;
        const trace = isOpen ? annotateTouchpoints(fobDailyTrace(fobRows, { loc, period, since: anchor }), { sessions: c.sessions }) : [];
        const jump = isOpen ? biggestJumpDay(trace) : null;
        const rowEls = [
          h('tr', { key: loc, onClick: () => setOpen(o => o === loc ? null : loc), style: { borderBottom: isOpen ? 'none' : '1px solid var(--bdr)', cursor: 'pointer' } },
            h('td', { style: { padding: '6px 10px', fontWeight: 600, color: 'var(--text)' } }, `${isOpen ? '▾' : '▸'} ${name}`,
              span({ style: { fontSize: '10px', color: 'var(--text3)', marginLeft: '5px', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(loc)}`)),
            h('td', { style: { padding: '6px 10px', color: 'var(--text2)' } }, c.detectedWeekdayName ? `${c.detectedWeekdayName}s` : '—'),
            h('td', { style: { padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, c.lastWeekly ? `${fmtDay(c.lastWeekly)}${c.daysSinceWeekly != null ? ` · ${c.daysSinceWeekly}d ago` : ''}` : '—'),
            // Item 2 — the literal most-recent count activity, even incomplete (c.lastCount).
            // Deliberately a DIFFERENT date than "Last full count" whenever the store has touched
            // inventory since its last qualifying weekly count — that's the whole point of the
            // column (see cadenceFromOnHand's own comment for the live-measured disagreement rate).
            h('td', { style: { padding: '6px 10px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, c.lastCount ? fmtDay(c.lastCount) : '—'),
            h('td', { style: { padding: '6px 10px', color: 'var(--text3)' } }, `${c.nWeekly} weekly · ${c.nSpot} spot`),
            h('td', { style: { padding: '6px 10px' } }, h(UncountedFCP, { loc, c })),
            h('td', { style: { padding: '6px 10px' } },
              span({ style: { color: col, fontWeight: 700, fontSize: '11px', whiteSpace: 'nowrap' } }, label),
              missSum ? span({ style: { display: 'block', fontSize: '10px', color: 'var(--text3)', marginTop: '1px', whiteSpace: 'nowrap' } }, `${missSum.n} item${missSum.n === 1 ? '' : 's'} left · ${$(missSum.v)}`) : null)),
        ];
        if (isOpen) rowEls.push(
          h('tr', { key: loc + '-d', style: { borderBottom: '1px solid var(--bdr)' } },
            h('td', { colSpan: 7, style: { padding: '8px 10px 10px 24px', background: 'var(--surf3)' } },
              div({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', margin: '0 0 4px' } },
                trace.length && anchor && trace[0].date >= anchor
                  ? `FOB variance trace — since the last count (${fmtDay(anchor)})`
                  : 'FOB variance trace — this period'),
              h(VarianceTraceChart, { trace, jump }),
              // Item 4 — the drilldown already generically renders whatever classes are present
              // in c.missing (no class-specific logic here), so Paper's row (added by dispatch
              // #112 item 3, gated on c.paperMissing) renders identically to Food/Condiment —
              // verified by rendering a real Paper-missing store, not just assumed. Header date
              // uses c.lastCount (item 2's literal most-recent-activity date), not c.lastAttempt
              // — lastAttempt is a Food/Condiment-specific pick and can be stale or absent when
              // the only thing missing this period is Paper.
              missSum ? div({ style: { margin: '10px 0' } },
                div({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', margin: '0 0 3px' } },
                  `Still uncounted as of ${c.lastCount ? fmtDay(c.lastCount) : 'the last count activity'} — notify the store to close these out`),
                ...c.missing.map((b, i) => div({ key: i, style: { fontSize: '11.5px', color: 'var(--text2)', padding: '2px 0' } },
                  span({ style: { fontWeight: 700, color: 'var(--text)', textTransform: 'capitalize' } }, b.cls),
                  ` — ${b.count} item${b.count === 1 ? '' : 's'} left (${$(b.valueAtRisk)}): `,
                  b.items.slice(0, 10).map(u => u.descr || u.wrin).join(', '),
                  b.items.length > 10 ? ` …+${b.items.length - 10} more` : '')))
                : null,
              div({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', margin: '10px 0 3px' } }, 'Biggest between-count variance windows (where the movement happened)'),
              wins.length
                ? div(null,
                    ...wins.map((w, i) => div({ key: i, style: { fontSize: '11.5px', color: 'var(--text2)', padding: '1px 0' } },
                      span({ style: { fontWeight: 600, color: 'var(--text)' } }, w.descr), ` — moved `,
                      span({ style: { fontWeight: 700, color: w.delta < 0 ? 'var(--crit)' : '#4ade80' } }, `${w.delta >= 0 ? '+' : ''}${$(w.delta)}`),
                      ` between ${w.from} and ${w.to}`)))
                : div({ style: { fontSize: '11px', color: 'var(--text3)', padding: '4px 0' } }, 'No multi-point count history to bracket a variance window yet.'))));
        return rowEls;
      })))));
}

// Weekly/Daily Scoreboard view (owner req, 2026-10-12) — a SEPARATE, simpler sibling of the
// Scoreboard tab's existing monthly review/comms-sent checklist (left untouched above this
// function — see sbGran's own comment in EOMDashboardPanel). Per store: a compact FOB%
// sparkline (fobDailyTrace, engine/variance-trace.js — the SAME engine CadenceMonitor's own
// drill-down trace uses) at the chosen grain, and a plain counted-satisfactorily-or-not read —
// weekly reuses weeklyStatusByLoc (cycleCompliance, the Weekly Count Status report's own basis,
// so the two can never disagree); daily just reads whether today has a session at all, and
// what kind, off cadenceByLoc's own `sessions` array (cadenceFromOnHand) — no invented "daily
// requirement" exists in the owner's actual rules, so this never grades daily activity as
// overdue, only present/absent.
const SB_GRAN_DAYS = { daily: 14, weekly: 70 };   // 14 days / 10 weeks of trailing history to chart
function sparkPoints(trace, granularity) {
  if (!trace.length) return [];
  if (granularity === 'daily') {
    return trace.map(t => ({ date: t.date, value: t.delta.sales > 0 ? t.delta.fob / t.delta.sales : null }))
      .filter(p => p.value != null);
  }
  // weekly — bucket by the app's configured week start (R3 ratchet: never re-derive week-start
  // arithmetic inline — weekStartOf(), src/utils/date.js, same helper every other panel's week
  // boundary goes through), sum $ across the week, THEN ratio (never average a ratio of ratios
  // — same rule DEFAULT_TARGETS/dollar-weighting already follows elsewhere).
  const byWeek = {};
  for (const t of trace) {
    const wk = dKey(weekStartOf(t.date));
    const b = (byWeek[wk] || (byWeek[wk] = { fob: 0, sales: 0 }));
    // 2026-12-15: delta.sales can now be null (a day with no usable sales figure, e.g. a
    // "fob-contributors" manual snapshot — see variance-trace.js's fobDailyTrace comment) rather
    // than a fabricated 0. `|| 0` here is correct either way: a null contributes nothing to the
    // week's sales sum, same as a genuine $0 day would.
    b.fob += t.delta.fob; b.sales += t.delta.sales || 0;
  }
  return Object.keys(byWeek).sort().map(wk => ({ date: wk, value: byWeek[wk].sales > 0 ? byWeek[wk].fob / byWeek[wk].sales : null }))
    .filter(p => p.value != null);
}
function GranScoreSparkline({ points }) {
  if (!points.length) return span({ style: { fontSize: 10, color: 'var(--text3)' } }, 'No FOB data yet');
  const pts = points.slice(-12);
  const W = 120, H = 28, pad = 3;
  const vals = pts.map(p => p.value);
  const minY = Math.min(...vals), maxY = Math.max(...vals);
  const range = maxY - minY || 0.01;
  const xStep = pts.length > 1 ? (W - pad * 2) / (pts.length - 1) : 0;
  const xs = pts.map((_, i) => pad + i * xStep);
  const yCoord = v => H - pad - ((v - minY) / range) * (H - pad * 2);
  const poly = pts.map((p, i) => `${xs[i].toFixed(1)},${yCoord(p.value).toFixed(1)}`).join(' ');
  // Lower FOB% is better — same "better:'lower'" sense trends.js's own sparkline uses.
  const lastDown = pts.length > 1 && vals[vals.length - 1] < vals[vals.length - 2];
  const col = pts.length < 2 ? 'var(--amber)' : lastDown ? '#4ade80' : '#f59e0b';
  return h('svg', { width: W, height: H, style: { display: 'block' }, title: `FOB% trend, last ${pts.length} points · ${(vals[vals.length - 1] * 100).toFixed(1)}% most recent` },
    h('polyline', { points: poly, fill: 'none', stroke: col, strokeWidth: 1.5, strokeLinejoin: 'round' }),
    h('circle', { cx: xs[xs.length - 1], cy: yCoord(vals[vals.length - 1]), r: 2.5, fill: col }));
}
const GRAN_COUNT_LABEL = {
  weekly: { complete: '✅ Complete', overdue: '⚠ Overdue', never: '— No full weekly yet' },
  daily: { weekly: '✅ Weekly count today', spot: '〜 Spot count today', none: '— No count today' },
};
const GRAN_COUNT_COLOR = { complete: '#4ade80', overdue: '#f59e0b', never: 'var(--text3)', weekly: '#4ade80', spot: '#f5bc00', none: 'var(--text3)' };
function GranularityScoreboard({ rows, fobRows, cadenceByLoc, weeklyStatusByLoc, granularity, period }) {
  // businessDate(), not new Date().toISOString().slice(0,10) -- the "counted today" check below
  // reads the UTC calendar day otherwise, which is already tomorrow for a US timezone past
  // 6pm CST/7pm CDT -- a store that counted hours ago would falsely read "No count today" for
  // the rest of every evening (same bug class as the Daypart Pace fix, 2026-11-12).
  const todayStr = businessDate();
  const since = (() => { const d = new Date(businessDate() + 'T00:00:00'); d.setDate(d.getDate() - SB_GRAN_DAYS[granularity]); return dKey(d); })();
  return div(null,
    div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '10px' } },
      granularity === 'daily'
        ? `FOB% day-over-day (last ${SB_GRAN_DAYS.daily} days) and whether each store counted today.`
        : `FOB% week-over-week (last ${Math.round(SB_GRAN_DAYS.weekly / 7)} weeks) and this week's count status.`),
    div({ style: { overflowX: 'auto' } },
    h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '12.5px' } },
      h('thead', null, h('tr', { style: { textAlign: 'left', color: 'var(--text3)', fontSize: '10px', textTransform: 'uppercase' } },
        ['Store', 'FOB% trend', `${granularity === 'daily' ? 'Today' : 'This week'}`].map(t =>
          h('th', { key: t, style: { padding: '4px 10px', borderBottom: '1px solid var(--bdr)', whiteSpace: 'nowrap' } }, t)))),
      h('tbody', null, rows.map(r => {
        const trace = fobDailyTrace(fobRows, { loc: r.loc, period: null, since });
        const pts = sparkPoints(trace, granularity);
        let countKey, countVal;
        if (granularity === 'weekly') {
          countKey = 'weekly';
          countVal = (weeklyStatusByLoc[r.loc] || {}).status || 'never';
        } else {
          countKey = 'daily';
          const c = cadenceByLoc[r.loc] || {};
          const todaySession = (c.sessions || []).find(s => s.day === todayStr);
          countVal = todaySession ? todaySession.kind : 'none';
        }
        const label = GRAN_COUNT_LABEL[countKey][countVal];
        const col = GRAN_COUNT_COLOR[countVal];
        return h('tr', { key: r.loc, style: { borderBottom: '1px solid var(--bdr)' } },
          h('td', { style: { padding: '6px 10px', fontWeight: 600, color: 'var(--text)' } }, r.name,
            span({ style: { fontSize: '10px', color: 'var(--text3)', marginLeft: '5px', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(r.loc)}`)),
          h('td', { style: { padding: '6px 10px' } }, h(GranScoreSparkline, { points: pts })),
          h('td', { style: { padding: '6px 10px' } }, span({ style: { color: col, fontWeight: 700, fontSize: 11, whiteSpace: 'nowrap' } }, label)));
      })))));
}

// Change Monitor v2 (Notes 41, session model 2026-08-01) — reads the raw count ledger the way QSRSoft's
// Raw Item Detail reads it. An item is counted BY AREA, so one honest count = several submissions in one
// session; only the FINAL entry is binding ("most recent count overrides all previous"). A "recount" only
// exists ACROSS sessions (a separate day/large gap). Headline = the authoritative period variance
// (qsr_variance_stat); the session table below is the how-it-was-counted story. No lock/baseline needed.
const VP_VBADGE = {
  'single-count': ['var(--text3)', 'counted'],
  'counted-multi': ['#38bdf8', 'counted · area-by-area'],
  improved: ['#4ade80', 'recount improved'],
  worsened: ['var(--crit)', 'recount hurt'],
  held: ['#f5bc00', 'recount held'],
};
function VarianceProgressionView({ rows, progByLoc, nm, period }) {
  const [openStore, setOpenStore] = useState(null);
  const [openItem, setOpenItem] = useState(null);
  const [baseMode, setBaseMode] = useState('period');   // 'period' (this month's sessions) | 'lastEom' (vs last period)
  const $ = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString();
  const lastEom = baseMode === 'lastEom';

  // ── Owner override of the auto-detected recount status (Notes 45 #82) ─────────────────────────
  // "In case I learn a detail that changes an item's status, let me override — and recompute."
  // Choices: 'auto' (detected) | 'none' (force session-only, not a recount) | 'helped' | 'hurt'.
  // Persisted device-local by period|loc|wrin so the owner's corrections survive reloads. Every
  // tally (per-item badge, store rollup, district rollup) reads the EFFECTIVE recount below, so a
  // change re-renders the whole view live.
  const OVR_KEY = 'mf_recount_overrides';
  const [overrides, setOverrides] = useState(() => { try { return JSON.parse(localStorage.getItem(OVR_KEY) || '{}'); } catch { return {}; } });
  const ovrKey = (loc, wrin) => `${period || 'p'}|${unpad(loc)}|${wrin}`;
  const setOverride = (loc, wrin, val) => setOverrides(prev => {
    const next = { ...prev }; const k = ovrKey(loc, wrin);
    if (!val || val === 'auto') delete next[k]; else next[k] = val;
    try { localStorage.setItem(OVR_KEY, JSON.stringify(next)); } catch { /* device-local best-effort */ }
    return next;
  });
  // Effective recount for an item after any owner override. Returns the same fields the auto engine
  // exposes (recounted / nRecHelped / nRecHurt / dir) so downstream tallies don't care about the source.
  const effRc = (p, loc) => {
    const auto = p.closeRecount || null;
    const ov = overrides[ovrKey(loc, p.wrin)];
    if (!ov || ov === 'auto') {
      if (!auto || !auto.recounted) return { recounted: false, nRecHelped: 0, nRecHurt: 0, dir: 'none', src: 'auto' };
      const dir = auto.nRecHurt > auto.nRecHelped ? 'hurt' : auto.nRecHelped > auto.nRecHurt ? 'helped' : 'held';
      return { recounted: true, nRecHelped: auto.nRecHelped || 0, nRecHurt: auto.nRecHurt || 0, dir, src: 'auto', base: auto };
    }
    if (ov === 'none') return { recounted: false, nRecHelped: 0, nRecHurt: 0, dir: 'none', src: 'override', base: auto };
    if (ov === 'helped') return { recounted: true, nRecHelped: 1, nRecHurt: 0, dir: 'helped', src: 'override', base: auto };
    if (ov === 'hurt')  return { recounted: true, nRecHelped: 0, nRecHurt: 1, dir: 'hurt', src: 'override', base: auto };
    return { recounted: false, nRecHelped: 0, nRecHurt: 0, dir: 'none', src: 'auto' };
  };

  // PERIOD-SPECIFIC recount (owner, 2026-08-01): on an EOM/monthly period the only recount that matters
  // for grading is a genuine same-day re-verify on the FINAL (EOM-binding) count day — a later store-level
  // count window, or a back-office (non-MobileApp) correction. Same-day recounts on EARLIER weekly count-
  // days are informational (that count doesn't bind the period). Cross-DAY counts are the weekly count
  // PROGRESSION, never recounts. Grading: helped = the recount moved the variance toward zero, hurt = away.
  const nGenuine = (i, loc) => (effRc(i, loc).recounted ? 1 : 0);   // close-window recount (post-override; matches the per-item badge)
  const recountBadge = (i) => {
    const rc = i.recount; if (!rc || !rc.nEomRecounts) return null;
    const confirmed = (rc.eomRecounts || []).some(r => r.confidence === 'confirmed');
    const label = rc.nEomHurt > rc.nEomHelped ? 'recount hurt' : rc.nEomHelped > rc.nEomHurt ? 'recount helped' : 'recount held';
    const color = rc.nEomHurt > rc.nEomHelped ? 'var(--crit)' : rc.nEomHelped > rc.nEomHurt ? '#4ade80' : 'var(--text3)';
    return { label: `↻ ${label}${confirmed ? ' ✓' : ''}`, color,
      title: `${rc.nEomRecounts} same-day recount${rc.nEomRecounts !== 1 ? 's' : ''} on the binding (EOM) count day ${rc.eomDay || ''} — ${rc.nEomHelped} helped, ${rc.nEomHurt} hurt${confirmed ? '. ✓ = a back-office (non-MobileApp) correction — a confirmed recount.' : '. Detected from a later store-level count window — a re-verify after the walkthrough.'}${rc.nRecounts > rc.nEomRecounts ? ` (${rc.nRecounts - rc.nEomRecounts} more on earlier count-days — informational only.)` : ''}` };
  };

  // CLOSE-WINDOW recount indicator (the owner's model + what the Baseline-diff uses): was the item counted
  // again in the EOM close window (session count → a later day before EOD)? Shown on EVERY item so "was a
  // recount detected?" is answerable at a glance. Green/red = the recount moved the variance toward/away zero.
  const closeRecountBadge = (p, loc) => {
    const r = p.closeRecount;
    const eff = effRc(p, loc);
    const ovr = eff.src === 'override';
    const ovrTag = ovr ? ' · manual override' : '';
    if (!eff.recounted) return { label: (ovr ? '✎ ' : '') + 'SESSION only', color: 'var(--text3)', muted: !ovr,
      title: (ovr ? 'Owner override: marked NOT a recount (session count only). ' : 'No recount detected — ') +
        (r && r.baseCounted ? `session counted ${r.baseCounted}${r.baseVar != null ? ` (${$$(r.baseVar)})` : ''}. ` : 'counted on only one day in the EOM close window. ') +
        'Expand to see the count ledger' + (ovr ? ' or reset the override.' : '.') };
    const dir = eff.dir;
    const color = dir === 'hurt' ? 'var(--crit)' : dir === 'helped' ? '#4ade80' : '#f5bc00';
    const n = r?.nRecounts || 1;
    // Clear SESSION → RECOUNT notation: show both bindings when the auto engine has them.
    const chain = r && r.baseCounted ? `SESSION ${r.baseCounted} ${$$(r.baseVar)} → RECOUNT${n > 1 ? `×${n}` : ''} ${r.curCounted} ${$$(r.curVar)}` : `RECOUNT ${dir}`;
    return { label: `${ovr ? '✎ ' : '↻ '}RECOUNT ${dir}`, color,
      title: `${ovr ? 'Owner override: graded ' + dir + '. ' : ''}${chain}${ovrTag}. The re-count moved the variance ${dir === 'helped' ? 'TOWARD zero (good diagnosis)' : dir === 'hurt' ? 'AWAY from zero' : 'about the same'}. Expand for the full ledger + to override.` };
  };
  const $$ = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString();

  // Month-over-month vs last period's authoritative variance (Notes 42 #2). Improving = |variance| shrank
  // toward zero; resolved = dropped off the flag list entirely; regressed = grew; new = newly on the list.
  const mom = (p) => {
    const cur = p.officialVar, prior = p.priorVar;
    if (prior == null && cur == null) return { verdict: 'na', cur, prior, delta: null };
    if (prior == null) return { verdict: 'new', cur, prior: null, delta: null };
    if (cur == null) return { verdict: 'resolved', cur: null, prior, delta: -Math.abs(prior) };
    const d = Math.abs(cur) - Math.abs(prior);   // − = toward zero = improved
    return { verdict: Math.abs(d) < 1 ? 'held' : d < 0 ? 'improved' : 'regressed', cur, prior, delta: d };
  };
  const isImproving = v => v === 'improved' || v === 'resolved';
  const isRegressing = v => v === 'regressed' || v === 'new';

  const stores = (rows || []).map(r => {
    const items = progByLoc[String(r.loc)] || [];
    const moms = items.map(mom);
    return { loc: r.loc, name: r.name, items,
      recounted: items.filter(i => nGenuine(i, r.loc) > 0).length,
      rHelped: items.reduce((n, i) => n + (effRc(i, r.loc).nRecHelped || 0), 0),
      rHurt: items.reduce((n, i) => n + (effRc(i, r.loc).nRecHurt || 0), 0),
      worsened: items.filter(i => i.verdict === 'worsened').length,
      flagged: items.filter(i => (i.flags || []).some(f => f !== 'recount-worsened')).length,
      improving: moms.filter(m => isImproving(m.verdict)).length,
      regressing: moms.filter(m => isRegressing(m.verdict)).length,
      momNet: moms.reduce((s, m) => s + (m.delta || 0), 0) };
  }).filter(s => s.items.length);
  if (!stores.length) return div({ style: { color: 'var(--text3)', fontSize: '12.5px', padding: '20px', textAlign: 'center' } },
    'No raw item count history in scope yet — this view reads the per-item count ledger (fills in as counts post).');
  stores.sort(lastEom
    ? (a, b) => (b.regressing - a.regressing) || (b.momNet - a.momNet) || (b.items.length - a.items.length)
    : (a, b) => (b.flagged - a.flagged) || (b.worsened - a.worsened) || (b.items.length - a.items.length));
  const all = stores.flatMap(s => s.items);
  // Recount tallies roll up the per-store values (already post-override via effRc).
  const dRecounted = stores.reduce((n, s) => n + s.recounted, 0);
  const dRHelped = stores.reduce((n, s) => n + s.rHelped, 0);
  const dRHurt = stores.reduce((n, s) => n + s.rHurt, 0);
  const dWorsened = all.filter(i => i.verdict === 'worsened').length;
  const dZero = all.filter(i => (i.flags || []).includes('zero-variance')).length;
  const dImproving = stores.reduce((n, s) => n + s.improving, 0);
  const dRegressing = stores.reduce((n, s) => n + s.regressing, 0);
  const dMomNet = stores.reduce((n, s) => n + s.momNet, 0);
  const box = { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderRadius: '7px', padding: '7px 10px', minWidth: '96px' };
  const lab = { fontSize: '9px', textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--text3)', fontWeight: 700 };
  const qty = n => n == null ? '—' : (Math.round(n * 100) / 100).toLocaleString();
  const MOM_BADGE = {
    improved: ['#4ade80', 'improving vs last period'], resolved: ['#4ade80', 'resolved vs last period'],
    regressed: ['var(--crit)', 'regressing vs last period'], new: ['#f5bc00', 'new vs last period'],
    held: ['var(--text3)', 'flat vs last period'], na: ['var(--text3)', 'no last-period data'],
  };
  const toggleBtn = (k, l) => h('button', { key: k, onClick: () => setBaseMode(k),
    style: { background: baseMode === k ? 'var(--accent,#f5bc00)' : 'var(--surf3)', color: baseMode === k ? '#0f1117' : 'var(--text2)', border: 'none', padding: '4px 10px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', borderRadius: '5px' } }, l);

  // Plain-language one-liner for an item — the story a GM can read without decoding a chain.
  const story = (p) => {
    const rc = p.recount;
    const eomSess = p.sessions[p.sessions.length - 1];   // the BINDING (final/EOM) count day
    const areas = eomSess.nEntries > 1 ? ` counted area-by-area (${eomSess.nEntries} entries)` : '';
    // Period frame: multiple count-days = the weekly progression; only the final (EOM) count binds.
    const frame = p.nSessions > 1
      ? `Counted on ${p.nSessions} days this period — the weekly count progression; only the final (EOM) count on ${eomSess.date}${areas} binds.`
      : `Counted once${areas}. Binding = the final entry.`;
    // The ONLY recount that changes the binding number is a same-day re-verify ON the EOM count day.
    if (rc && rc.nEomRecounts > 0) {
      const dir = rc.nEomHelped > rc.nEomHurt ? 'moved the variance toward zero — good diagnosis' : rc.nEomHurt > rc.nEomHelped ? 'moved it further from zero' : 'held about the same';
      const conf = (rc.eomRecounts || []).some(r => r.confidence === 'confirmed') ? ' via a back-office correction (a confirmed recount)' : '';
      const earlier = rc.nRecounts > rc.nEomRecounts ? ` (${rc.nRecounts - rc.nEomRecounts} same-day recount${rc.nRecounts - rc.nEomRecounts === 1 ? '' : 's'} on earlier count-days are informational.)` : '';
      return `${frame} On the EOM count it was re-verified the same day${conf}; the recount ${dir}.${earlier}`;
    }
    if (eomSess.offsetting) return `${frame} The swing between the EOM day's entries is normal area-by-area counting, not a loss.`;
    return frame;
  };

  // Raw-Item-Detail-style event table for one item: every count session, its area entries, binding final.
  const eventTable = (p) => {
    const th = { textAlign: 'left', fontSize: '9px', textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--text3)', fontWeight: 700, padding: '3px 8px', borderBottom: '1px solid var(--bdr2)' };
    const td = { padding: '3px 8px', fontSize: '11.5px', color: 'var(--text2)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
    // Variance QUANTITY at a count (owner req, 2026-08-31) — same unitVar the $ column already
    // derives from (unitVar × unit cost = dolVar), rendered as raw units + case-formatted (2
    // decimals, matching the caseSz convention fixed elsewhere this session) so a manager knows
    // WHAT to go recount, not just the dollar impact. p.caseSz threaded through from
    // storeVarianceProgressions() (eom-count-sessions.js) — rawItems' own .caseSz, unchanged data.
    const qtyCell = (unitVar) => {
      if (unitVar == null || Math.abs(unitVar) < 0.5) return '—';
      const cases = p.caseSz > 0 ? ` (${(Math.abs(unitVar) / p.caseSz).toFixed(2)} cs)` : '';
      return `${unitVar < 0 ? '-' : '+'}${Math.round(Math.abs(unitVar)).toLocaleString()}${cases}`;
    };
    const bodyRows = [];
    // Point-to-point anchor: the period's beginning inventory = the first POS Open reading (carried from
    // last EOM's ending count). Variance reconciles from HERE to the binding count.
    if (p.periodStart) {
      bodyRows.push(h('tr', { key: 'ps-h' },
        h('td', { colSpan: 6, style: { padding: '6px 8px 2px', fontSize: '9.5px', fontWeight: 700, color: '#38bdf8', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Period start · beginning inventory (carried from last EOM)')));
      bodyRows.push(h('tr', { key: 'ps' },
        h('td', { style: { ...td, color: 'var(--text3)' } }, `${p.periodStart.dt}${p.periodStart.tm ? ' ' + p.periodStart.tm : ''}`),
        h('td', { style: td }, 'POS Open'),
        h('td', { style: { ...td, fontWeight: 700, color: 'var(--text2)' } }, qty(p.periodStart.onHand)),
        h('td', { style: { ...td, color: 'var(--text3)' } }, '—'),
        h('td', { style: { ...td, color: 'var(--text3)' } }, '—'),
        h('td', { style: { ...td, fontSize: '9px', fontWeight: 700, color: '#38bdf8' } }, 'BEGIN')));
    }
    // Same-day recount entries (store-window model): a walkthrough entry re-verified after a gap, or a
    // back-office correction. Keyed by date+time so we can mark them RECOUNT in the ledger.
    const recountKeys = new Set();
    for (const d of (p.recount?.days || [])) for (const r of (d.recounts || [])) recountKeys.add(`${r.dt} ${r.tm || ''}`);
    p.sessions.forEach((s, si) => {
      // Cross-day sessions = the weekly count PROGRESSION (not recounts). Only same-day re-verifies (marked
      // per-entry below) are recounts. Base day neutral; later days = progression (blue).
      const labelTxt = p.nSessions === 1 ? 'Count' : si === 0 ? 'Count' : `Count progression — ${s.date}`;
      bodyRows.push(h('tr', { key: `s${si}` },
        h('td', { colSpan: 6, style: { padding: '6px 8px 2px', fontSize: '9.5px', fontWeight: 700, color: si === 0 ? 'var(--text3)' : '#38bdf8', textTransform: 'uppercase', letterSpacing: '.04em' } },
          `${labelTxt}${s.nEntries > 1 ? ` · ${s.nEntries} area entries` : ''}`)));
      s.entries.forEach((e, ei) => {
        const binding = ei === s.entries.length - 1;
        const isRecount = recountKeys.has(`${e.dt} ${e.tm || ''}`);
        const dc = Math.abs(e.dolVar) >= 1 ? (e.dolVar < 0 ? 'var(--crit)' : '#4ade80') : 'var(--text3)';
        const tag = binding ? 'BINDING' : isRecount ? 'RECOUNT' : 'area';
        const tagC = binding ? '#38bdf8' : isRecount ? '#f5bc00' : 'var(--text3)';
        bodyRows.push(h('tr', { key: `s${si}e${ei}`, style: { background: binding ? 'var(--surf2)' : isRecount ? 'rgba(245,188,0,.07)' : 'transparent' } },
          h('td', { style: { ...td, color: 'var(--text3)' } }, `${e.dt}${e.tm ? ' ' + e.tm : ''}`),
          h('td', { style: td }, e.manager || '—'),
          h('td', { style: { ...td, fontWeight: binding ? 800 : 500, color: binding ? 'var(--text)' : 'var(--text2)' } }, qty(e.onHand)),
          h('td', { style: { ...td, color: dc } }, qtyCell(e.unitVar)),
          h('td', { style: { ...td, color: dc } }, Math.abs(e.dolVar) >= 1 ? `${e.dolVar < 0 ? '-' : '+'}$${Math.abs(Math.round(e.dolVar)).toLocaleString()}` : '—'),
          h('td', { style: { ...td, fontSize: '9px', fontWeight: 700, color: tagC } }, tag)));
      });
    });
    return h('table', { style: { borderCollapse: 'collapse', width: '100%', maxWidth: '700px', marginTop: '6px' } },
      h('thead', null, h('tr', null,
        h('th', { style: th }, 'Date · Time'), h('th', { style: th }, 'Counter'),
        h('th', { style: th }, 'On-hand entered'),
        h('th', { style: th, title: 'Unit variance at that count, case-formatted when a case size is on file — what to go recount, not just the dollar impact.' }, 'Variance qty'),
        h('th', { style: { ...th }, title: 'The item’s variance in dollars at that count (unit variance × unit cost). During an area-by-area walkthrough the intermediate rows show PARTIAL variance (an artifact until every area is counted); only the BINDING row is the real variance for that count.' }, 'Variance $ (at count)'), h('th', { style: th }, ''))),
      h('tbody', null, ...bodyRows));
  };

  const netC = dMomNet < 0 ? '#4ade80' : dMomNet > 0 ? 'var(--crit)' : 'var(--text3)';
  return div(null,
    // Baseline toggle: this-period sessions vs month-over-month vs last period.
    div({ style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' } },
      span({ style: { ...lab } }, 'Baseline'),
      div({ style: { display: 'flex', gap: '4px' } }, toggleBtn('period', 'This period'), toggleBtn('lastEom', 'Month-over-month'))),
    lastEom
      ? div({ style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' } },
          div({ style: box }, span({ style: lab, title: 'Items whose period variance moved TOWARD zero vs last period, or dropped off the flag list entirely' }, 'Improving'), div({ style: { fontSize: '17px', fontWeight: 800, color: '#4ade80' } }, String(dImproving))),
          div({ style: box }, span({ style: lab, title: 'Items whose variance grew away from zero vs last period, or newly landed on the flag list' }, 'Regressing'), div({ style: { fontSize: '17px', fontWeight: 800, color: 'var(--crit)' } }, String(dRegressing))),
          div({ style: box }, span({ style: lab, title: 'Net change in |variance| vs last period across scoped items (− = better)' }, 'Net vs last period'), div({ style: { fontSize: '17px', fontWeight: 800, color: netC } }, (dMomNet < 0 ? '−' : dMomNet > 0 ? '+' : '') + $(Math.abs(dMomNet)).replace('-', ''))))
      : div({ style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' } },
          div({ style: box }, span({ style: { ...lab }, title: 'Items with a genuine SAME-DAY recount — a deliberate re-verify AFTER the count walkthrough (a later store-level count window, or a back-office correction). Area-by-area entries within one walkthrough are NOT recounts, and neither is a weekly-cadence count on another day.' }, 'Recounted'), div({ style: { fontSize: '17px', fontWeight: 800, color: '#38bdf8' } }, String(dRecounted))),
          div({ style: box }, span({ style: lab, title: 'Same-day recounts that moved the variance TOWARD zero — the manager diagnosed and corrected well.' }, 'Recount helped'), div({ style: { fontSize: '17px', fontWeight: 800, color: '#4ade80' } }, String(dRHelped))),
          div({ style: box }, span({ style: lab, title: 'Same-day recounts that moved the variance AWAY from zero — re-verifying made the number worse (or introduced an error).' }, 'Recount hurt'), div({ style: { fontSize: '17px', fontWeight: 800, color: 'var(--crit)' } }, String(dRHurt))),
          div({ style: box }, span({ style: lab, title: 'A binding count of ~$0 is statistically improbable — usually not-yet-posted; verify' }, '$0 (verify)'), div({ style: { fontSize: '17px', fontWeight: 800, color: '#38bdf8' } }, String(dZero)))),
    div({ style: { fontSize: '10.5px', color: 'var(--text3)', marginBottom: '10px', lineHeight: 1.5 } }, lastEom
      ? ['Month-over-month trend: each item’s ', span({ key: 'a', style: { fontWeight: 700, color: 'var(--text2)' } }, 'official period variance, this period vs last'), '. (Each period already reconciles from the prior EOM count — beginning inventory = last EOM’s ending count — so this compares two reconciliations.) Improving = variance shrank toward zero (or resolved off the list); regressing = grew (or newly on the list). Stores ranked by most regressing. Click a store, then an item.']
      : ['Reads like QSRSoft Raw Item Detail. An item is counted ', span({ key: 'a', style: { fontWeight: 700, color: 'var(--text2)' } }, 'by area'), ', so one count is several entries in one walkthrough — only the ', span({ key: 'b', style: { fontWeight: 700, color: 'var(--text2)' } }, 'final (BINDING)'), ' entry counts. Headline is the item’s ', span({ key: 'c', style: { fontWeight: 700, color: 'var(--text2)' } }, 'official period variance'), '. A ', span({ key: 'd', style: { fontWeight: 700, color: 'var(--text2)' } }, 'recount'), ' = a deliberate SAME-DAY re-verify after the walkthrough (a later store-level count window, or a back-office correction) — graded helped/hurt. Counts on other days are the weekly count progression, not recounts. Click a store, then an item.']),
    div(null, stores.map(s => {
      const isOpen = openStore === s.loc;
      const items = isOpen ? s.items.slice(0, 80) : [];
      return div({ key: s.loc, style: { borderBottom: '1px solid var(--bdr)' } },
        div({ onClick: () => setOpenStore(o => o === s.loc ? null : s.loc), style: { display: 'flex', alignItems: 'baseline', gap: '8px', padding: '8px 4px', cursor: 'pointer' } },
          span({ style: { color: 'var(--text3)' } }, isOpen ? '▾' : '▸'),
          span({ style: { fontWeight: 700, color: 'var(--text)', fontSize: '13px' } }, s.name),
          span({ style: { fontSize: '10px', color: 'var(--text3)', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(s.loc)}`),
          span({ style: { marginLeft: 'auto', fontSize: '11px', display: 'flex', gap: '10px' } }, ...(lastEom
            ? [s.regressing ? span({ key: 'r', style: { color: 'var(--crit)', fontWeight: 700 } }, `${s.regressing} regressing`) : null,
               s.improving ? span({ key: 'i', style: { color: '#4ade80', fontWeight: 700 } }, `${s.improving} improving`) : null,
               span({ key: 'n', style: { color: s.momNet < 0 ? '#4ade80' : s.momNet > 0 ? 'var(--crit)' : 'var(--text3)' } }, `net ${s.momNet < 0 ? '−' : s.momNet > 0 ? '+' : ''}${$(Math.abs(s.momNet)).replace('-', '')} vs last period`)]
            : [s.rHurt ? span({ key: 'w', style: { color: 'var(--crit)', fontWeight: 700 } }, `${s.rHurt} recount hurt`) : null,
               s.rHelped ? span({ key: 'h', style: { color: '#4ade80', fontWeight: 700 } }, `${s.rHelped} helped`) : null,
               s.flagged ? span({ key: 'f', style: { color: '#f5bc00', fontWeight: 700 } }, `⚑ ${s.flagged}`) : null,
               span({ key: 'c', style: { color: 'var(--text3)' } }, `${s.recounted} recounted · ${s.items.length} items`)]))),
        isOpen ? div({ style: { padding: '2px 4px 12px 22px' } }, items.map(p => {
          const m = mom(p);
          // "This period" badge is period-specific: the BINDING (EOM) count's base state (single vs
          // counted-by-area). Recount grading rides on the separate ↻ badge; cross-day progression is
          // NOT graded here (that was the old byDay verdict that mislabeled weekly counts as recounts).
          const eomMulti = p.sessions.length ? p.sessions[p.sessions.length - 1].nEntries > 1 : false;
          const [vc, vl] = lastEom ? (MOM_BADGE[m.verdict] || MOM_BADGE.na) : VP_VBADGE[eomMulti ? 'counted-multi' : 'single-count'];
          const iid = `${s.loc}|${p.wrin}`;
          const itemOpen = openItem === iid;
          const off = p.officialVar;
          const offC = off == null ? 'var(--text3)' : Math.abs(off) < 1 ? 'var(--text3)' : off < 0 ? 'var(--crit)' : '#4ade80';
          return div({ key: p.wrin, style: { borderTop: '1px solid var(--bdr)', padding: '4px 0' } },
            div({ onClick: () => setOpenItem(o => o === iid ? null : iid), style: { display: 'flex', alignItems: 'baseline', gap: '8px', fontSize: '12px', flexWrap: 'wrap', cursor: 'pointer' } },
              span({ style: { color: 'var(--text3)', fontSize: '10px' } }, itemOpen ? '▾' : '▸'),
              span({ style: { fontWeight: 600, color: 'var(--text)', minWidth: '150px' } }, p.descr),
              // Headline: last-EOM → this-EOM (month-over-month) OR this period's official variance
              lastEom
                ? span({ title: 'Last period → this period authoritative variance (QSRSoft Variance Stat). Each period already reconciles from the prior EOM, so this is a month-over-month trend.', style: { fontVariantNumeric: 'tabular-nums' } },
                    span({ style: { fontSize: '9px', color: 'var(--text3)', marginRight: '3px' } }, 'last period'),
                    span({ style: { color: 'var(--text2)', fontWeight: 700 } }, m.prior == null ? '—' : $(m.prior)),
                    span({ style: { color: 'var(--text3)', margin: '0 4px' } }, '→'),
                    span({ style: { fontWeight: 800, color: offC } }, m.cur == null ? 'resolved' : $(m.cur)))
                : (off != null
                    ? span({ title: 'Official period variance (QSRSoft Variance Stat)' }, span({ style: { fontSize: '9px', color: 'var(--text3)', marginRight: '3px' } }, 'period var'), span({ style: { fontWeight: 800, color: offC, fontVariantNumeric: 'tabular-nums' } }, $(off)))
                    : span({ style: { fontSize: '10px', color: 'var(--text3)' }, title: 'No authoritative period variance (QSRSoft Variance Stat) for this item — either it is under ±$50 (immaterial), or the Variance-Stat data has not posted / been pulled for this period yet. If EVERY item reads "not flagged", the period’s variance report almost certainly has not landed yet — the ledger below still shows how it was counted.' }, 'not flagged')),
              span({ style: { fontSize: '10px', fontWeight: 700, color: vc, border: `1px solid ${vc}`, borderRadius: '4px', padding: '0 6px' } }, vl),
              lastEom && m.delta != null ? span({ style: { fontSize: '9px', color: m.delta < 0 ? '#4ade80' : 'var(--crit)' } }, `${m.delta < 0 ? '−' : '+'}${$(Math.abs(m.delta)).replace('-', '')}`) : null,
              !lastEom ? (p.nSessions > 1 ? span({ title: 'Counted on more than one day — the weekly count progression. Only the final (EOM) count binds; these are NOT recounts.', style: { fontSize: '9px', color: 'var(--text3)' } }, `${p.nSessions} count days`) : span({ style: { fontSize: '9px', color: 'var(--text3)' } }, `${p.sessions[0].nEntries} ${p.sessions[0].nEntries === 1 ? 'entry' : 'area entries'}`)) : null,
              // Genuine same-day recount badge (store-window model) — graded helped/hurt; ✓ = confirmed back-office.
              !lastEom ? (() => { const rb = recountBadge(p); return rb ? span({ title: rb.title, style: { fontSize: '9px', fontWeight: 700, color: rb.color, border: `1px solid ${rb.color}`, borderRadius: '4px', padding: '0 5px' } }, rb.label) : null; })() : null,
              // Clear SESSION vs RECOUNT indicator (close-window model, post-override) on EVERY item's top line.
              !lastEom ? (() => { const rb = closeRecountBadge(p, s.loc); return span({ title: rb.title, style: { fontSize: '9px', fontWeight: 700, color: rb.color, border: `1px solid ${rb.muted ? 'var(--bdr2)' : rb.color}`, borderRadius: '4px', padding: '0 5px', opacity: rb.muted ? 0.7 : 1 } }, rb.label); })() : null,
              // Only the $0-verify flag is period-safe. 'held-worse'/'recount-worsened' were cross-day byDay
              // artifacts (they treated the weekly count progression as recounts) — dropped per the finalized model.
              ...((p.flags || []).filter(f => f === 'zero-variance').map(f => span({ key: f, title: 'The binding count posted ≈ $0 variance — statistically improbable; usually the variance just has not posted yet (QSRSoft lag / early lock). Verify.', style: { fontSize: '9px', fontWeight: 700, color: '#38bdf8', border: '1px solid #38bdf8', borderRadius: '4px', padding: '0 5px' } }, '$0 — verify')))),
            itemOpen ? div({ style: { padding: '4px 0 8px 18px' } },
              div({ style: { fontSize: '11px', color: 'var(--text2)', marginBottom: '2px', lineHeight: 1.45 } }, story(p)),
              eventTable(p),
              // ── Owner override of the recount status (Notes 45 #82) — recomputes tallies live ──
              !lastEom ? (() => {
                const curOv = overrides[ovrKey(s.loc, p.wrin)] || 'auto';
                const autoLbl = (() => { const a = p.closeRecount; if (!a || !a.recounted) return 'Session only (no recount)'; const d = a.nRecHurt > a.nRecHelped ? 'hurt' : a.nRecHelped > a.nRecHurt ? 'helped' : 'held'; return `Recount ${d}`; })();
                const OPTS = [['auto', `Auto — ${autoLbl}`], ['none', 'Not a recount (session only)'], ['helped', 'Recount — helped (toward zero)'], ['hurt', 'Recount — hurt (away from zero)']];
                return div({ style: { marginTop: '8px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px dashed var(--bdr2)' } },
                  span({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 } }, '✎ Override status'),
                  h('select', { value: curOv, onClick: e => e.stopPropagation(), onChange: e => setOverride(s.loc, p.wrin, e.target.value),
                    style: { fontSize: '11px', background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '5px', padding: '3px 6px', cursor: 'pointer' } },
                    OPTS.map(([v, l]) => h('option', { key: v, value: v }, l))),
                  curOv !== 'auto' ? span({ style: { fontSize: '10px', color: '#f5bc00', fontWeight: 700 } }, 'manual — overrides detection') : null,
                  curOv !== 'auto' ? h('button', { onClick: e => { e.stopPropagation(); setOverride(s.loc, p.wrin, 'auto'); }, style: { fontSize: '10px', background: 'transparent', color: 'var(--text3)', border: '1px solid var(--bdr2)', borderRadius: '5px', padding: '2px 8px', cursor: 'pointer' } }, 'Reset to auto') : null,
                  span({ style: { fontSize: '9px', color: 'var(--text3)' } }, 'Recomputes the store + district recount tallies live. Saved on this device.'));
              })() : null) : null);
        })) : null);
    })));
}

const VERDICT_TONE = { good: '#4ade80', warn: '#f5bc00', bad: 'var(--crit)', neutral: 'var(--text3)' };
const jMoney = (n) => `$${Math.round(Math.abs(n || 0)).toLocaleString()}`;

// One item's count-cycle "journey": verdict banner → flow summary → verified
// timeline → signals (facts vs clearly-labeled inferences). The visual guide that
// lets a GM see the path of an item and where it went wrong, backed only by ledger
// facts we can point to.
// ── Action-Items provenance (owner req 2026-07-30) ────────────────────────────
// Each diagnosis finding, with its month-over-month variance history nested underneath
// (click to expand) and a pattern chip that classifies the behavior — Within Tolerance /
// High Variance / Fluctuating / Loss Pattern Forming / Inconsistent Count(s). A look-back
// selector tunes the window. Turns a flat "here's the $ this month" list into "is this a
// one-off or a chronic problem, and is it a real-usage loss or a count-integrity artifact?"
const SEV_COLOR = { critical: 'var(--crit)', high: '#f5bc00', medium: '#38bdf8', info: '#64748b', low: '#64748b' };
function PatternChip({ chip, title }) {
  return span({
    title: title || chip.why,
    style: {
      display: 'inline-block', fontSize: '10px', fontWeight: 700, padding: '1px 7px', borderRadius: '9px',
      border: `1px solid ${chip.color}`, color: chip.color, background: `${chip.color}22`, whiteSpace: 'nowrap',
    },
  }, chip.label);
}
function dolStr(v) { const s = v < 0 ? '-' : ''; return `${s}$${Math.abs(Math.round(v || 0)).toLocaleString()}`; }
// Store-message draft body for the active view (2026-08-31) -- one place mapping 'recap'/'full'/
// 'followup' to the right computeDraft() field, so the modal's toggle label, the rendered body,
// and copyDraft() can't drift onto three different fallbacks for the same view.
function bodyForDraftView(draft, view) {
  if (!draft) return '';
  if (view === 'followup') return draft.followupBody || '';
  if (view === 'full') return draft.fullBody || draft.body;
  if (view === 'patterns') return draft.patternsBody || '';
  return draft.recapBody || draft.body;
}

function ActionItemsProvenance({ findings, history, caseSzByWrin = {}, tolerance = 50 }) {
  const [lookback, setLookback] = useState(6);
  const [open, setOpen] = useState({});
  const items = (findings || []).filter(f => (f.severity ?? 0) >= 1); // medium+ (matches actionItems)
  const periodsAsc = useMemo(() => (history?.periods || []).slice(-lookback), [history, lookback]);
  const seriesByWrin = useMemo(
    () => history ? buildItemSeries(history.rows || [], { periodsAsc }) : new Map(),
    [history, periodsAsc]);

  // Collapse to ONE entry per item (owner req 2026-07-30): a single WRIN can trip several checks
  // (variance-50 + raw-items-timing + uom-sanity …), which read as multiple prioritized rows and
  // leave a manager unsure which line to act on. One line = one decision. The PRIMARY finding (most
  // severe, then largest $) is the current result on the surface; the other checks, the pattern, and
  // the month history all move into the expand.
  const entries = useMemo(() => {
    const byWrin = new Map(), out = [];
    for (const f of items) {
      const wrin = f.data?.wrin != null ? String(f.data.wrin) : null;
      if (!wrin) { out.push({ key: `f${out.length}`, wrin: null, primary: f, others: [] }); continue; }
      const e = byWrin.get(wrin);
      if (!e) { const ne = { key: wrin, wrin, primary: f, others: [] }; byWrin.set(wrin, ne); out.push(ne); }
      else {
        const cmp = ((f.severity ?? 0) - (e.primary.severity ?? 0)) || ((f.dollars || 0) - (e.primary.dollars || 0));
        if (cmp > 0) { e.others.push(e.primary); e.primary = f; } else e.others.push(f);
      }
    }
    return out.sort((a, b) => ((b.primary.severity ?? 0) - (a.primary.severity ?? 0)) || ((b.primary.dollars || 0) - (a.primary.dollars || 0)));
  }, [items]);
  if (!entries.length) return null;

  const toggle = (k) => setOpen(o => ({ ...o, [k]: !o[k] }));

  return div({ style: { marginTop: '12px' } },
    div({ style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '8px', flexWrap: 'wrap' } },
      div({ style: { fontSize: '12px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Action items'),
      // Look-back selector — how many periods of history to classify against.
      div({ style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--text3)' }, title: 'How many prior monthly count periods to classify the trend against (one EOM count = one month).' },
        'Look back (months)',
        div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
          [3, 6, 12].map(n => h('button', {
            key: n, onClick: () => setLookback(n),
            title: !history ? 'loading history…' : `last ${n} monthly count periods`,
            disabled: !history,
            style: {
              background: lookback === n ? '#f5bc00' : 'var(--surf3)', color: lookback === n ? '#0f1117' : 'var(--text2)',
              border: 'none', padding: '3px 9px', fontSize: '11px', fontWeight: 700, cursor: history ? 'pointer' : 'default',
            },
          }, n)))),
    ),
    !history && div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '6px' } }, 'Loading item history…'),
    div({ style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
      entries.map((e, i) => {
        const f = e.primary;
        const wrin = e.wrin;
        const it = wrin ? seriesByWrin.get(wrin) : null;
        const series = it?.series || [];
        const cls = series.length ? classifyItemPattern(series, { tolerance }) : null;
        const chips = cls?.chips || [];
        const hasMore = series.length > 0 || e.others.length > 0;
        const isOpen = hasMore && open[e.key];
        const sevColor = SEV_COLOR[f.severityWord] || '#38bdf8';
        const caseSz = wrin ? caseSzByWrin[wrin] : 0;
        return div({ key: e.key, style: { background: 'var(--surf3)', borderRadius: '6px', borderLeft: `3px solid ${sevColor}`, overflow: 'hidden' } },
          // ── ONE line per item: the current result + the action, nothing else on the surface ──
          div({
            onClick: hasMore ? () => toggle(e.key) : undefined,
            style: { display: 'flex', alignItems: 'flex-start', gap: '8px', padding: '6px 9px', cursor: hasMore ? 'pointer' : 'default' },
          },
            hasMore && span({ style: { color: 'var(--text3)', fontSize: '11px', marginTop: '1px', width: '10px', flexShrink: 0 } }, isOpen ? '▾' : '▸'),
            div({ style: { flex: 1, minWidth: 0 } },
              div({ style: { fontSize: '12.5px', color: 'var(--text)' } },
                span({ style: { fontWeight: 700, color: sevColor } }, `[${(f.severityWord || '').toUpperCase()}] `),
                f.title, wrin ? span({ style: { color: 'var(--text3)' } }, ` · WRIN ${wrin}`) : null),
              f.detail && div({ style: { fontSize: '11px', color: 'var(--text3)', marginTop: '1px' } }, f.detail),
              // Surface chips: the single most-actionable pattern chip + a count of other checks —
              // the detail lives in the expand so the row stays one decision.
              (cls?.primary || e.others.length) ? div({ style: { display: 'flex', gap: '4px', marginTop: '4px', flexWrap: 'wrap', alignItems: 'center' } },
                cls?.primary ? h(PatternChip, { key: 'p', chip: cls.primary }) : null,
                e.others.length ? span({ style: { fontSize: '10px', color: 'var(--text3)' } }, `+${e.others.length} more check${e.others.length !== 1 ? 's' : ''}`) : null) : null),
          ),
          // ── Expand: everything else — the other checks, the full pattern, the month history ──
          isOpen && div({ style: { padding: '2px 10px 9px 29px', borderTop: '1px solid var(--bdr)' } },
            e.others.length ? div({ style: { margin: '6px 0 2px' } },
              div({ style: { fontSize: '10.5px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '2px' } }, 'Also flagged'),
              e.others.map((o, j3) => div({ key: j3, style: { fontSize: '11px', color: 'var(--text2)', margin: '1px 0' } },
                span({ style: { color: SEV_COLOR[o.severityWord] || 'var(--text3)', fontWeight: 700 } }, `${(o.severityWord || '').toUpperCase()} `),
                `${o.title} — ${o.detail}`))) : null,
            chips.length > 1 ? div({ style: { display: 'flex', gap: '4px', margin: '6px 0 2px', flexWrap: 'wrap' } },
              chips.map(c => h(PatternChip, { key: c.id, chip: c }))) : null,
            cls?.primary && div({ style: { fontSize: '11px', color: cls.primary.color, margin: '6px 0 4px' } },
              `${cls.primary.label}: ${cls.primary.why}`),
            series.length ? h('table', { style: { borderCollapse: 'collapse', width: '100%', fontSize: '11px' } },
              h('thead', null, h('tr', null,
                ['Period', 'Variance $', 'Qty', caseSz > 0 ? 'Cases' : null].filter(Boolean).map(hd =>
                  h('th', { key: hd, style: { textAlign: hd === 'Period' ? 'left' : 'right', padding: '2px 6px', borderBottom: '1px solid var(--bdr)', color: 'var(--text3)', fontWeight: 600 } }, hd)))),
              h('tbody', null, series.map((p, j2) => {
                const worst = Math.abs(p.dol) === Math.max(...series.map(x => Math.abs(x.dol)));
                return h('tr', { key: p.period, style: { background: worst && series.length > 1 ? 'rgba(244,63,94,.08)' : 'transparent' } },
                  h('td', { style: { padding: '2px 6px', color: 'var(--text2)' } }, p.period),
                  h('td', { style: { padding: '2px 6px', textAlign: 'right', fontWeight: 700, color: p.dol < -tolerance ? 'var(--crit)' : p.dol > tolerance ? '#fbbf24' : 'var(--text2)' } }, dolStr(p.dol)),
                  h('td', { style: { padding: '2px 6px', textAlign: 'right', color: 'var(--text3)' } }, (p.qty || 0).toLocaleString(undefined, { maximumFractionDigits: 1 })),
                  caseSz > 0 ? h('td', { style: { padding: '2px 6px', textAlign: 'right', color: 'var(--text3)' } }, (Math.abs(p.qty) / caseSz).toFixed(2)) : null);
              }))) : (wrin ? div({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'No prior-period history for this item.') : null)),
        );
      })),
  );
}

export function ItemJourneyView({ journey: j, onAskSage }) {
  const [laneFilter, setLaneFilter] = useState(null); // click a flow chip to drill into that lane's events
  if (!j) return null;
  const inWindow = (when) => j.windowStart != null && when != null && when >= j.windowStart;
  const flowChips = [['received', j.totals.received], ['used', j.totals.used], ['waste', j.totals.waste], ['transfer', j.totals.transfer]]
    .filter(([, q]) => q > 0.0001);
  const shownEvents = laneFilter ? j.events.filter(e => e.lane === laneFilter) : j.events;
  const toggleLane = (lane) => setLaneFilter(f => f === lane ? null : lane);
  return div({ style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
    // verdict banner
    div({ style: { padding: '10px 12px', borderRadius: '8px', background: 'var(--surf2)', borderLeft: `4px solid ${VERDICT_TONE[j.verdict.tone]}` } },
      div({ style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' } },
        div({ style: { flex: 1 } },
          div({ style: { fontWeight: 700, color: 'var(--text)', fontSize: '13.5px' } }, j.descr || j.wrin),
          div({ style: { fontSize: '11px', color: 'var(--text3)', margin: '1px 0 5px' } },
            [j.wrin && `WRIN ${j.wrin}`, j.itemClass, j.uom].filter(Boolean).join('  ·  '))),
        // Per-item curated SAGE prompt (backlog §6 "CoachQ curated prompts") -- same window.
        // __MF_SAGE_SEED__ + mf:open-sage mechanism askSageWaste/the FOB-report button already
        // use, one drill-down level deeper: this single item's own verdict/variance/signals,
        // not the whole store's waste picture or FOB report.
        onAskSage && h('button', {
          onClick: () => onAskSage(j),
          title: 'Open SAGE with this item\'s own count-cycle read — verified facts + likely causes',
          style: { flexShrink: 0, background: 'none', color: 'var(--accent,#f5bc00)', border: '1px solid var(--accent,#f5bc00)', borderRadius: '5px', padding: '1px 7px', fontSize: '10px', fontWeight: 700, cursor: 'pointer' },
        }, '🧠 Ask SAGE')),
      div({ style: { fontSize: '13px', color: VERDICT_TONE[j.verdict.tone], fontWeight: 600 } }, j.verdict.text)),

    // Variance reconciliation (Note 30 A3 / Notes 36) — the authoritative Variance Stat report
    // figure, framed as ONE "Variance" with Qty and $ sub-values, plus an explicit
    // matches-the-report? check for BOTH: $ (report vs the count-cycle $ total) and Qty
    // (report units vs the ledger/register net count units from the most-recent data).
    (j.reportDollars != null || j.reportUnits != null) && (() => {
      const rd = j.reportDollars, ru = j.reportUnits, jd = j.netCountDollars, ju = j.netCountUnits;
      const dDiff = (rd != null && jd != null) ? Math.abs(rd - jd) : null;   // $ tie-out
      const qDiff = (ru != null && ju != null) ? Math.abs(ru - ju) : null;   // qty tie-out
      const dTies = dDiff != null && dDiff < 1;
      const qTies = qDiff != null && qDiff < 0.5;
      // Overall Y/N: every comparison we HAVE must tie. (If only one side is available, judge on it.)
      const checks = [dDiff != null ? dTies : null, qDiff != null ? qTies : null].filter(v => v != null);
      const allTie = checks.length > 0 && checks.every(Boolean);
      const cs = (j.caseSz && Math.abs(ru || 0) >= j.caseSz) ? ` (≈ ${(ru / j.caseSz).toFixed(2)} cs)` : '';
      const lbl = (t) => span({ style: { fontSize: '9.5px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', fontWeight: 700, marginRight: '3px' } }, t);
      return div({ style: { padding: '8px 12px', borderRadius: '8px', background: 'var(--surf3)', border: '1px solid var(--bdr)' } },
        div({ style: { display: 'flex', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' } },
          span({ style: { fontSize: '11px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: 700 } }, 'Variance (Stat report)'),
          rd != null && span(null, lbl('$'), span({ style: { fontSize: '14px', fontWeight: 800, color: rd < 0 ? 'var(--crit)' : '#4ade80' } }, `${rd < 0 ? '-' : '+'}${jMoney(rd)}`)),
          ru != null && Math.abs(ru) >= 0.5 && span(null, lbl('Qty'), span({ style: { fontSize: '13px', fontWeight: 700, color: 'var(--text2)' } }, `${ru > 0 ? '+' : ''}${Math.round(ru).toLocaleString()}${j.uom ? ` ${j.uom}` : ''}${cs}`))),
        checks.length > 0 && div({ style: { fontSize: '11px', marginTop: '4px', color: allTie ? '#4ade80' : '#f5bc00' } },
          allTie
            ? `✓ Variance matches report (${[dDiff != null ? '$' : null, qDiff != null ? 'qty' : null].filter(Boolean).join(' + ')} tie out to the ledger).`
            : `⚠ Doesn't fully match — ${[
                dDiff != null && !dTies ? `$ off by ${jMoney(dDiff)} (ledger ${jd < 0 ? '-' : '+'}${jMoney(jd)})` : null,
                qDiff != null && !qTies ? `qty off by ${Math.round(qDiff).toLocaleString()}${j.uom ? ` ${j.uom}` : ''} (ledger ${ju > 0 ? '+' : ''}${Math.round(ju).toLocaleString()})` : null,
              ].filter(Boolean).join('; ')}; the raw-item ledger may not cover every count for this item.`));
    })(),

    // flow summary — clickable chips drill the timeline into that lane's events
    flowChips.length > 0 && div({ style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } },
      flowChips.map(([lane, q]) => {
        const active = laneFilter === lane;
        return h('button', {
          key: lane, title: `${LANE_META[lane].hint} — click to see these events`, onClick: () => toggleLane(lane),
          style: { fontSize: '11px', fontWeight: 600, padding: '3px 8px', borderRadius: '5px', cursor: 'pointer', border: `1px solid ${LANE_META[lane].color}`, color: active ? '#0f1117' : LANE_META[lane].color, background: active ? LANE_META[lane].color : 'var(--surf3)' },
        }, `${LANE_META[lane].label}: ${Math.round(q).toLocaleString()}`);
      }),
      laneFilter && h('button', { onClick: () => setLaneFilter(null), style: { fontSize: '11px', color: 'var(--text3)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' } }, 'clear')),

    // timeline — every ledger event, chronological, count window shaded
    (() => {
      const qtyLabel = 'Qty' + (j.uom ? ` (${j.uom})` : '');
      const hcell = (t, w, right) => span({ style: { fontSize: '9.5px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', fontWeight: 700, minWidth: w, flex: w == null ? 1 : undefined, textAlign: right ? 'right' : 'left' } }, t);
      const fmtQty = (n) => `${n > 0 ? '+' : ''}${Math.round(n).toLocaleString()}`;
      // Same case-pack suffix as the reconciliation box above (`cs`, line ~1299) -- never replaces
      // the raw qty, just adds the case-converted read alongside it (backlog-master §6).
      const csOf = (n) => (j.caseSz && Math.abs(n || 0) >= j.caseSz) ? ` (≈ ${(n / j.caseSz).toFixed(2)} cs)` : '';
      return div(null,
        div({ style: { fontSize: '11px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '6px' } },
          laneFilter ? `${LANE_META[laneFilter].label} events` : 'Count-cycle timeline',
          laneFilter && span({ style: { textTransform: 'none', letterSpacing: 0, marginLeft: '6px', color: 'var(--text3)' } }, `(${shownEvents.length})`),
          !laneFilter && j.netCountUnits != null && Math.abs(j.netCountUnits) >= 0.5 && span({ style: { textTransform: 'none', letterSpacing: 0, marginLeft: '8px', color: j.netCountUnits < 0 ? 'var(--crit)' : '#4ade80', fontWeight: 700 } },
            `net count variance ${fmtQty(j.netCountUnits)}${csOf(j.netCountUnits)}${j.uom ? ` ${j.uom}` : ' units'}`)),
        shownEvents.length === 0
          ? div({ style: { fontSize: '12px', color: 'var(--text3)' } }, laneFilter ? `No ${LANE_META[laneFilter].label.toLowerCase()} events for this item.` : 'No ledger movement recorded for this item this period.')
          : div(null,
            // column headers
            div({ style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 8px 4px', borderBottom: '1px solid var(--bdr)' } },
              span({ style: { width: '9px', flexShrink: 0 } }), hcell('Date / time', '104px'), hcell('Type', '68px'), hcell('Detail', null), hcell(qtyLabel, '70px', true), hcell('$ variance', '62px', true)),
            div({ style: { display: 'flex', flexDirection: 'column', gap: '2px', marginTop: '2px' } },
              shownEvents.map((e, i) => {
                const m = LANE_META[e.lane];
                const win = inWindow(e.when);
                const qtyVal = e.isCount ? e.unitVar : e.qty; // count rows show the counted unit variance
                return div({ key: i, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px', borderRadius: '6px', background: e.isCount ? 'var(--surf2)' : 'transparent', border: e.isCount ? `1px solid ${m.color}55` : '1px solid transparent' } },
                  span({ style: { width: '9px', height: '9px', borderRadius: e.isCount ? '2px' : '50%', background: m.color, flexShrink: 0, transform: e.isCount ? 'rotate(45deg)' : 'none' } }),
                  span({ style: { fontSize: '11.5px', color: 'var(--text3)', minWidth: '104px', fontVariantNumeric: 'tabular-nums' } },
                    e.dt || '—',
                    // Count TIME (Notes 36): when a count was entered — a count logged right at
                    // cutoff, or re-entered late, is a tell for a padded/fixed count. Emphasized on counts.
                    e.tm ? span({ style: { color: e.isCount ? '#f5bc00' : 'var(--text3)', marginLeft: '5px', fontWeight: e.isCount ? 700 : 400 }, title: e.isCount ? 'time this count was entered' : 'entry time' }, e.tm) : null,
                    win && span({ style: { color: '#f5bc00', marginLeft: '4px' }, title: 'inside the count window' }, '●')),
                  span({ style: { fontSize: '12px', color: 'var(--text2)', minWidth: '68px', fontWeight: e.isCount ? 700 : 500 } }, m.label),
                  span({ style: { fontSize: '12px', color: 'var(--text)', flex: 1 } },
                    e.isCount ? `count${e.manager ? ` · ${e.manager}` : ''}` : (e.invoice || '')),
                  span({ style: { fontSize: '12px', minWidth: '70px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: e.isCount ? 700 : 500, color: qtyVal == null ? 'var(--text3)' : e.isCount ? (qtyVal < 0 ? 'var(--crit)' : '#4ade80') : 'var(--text2)' } },
                    qtyVal == null ? '—' : fmtQty(qtyVal) + csOf(qtyVal)),
                  span({ style: { fontSize: '12px', fontWeight: 700, minWidth: '62px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: (e.isCount && e.dollars != null && Math.abs(e.dollars) >= 1) ? (e.dollars < 0 ? 'var(--crit)' : '#4ade80') : 'var(--text3)' } },
                    (e.isCount && e.dollars != null && Math.abs(e.dollars) >= 1) ? `${e.dollars < 0 ? '-' : '+'}${jMoney(e.dollars)}` : '—'));
              }))));
    })(),

    // signals — facts first (verified), then inferences (clearly labeled)
    j.signals.length > 0 && div(null,
      div({ style: { fontSize: '11px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '6px' } }, 'What the data shows'),
      div({ style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
        j.signals.map((s, i) => div({
          key: i,
          style: { fontSize: '12.5px', color: 'var(--text)', padding: '6px 9px', borderRadius: '6px', background: 'var(--surf3)', borderLeft: `3px solid ${s.kind === 'fact' ? '#4ade80' : '#38bdf8'}` },
        },
          span({ style: { fontWeight: 700, color: s.kind === 'fact' ? '#4ade80' : '#38bdf8', marginRight: '6px' } },
            s.kind === 'fact' ? '✓ Verified' : '💡 Likely — check'),
          s.text)))),
    div({ style: { fontSize: '10.5px', color: 'var(--text3)', fontStyle: 'italic' } },
      '✓ Verified = read directly from the item ledger.  💡 Likely = a data-backed read to confirm on-site.'));
}

// The 6 controllable FOB components (keys match fobByStore output).
const FOB_COMPONENTS = [
  ['comp', 'Comp Waste'], ['raw', 'Raw Waste'], ['cond', 'Condiments'],
  ['emp', 'Emp/Mgr'], ['statv', 'Stat Var'], ['unex', 'Unexplained'],
];
// Component → its target key in DEFAULT_TARGETS (all fractions of sales). Opportunity/hot is measured
// vs a component's OWN target, not raw $ or district rate (Condiments is structurally large — Notes 38).
const FOB_COMP_TGT = { comp: 'tCompWaste', raw: 'tRawWaste', cond: 'tCondiment', emp: 'tEmpFood', statv: 'tStatLoss', unex: 'tUnex' };

// FOB multi-location variance matrix (feature seed-fob-p): side-by-side component
// breakdown across stores, so the owner can see WHERE food-cost overruns originate.
// District comparison is dollar-weighted (Σ$ ÷ Σsales — never average averages).
// Outlier = a store's component runs >1.5× the district rate (and is material);
// each store's single biggest component is flagged ▸ as its primary driver.
// `monthlyOverrideFor(loc, period)` -- passed down from EOMDashboardPanel's own monthly_targets
// state (2026-08-31 fix), spread over DEFAULT_TARGETS below so this matrix stops showing the
// hardcoded constants.js seed once the owner has uploaded a fresher monthly target. `period`
// is this matrix's OWN period (the caller's `rows` are already period-scoped) -- never re-derive
// which month from `rows` itself.
function FobVarianceMatrix({ rows, showDollars, sortKey, onSort, period, monthlyOverrideFor }) {
  const withFob = rows.filter(r => r.components && r.components.sales > 0);
  const tot = { sales: 0, fob: 0 }; FOB_COMPONENTS.forEach(([k]) => tot[k] = 0);
  withFob.forEach(r => { const c = r.components; tot.sales += c.sales; tot.fob += c.fob || 0; FOB_COMPONENTS.forEach(([k]) => tot[k] += c[k] || 0); });
  const distPct = k => tot.sales ? tot[k] / tot.sales : 0;
  const ratePct = (c, k) => (c[k] || 0) / (c.sales || 1);
  const tgOf = loc => ({ ...(DEFAULT_TARGETS[unpad(loc)] || {}), ...((monthlyOverrideFor && monthlyOverrideFor(loc, period)) || {}) });
  // Per-component target + over/under (pp) vs a store's OWN target — over target = worse food cost
  // (owner Notes 38: measure vs target, not raw rate/$). District target = sales-weighted.
  const tgtOf = (loc, k) => { const t = tgOf(loc)[FOB_COMP_TGT[k]]; return t != null ? Number(t) : null; };
  const overTgt = (loc, k, c) => { const t = tgtOf(loc, k); return t == null ? null : (ratePct(c, k) - t) * 100; };
  const distTgt = k => { let n = 0, d = 0; for (const r of withFob) { const t = tgtOf(r.loc, k); if (t != null) { n += t * r.components.sales; d += r.components.sales; } } return d ? n / d : null; };
  const fobTgtOfM = loc => { const t = tgOf(loc).tFOBTarget; return t != null ? Number(t) : null; };
  const distFobTgt = (() => { let n = 0, d = 0; for (const r of withFob) { const t = fobTgtOfM(r.loc); if (t != null) { n += t * r.components.sales; d += r.components.sales; } } return d ? n / d : null; })();
  const driverOf = c => FOB_COMPONENTS.map(([k]) => [k, ratePct(c, k)]).sort((a, b) => b[1] - a[1])[0][0];
  const cell = (c, k) => showDollars ? money(c[k] || 0) : pct2(ratePct(c, k));

  const sorted = withFob.slice().sort((a, b) => {
    if (sortKey === 'name') return a.name.localeCompare(b.name);
    if (sortKey === 'fob') return (b.components.fobPct || 0) - (a.components.fobPct || 0);
    return ratePct(b.components, sortKey) - ratePct(a.components, sortKey);
  });
  if (withFob.length === 0) return div({ style: { padding: '20px', textAlign: 'center', color: 'var(--text3)', fontSize: '13px' } }, 'No FOB data for the stores in this filter yet.');

  const th = (key, label, tip) => h('th', {
    key, title: tip || `Sort by ${label}`, onClick: () => onSort(key),
    style: { padding: '7px 8px', borderBottom: '1px solid var(--bdr)', whiteSpace: 'nowrap', cursor: 'pointer', textAlign: key === 'name' ? 'left' : 'right', color: sortKey === key ? '#f5bc00' : 'var(--text3)' },
  }, label + (sortKey === key ? ' ▾' : ''));

  return div(null,
    h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
      h('thead', null, h('tr', { style: { fontSize: '10.5px', textTransform: 'uppercase', letterSpacing: '.03em' } },
        th('name', 'Store'), th('fob', 'FOB %', 'Σ components ÷ sales'),
        ...FOB_COMPONENTS.map(([k, label]) => th(k, label)))),
      h('tbody', null,
        sorted.map(r => {
          const c = r.components;
          const drv = driverOf(c);
          return h('tr', { key: r.loc, style: { borderBottom: '1px solid var(--bdr)' } },
            h('td', { style: { padding: '6px 8px', color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap' } },
              r.name, span({ style: { fontSize: '9px', color: r.org === 'emerald' ? '#38bdf8' : '#f5bc00', marginLeft: '5px' } }, r.org === 'emerald' ? 'FL' : 'OK')),
            h('td', { style: { padding: '6px 8px', textAlign: 'right', fontWeight: 700, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, pct2(c.fobPct)),
            ...FOB_COMPONENTS.map(([k]) => {
              const dPp = overTgt(r.loc, k, c);           // pp over(+)/under(−) this store's target
              const t = tgtOf(r.loc, k);
              const over = dPp != null && dPp > 0.01, under = dPp != null && dPp < -0.01;
              return h('td', {
                key: k,
                title: t != null ? `${(ratePct(c, k) * 100).toFixed(2)}% vs tgt ${(t * 100).toFixed(2)}% (${dPp >= 0 ? '+' : ''}${dPp.toFixed(2)}pp)` : `${(ratePct(c, k) * 100).toFixed(2)}% — no target set`,
                style: {
                  padding: '6px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
                  color: over ? 'var(--crit)' : under ? '#4ade80' : 'var(--text2)', fontWeight: over ? 700 : 400,
                  background: over ? 'rgba(244,63,94,.08)' : 'transparent',
                },
              }, k === drv && span({ title: 'biggest component for this store', style: { color: '#f5bc00', marginRight: '3px' } }, '▸'), cell(c, k));
            }));
        }),
        // district dollar-weighted actual row
        h('tr', { style: { borderTop: '2px solid var(--bdr2)', background: 'var(--surf2)' } },
          h('td', { style: { padding: '7px 8px', color: 'var(--text)', fontWeight: 700 } }, `District (${withFob.length})`),
          h('td', { style: { padding: '7px 8px', textAlign: 'right', fontWeight: 700, color: 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, pct2(tot.sales ? tot.fob / tot.sales : null)),
          ...FOB_COMPONENTS.map(([k]) => h('td', { key: k, style: { padding: '7px 8px', textAlign: 'right', fontWeight: 700, color: 'var(--text3)', fontVariantNumeric: 'tabular-nums' } },
            showDollars ? money(tot[k]) : pct2(distPct(k))))),
        // TARGET row (sales-weighted) — the "vs target" reference (owner Notes 38)
        h('tr', { style: { background: 'var(--surf)' } },
          h('td', { style: { padding: '6px 8px', color: 'var(--text3)', fontWeight: 600, fontStyle: 'italic' } }, 'Target (wtd)'),
          h('td', { style: { padding: '6px 8px', textAlign: 'right', color: 'var(--text3)', fontVariantNumeric: 'tabular-nums' } }, pct2(distFobTgt)),
          ...FOB_COMPONENTS.map(([k]) => { const dt = distTgt(k); const dPp = (dt != null && distPct(k) != null) ? (distPct(k) - dt) * 100 : null;
            return h('td', { key: k, style: { padding: '6px 8px', textAlign: 'right', color: 'var(--text3)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
              dt != null ? pct2(dt) : '—', dPp != null ? span({ style: { fontSize: '9px', color: dPp > 0.01 ? 'var(--crit)' : '#4ade80', marginLeft: '4px' } }, `${dPp >= 0 ? '+' : ''}${dPp.toFixed(2)}`) : null); })))),
    div({ style: { fontSize: '10.5px', color: 'var(--text3)', fontStyle: 'italic', marginTop: '8px' } },
      '▸ = store’s largest component.  Red = OVER its target · green = under.  Target row = sales-weighted target per component (± = district vs target).  Click a column to sort.'));
}

// ── Scoreboard status model — a store advances left→right as the owner works it ──
// bucket from the auto count % (believesDone ≥90%) + the human check-offs (diagnosis /
// comms). Priority is right-most-wins so a reviewed+comms store reads as "comms sent".
const SB_PILL = {
  notstarted: { t: 'Not started',     c: 'var(--text3)', bg: 'var(--surf3)' },
  counting:   { t: 'Counting',        c: '#38bdf8',      bg: 'rgba(56,189,248,.12)' },
  ready:      { t: 'Ready to review', c: '#f5bc00',      bg: 'rgba(245,188,0,.16)' },
  reviewed:   { t: 'Reviewed',        c: '#4ade80',      bg: 'rgba(74,222,128,.12)' },
  comms:      { t: 'Comms sent',      c: '#a78bfa',      bg: 'rgba(167,139,250,.14)' },
};
const SB_ORDER = { ready: 0, counting: 1, notstarted: 2, reviewed: 3, comms: 4 };
function sbBucket(r) {
  if ((r.comms || 'none') !== 'none') return 'comms';
  if ((r.diagnosis || 'pending') !== 'pending') return 'reviewed';
  if (r.prog.believesDone) return 'ready';
  if (((r.prog.earlyPctCounted ?? r.prog.pctCounted) || 0) > 0.01) return 'counting';
  return 'notstarted';
}

// Dispatch #98 — the four top summary tiles + By-Class row, extracted to their own component
// so the mode branch that picks EOM-basis (summary/classSummary/inWindow) vs Count Cycle-basis
// (cycleSummary, cadenceByLoc/qsr_onhand — dispatch #97) numbers is the thing a test renders
// DIRECTLY, not re-derived from an isolated calc function. Before this fix these two blocks
// rendered unconditionally off summary/classSummary/inWindow regardless of `mode` — the exact
// call-site bug this dispatch fixes, per CLAUDE.md's "engine right but not wired in" trap.
// mode==='eom'/'scoreboard' path is BYTE-FOR-BYTE the pre-fix markup — additive only.
export function SummaryTiles({ mode, summary, cycleSummary, classSummary, inWindow, hasRows }) {
  const tiles = mode === 'progress'
    ? [['Stores reporting', cycleSummary.n, 'Stores with on-hand count data this period'],
       ['On track (weekly)', `${cycleSummary.nOnTrack}/${cycleSummary.n}`, 'Last qualifying Food+Condiment session ≥98% within the last 8 days'],
       ['Avg weekly F+C complete', pct(cycleSummary.avg), 'Item-weighted Food+Condiment coverage of each store\'s current attempt this period'],
       ['Overdue (≥8d)', cycleSummary.nNever ? `${cycleSummary.nOverdue} (+${cycleSummary.nNever} never)` : String(cycleSummary.nOverdue), 'Stores with no qualifying full weekly count in ≥8 days; "never" = none on record this period']]
    : [['Stores reporting', summary.n],
       ['Believe done (≥90%)', `${summary.done}/${summary.n}`],
       ['Avg count complete', pct(summary.avg)],
       ['Count window', inWindow ? 'OPEN' : 'not yet']];
  const classRow = mode === 'progress' ? cycleSummary.classSummary : classSummary;
  return h(React.Fragment, null,
    // summary tiles — EOM/Scoreboard basis (summary/inWindow) UNCHANGED; Count Cycle (mode ===
    // 'progress') swaps to cycleSummary instead of showing EOM's frozen tiles while a different
    // tab is selected. Own labels/thresholds per tile — "On track"/"Overdue" reuse
    // CadenceMonitor's own 8d bar (cadenceStatusOf), not EOM's believesDone/90%; "Count window"
    // has no EOM-style single open/closed window for a rolling weekly cadence, so it's replaced
    // with the overdue count the table already flags.
    div({ style: { display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' } },
      tiles.map(([label, val, ttl], i) =>
        div({ key: i, title: ttl, style: { flex: '1 1 160px', background: 'var(--surf2)', border: '1px solid var(--bdr)', borderRadius: '8px', padding: '12px 14px' } },
          div({ style: { fontSize: '11px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, label),
          div({ style: { fontSize: '22px', fontWeight: 700, color: 'var(--text)', marginTop: '4px' } }, String(val))))),

    // Completion BY CLASS (owner req) — Food + Condiment (profit drivers) emphasized; Non-Product
    // is a last-day class so a low % early is expected. Shown for the count-progress modes.
    // Count Cycle swaps to cycleSummary.classSummary (Food/Condiment only — the only two classes
    // weekly cadence ever checks, dispatch #97) instead of EOM's r.prog-basis classSummary
    // (dispatch #98); same {k,label,fob,pct,doneStores,n} shape so this render logic is untouched.
    hasRows && div({ style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px', alignItems: 'stretch' } },
      span({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', alignSelf: 'center', marginRight: '2px' } }, 'By class:'),
      classRow.map(c => {
        const p = c.pct;
        const col = p == null ? 'var(--text3)' : p >= 0.98 ? '#4ade80' : p >= 0.5 ? '#f5bc00' : (c.k === 'nonproduct' && !inWindow) ? 'var(--text3)' : '#64748b';
        const title = mode === 'progress'
          ? `${c.label}: item-weighted current-attempt coverage across stores with data this period — same 98% bar as EOM.`
          : c.k === 'nonproduct' ? 'Non-Product is counted the LAST day — low early is expected' : c.fob ? 'FOB profit driver — count first' : '';
        return div({ key: c.k, title, style: { flex: '1 1 130px', border: `1px solid ${c.fob ? 'rgba(245,188,0,.4)' : 'var(--bdr)'}`, borderLeft: `3px solid ${col}`, borderRadius: '8px', padding: '8px 10px', background: c.fob ? 'rgba(245,188,0,.06)' : 'var(--surf2)' } },
          div({ style: { fontSize: '10px', color: c.fob ? '#f5bc00' : 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', fontWeight: c.fob ? 700 : 400 } }, c.label + (c.fob ? ' ★' : '')),
          div({ style: { fontSize: '20px', fontWeight: 700, color: 'var(--text)', marginTop: '2px' } }, p == null ? '—' : pct(p)),
          div({ style: { fontSize: '10px', color: 'var(--text3)' } }, `${c.doneStores}/${c.n} stores done`));
      })));
}

// initialMode — dispatch #189: one-shot deep-link target for the old `?panel=count-cycle`
// route (retired, folded into this panel's Count Cycle tab). null for every ordinary open;
// App.js sets it to 'compliance' only when redirecting a legacy count-cycle link, same
// one-shot-prop pattern as PerformanceReviewsPanel's initialTab/initialCustomizeSection.
// Roles this app scopes to a SINGLE store (permissions.js DEFAULT_ROLES: analytics.district:false,
// analytics.store:true, "Own store only" per CLAUDE.md's RBAC table) — the audience for the
// promoted single-store recap default view below (owner req, 2026-09-27), as opposed to VP/DO/OM/
// AS/Admin/Owner, who keep the existing multi-store Scoreboard/Cadence landing untouched.
// 'manager' added 2026-09-28 (owner: "Narrower fix, store specific at that level unless overridden
// in settings") — this panel's own registry perm (panel-registry.js) widened from
// 'analytics.district' to 'analytics.store' in the same pass so manager/gm/sm_am_dm can reach it
// at all; 'manager' defaults to this SAME single-store treatment rather than the full district
// dashboard. The override lever is already free: accessibleLocs resolving to more than one
// location (or null/unrestricted) falls through to the ordinary multi-store landing below for
// ANY role in this set, manager included — an admin widens a specific manager's own
// accessible_locs (Settings/user management) to grant broader access, no new toggle needed.
const SINGLE_STORE_ROLES = new Set(['gm', 'sm_am_dm', 'manager']);

export function EOMDashboardPanel({ stores, ds, settings, onClose, initialMode, initialStore, userRole, accessibleLocs, onOpenModal, ownerPreview = false, ownerName = '' }) {
  // The signed-in GM/SM-AM-DM's own store, resolved from their profile's accessible_locs (the
  // established RBAC scoping field, per CLAUDE.md — this is the first client-side reader of it;
  // see App.js's profile fetch). Only resolves for a SINGLE-STORE role scoped to EXACTLY one
  // location — a multi-store accessible_locs list, or accessibleLocs===null (unrestricted, every
  // profile that has ever existed in production), correctly falls through to the existing
  // multi-store landing so Supervisor/DO/Admin/Owner behavior is unchanged.
  const singleStoreLoc = (userRole && SINGLE_STORE_ROLES.has(userRole) && Array.isArray(realLocs(accessibleLocs)) && realLocs(accessibleLocs).length === 1)
    ? realLocs(accessibleLocs)[0] : null;
  const [period, setPeriod] = useState(defaultPeriod());   // early-month → prior month's EOM (still closing)
  // ALL monthly_targets overrides, every period -- `ds.allMonthlyTargets` is already loaded ONCE
  // at the App.js level (App.js:1523) and passed to every panel via `ds`, same source
  // eom-supervisor.js's own computeStoreEOM() already reads (its `mt` lookup) -- no separate
  // fetch needed here (2026-08-31 fix, simplified from an earlier redundant loadAllMonthlyTargets()
  // call in this panel). NOT keyed to the panel's own selected `period`, because at least one
  // consumer (fobReport below) computes its own `reportPeriod` that can differ from `period`
  // (falls back to the last period with real FOB data when the current month's MTD is still all
  // zero) -- a period-keyed lookup would silently mismatch that report's actual displayed month.
  // Keys by 'YEAR-MONTH' with a NON-padded month (e.g. "2026-9"), matching review-engine.js's
  // mergedTargetsForLocMonth's own key convention exactly.
  const monthlyOverrideFor = useCallback((loc, periodStr) => {
    const m = /^(\d{4})-0?(\d{1,2})$/.exec(periodStr || '');
    if (!m) return null;
    const bucket = ds?.allMonthlyTargets?.[`${m[1]}-${+m[2]}`];
    return (bucket && (bucket[unpad(loc)] || bucket[String(loc)])) || null;
  }, [ds]);
  // dispatch #225 Task 4 — real month picker: every period that actually has qsr_onhand/
  // eom_count_status data, no arbitrary cap (replaces the old hardcoded "last 4 months"
  // recentPeriods(4), which is kept below only as the graceful loading-state placeholder before
  // the real list arrives, never as the final list). Fetched once per panel mount (empty deps),
  // not on every period change — loadEomPeriods() itself is the one-time full-history scan.
  const [fetchedPeriods, setFetchedPeriods] = useState(null); // null = still loading
  useEffect(() => {
    let alive = true;
    loadEomPeriods().then(list => { if (alive && list && list.length) setFetchedPeriods(list); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const periods = useMemo(() => {
    const list = fetchedPeriods || recentPeriods(4);
    // The currently-selected period must always be a valid <select> option, even if it has no
    // data yet (e.g. defaultPeriod() picked a brand-new month with no onhand snapshot posted
    // yet) — never let the dropdown show a value that isn't one of its own options.
    return list.includes(period) ? list : [period, ...list].sort().reverse();
  }, [fetchedPeriods, period]);
  const [loading, setLoading] = useState(true);
  const [onHand, setOnHand] = useState([]);
  // Prior period's on-hand rows — ONLY used to detect which WRINs are new to a store's active
  // universe this period (diffNewWrins(), count-cycle.js), so a brand-new product isn't held
  // against this period's weekly-count completeness (owner-directed 2026-10-11). Not used for
  // anything else; keep it out of byLoc/the rest of this panel's state.
  const [prevOnHand, setPrevOnHand] = useState([]);
  // #211 free perf win: was its own loadQsrFob() re-fetch of the full unscoped ~13k-row table
  // on EVERY period change (not just on panel open), duplicating what App.js already loads
  // once at startup into ds.qsrFobRows (same pattern above-store-onepager.js already uses,
  // :82) — both are the same full table, loadQsrFob() takes no period argument either, and
  // App.js's own call uses the same default 500-day window, so reading the copy carries no
  // truncation risk. Read-the-copy-THEN-fall-back, not read-the-copy unconditionally: ds.
  // qsrFobRows can still be empty if startup hasn't finished yet or the user deep-links
  // straight into this panel, so only fetch our own when the copy genuinely isn't there —
  // the owner's own stated pattern ("probably fine not to load unless data is unavailable
  // from cloud in session and then the item needing it pulls what it needs to render").
  //
  // PM review on the first version of this fix (2026-08-12): a plain "read the copy, default
  // to []" is a live regression if the copy never arrives — App.js's startup loader only calls
  // setDs when qsrFobRows.length>0 and swallows failures with a console.warn, so a failed or
  // still-in-flight startup load left this panel with fobRows:[] FOREVER, no retry, and
  // `loading` (driven by the other 7 loads) would flip false while FOB was still genuinely
  // unresolved — a food-cost panel presenting an affirmative "no FOB data" on an unresolved
  // load, the exact #192 P0 failure shape (FOB Report's false "clean ✓" on 0 stores). Fixed by
  // holding a distinct fobPending state (v4.870 rule — RegisterAuditTab's same "Loading…" vs
  // wrong "No data" distinction) so pending and genuinely-empty can never look the same.
  const dsFob = (ds && ds.qsrFobRows) || null;
  const [fobFallback, setFobFallback] = useState(null); // null = pending/not attempted
  useEffect(() => {
    if (dsFob && dsFob.length) return;   // copy is good — no fetch, this is the win
    let live = true;
    loadQsrFob().then(r => { if (live) setFobFallback(r || []); })
                .catch(() => { if (live) setFobFallback([]); });
    return () => { live = false; };
  }, [dsFob]);
  const fobRows    = (dsFob && dsFob.length) ? dsFob : (fobFallback || []);
  // The rows every FOB % on this panel reads: sales base filled in, newest Operations Report snapshot added (fob-current.js). The day-by-day
  // trace and recount analysis keep the raw rows, since they difference consecutive days.
  const fobNow     = useMemo(() => currentFobRows(ds, fobRows), [ds, fobRows]);
  const fobPending = !(dsFob && dsFob.length) && fobFallback === null;
  const [statusMap, setStatusMap] = useState({}); // loc -> saved eom_count_status
  const [saving, setSaving] = useState('');
  const [draft, setDraft] = useState(null); // { loc, name, subject, body, rows, uncounted } for the comms modal
  const [copied, setCopied] = useState(false);
  const [draftText, setDraftText] = useState(false); // false = table view, true = raw text view
  // 'recap' (default) | 'full' | 'followup' (2026-08-31 -- routine maintenance, split out of Full).
  const [draftView, setDraftView] = useState('recap');
  const [shareMsg, setShareMsg] = useState('');      // transient result of "Share link" (URL copied / error)
  const [wasteOpen, setWasteOpen] = useState(false); // Waste-analysis scan modal (Notes 40 #2)
  const [wasteScan, setWasteScan] = useState(null);
  const [wasteDrill, setWasteDrill] = useState(null); // loc currently expanded to its raw waste events
  const [variance, setVariance] = useState([]);
  const [prevVariance, setPrevVariance] = useState([]);   // prior period's variance stat → "vs Last EOM" baseline
  const [waste, setWaste] = useState([]);
  const [wasteEntries, setWasteEntries] = useState([]); // manual Waste export (by time): event-level, feeds the Waste scan
  const [wastePeriods, setWastePeriods] = useState([]); // manual Waste exports: period totals, never events
  const [transfers, setTransfers] = useState([]);
  const [rawDetail, setRawDetail] = useState([]);
  // qsr_raw_item_info (dispatch #184) — point-in-time recipe/BOM + case-size snapshot, no `period`
  // column, so loaded once (not re-fetched on every period change like rawDetail above). Supplies
  // caseSz (case_qty) for every case-formatted display in this file (ActionItemsProvenance history,
  // Item Journey chip, Change Monitor's Variance qty column, the Count Swings report) — NONE of
  // which qsr_raw_item_detail (rawDetail's own source) ever carried; every `.caseSz` reference
  // against a rawByLoc item was reading `undefined` until this wiring (2026-08-31, found while
  // adding the product-reconstruction feature, which needs this same table's menu_items/recipe
  // data). Also supplies menuItems for reconstructMissingProducts().
  const [rawInfo, setRawInfo] = useState([]);
  useEffect(() => { loadQsrRawItemInfo({}).then(setRawInfo).catch(() => setRawInfo([])); }, []);
  // Product-reconstruction plausibility (2026-08-31, same-day follow-up) — real recent sales for
  // exactly the (loc, item_number) pairs the reconstruction candidates name, keyed 'loc:item' ->
  // total units sold. Starts empty (no penalty/reward yet, every candidate reads plausible:null);
  // populated by an effect declared after swingLedgerRows below, once that memo's first pass has
  // produced a candidate list to fetch sales for. See that effect's own comment for the two-pass
  // shape and why loadPmixSalesByItems (targeted), not loadPmixRows (district-wide), is used.
  const [pmixSales, setPmixSales] = useState({});
  const [diag, setDiag] = useState(null); // { name, result, report } for the diagnosis modal
  const [diagCopied, setDiagCopied] = useState(false);
  const [diagDepth, setDiagDepth] = useState('everything'); // which depth of the report is open (eom-levels.js LEVELS)
  const [diagSeen, setDiagSeen] = useState([]); // depths opened in this popup; Copy and Print include them all
  const [myDepth, setMyDepth] = useState('glance');
  const [dispByWrin, setDispByWrin] = useState({}); // #38 verify-&-clear: wrin -> disposition
  const [dispBusy, setDispBusy] = useState(null);   // wrin currently saving
  const [journeys, setJourneys] = useState(null); // { loc, name, list, selectedWrin } item-journey modal
  const [fobOpen, setFobOpen] = useState(false); // FOB multi-location variance matrix modal
  const [fobDollars, setFobDollars] = useState(false); // matrix: show $ vs % of sales
  const [fobSort, setFobSort] = useState('fob'); // matrix sort column
  const [scope, setScope] = useState('all'); // 'all' | 'FL' | 'OK' — state filter
  // dispatch #209: a notification bell deep-link (initialStore) preselects a single store on
  // mount, same "seed once, manual toggle overrides after" treatment as initialMode's own
  // skipNextModeDefault below — the effect right after only re-defaults `mode`, it never
  // touches oneStore again, so this initializer is the only place initialStore is consumed.
  const [oneStore, setOneStore] = useState(initialStore || ''); // '' = all stores in scope, else a single loc
  const [patch, setPatch] = useState('');       // '' = all supervisors, else a supervisor's patch
  const patchGroups = useMemo(() => { try { return supervisorGroups() || {}; } catch { return {}; } }, []);
  // dispatch #225 Task 2 — shared LocationSelector. `scope`/`patch`/`oneStore` above stay the
  // ACTUAL filtering state (every existing consumer in this file keeps reading them unchanged —
  // this is a UI swap, not a re-derivation of scope); locSelValue/onLocSelChange are only a thin
  // translation layer so the shared control can render/drive that same trio. Task 1's measured
  // result (src/__tests__/dispatch-225-location-selector-patch-agreement.test.js — all 27 stores
  // agree) confirmed it's safe to source Patch from the shared LocationSelector.
  const locSelValue = useMemo(() => {
    if (oneStore) return { level: 'store', id: oneStore };
    if (patch) return { level: 'patch', id: patch };
    if (scope !== 'all') return { level: 'state', id: scope };
    return { level: 'all', id: null };
  }, [scope, patch, oneStore]);
  const onLocSelChange = useCallback((v) => {
    if (!v || v.level === 'all') { setScope('all'); setPatch(''); setOneStore(''); return; }
    if (v.level === 'state') { setScope(v.id); setPatch(''); setOneStore(''); return; }
    if (v.level === 'patch') { setPatch(v.id); setScope('all'); setOneStore(''); return; }
    if (v.level === 'store') { setOneStore(v.id); return; }
  }, []);
  // Resolved loc list for the shared control's current value — used to scope Supervisor Rollup
  // (Task 3), which reads STORE_NAMES-keyed locs directly rather than the onhand-derived `rows`
  // the other 4 tabs filter.
  const locTree = useMemo(() => buildLocationHierarchy(stores, INV_ORG_COORDS, STORE_NAMES), [stores]);
  const scopedLocs = useMemo(() => locationSelectorLocs(locSelValue, locTree), [locSelValue, locTree]);
  // dispatch #224 Task 3/5 — Operator rollup tier, same live-flat-map read as patchGroups above.
  const opGroups = useMemo(() => { try { return operatorGroups() || {}; } catch { return {}; } }, []);
  // All stores = the store registry, not `stores`, which is empty until data loads: an empty list would read as "every report is in".
  const checklistLocs = useMemo(() => activeStoreLocs(locSelValue.level === 'all' ? undefined : scopedLocs.map(unpad), monthInfo(period).end).sort((a, b) => a - b), [locSelValue, scopedLocs, period]);
  const operatorOfLoc = useCallback((u) => {
    for (const op of Object.keys(opGroups || {})) if ((opGroups[op] || []).map(unpad).includes(u)) return op;
    return null;
  }, [opGroups]);
  // 'mystore' (owner req, 2026-09-27) — the promoted single-store recap default for a GM/SM-AM-DM/
  // manager. singleStoreLoc is checked BEFORE initialMode (not after) — 2026-09-28 fix: several
  // legacy redirects (the EOM notification bell's 'eom-dashboard:<loc>' deep link, in particular)
  // pass initialMode:'scoreboard', which used to win over singleStoreLoc via `initialMode || ...`.
  // A single-store role has no meaningful 'scoreboard'/'eom'/'compliance' distinction any more
  // (TAB_LIST below narrows to just 'mystore' for them) — landing them on a legacy mode with no
  // matching tab button would be a real broken-UI bug, not just a missed nicety, now that the
  // notification bell's own perm gate widened to analytics.store alongside this panel's registry
  // perm (same pass). Every other role's existing initialMode-first / defaultModeFor() behavior
  // is unchanged.
  const [mode, setMode] = useState(() => singleStoreLoc ? 'mystore' : (initialMode || defaultModeFor(defaultPeriod()))); // 'scoreboard' | 'eom' | 'progress' | 'compliance' | 'mystore'
  // Scoreboard granularity (owner req, 2026-10-12) -- 'monthly' is the existing EOM review/
  // comms-sent checklist, UNCHANGED (that workflow is inherently once-a-month, per the owner's
  // own "your points are valid on the EOM routine" -- it does not toggle). 'weekly'/'daily' swap
  // in a separate, simpler view (GranularityScoreboard below): FOB%/count% trend + a plain
  // counted-satisfactorily-or-not read, nothing EOM-workflow-shaped.
  const [sbGran, setSbGran] = useState('monthly');
  // Re-default the mode when the period changes (manual toggle still overrides after) — but
  // never override a legacy-redirect initialMode on the very first render (that useEffect
  // would fire immediately after mount since `period` is already set, undoing the redirect
  // before the user ever sees it). Only the FIRST period change after mount is suppressed.
  const skipNextModeDefault = React.useRef(!!initialMode);
  useEffect(() => {
    if (skipNextModeDefault.current) { skipNextModeDefault.current = false; return; }
    setMode(singleStoreLoc ? 'mystore' : defaultModeFor(period));
  }, [period, singleStoreLoc]);
  const [diagCfg, setDiagCfg] = useState(null); // saved check overrides (or null = defaults)
  const [flowOpen, setFlowOpen] = useState(false); // flow-editor modal
  const [flowDraft, setFlowDraft] = useState([]); // editable copy while the modal is open
  const [flowSaving, setFlowSaving] = useState(false);
  // Chronic Offenders — district-wide past-period pattern scan (on-demand; explicit run only).
  const [chronicOpen, setChronicOpen] = useState(false);
  const [chronic, setChronic] = useState(null);      // { items, periods, nRows, error }
  const [chronicBusy, setChronicBusy] = useState(false);
  const [chronicLookback, setChronicLookback] = useState(6);
  const [chronicOpenRows, setChronicOpenRows] = useState({}); // wrin -> expanded
  // Count Reliability — accuracy/consistency score per store (owner north-star). On-demand.
  const [relOpen, setRelOpen] = useState(false);
  const [rel, setRel] = useState(null);       // { stores, periods, nRows, error }
  const [relBusy, setRelBusy] = useState(false);
  const [relLookback, setRelLookback] = useState(6);
  const [relOpenRows, setRelOpenRows] = useState({}); // loc -> expanded (supporting-fact drill-down)
  // Rubber-band scan — padding→collapse integrity pattern across periods (owner req). On-demand.
  const [rbOpen, setRbOpen] = useState(false);
  const [rb, setRb] = useState(null);            // { stores, periods, nRows, error }
  const [rbBusy, setRbBusy] = useState(false);
  const [rbLookback, setRbLookback] = useState(6);
  const [rbOpenRows, setRbOpenRows] = useState({});
  // FOB Cross-Check — reconcile a pasted external AI FOB analysis (e.g. CoachQ) vs Meridian's real
  // numbers; catches internal fabrications (components don't sum to FOB$) + divergences.
  const [xcOpen, setXcOpen] = useState(false);
  const [xcText, setXcText] = useState('');
  const [xcResult, setXcResult] = useState(null);
  // Bulk EOM follow-up — generate every location's message at once (owner sends). Generation only.
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDrafts, setBulkDrafts] = useState([]);
  const [bulkCopied, setBulkCopied] = useState('');
  // District EOM Summary — roll-up across the current scope (FOB + components, count, opportunity).
  const [sumOpen, setSumOpen] = useState(false);

  // ── Baseline lock + day-2 Change Monitor ─────────────────────────────────────
  const [locking, setLocking] = useState(false);      // "Lock baseline" in-flight
  const [lockMsg, setLockMsg] = useState('');         // transient result of a lock
  const [monOpen, setMonOpen] = useState(false);      // Change Monitor modal
  const [monBusy, setMonBusy] = useState(false);
  const [mon, setMon] = useState(null);               // { diff, takenAt, nBaseline, error }
  const [monOpenRows, setMonOpenRows] = useState({});  // loc -> expanded item deltas
  const [monCopied, setMonCopied] = useState(false);   // "Copy report" transient feedback (dispatch-226.md Task 4)
  const [monView, setMonView] = useState('progression'); // 'progression' (ledger-derived, v2) | 'diff' (snapshot)
  const [riddleOpen, setRiddleOpen] = useState(false);   // 🔬 FOB Root-Cause Analysis modal
  const [fobRepOpen, setFobRepOpen] = useState(false);   // 📊 FOB Report modal
  const [countTimingOpen, setCountTimingOpen] = useState(false); // ⏱ Count Timing Report modal
  const [missedCountOpen, setMissedCountOpen] = useState(false); // 🗓 Missed on Current Count modal
  const [fobRepStore, setFobRepStore] = useState(null);  // loc expanded in the report
  const [riddleStore, setRiddleStore] = useState(null);  // loc expanded to its harmful recount items
  const [secReview, setSecReview] = useState({});     // loc -> { status, note } (day-2 secondary review)
  // On-demand EOM pulls (Notes 35). A manual button forces the pull regardless of the
  // count-window / 8a–10p-CT gate (v5.278). Needs the trigger-dar-sync edge fn redeployed with the
  // onhand/variance allowlist entries (added in supabase/functions/trigger-dar-sync).
  const [pulling, setPulling] = useState('');   // '' | 'onhand' | 'variance'
  const [pullMsg, setPullMsg] = useState(null);  // { ok, text }
  const doPull = useCallback(async (wf, label) => {
    setPulling(wf); setPullMsg(null);
    try {
      const r = await triggerSync(wf, {});
      if (r && r.error) setPullMsg({ ok: false, text: `✗ ${label}: ${r.error}` });
      else setPullMsg({ ok: true, text: `✓ ${label} pull started — data refreshes in ~5–10 min, then reload.` });
    } catch (e) { setPullMsg({ ok: false, text: `✗ ${label}: ${e.message || 'failed'}` }); }
    finally { setPulling(''); }
  }, []);

  // dispatch #228 — "🔄 Resend" in the per-store Store message modal: regenerates the
  // count-completion notification (email/push) from CURRENT qsr_onhand/qsr_fob data and
  // resends it, distinct from the "✉️ Draft"/"Copy message" flow above (a manually-drafted
  // follow-up nudge) and from sendDigest above (the roll-up digest, a different email entirely).
  // `resendingLoc` tracks which store's resend is in flight so only that store's button shows
  // the busy state if somehow more than one modal path could trigger this.
  const [resendingLoc, setResendingLoc] = useState('');
  const [resendMsg, setResendMsg] = useState(null);
  const doResendNotify = useCallback(async (loc) => {
    setResendingLoc(loc); setResendMsg(null);
    try {
      const r = await triggerSync('resend_notify', { loc, period });
      if (r && r.error) setResendMsg({ ok: false, text: `✗ ${r.error}` });
      else setResendMsg({ ok: true, text: '✓ Resend started — regenerating from current data and resending (email/push), ~1–2 min. Nothing sends if no class currently reads complete for this store/period.' });
    } catch (e) { setResendMsg({ ok: false, text: `✗ ${e.message || 'failed'}` }); }
    finally { setResendingLoc(''); }
  }, [period]);

  // dispatch #215 Task 4 — "📧 Generate Report" (view + send are two SEPARATE actions, per the
  // panel's own owner-stated requirement). Digest state declared here; digestStoreRows/digest
  // memos below (after fobReport/patchOfLoc exist).
  const [digestOpen, setDigestOpen] = useState(false);
  const [digestLevel, setDigestLevel] = useState('district');
  const [digestSending, setDigestSending] = useState(false);
  const [digestMsg, setDigestMsg] = useState(null);
  // owner req 2026-10-30: "make the pre-determined email group selectable... unselect that
  // person" — a Set of addresses the owner has unchecked out of the resolved recipients list for
  // THIS open/level, reset whenever either changes so a stale exclusion from a previous view
  // never silently carries into a different group's send.
  const [excludedEmails, setExcludedEmails] = useState(() => new Set());
  // dispatch #224 Task 5 — which store's FOB+components table / recount-opportunities list is
  // expanded within the currently-open rollup group. Keyed `${group.key}|${loc}` so expanding a
  // store in one group doesn't also expand the same loc's row in a different group card.
  const [digestStoreOpen, setDigestStoreOpen] = useState(null);
  // dispatch #217 — "⚙️ Scheduled send" row inside this SAME modal: which levels the DAILY
  // scheduled email includes + what UTC hour it sends, independent of digestLevel above
  // (that's just which level the user is currently VIEWING here — don't conflate the two).
  // Loaded fresh every time the modal opens (openDigest below) so the fields reflect the real
  // stored org_config row, never a silent reset to defaults.
  const [schedLevels, setSchedLevels] = useState(['district', 'patch']);
  const [schedHourUtc, setSchedHourUtc] = useState(23);
  const [schedLoaded, setSchedLoaded] = useState(false);
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedMsg, setSchedMsg] = useState(null);

  // Load the editable diagnosis-flow config once on mount.
  useEffect(() => { loadEomDiagConfig().then(c => { if (c) setDiagCfg(c); }).catch(() => {}); }, []);
  // Self-serve beverage-tower locs (integrity #47) — suppress the fountain-yield "loss" flag for
  // stores where low yield is structural (free refills). One tiny 2-column read, once.
  const [selfServeTowers, setSelfServeTowers] = useState(new Set());
  // Fountain-yield look-back baseline (#52): per-store mean/sd of prior-months' fountain-short totals,
  // so the bib-yield check can tell a store's structural free-refill norm from an abnormal spike.
  const [fountainBaselineByLoc, setFountainBaselineByLoc] = useState({});
  // The same three months, kept by store for the report's short depths (eom-levels.js). null = still loading.
  const [priorVar, setPriorVar] = useState(null);
  // Owner's view only (stage 1, 2026-12-31): seven months at every store, loaded when he opens a report or the list.
  const [fcHist, setFcHist] = useState(null);      // { period, rows } | { period, error }
  const [fcView, setFcView] = useState('screened');
  const [fcListOpen, setFcListOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);   // supervisor recap notes, drafts only
  useEffect(() => {
    let cancelled = false;
    const priorPs = lastPeriods(period, 4).slice(0, 3);   // 3 completed months before the current
    setPriorVar(null);
    Promise.all(priorPs.map(pp => loadQsrVarianceStat({ period: pp }).catch(() => []))).then(mons => {
      if (cancelled) return;
      const rowsByLoc = {};
      mons.forEach((rows, n) => { for (const v of (rows || [])) { const u = unpad(v.loc); (rowsByLoc[u] || (rowsByLoc[u] = [])).push({ wrin: v.wrin, descr: v.descr, cls: v.cls, dolDiff: v.dolDiff, period: priorPs[n] }); } });
      setPriorVar({ periods: mons.every(m => (m || []).length) ? priorPs : [], byLoc: rowsByLoc });
      const shortsByLoc = {};
      for (const rows of mons) {
        const byLoc = {};
        for (const v of (rows || [])) { const u = unpad(v.loc); (byLoc[u] || (byLoc[u] = [])).push(v); }
        for (const u in byLoc) (shortsByLoc[u] || (shortsByLoc[u] = [])).push(fountainShortTotal(byLoc[u]));
      }
      const base = {};
      for (const u in shortsByLoc) base[u] = fountainBaseline(shortsByLoc[u]);
      setFountainBaselineByLoc(base);
    }).catch(() => { if (!cancelled) { setFountainBaselineByLoc({}); setPriorVar({ periods: [], byLoc: {} }); } });
    return () => { cancelled = true; };
  }, [period]);
  const [exceptions, setExceptions] = useState({});   // loc -> {kind, acceptedDate, approvedBy, note} (count-date exceptions)
  useEffect(() => { loadSelfServeTowerLocs().then(setSelfServeTowers).catch(() => {}); }, []);
  // The active check registry (defaults + saved overrides), passed to runDiagnosis.
  const activeChecks = useMemo(() => applyChecksConfig(diagCfg || []), [diagCfg]);

  const load = useCallback(async (p) => {
    setLoading(true);
    try {
      const prevP = lastPeriods(p, 2)[0];   // previous month → "vs Last EOM" baseline
      const [oh, st, vr, wa, tr, rd, pvr, poh, wp, we] = await Promise.all([
        loadQsrOnHand({ period: p }),
        loadEomCountStatus({ period: p }).catch(() => []),
        loadQsrVarianceStat({ period: p }).catch(() => []),
        loadQsrWaste({ period: p }).catch(() => []),
        loadQsrTransfers({ period: p }).catch(() => []),
        loadQsrRawItemDetail({ period: p }).catch(() => []),
        loadQsrVarianceStat({ period: prevP }).catch(() => []),
        loadQsrOnHand({ period: prevP }).catch(() => []),
        loadQsrWastePeriods({ period: p }).catch(() => []),
        loadQsrWasteEntries({ period: p }).catch(() => []),
      ]);
      // Manual On-Hand / Variance Stat upload gap-fill (QSRSoft compliance-pause fallback —
      // see mergeManualGapFill's own header comment, eom-inventory.js). `ds.onHandRows`/
      // `ds.varianceRows` are session-only (re-upload each session), so this is a no-op
      // whenever nothing has been manually uploaded. Never overrides a (loc,wrin) the cloud
      // already covers for that period.
      const manualOh = (ds?.onHandRows || []).filter(r => r.period === p);
      const manualPoh = (ds?.onHandRows || []).filter(r => r.period === prevP);
      const manualVr = (ds?.varianceRows || []).filter(r => r.period === p);
      const manualPvr = (ds?.varianceRows || []).filter(r => r.period === prevP);
      setOnHand(mergeManualGapFill(oh || [], manualOh));
      setPrevOnHand(mergeManualGapFill(poh || [], manualPoh));
      setVariance(mergeManualGapFill(vr || [], manualVr));
      setPrevVariance(mergeManualGapFill(pvr || [], manualPvr));
      setWaste(wa || []);
      setWastePeriods(wp || []);
      setWasteEntries(we || []);
      setTransfers(tr || []);
      setRawDetail(rd || []);
      const m = {}; (st || []).forEach(r => { m[String(r.loc)] = r; });
      setStatusMap(m);
      loadEomCountExceptions({ period: p }).then(x => setExceptions(x || {})).catch(() => setExceptions({}));
    } finally { setLoading(false); }
    // ds.onHandRows/ds.varianceRows in deps: a manual On-Hand/Variance upload arriving AFTER
    // this panel's first load must recreate `load` so the effect below re-runs it — otherwise
    // this closure's `ds` is frozen at mount and a same-session upload would never show up
    // without a manual period change.
  }, [ds?.onHandRows, ds?.varianceRows]);

  useEffect(() => { load(period); }, [period, load]);

  // On-hand rows grouped by store loc (reused for progress + comms drafting).
  const byLoc = useMemo(() => {
    const m = {};
    for (const r of onHand) { (m[String(r.loc)] || (m[String(r.loc)] = [])).push(r); }
    return m;
  }, [onHand]);

  // Diagnosis inputs grouped by loc (variance / waste / transfers streams).
  const groupByLoc = (arr) => {
    const m = {};
    for (const r of (arr || [])) { (m[String(r.loc)] || (m[String(r.loc)] = [])).push(r); }
    return m;
  };
  const varByLoc = useMemo(() => groupByLoc(variance), [variance]);
  const prevVarByLoc = useMemo(() => groupByLoc(prevVariance), [prevVariance]);
  // Waste events for the diagnosis AND the Waste scan: the manual by-time export wins, the frozen qsr_waste (stopped 2026-11-14)
  // only fills store-days it does not cover. The diagnosis used to read the frozen table alone, so its waste checks sat at
  // "awaiting data" for December even with the store's waste file loaded.
  const scanWasteRows = useMemo(() => mergeWasteForScan(wasteEntries, waste), [wasteEntries, waste]);
  const wasteByLoc = useMemo(() => groupByLoc(scanWasteRows), [scanWasteRows]);
  const wastePeriodsByLoc = useMemo(() => groupByLoc(wastePeriods), [wastePeriods]);
  const xferByLoc = useMemo(() => groupByLoc(transfers), [transfers]);
  // Unmatched-transfer set (integrity #47) — computed district-wide over ALL loaded transfers (the
  // mirror side lives at another store), keyed by `${normLoc}|${transferId}`. Fed to every store's
  // diagnosis so the transfers check can flag a transfer with no counterparty side.
  const unmatchedXfer = useMemo(() => flagUnmatchedTransfers(transfers, [...new Set(transfers.map(t => t.loc))]), [transfers]);
  // Raw-item registers grouped by loc; reshape for the engine (counts = inventory events).
  // qsr_raw_item_info grouped two ways: by loc (for the reconstruction feature's per-store recipe
  // lookup) and, within each loc, by wrin (for the caseSz merge just below and for quick recipe
  // lookup). Point-in-time data (no `period`), loaded once above.
  const rawInfoByLoc = useMemo(() => {
    const m = {};
    for (const r of (rawInfo || [])) (m[String(r.loc)] || (m[String(r.loc)] = {}))[String(r.wrin)] = r;
    return m;
  }, [rawInfo]);
  const rawByLoc = useMemo(() => {
    const m = {};
    for (const r of (rawDetail || [])) {
      const counts = (r.history || []).filter(h => h.isCount);
      // caseSz (2026-08-31 fix) — qsr_raw_item_detail (this row's own source) has no case-size
      // column at all; every prior `.caseSz` reference against a rawByLoc item was silently reading
      // undefined. The real value lives in qsr_raw_item_info's case_qty, a separate per-(loc,wrin)
      // stream (rawInfoByLoc above) — merged in here so every existing case-formatted display
      // (ActionItemsProvenance, Item Journey, Change Monitor, Count Swings) starts working, not
      // just the new reconstruction feature that prompted finding this.
      // cls is carried through for display (e.g. the raw-item table's Class column) and for any
      // future per-class variance grouping. It's no longer load-bearing for weekly-cadence
      // detection — dispatch #97 moved that determination off this table (qsr_raw_item_detail,
      // dollar-filtered to top variance items) onto cycleCompliance()/qsr_onhand (cadenceFromOnHand,
      // above); rawByLoc's remaining job here is itemVarianceWindows' between-count drill-down.
      const caseSz = rawInfoByLoc[String(r.loc)]?.[String(r.wrin)]?.caseQty ?? null;
      (m[String(r.loc)] || (m[String(r.loc)] = [])).push({ wrin: r.wrin, descr: r.descr, cls: r.itemClass, history: r.history, counts, caseSz, uom: r.uom });
    }
    return m;
  }, [rawDetail, rawInfoByLoc]);

  // Count timing per store (#45) — when the EOM count began/ended + total duration, from the
  // raw-item count-event timestamps. Insightful for pace/coaching + spotting a padded-at-cutoff count.
  const timingByLoc = useMemo(() => {
    const m = {};
    for (const loc in rawByLoc) { const t = computeCountTiming(rawByLoc[loc]); if (t) m[loc] = t; }
    return m;
  }, [rawByLoc]);

  // New-this-period WRINs (owner-directed 2026-10-11) — diffed against the PRIOR period's
  // active item set so a brand-new product isn't held against this period's weekly-count
  // completeness (see count-cycle.js's diffNewWrins()/COVER_FRAC comments). `prevOnHand`
  // empty (e.g. the very first tracked period) means every current active item reads as new
  // for that store — correct, not a gap, per diffNewWrins()'s own doc comment.
  const newWrinsByLoc = useMemo(() => diffNewWrins(onHand, prevOnHand), [onHand, prevOnHand]);

  // Weekly-count cadence per store (Notes 40 #1) — is each store doing its weekly full Food/Condiment
  // count? Detected weekly day, last full count + days-since, weekly vs daily-spot sessions. Overdue
  // ≥ 8 days. Powers the Count Cycle view's cadence monitor. Dispatch #97 — sourced from `onHand`
  // (qsr_onhand, already loaded above for EOM completion) via cadenceFromOnHand(), not rawByLoc/
  // qsr_raw_item_detail — see cadenceFromOnHand's own header comment for why.
  const cadenceByLoc = useMemo(() => cadenceFromOnHand(onHand, { asOf: new Date(businessDate() + 'T00:00:00'), newWrinsByLoc }), [onHand, newWrinsByLoc]);

  // Weekly Scoreboard view (owner req, 2026-10-12: "keep the checklist monthly, add a separate
  // weekly view -- FOB%/count% trend and simple count completed satisfactorily or not"). A small
  // duplicated computation (cycleCompliance), not a duplicated algorithm -- cadenceFromOnHand
  // already calls this internally too (see its own header comment on that tradeoff). Kept as its
  // own map (not read off cadenceByLoc) so the status language matches the Weekly Count Status
  // report's own complete/overdue/never exactly, off the SAME WEEKLY_DUE_DAYS bar.
  const weeklyStatusByLoc = useMemo(() => {
    const m = {};
    try {
      for (const c of cycleCompliance(onHand, { asOf: businessDate(), newWrinsByLoc })) {
        m[c.loc] = { status: c.daysSinceWeekly == null ? 'never' : c.daysSinceWeekly > WEEKLY_DUE_DAYS ? 'overdue' : 'complete',
          lastWeekly: c.lastWeekly ? c.lastWeekly.date : null, daysSinceWeekly: c.daysSinceWeekly };
      }
    } catch { /* leave empty */ }
    return m;
  }, [onHand, newWrinsByLoc]);

  // Change Monitor v2 (Notes 41): per-store item variance progressions read straight from the raw ledger
  // — base count → recount steps → improved/hurt/held. No lock needed; works for any period reviewed.
  const progByLoc = useMemo(() => {
    const m = {};
    const closeWin = closeWindowStartFor(period, 3);   // EOM close window → detect session→recount per item
    for (const loc in rawByLoc) {
      // Authoritative period $ variance per item (qsr_variance_stat) → headline the real number,
      // not the count-impact chain. Keyed by wrin for the session engine to attach as officialVar.
      const statVar = {};
      for (const v of (varByLoc[loc] || [])) if (v.dolDiff != null && v.dolDiff !== 0) statVar[String(v.wrin)] = v.dolDiff;
      // Prior-month authoritative variance per item → the "vs Last EOM" baseline (month-over-month).
      const priorStatVar = {};
      for (const v of (prevVarByLoc[loc] || [])) if (v.dolDiff != null && v.dolDiff !== 0) priorStatVar[String(v.wrin)] = v.dolDiff;
      try {
        const rows = storeVarianceProgressions(rawByLoc[loc], { statVar, priorStatVar });
        // Attach the CLOSE-WINDOW recount per item — the SAME definition the Baseline-diff uses (session
        // count → later-day recount before EOD), so the Progression row can flag it clearly.
        const histByWrin = {}; for (const it of (rawByLoc[loc] || [])) histByWrin[String(it.wrin)] = it.history;
        m[loc] = rows.map(p => ({ ...p, closeRecount: itemCloseWindowRecount(histByWrin[String(p.wrin)], { closeWindowStart: closeWin }) }));
      } catch { m[loc] = []; }
    }
    return m;
  }, [rawByLoc, varByLoc, prevVarByLoc, period]);

  // Which stores have any diagnosis input beyond on-hand (variance/waste/transfers).
  const hasDiagData = useMemo(() => {
    const s = new Set([...Object.keys(varByLoc), ...Object.keys(wasteByLoc), ...Object.keys(wastePeriodsByLoc), ...Object.keys(xferByLoc)]);
    return s;
  }, [varByLoc, wasteByLoc, wastePeriodsByLoc, xferByLoc]);

  // Compute progress + FOB per store. Build the store universe from EVERY loaded
  // stream (on-hand ∪ variance ∪ waste ∪ transfers ∪ FOB) so stores show up even
  // before the count window opens (variance/waste/transfers land all month, while
  // on-hand only populates the last 3 days). Gating on on-hand alone hid everything.
  const allRows = useMemo(() => {
    // loadQsrFob() doesn't strip the zero-padded NSN loc the way every other qsr_* loader in
    // this session was fixed to (2026-08-06, found building the Variance Trace chart) — so
    // fobByStore's keys may come out padded ("0003708") while byLoc/varByLoc/etc are always
    // unpadded ("3708"). Left un-padded here, that mismatch creates a GHOST duplicate row per
    // store (one with real on-hand/variance data + blank FOB, one with real FOB + everything
    // else blank) that's easy to miss since nm() already self-corrects the padded loc to the
    // right store NAME. Remap fob's keys through unpad() so the Set union below never doubles
    // a store just because its FOB row happened to carry padding.
    const fobRaw = fobByStore(fobNow, period);
    const fob = {}; for (const k in fobRaw) fob[unpad(k)] = fobRaw[k];
    // Owner feedback: a store with zero qsr_fob rows THIS period (count not complete, or the
    // pull simply hasn't landed yet) still has whatever its last snapshot was — show that
    // instead of blanking, clearly marked `stalePeriod` so the renderer captions it rather than
    // presenting it as current. Last resort only: never overrides a real current-period row.
    const fobFallback = fobByStore(fobNow, null);
    for (const k in fobFallback) {
      const uk = unpad(k);
      if (!fob[uk] && isStoreActive(uk, `${period}-01`)) fob[uk] = { ...fobFallback[k], stalePeriod: true };   // a store closed before this month has nothing to count
    }
    const asOf = new Date();
    const locs = new Set([
      ...Object.keys(byLoc), ...Object.keys(varByLoc), ...Object.keys(wasteByLoc),
      ...Object.keys(xferByLoc), ...Object.keys(fob),
    ]);
    const out = [...locs].map(loc => {
      const acceptEarly = !!exceptions[loc];   // count-date exception → early count accepted as EOM count
      const prog = computeCountProgress(byLoc[loc] || [], { period, asOf, acceptEarly });
      // Specific still-uncounted items per class (Notes 35) — so a ≥90% class can show
      // exactly what's left (hover on the class chip + in the diagnosis/comms report).
      // dispatch #224 Task 4 — same diagnoseIncompleteCount() call already made here; also keep
      // its flat uncounted[] (state !== 'stale' only, decision 3) for the EOM Digest's per-store
      // "recount opportunities" list, rather than a second diagnoseIncompleteCount() call.
      const incByClass = {};
      let recountItems = [];
      try {
        const diag = diagnoseIncompleteCount(byLoc[loc] || [], { period, asOf, acceptEarly });
        for (const b of diag.byClass) incByClass[b.cls] = b.items;
        recountItems = diag.uncounted.filter(it => it.state !== 'stale');
      } catch {}
      const f = fob[loc] || {};
      const st = statusMap[loc] || {};
      return {
        loc,
        name: nm(loc),
        org: getStoreOrg(unpad(loc)),
        operator: operatorOfLoc(unpad(loc)),
        prog,
        uncountedByClass: incByClass,
        recountItems,
        fobPct: f.fobPct ?? null,
        fob$: f.fob ?? null,
        components: f,
        countComplete: !!prog.believesDone,
        hasDiag: hasDiagData.has(loc),
        diagnosis: st.diagnosisStatus || 'pending',
        comms: st.commsStatus || 'none',
        commsRecipient: st.commsRecipient || '',
        exception: exceptions[loc] || null,   // count-date exception (accepted early count), if any
      };
    });
    // Counted + counting locations to the TOP (Notes 35) — order by the same scoreboard
    // bucket priority everywhere (ready→counting→not-started→reviewed→comms), then least-
    // counted first within a bucket, then name. Surfaces the stores actively in play.
    out.sort((a, b) => (SB_ORDER[sbBucket(a)] - SB_ORDER[sbBucket(b)]) || (a.prog.pctCounted - b.prog.pctCounted) || a.name.localeCompare(b.name));
    return out;
  }, [byLoc, varByLoc, wasteByLoc, xferByLoc, fobNow, statusMap, period, hasDiagData, exceptions, operatorOfLoc]);

  // Freshest business date across the EOM streams feeding this view (As-of stamp).
  const dataAsOf = useMemo(() => {
    const ms = [];
    const push = (v) => { if (!v) return; const t = v instanceof Date ? v.getTime() : Date.parse(v); if (!Number.isNaN(t)) ms.push(t); };
    (onHand || []).forEach(r => { push(r.lastCounted); push(r.lastSubmitted); });
    (waste || []).forEach(r => push(r.dt));
    (transfers || []).forEach(r => push(r.dt));
    (fobRows || []).forEach(r => push(r.date));
    const now = Date.now();
    const valid = ms.filter(t => t <= now);
    return valid.length ? new Date(Math.max(...valid)) : null;
  }, [onHand, waste, transfers, fobRows]);

  // Apply the location filter (state pills + optional single-store).
  const rows = useMemo(() => {
    const stateOf = (org) => org === 'emerald' ? 'FL' : 'OK';
    const patchLocs = patch ? new Set((patchGroups[patch] || []).map(unpad)) : null;
    return allRows.filter(r =>
      (scope === 'all' || stateOf(r.org) === scope) &&
      (!patchLocs || patchLocs.has(unpad(r.loc))) &&
      (!oneStore || r.loc === oneStore));
  }, [allRows, scope, oneStore, patch, patchGroups]);

  // Count Cycle tab (dispatch #189) — onHand rows scoped to the same state/patch/store
  // filter as `rows` above, so the harvested compliance view respects the same location
  // picker as every other mode instead of silently always showing all 27 stores.
  const complianceOnHand = useMemo(() => {
    const locSet = new Set(rows.map(r => r.loc));
    return onHand.filter(r => locSet.has(unpad(String(r.loc))));
  }, [onHand, rows]);

  // FOB Root-Cause Analysis (Notes 41) — recount impact + FOB consistency, SCOPED to the current filter
  // (one / all / patch). Same engine as the CI scan, so numbers are verifiable. Declared AFTER `rows`
  // (it reads it) to avoid a temporal-dead-zone crash.
  const riddle = useMemo(() => {
    const scoped = new Set(rows.map(r => unpad(r.loc)));
    const rawScoped = {}; for (const loc of Object.keys(rawByLoc)) if (scoped.has(unpad(loc))) rawScoped[loc] = rawByLoc[loc];
    const fobScoped = (fobRows || []).filter(r => scoped.has(unpad(r.loc)));
    const impact = recountImpactByStore(rawScoped);
    const consistency = fobConsistencyByStore(fobScoped);
    const months = [...new Set(fobScoped.map(r => (typeof r.date === 'string' ? r.date : '').slice(0, 7)).filter(Boolean))].sort();
    return { impact, consistency, months, nFob: fobScoped.length };
  }, [rows, rawByLoc, fobRows]);

  // FOB Report (Notes 42 #1) — all-location EOM-lean read, SCOPED to the current filter: OK/FL summary →
  // biggest opportunities → patch → store, with trend / worst component / top losers / masking / actions.
  const patchOfLoc = useCallback((u) => {
    for (const p of Object.keys(patchGroups || {})) if ((patchGroups[p] || []).map(unpad).includes(u)) return p;
    return null;
  }, [patchGroups]);
  const fobReport = useMemo(() => {
    const prevP = lastPeriods(period, 2)[0];
    const months = lastPeriods(period, 5);   // ascending
    // fobByStore's keys inherit qsr_fob.loc's zero-padded NSN convention (loadQsrFob is
    // intentionally left padded — several other call sites, e.g. eom-supervisor.js:147 and
    // labor-tools.js:1410, pad TO match it). `get()` below and every other reader in this file
    // (nm(), DEFAULT_TARGETS, patchOfLoc) expect unpadded. Remap here, same pattern `allRows`
    // already uses 80-odd lines below for the same stream — this call site was the one that
    // never got it, which is why the FOB Report rendered 0 stores while At-A-Glance (which reads
    // the same qsr_fob data through a path that does remap) showed real numbers (#192, 2026-08-11).
    const fobByMonth = {};
    for (const mo of months) {
      const raw = fobByStore(fobNow, mo);
      const m = {}; for (const k in raw) m[unpad(k)] = raw[k];
      fobByMonth[mo] = m;
    }
    // Report the latest month with REAL FOB (non-zero) — early in a month the MTD row is all zeros, so
    // at the start of a period we fall back to last completed EOM (matches how the owner reviews it).
    let reportPeriod = period;
    for (let i = months.length - 1; i >= 0; i--) { const f = fobByMonth[months[i]] || {}; if (Object.values(f).some(x => x && x.fobPct != null)) { reportPeriod = months[i]; break; } }
    const cur = fobByMonth[reportPeriod] || {};
    const monthlyByLoc = {};
    for (const mo of months) { if (mo > reportPeriod) continue; const f = fobByMonth[mo] || {}; for (const loc in f) if (f[loc]?.fobPct != null) (monthlyByLoc[loc] || (monthlyByLoc[loc] = {}))[mo] = f[loc].fobPct; }
    const varSource = reportPeriod === period ? varByLoc : reportPeriod === prevP ? prevVarByLoc : {};
    const get = (s) => {
      const loc = String(s.loc), u = unpad(loc);
      const fob = cur[loc] || cur[u] || null;
      // Targets for the period actually being SHOWN (reportPeriod, which can differ from the
      // panel's selected `period` -- see reportPeriod's own comment above), never the wrong month.
      const tg = { ...(DEFAULT_TARGETS[u] || {}), ...(monthlyOverrideFor(u, reportPeriod) || {}) };
      const compActual = (fob && fob.sales) ? {
        statv: fob.statv / fob.sales, comp: fob.comp / fob.sales, raw: fob.raw / fob.sales,
        cond: fob.cond / fob.sales, emp: fob.emp / fob.sales, unex: fob.unex / fob.sales,
      } : null;
      const compTarget = { statv: tg.tStatLoss, comp: tg.tCompWaste, raw: tg.tRawWaste, cond: tg.tCondiment, emp: tg.tEmpFood, unex: tg.tUnex };
      return {
        name: s.name, org: s.org === 'emerald' ? 'FL' : 'OK', patch: patchOfLoc(u),
        fob, target: tg.tFOBTarget != null ? Number(tg.tFOBTarget) : null, monthly: monthlyByLoc[loc] || monthlyByLoc[u] || {},
        // `v.hasDollars` (pre-2026-08 dispatch) is a manual-upload-parser field (eom-parsers.js) --
        // it does not exist on qsr_variance_stat rows (loadQsrVarianceStat's own field list has no
        // such key), so this filter silently dropped EVERY row from the cloud stream this useMemo
        // actually reads (varByLoc/prevVarByLoc), making varRows always []. That zeroed out
        // grossLoss/grossGain/masking and "Top item losers" for every store, always -- found while
        // wiring the case-pack suffix through this same line (backlog-master §6). Fixed to a real
        // check against this source's own shape: a row carries a computed dollar figure at all.
        varRows: (varSource[loc] || varSource[u] || []).filter(v => v.dolDiff != null).map(v => ({ descr: v.descr, wrin: v.wrin, dolDiff: v.dolDiff, variance: v.variance })),
        compActual, compTarget,
      };
    };
    return { ...buildFobReport({ stores: rows, get }), reportPeriod };
  }, [rows, fobNow, varByLoc, prevVarByLoc, period, patchOfLoc, monthlyOverrideFor]);

  // dispatch #215 Task 2/4 — client-side roll-up digest input, built from data ALREADY loaded in
  // this panel (rows/fobReport) — no new fetch. classStatusesFromProgress() (src/engine/
  // eom-digest.js) adapts the SAME r.prog.byClass every row already carries (computeCountProgress,
  // above); fobReport.stores[loc] (buildFobReport(), just above) already carries the exact
  // gap/overTarget/comps/topDriver read Task 1 defines — reused verbatim as `fobTarget`, never a
  // second target computation. uncountedValue sums the SAME per-class uncounted items
  // diagnoseIncompleteCount() already put on r.uncountedByClass (allRows, above).
  // dispatch #224 Task 4 — recountItems is the SAME diagnoseIncompleteCount().uncounted (already
  // state-filtered to !=='stale') allRows computed above, threaded straight through; fobComps is
  // NOT set here — src/engine/eom-digest.js's rollupGroup() derives it from fobTarget.comps
  // itself (already present just below), so there's nothing new to compute for it at this layer.
  // operator: patch's own sibling field (Task 3), from the SAME live operatorGroups() read patch
  // already uses supervisorGroups() for.
  const digestStoreRows = useMemo(() => rows.map(r => {
    const u = unpad(r.loc);
    const uncountedValue = Object.values(r.uncountedByClass || {}).flat().reduce((s, it) => s + (Number(it.valueAtRisk) || 0), 0);
    const fr = fobReport.stores[r.loc] || fobReport.stores[u] || null;
    return {
      loc: r.loc, name: r.name, org: r.org, patch: patchOfLoc(u), operator: r.operator || operatorOfLoc(u),
      classStatuses: classStatusesFromProgress(r.prog?.byClass),
      uncountedValue,
      fob: r.fobPct != null ? r.components : null,
      fobTarget: fr ? { fobPct: fr.target, gapPP: fr.gapPP, overTarget: fr.overTarget, comps: fr.comps, topDriver: fr.topDriver } : null,
      countComplete: !!r.countComplete,
      recountItems: r.recountItems || [],
    };
  }), [rows, fobReport, patchOfLoc, operatorOfLoc]);

  // Level defaults to whatever the current scope/patch filter already narrows to (patch selected
  // -> patch level; a state pill active -> org level; otherwise district) — reuses the SAME
  // scope/patch picker every other mode in this panel already has (this file's own documented
  // reason not to swap it for the shared LocationSelector — see the comment above locationSlot)
  // rather than adding a second location control, per the panel-contract's scope requirement.
  // 2026-10-29 (owner req: "resend a digest report to just one location") — narrowing the shared
  // LocationSelector all the way to a single store (oneStore) now defaults the digest to the new
  // 'store' level, same as narrowing to a patch already defaults to 'patch'.
  const digestAutoLevel = oneStore ? 'store' : (patch ? 'patch' : (scope !== 'all' ? 'org' : 'district'));
  const digest = useMemo(() => buildEomDigest(digestStoreRows, { level: digestOpen ? digestLevel : digestAutoLevel, period }),
    [digestStoreRows, digestLevel, digestAutoLevel, period, digestOpen]);
  // owner req 2026-10-30: the SAME resolution sendDigestEmail() would do server-side
  // (resolveDigestRecipients(), src/engine/contact-directory.js), computed here so the modal can
  // show a checkable preview before anything is sent. One flat deduped list across every group
  // about to be sent at this level/scope -- excluding someone removes them from whichever
  // specific group(s) they'd actually appear in (recipientsFor()'s own exclude filter runs
  // per-group), so this doesn't need to track exclusions per-group separately.
  // 2026-12-15: the addresses come from the admin-only org_contact_directory table (App.js loads it
  // after the profile role resolves), so the panel can render BEFORE they exist. Re-resolve when
  // the load lands, and say plainly when the list is unavailable instead of rendering nothing.
  const [dirVersion, setDirVersion] = useState(0);
  useEffect(() => subscribeContactDirectory(() => setDirVersion(v => v + 1)), []);
  const dirHealth = useMemo(() => contactDirectoryHealth(), [dirVersion]);
  const digestRecipients = useMemo(() =>
    [...new Set(digest.groups.flatMap(g => resolveDigestRecipients(digestLevel, g.key, g.stores)))].sort(),
    [digest.groups, digestLevel, dirVersion]);
  useEffect(() => { setExcludedEmails(new Set()); }, [digestLevel, digestOpen]);
  const toggleExcluded = useCallback((email) => {
    setExcludedEmails(prev => {
      const next = new Set(prev);
      next.has(email) ? next.delete(email) : next.add(email);
      return next;
    });
  }, []);
  const openDigest = useCallback(() => {
    setDigestLevel(digestAutoLevel); setDigestMsg(null); setDigestOpen(true);
    // Load the real stored schedule config fresh on every open (dispatch #217) — never trust
    // whatever was left in state from a previous open, and never silently show the hardcoded
    // default as if it were confirmed-saved.
    setSchedLoaded(false); setSchedMsg(null);
    loadEomDigestConfig().then(cfg => {
      setSchedLevels(Array.isArray(cfg?.levels) && cfg.levels.length ? cfg.levels : ['district', 'patch']);
      setSchedHourUtc(Number.isInteger(cfg?.sendHourUtc) ? cfg.sendHourUtc : 23);
      setSchedLoaded(true);
    }).catch(() => setSchedLoaded(true));
  }, [digestAutoLevel]);
  const sendDigest = useCallback(async () => {
    setDigestSending(true); setDigestMsg(null);
    try {
      // 'store' level needs an explicit loc list -- the send re-pulls fresh server-side and has
      // no other way to know which store(s) "this view" means. Every other level is unaffected
      // (the server always re-groups ALL stores at that level regardless of what's on screen).
      const inputs = { level: digestLevel };
      if (digestLevel === 'store') inputs.loc = digestStoreRows.map(r => r.loc).join(',');
      // owner req 2026-10-30: "make the pre-determined email group selectable... unselect that
      // person" -- whichever boxes got unchecked in the recipients preview below.
      if (excludedEmails.size) inputs.exclude = [...excludedEmails].join(',');
      const r = await triggerSync('digest', inputs);
      if (r && r.error) setDigestMsg({ ok: false, text: `✗ ${r.error}` });
      else setDigestMsg({ ok: true, text: `✓ Digest send started — ${digest.groups.length} email(s) going to the owner's own address (test phase — see Data Manager for delivery details).` });
    } catch (e) { setDigestMsg({ ok: false, text: `✗ ${e.message || 'failed'}` }); }
    finally { setDigestSending(false); }
  }, [digestLevel, digest.groups.length, digestStoreRows, excludedEmails]);
  const toggleSchedLevel = useCallback((k) => {
    setSchedLevels(prev => prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]);
  }, []);
  const saveSched = useCallback(async () => {
    setSchedSaving(true); setSchedMsg(null);
    try {
      const r = await saveEomDigestConfig({ levels: schedLevels, sendHourUtc: schedHourUtc });
      setSchedMsg(r?.saved ? { ok: true, text: '✓ Saved.' } : { ok: false, text: `✗ ${r?.error || 'save failed'}` });
    } catch (e) { setSchedMsg({ ok: false, text: `✗ ${e.message || 'failed'}` }); }
    finally { setSchedSaving(false); }
  }, [schedLevels, schedHourUtc]);

  // FOB Report — printable (→ PDF) + CSV export, so it can go into a DO/GM review.
  const $ = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString();
  // "Top item losers" case-pack suffix (backlog-master §6 / Notes 63 §EOM Change Monitor step 3):
  // every variance qty shown ALSO gets a `= X.XX case(s)` suffix where a case size is known, never
  // replacing the raw number -- same shape as ActionItemsProvenance/ItemJourneyView's caseSuffix,
  // reusing rawByLoc's already-merged .caseSz (see rawByLoc's own comment for where that comes
  // from). A missing/zero case size or missing qty renders nothing extra, same as those two.
  const fobCaseSuffix = (loc, wrin, variance) => {
    if (variance == null || !wrin) return '';
    const it = (rawByLoc[loc] || []).find(x => String(x.wrin) === String(wrin));
    const cs = it && it.caseSz;
    return (cs > 0) ? ` = ${(Math.abs(variance) / cs).toFixed(2)} case(s)` : '';
  };
  const fobRepPrintHtml = () => {
    const R = fobReport, esc = s => String(s || '').replace(/</g, '&lt;');
    const gap = r => r.gapPP == null ? '' : `${r.gapPP > 0 ? '+' : ''}${r.gapPP}pp`;
    const head = `<h1>FOB Report — ${scopeLabel()}</h1><p class="sub">Reporting ${R.reportPeriod}${R.reportPeriod !== period ? ` (latest month with real FOB; ${period} MTD not populated)` : ''} · ${R.summary.nStores} store(s) · dollar-weighted FOB vs target · avg ${R.summary.avgFobPP ?? '—'}% · ${R.summary.overTarget} over target · ${$(R.summary.oppDollars)}/mo opportunity</p>`;
    const opps = R.opportunities.length ? `<h1 style="font-size:14px">Biggest opportunities</h1><table><thead><tr><th>Store</th><th>Mkt</th><th>FOB</th><th>Tgt</th><th>Gap</th><th>Trend</th><th>Action</th></tr></thead><tbody>${R.opportunities.map(r => `<tr><td class="g">${esc(r.name || nm(r.loc))}</td><td>${r.org}</td><td class="g${r.overTarget ? ' r' : ''}">${pct2(r.fobPct)}</td><td>${pct2(r.target)}</td><td class="${r.gapPP > 0 ? 'r' : ''}">${gap(r)}</td><td>${r.trend.dir}</td><td>${esc(r.actions[0] || '')}</td></tr>`).join('')}</tbody></table>`
      : (R.summary.nStores === 0 && R.summary.nInputStores > 0)
      ? `<p class="sub" style="color:#b45309">⚠ No FOB data resolved for any of the ${R.summary.nInputStores} store(s) in scope — NOT confirmed clean; the report couldn't match FOB data to a store. Do not read this as an all-clear.</p>`
      : '<p class="sub">No over-target or regressing stores in scope — clean.</p>';
    const byOrg = R.orgs.map(o => `<h1 style="font-size:14px">${o.label} — avg ${o.summary.avgFobPP ?? '—'}%, ${o.summary.overTarget}/${o.summary.nStores} over target, ${o.summary.regressing} regressing</h1><table><thead><tr><th>Store</th><th>Patch</th><th>FOB</th><th>Tgt</th><th>Gap</th><th>Trend</th><th>Top item losers</th></tr></thead><tbody>${o.stores.map(r => `<tr><td class="g">${esc(r.name || nm(r.loc))}</td><td>${esc(r.patch || '')}</td><td class="g${r.overTarget ? ' r' : ''}">${pct2(r.fobPct)}</td><td>${pct2(r.target)}</td><td class="${r.gapPP > 0 ? 'r' : ''}">${gap(r)}</td><td>${r.trend.dir}${r.masking ? ' · masking' : ''}</td><td>${esc(r.topItems.map(i => `${i.descr} ${$(i.dolDiff)}${fobCaseSuffix(r.loc, i.wrin, i.variance)}`).join('; '))}</td></tr>`).join('')}</tbody></table>`).join('');
    return head + opps + byOrg;
  };
  // Leadership summary narrative — the district position + the math of laggards eroding achiever gains.
  const leadershipLines = () => {
    const L = fobReport.leadership; if (!L || L.districtFobPct == null) return [];
    const pctf = f => (f * 100).toFixed(2) + '%';
    const lines = [];
    lines.push(`District FOB is ${pctf(L.districtFobPct)} (dollar-weighted: ${$(L.totFob)} of food-over-base on ${$(L.totSales)} in sales) vs a ${pctf(L.districtTarget)} target — ${L.net > 0 ? '+' : ''}${$(L.net)}/mo ${L.net > 0 ? 'OVER' : 'under'} target across ${L.nStores} stores.`);
    if (L.achievers.length || L.laggards.length) {
      lines.push(`${L.achievers.length} store${L.achievers.length === 1 ? '' : 's'} under target banked ${$(L.savings)}/mo in savings; ${L.laggards.length} store${L.laggards.length === 1 ? '' : 's'} over target ran ${$(L.excess)}/mo over — offsetting ${$(L.erased)} of those gains.`);
      lines.push(L.net > 0
        ? `The over-target stores more than offset the top performers' gains, leaving the district ${$(L.net)}/mo over target — closing that gap is the whole opportunity.`
        : `The top performers still edged the district ${$(-L.net)}/mo ahead — and bringing the focus stores on board would add ${$(L.excess)}/mo more.`);
      const top3 = L.laggards.slice(0, 3).reduce((s, r) => s + (r.oppDollars || 0), 0);
      if (L.laggards.length) lines.push(`Bringing just the top ${Math.min(3, L.laggards.length)} focus stores to target recovers ${$(top3)}/mo.`);
    }
    return lines;
  };
  const leadershipPrintHtml = () => {
    const R = fobReport, L = R.leadership, esc = s => String(s || '').replace(/</g, '&lt;');
    const pctf = f => f == null ? '—' : (f * 100).toFixed(2) + '%';
    const head = `<h1>FOB Leadership Summary — ${scopeLabel()}</h1><p class="sub">Reporting ${R.reportPeriod} · ${R.summary.nStores} store(s) · dollar-weighted · for above-store leaders</p>`;
    const narrative = `<p style="font-size:13px;line-height:1.6;background:#f7f7f4;border-left:3px solid #b98a00;padding:10px 14px;margin:0 0 16px">${leadershipLines().map(esc).join('<br><br>')}</p>`;
    const lag = L.laggards.length ? `<h1 style="font-size:14px">Focus Stores — bringing these to target gets everyone on board (${$(L.excess)}/mo at stake)</h1><table><thead><tr><th>Store</th><th>Mkt</th><th>FOB</th><th>Tgt</th><th>Over by</th><th>$/mo over</th><th>What to do</th></tr></thead><tbody>${L.laggards.map(r => `<tr><td class="g">${esc(r.name)}</td><td>${r.org}</td><td class="g r">${pctf(r.fobPct)}</td><td>${pctf(r.target)}</td><td class="r">+${r.gapPP}pp</td><td class="g r">${$(r.oppDollars)}</td><td>${esc(r.actions[0] || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="sub">No stores over target — the whole scope is at/under. 🎉</p>';
    const ach = L.achievers.length ? `<h1 style="font-size:14px">Top Performers — the model (${$(L.savings)}/mo banked)</h1><table><thead><tr><th>Store</th><th>Mkt</th><th>FOB</th><th>Tgt</th><th>Under by</th><th>$/mo saved</th></tr></thead><tbody>${L.achievers.map(r => `<tr><td class="g">${esc(r.name)}</td><td>${r.org}</td><td class="g">${pctf(r.fobPct)}</td><td>${pctf(r.target)}</td><td>${r.gapPP}pp</td><td class="g">${$(r.savingsDollars)}</td></tr>`).join('')}</tbody></table>` : '';
    return head + narrative + lag + ach;
  };
  const fobRepCsv = () => {
    const R = fobReport;
    const rows = [['Market', 'Patch', 'Store', 'Loc', 'FOB%', 'Target%', 'GapPP', 'Trend', 'Masking', 'OppDollarsPerMo', 'TopAction']];
    for (const o of R.orgs) for (const r of o.stores) rows.push([o.label, r.patch || '', r.name || nm(r.loc), unpad(r.loc),
      r.fobPct != null ? (r.fobPct * 100).toFixed(2) : '', r.target != null ? (r.target * 100).toFixed(2) : '', r.gapPP ?? '',
      r.trend.dir, r.masking ? 'yes' : '', Math.round(r.oppDollars || 0), r.actions[0] || '']);
    return rows.map(r => r.map(csvCell).join(',')).join('\n');
  };

  // dispatch #225 Task 2 — the bespoke store <select> this fed (options scoped by state+patch
  // but not by the single-store selection) is gone, replaced by the shared LocationSelector's
  // own Store tier, which renders directly off its own tree — no separate options list needed.

  // Chronic Offenders — on-demand district-wide scan. Explicit run only (reads many rows), scoped
  // to the current location filter. Which items are chronically bad on our own pattern principles?
  const runChronicScan = useCallback(async (lb) => {
    const lookback = lb ?? chronicLookback;
    setChronicBusy(true); setChronicOpen(true); setChronicOpenRows({});
    try {
      const periodsAsc = lastPeriods(period, lookback);
      const scopedLocs = [...new Set(rows.map(r => String(r.loc)))];
      const varRows = await loadQsrVarianceHistoryAll({ periods: periodsAsc, locs: scopedLocs });
      setChronic({ items: scanChronicOffenders(varRows, { periodsAsc, tolerance: 50 }), periods: periodsAsc, nRows: varRows.length, _rows: varRows });
    } catch (e) {
      setChronic({ items: [], periods: [], nRows: 0, error: String(e?.message || e) });
    }
    setChronicBusy(false);
  }, [period, rows, chronicLookback]);

  // Count Reliability scan — same district variance pull, scored per store (least reliable first).
  const runReliabilityScan = useCallback(async (lb) => {
    const lookback = lb ?? relLookback;
    setRelBusy(true); setRelOpen(true);
    try {
      const periodsAsc = lastPeriods(period, lookback);
      const scopedLocs = [...new Set(rows.map(r => String(r.loc)))];
      const varRows = await loadQsrVarianceHistoryAll({ periods: periodsAsc, locs: scopedLocs });
      setRel({ stores: scanCountReliability(varRows, { periodsAsc, tolerance: 50 }), periods: periodsAsc, nRows: varRows.length });
    } catch (e) {
      setRel({ stores: [], periods: [], nRows: 0, error: String(e?.message || e) });
    }
    setRelBusy(false);
  }, [period, rows, relLookback]);

  // Rubber-band scan — same district variance pull, detects the padding→collapse pattern per store.
  const runRubberBandScan = useCallback(async (lb) => {
    const lookback = lb ?? rbLookback;
    setRbBusy(true); setRbOpen(true); setRbOpenRows({});
    try {
      const periodsAsc = lastPeriods(period, lookback);
      const scopedLocs = [...new Set(rows.map(r => String(r.loc)))];
      const varRows = await loadQsrVarianceHistoryAll({ periods: periodsAsc, locs: scopedLocs });
      setRb({ stores: scanRubberBand(varRows, { periodsAsc, tolerance: 50 }), periods: periodsAsc, nRows: varRows.length });
    } catch (e) {
      setRb({ stores: [], periods: [], nRows: 0, error: String(e?.message || e) });
    }
    setRbBusy(false);
  }, [period, rows, rbLookback]);

  // Meridian's real per-store FOB (from the loaded FOB stream) — the ground truth for cross-check.
  const meridianByStore = useMemo(() => {
    const m = {};
    for (const r of allRows) {
      const c = r.components || {};
      m[unpad(r.loc)] = { fob: r.fob$ || 0, fobPct: r.fobPct || 0, sales: c.sales || 0,
        comp: c.comp, raw: c.raw, cond: c.cond, emp: c.emp, statv: c.statv, unex: c.unex };
    }
    return m;
  }, [allRows]);
  const runXcheck = useCallback(() => {
    const parsed = parseExternalFob(xcText, allRows.map(r => r.loc));
    setXcResult(reconcileFob(parsed, meridianByStore));
  }, [xcText, allRows, meridianByStore]);

  // ── Baseline lock + Change Monitor ───────────────────────────────────────────
  // Build a FULL live snapshot of one store from what's already loaded (on-hand ∪ variance + FOB).
  // Used identically to WRITE a baseline and to compute the CURRENT side of the diff — no drift.
  const isoDay = (d) => !d ? null : (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  const buildLiveSnapshot = useCallback((r) => {
    const loc = String(r.loc);
    const oh = byLoc[loc] || [], vr = varByLoc[loc] || [];
    const vByWrin = {}; for (const v of vr) vByWrin[String(v.wrin)] = v;
    // RAW-source variance (the var-0 fix): the Raw Item count event logs the variance the instant a
    // manager submits (owner-confirmed), whereas the aggregate qsr_variance_stat lags. Prefer raw; the
    // aggregate is the fallback. So the baseline/current never capture a stale $0 for a counted item.
    const rawV = latestVarianceByWrin(rawByLoc[loc] || [], { asOf: new Date() });
    const dolOf = w => rawV[w]?.dolDiff ?? vByWrin[w]?.dolDiff ?? null;
    const varOf = w => rawV[w]?.variance ?? vByWrin[w]?.variance ?? null;
    const items = oh.map(o => {
      const w = String(o.wrin), v = vByWrin[w] || {};
      return {
        wrin: w, descr: o.descr || v.descr || '', cls: o.cls || v.cls || '',
        qty: o.totalUnits ?? null, onHandAmt: o.onHandAmt ?? null,
        dolDiff: dolOf(w), variance: varOf(w),
        lastCounted: isoDay(o.lastCounted) || isoDay(o.lastSubmitted) || rawV[w]?.lastCounted || null,
      };
    });
    // Variance-only items (no on-hand row) — retain them too so nothing is lost.
    const seen = new Set(items.map(i => i.wrin));
    for (const v of vr) { const w = String(v.wrin); if (!seen.has(w)) items.push({ wrin: w, descr: v.descr || '', cls: v.cls || '', qty: null, onHandAmt: null, dolDiff: dolOf(w), variance: varOf(w), lastCounted: rawV[w]?.lastCounted || null }); }
    const c = r.components || {};
    return {
      loc, period, name: r.name,
      fob: { sales: c.sales ?? null, fob: r.fob$ ?? null, fobPct: r.fobPct ?? null, comp: c.comp ?? null, raw: c.raw ?? null, cond: c.cond ?? null, emp: c.emp ?? null, statv: c.statv ?? null, unex: c.unex ?? null, asOf: c.asOf ?? null },
      count: { pctCounted: r.prog?.pctCounted ?? null, earlyPctCounted: r.prog?.earlyPctCounted ?? null, believesDone: !!r.prog?.believesDone, byClass: r.prog?.byClass ?? null },
      items,
    };
  }, [byLoc, varByLoc, rawByLoc, period]);

  // Lock a baseline for EVERY loaded store (not just the current filter) so the baseline is complete.
  const lockBaseline = useCallback(async () => {
    if (locking) return;
    setLocking(true); setLockMsg('');
    try {
      const snaps = allRows.map(r => ({ ...buildLiveSnapshot(r), kind: 'baseline', label: 'manual', takenAt: new Date() }));
      const res = await saveEomSnapshots(snaps);
      if (res.errors?.length) setLockMsg(`Saved ${res.saved}; ${res.errors.length} error(s): ${res.errors[0]}`);
      else setLockMsg(`✓ Locked baseline for ${res.saved} store${res.saved === 1 ? '' : 's'} at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
    } catch (e) { setLockMsg('Lock failed: ' + (e?.message || e)); }
    setLocking(false);
  }, [allRows, buildLiveSnapshot, locking]);

  // Open the Change Monitor. LEDGER-DERIVED (v4.743, spec §5b): the baseline is each item's variance AT
  // COUNT-COMPLETION, read straight from the raw ledger — no frozen snapshot, no $0 ghosts, no manual lock.
  // The auto "count-complete" snapshot is still used ONLY for the store-level FOB base→now (an aggregate the
  // ledger doesn't carry). Item helped/hurt/recount + the engagement verdict all come from the ledger.
  const openMonitor = useCallback(async () => {
    setMonOpen(true); setMonBusy(true); setMonOpenRows({}); setMon(null);
    try {
      const [ccSnaps, sr] = await Promise.all([
        loadEomSnapshots({ period, kind: 'count-complete', latestPerLoc: true }).catch(() => []),
        loadEomSecondaryReview({ period }),
      ]);
      setSecReview(sr || {});
      // Close window = the last few days of the period (the EOM count + any recounts). An item's FIRST count
      // in the window is its session count; later-day counts are recounts. Same start for every store.
      const closeStart = closeWindowStartFor(period, 3);
      const ccFob = {}, baselineKind = {};
      for (const s of ccSnaps) { const k = unpad(s.loc); ccFob[k] = { baseFobPct: s.fob?.fobPct ?? null, basePct: s.count?.earlyPctCounted ?? null }; baselineKind[k] = 'count-complete'; }

      const rawScoped = {}, perLoc = {};
      for (const r of rows) {
        const k = unpad(r.loc);
        const items = pickByLoc(rawByLoc, r.loc) || [];
        rawScoped[k] = items;
        const statVar = {}; for (const v of (pickByLoc(varByLoc, r.loc) || [])) if (v.dolDiff != null) statVar[String(v.wrin)] = v.dolDiff;
        perLoc[k] = {
          name: r.name || nm(r.loc), closeWindowStart: closeStart, statVar,
          baseFobPct: ccFob[k]?.baseFobPct ?? null, curFobPct: r.fobPct ?? null,
          basePct: ccFob[k]?.basePct ?? null, curPct: r.prog?.earlyPctCounted ?? null,
        };
      }
      const nAsCounted = Object.values(baselineKind).filter(v => v === 'count-complete').length;
      const hasLedger = Object.values(rawScoped).some(a => a.length);
      if (hasLedger) {
        const diff = ledgerScopeDiff(rawScoped, perLoc);
        setMon({ diff, takenAt: ccSnaps[0]?.takenAt || null, nBaseline: diff.nStores, baselineKind, nAsCounted, ledger: true });
      } else {
        // Fallback (no raw ledger loaded yet): keep the old snapshot diff so the view never goes blank.
        const baselinesByLoc = {}, currentsByLoc = {};
        for (const s of ccSnaps) { const k = unpad(s.loc); baselinesByLoc[k] = { loc: s.loc, fob: s.fob, count: s.count, items: s.items }; }
        for (const r of rows) currentsByLoc[unpad(r.loc)] = buildLiveSnapshot(r);
        setMon({ diff: diffScope(baselinesByLoc, currentsByLoc), takenAt: ccSnaps[0]?.takenAt || null, nBaseline: Object.keys(baselinesByLoc).length, baselineKind, nAsCounted, ledger: false });
      }
    } catch (e) {
      setMon({ error: String(e?.message || e) });
    }
    setMonBusy(false);
  }, [period, rows, rawByLoc, varByLoc, buildLiveSnapshot]);

  const markSecondary = useCallback(async (loc, status) => {
    setSecReview(m => ({ ...m, [String(loc)]: { ...(m[String(loc)] || {}), status } }));
    try { await saveEomSecondaryReview({ loc, period, status }); } catch {}
  }, [period]);

  // Count-date exception (owner 2026-07-31): accept a store's EARLY count as its EOM count — logged +
  // attributed (who approved, why). Toggling on/off updates the exceptions map so progress + diagnosis
  // re-derive with acceptEarly. Grant asks for the approver + reason so the workaround is tracked.
  const toggleException = useCallback(async (loc, existing) => {
    const key = String(loc);
    if (existing) {
      if (typeof window !== 'undefined' && !window.confirm(`Remove the accepted-early-count exception for ${nm(loc)}?`)) return;
      setExceptions(m => { const n = { ...m }; delete n[key]; return n; });
      try { await deleteEomCountException({ loc, period }); } catch {}
      return;
    }
    // The perceived FULL-count date = the day the store counted the bulk of its items (mode of the
    // items' last-counted dates), so the accepted count is dated to when it actually happened (owner).
    const dayCount = {};
    for (const o of (byLoc[key] || [])) { const d = isoDay(o.lastCounted) || isoDay(o.lastSubmitted); if (d) dayCount[d] = (dayCount[d] || 0) + 1; }
    const acceptedDate = Object.keys(dayCount).sort((a, b) => dayCount[b] - dayCount[a])[0] || null;
    const approvedBy = typeof window !== 'undefined' ? window.prompt(`Grant "accepted early count" exception for ${nm(loc)}${acceptedDate ? ` — full count dated ${acceptedDate}` : ''}.\nApproved by (above-store leader):`, '') : '';
    if (approvedBy == null) return;   // cancelled
    const note = typeof window !== 'undefined' ? (window.prompt('Reason / note (optional):', '') || '') : '';
    const rec = { kind: 'early-count-accepted', approvedBy: approvedBy.trim() || 'unspecified', note, acceptedDate, createdAt: new Date().toISOString() };
    setExceptions(m => ({ ...m, [key]: rec }));
    try { await saveEomCountException({ loc, period, approvedBy: rec.approvedBy, note, acceptedDate }); } catch {}
  }, [period, byLoc]);

  // ── Dispatch #227 report data (all three are pure presentation over data this hub already
  // computes — no new engine calls beyond what `rows`/`rawByLoc`/`varByLoc` already feed the
  // existing tabs) ──────────────────────────────────────────────────────────────────────────────

  // Report-self-dating stamp (Report 1's "Date" control): today for the open/current period, else
  // the period's own last calendar day for a closed period being reviewed after the fact — never
  // "today" printed on a report about a month that's already over.
  const reportAsOf = useMemo(() => (period && period < periodKey(new Date()) ? lastDayOfPeriod(period) : new Date()), [period]);

  // Report 1 — district-wide missing/uncounted-items report. Reuses `rows[].uncountedByClass`
  // verbatim (built above from the SAME diagnoseIncompleteCount() call the Scoreboard/EOM Count
  // tabs already make per store) — no second diagnosis run. Sort: location (name), then class
  // (DIGEST_CLASS_ORDER — Food→Condiment→Paper→Non-Product, the same order constant classSummary
  // below uses), then valueAtRisk descending WITHIN a class — the last part is free: each class's
  // item array already arrives pre-sorted that way out of diagnoseIncompleteCount().
  const missingItemsRows = useMemo(() => {
    const out = [];
    const sortedRows = [...rows].sort((a, b) => a.name.localeCompare(b.name));
    for (const r of sortedRows) {
      for (const cls of DIGEST_CLASS_ORDER) {
        for (const it of (r.uncountedByClass[cls] || [])) {
          out.push({ loc: r.loc, storeName: r.name, org: r.org, cls, ...it, recommendation: recommendationForItem(it) });
        }
      }
    }
    return out;
  }, [rows]);

  // Report 3 — recount-impact. Per scoped store, ledgerBaselineDiff() (the SAME function dispatch
  // #226's SAGE tool, `query_eom_recount_impact`, reuses for the identical question) grades each
  // item's close-window session→final move; this flattens every item that was actually RECOUNTED
  // (owner: "which products were recounted") across every store in scope into one sortable list.
  // Recount-Impact Report window (owner req, 2026-10-03): EOM is the default/primary view (the
  // last 3 calendar days of the month — the original, narrower scope). "Weekly" reuses the SAME
  // autoWindowDays clustering already proven live on the At-A-Glance "Items Recounted" tile
  // (ItemsRecountedTile, at-a-glance.js v3) instead of a new windowing concept: it derives each
  // item's own recount window from its count-day clustering, so it naturally catches any week's
  // recount, not just month-end, without a second engine or a guessed new constant.
  const [recountMode, setRecountMode] = useState('eom');

  // Sort: class (DIGEST_CLASS_ORDER), then |Δ (dMag — the variance-magnitude move that determines
  // helped/hurt)| descending within class.
  const recountImpactRows = useMemo(() => {
    const closeStart = closeWindowStartFor(period, 3);
    const windowOpts = recountMode === 'weekly' ? { autoWindowDays: 3 } : { closeWindowStart: closeStart };
    const out = [];
    for (const r of rows) {
      const items = pickByLoc(rawByLoc, r.loc) || [];
      if (!items.length) continue;
      const statVar = {};
      for (const v of (pickByLoc(varByLoc, r.loc) || [])) if (v.dolDiff != null) statVar[String(v.wrin)] = v.dolDiff;
      let diff;
      try { diff = ledgerBaselineDiff(items, { ...windowOpts, officialVarByWrin: statVar }); } catch { continue; }
      // Store sales for the period, already loaded (meridianByStore's own source) — lets the
      // report show each recounted item's FOB impact as a PERCENT of sales, not just a dollar
      // amount (owner req, 2026-10-02: "assign a dollar and percent to it"), with no new data pull.
      const sales = r.components?.sales || null;
      for (const it of diff.items) {
        if (!it.recounted) continue;
        out.push({
          loc: r.loc, storeName: r.name, org: r.org, cls: normClass(it.cls),
          wrin: it.wrin, descr: it.descr, nRecounts: it.nRecounts,
          baseVar: it.baseVar, curVar: it.curVar, dMag: it.dMag, verdict: it.verdict,
          verdictText: recountVerdictText(it),
          basePct: sales ? it.baseVar / sales : null, curPct: sales ? it.curVar / sales : null,
          dPct: sales ? it.dMag / sales : null,
        });
      }
    }
    out.sort((a, b) => (DIGEST_CLASS_ORDER.indexOf(a.cls) - DIGEST_CLASS_ORDER.indexOf(b.cls)) || (Math.abs(b.dMag || 0) - Math.abs(a.dMag || 0)));
    return out;
  }, [rows, rawByLoc, varByLoc, period, recountMode]);

  // Per-location recount summary (owner req, 2026-10-02: "determine which locations performed
  // any recounts... simple recounts performed or not"). Every in-scope store appears, including
  // ones with ZERO recounted items this period — recountImpactRows only ever lists stores that
  // HAD a recount, so a store with none was previously invisible in this report, not shown as "no".
  const recountLocationSummary = useMemo(() => {
    const byLoc = {};
    for (const r of rows) byLoc[String(r.loc)] = { loc: r.loc, storeName: r.name, org: r.org,
      recounted: false, nItems: 0, nHelped: 0, nHurt: 0, helpedDol: 0, hurtDol: 0 };
    for (const it of recountImpactRows) {
      const k = String(it.loc);
      if (!byLoc[k]) byLoc[k] = { loc: it.loc, storeName: it.storeName, org: it.org,
        recounted: false, nItems: 0, nHelped: 0, nHurt: 0, helpedDol: 0, hurtDol: 0 };
      const s = byLoc[k];
      s.recounted = true; s.nItems++;
      if (it.verdict === 'helping') { s.nHelped++; s.helpedDol += Math.abs(it.dMag || 0); }
      else if (it.verdict === 'hurting') { s.nHurt++; s.hurtDol += Math.abs(it.dMag || 0); }
    }
    const out = Object.values(byLoc).map(s => ({ ...s, netDol: s.helpedDol - s.hurtDol }));
    // Recounted stores first (most items recounted first), then not-recounted, alphabetically.
    out.sort((a, b) => (b.recounted - a.recounted) || (b.nItems - a.nItems) || String(a.storeName).localeCompare(String(b.storeName)));
    return out;
  }, [rows, recountImpactRows]);

  // Report 4 — month's count-swing ledger (owner req, 2026-08-31, verbatim: "take all the items
  // that where lost during the month, which little hope of recovering by a recount at eom... I
  // want to see the accumulative total of those and what they were and when it happened along
  // with if a recount took place at the time or not and who the counting manager was"). Per scoped
  // store, storeSwingLedger() flattens buildStoreJourneys()'s existing per-item counts[] into one
  // row per material count-event across the WHOLE period (not just the close window) — no new
  // engine, no new pull. Sort: class, then |$| descending within class, matching the recount-impact
  // report's own convention above.
  const swingLedgerRows = useMemo(() => {
    const out = [];
    const topSwingers = [];
    const reconstructions = [];
    let totalDollars = 0;
    for (const r of rows) {
      const items = pickByLoc(rawByLoc, r.loc) || [];
      if (!items.length) continue;
      const led = storeSwingLedger(items, { period, asOf: new Date() });
      totalDollars += led.totalDollars;
      for (const row of led.rows) {
        out.push({ loc: r.loc, storeName: r.name, org: r.org, cls: normClass(row.cls), ...row });
      }
      for (const t of led.topSwingers) topSwingers.push({ loc: r.loc, storeName: r.name, ...t });
      // Product reconstruction (owner req, 2026-08-31) — cross-reference this store's shortages
      // against the SAME rawInfoByLoc recipe data caseSz now merges from, all-material-swings scope
      // (owner-confirmed: not just locked). One store's ingredients can't reconstruct another
      // store's burger, so this must run per-store, not on the pooled `out` list.
      const info = rawInfoByLoc[r.loc];
      if (info) {
        // salesByItem keyed by item_number for JUST this store, pulled out of the district-wide
        // pmixSales map (keyed 'loc:item') — see the effect below this memo for how it's filled.
        const salesByItem = {};
        for (const k of Object.keys(pmixSales)) {
          const [kloc, kitem] = k.split(':');
          if (kloc === String(r.loc)) salesByItem[kitem] = pmixSales[k];
        }
        const candidates = reconstructMissingProducts(led.rows, info, { salesByItem: Object.keys(salesByItem).length ? salesByItem : null });
        if (candidates.length) reconstructions.push({ loc: r.loc, storeName: r.name, org: r.org, candidates });
      }
    }
    out.sort((a, b) => (DIGEST_CLASS_ORDER.indexOf(a.cls) - DIGEST_CLASS_ORDER.indexOf(b.cls)) || (Math.abs(b.dollars || 0) - Math.abs(a.dollars || 0)));
    // District-wide top swingers — re-ranked across every scoped store's own top-10 (each already
    // sorted worst-net-first, matching buildStoreJourneys()'s own ordering).
    topSwingers.sort((a, b) => Math.abs(b.netCountDollars || 0) - Math.abs(a.netCountDollars || 0));
    return { rows: out, totalDollars, topSwingers: topSwingers.slice(0, 10), reconstructions };
  }, [rows, rawByLoc, rawInfoByLoc, period, pmixSales]);

  // Fetch real sales for exactly the (loc, item_number) pairs the FIRST pass above just named as
  // candidates (2026-08-31, same-day follow-up to product reconstruction — owner: "your logic is
  // valid about a low volume item, not likely the cause. more likely high volume items"). Runs
  // AFTER swingLedgerRows so it has real candidates to target; when the fetch resolves, pmixSales
  // updates, swingLedgerRows above re-runs (it depends on pmixSales), and the SAME candidates come
  // back re-ranked by real sales volume — this effect does not itself change what surfaces, only
  // what feeds the ranking. A stable, sorted key string (not the reconstructions array reference,
  // which is a new array every render) keeps this from re-fetching every render.
  const reconstructionPairsKey = useMemo(() => {
    const pairs = [];
    for (const store of swingLedgerRows.reconstructions) {
      for (const c of store.candidates) pairs.push({ loc: store.loc, item: c.itemNumber });
    }
    return pairs;
  }, [swingLedgerRows.reconstructions]);
  useEffect(() => {
    if (!reconstructionPairsKey.length) return;
    let cancelled = false;
    loadPmixSalesByItems(reconstructionPairsKey).then(sales => { if (!cancelled) setPmixSales(sales); }).catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(reconstructionPairsKey)]);

  // Cross-store recount consistency (2026-08-31, memory/scoping-sage-mcnuggets-learning-2026-08-31.md):
  // the SAME item recounted at multiple stores THIS scope/period, with some recounts helping and others
  // hurting -- the signature of a crew-technique/UOM gap at specific stores, not independent noise (real
  // example: Chicken McNuggets, July -- Defuniak/Bonifay/Tecumseh/Atoka all recounted it and it got
  // worse, Ardmore-Broadway/Ardmore-Cooper recounted the identical item and it helped). A pure re-group
  // of recountImpactRows already computed above -- no second data pull, can't drift from the flat table.
  const crossStoreConsistency = useMemo(() => crossStoreRecountConsistency(recountImpactRows), [recountImpactRows]);

  // District EOM Summary over the CURRENT scope (rows are already filtered by state/patch/store).
  // Merged per-store targets (DEFAULT_TARGETS < this period's monthly_targets override, 2026-08-31
  // fix) built ONCE for the whole store universe and passed to buildDistrictSummary() in place of
  // raw DEFAULT_TARGETS -- it indexes targetsByLoc[loc] internally already, so no other change is
  // needed there. sumCsv's own dOf() below reuses the SAME map for its per-component deltas
  // instead of a second raw DEFAULT_TARGETS lookup, so the CSV export can't drift from this panel.
  const mergedTgts = useMemo(() => {
    const out = {};
    for (const loc in DEFAULT_TARGETS) out[loc] = { ...DEFAULT_TARGETS[loc], ...(monthlyOverrideFor(loc, period) || {}) };
    return out;
  }, [monthlyOverrideFor, period]);
  const districtSummary = useMemo(() => buildDistrictSummary(rows, mergedTgts), [rows, mergedTgts]);
  const sumCsv = () => {
    const H = ['Store', 'Prod Sales', 'FOB $', 'FOB %', 'FOB target %', 'FOB ± pp',
      ...COMP_META.map(m => `${m.label} $`), ...COMP_META.map(m => `${m.label} %`), ...COMP_META.map(m => `${m.label} ±pp`),
      'Count %', ...CLASS_META.map(m => `${m.label} %`), 'Ready', 'Uncounted F/C', '$ over target'];
    const rows2 = districtSummary.stores.map(s => {
      const pctOf = k => s.sales ? (s.comps[k] / s.sales * 100) : null;
      const dOf = m => { const p = pctOf(m.k); const t = mergedTgts[unpad(s.loc)]?.[m.tgt]; return (p != null && t != null) ? (p - t * 100) : null; };
      return [nm(s.loc), Math.round(s.sales), Math.round(s.fobD), s.fobPct != null ? (s.fobPct * 100).toFixed(2) : '', s.fobTgt != null ? (s.fobTgt * 100).toFixed(2) : '', s.deltaPp != null ? s.deltaPp.toFixed(2) : '',
        ...COMP_META.map(m => Math.round(s.comps[m.k])), ...COMP_META.map(m => { const p = pctOf(m.k); return p != null ? p.toFixed(2) : ''; }), ...COMP_META.map(m => { const d = dOf(m); return d != null ? d.toFixed(2) : ''; }),
        s.countPct != null ? (s.countPct * 100).toFixed(2) : '', ...CLASS_META.map(m => { const p = s.classPct[m.k]; return p != null ? (p * 100).toFixed(2) : ''; }), s.believesDone ? 'yes' : 'no', s.uncountedFC, s.over$ != null ? Math.round(s.over$) : ''];
    });
    return toCsv(H, rows2);
  };
  const sumPrintHtml = () => {
    const d = districtSummary; const r = d.rollup;
    const $ = v => `$${Math.round(v || 0).toLocaleString()}`;
    const pctS = (p) => p != null ? `${(p * 100).toFixed(2)}%` : '—';
    const head = `<h1>District EOM Summary — ${scopeLabel()}</h1><p class="sub">${period} · ${r.nStores} store(s) · dollar-weighted FOB roll-up</p>
      <table><tbody>
      <tr><th>District FOB</th><td class="g">${pctS(r.fobPct)} · ${$(r.fob$)}</td><th>vs target</th><td>${pctS(r.fobTgt)}${r.fobPct != null && r.fobTgt != null ? ` (${r.fobPct >= r.fobTgt ? '+' : ''}${((r.fobPct - r.fobTgt) * 100).toFixed(2)}pp)` : ''}</td><th>Prod Sales</th><td>${$(r.sales)}</td></tr>
      <tr><th>Count</th><td colspan="5">${d.completion.ready} ready · ${d.completion.counting} counting · ${d.completion.notStarted} not started · avg ${d.completion.avgCountPct != null ? (d.completion.avgCountPct * 100).toFixed(2) + '%' : '—'} · ${d.completion.storesWithUncountedFC} Location(s) with uncounted Food/Condiment${d.completion.totalUncountedFC ? ` (${d.completion.totalUncountedFC} Items Total)` : ''}</td></tr>
      <tr><th>By class</th><td colspan="5">${CLASS_META.map(m => { const p = d.completion.byClass[m.k]; return `${m.label} ${p != null ? (p * 100).toFixed(2) + '%' : '—'}${m.k === 'nonproduct' ? ' (due last day of month)' : ''}`; }).join(' · ')}</td></tr>
      <tr><th>Opportunity</th><td colspan="5">${$(d.totalOver$)} over target across ${d.opportunity.length} store(s) · biggest component opportunity vs target: ${d.analysis.anyOverTarget ? `${d.analysis.biggestComp.label} (${d.analysis.biggestComp.deltaPp != null ? `+${d.analysis.biggestComp.deltaPp.toFixed(2)}pp · ` : ''}${$(d.analysis.biggestComp.over$)} over)` : 'all components at/under target'}</td></tr>
      </tbody></table>`;
    const rowsHtml = d.stores.slice().sort((a, b) => (b.over$ || -1e9) - (a.over$ || -1e9)).map(s =>
      `<tr><td>${nm(s.loc)}</td><td class="${s.deltaPp > 0 ? 'r' : ''}">${pctS(s.fobPct)}${s.deltaPp != null ? ` (${s.deltaPp >= 0 ? '+' : ''}${s.deltaPp.toFixed(2)})` : ''}</td><td>${$(s.fobD)}</td>${COMP_META.map(m => `<td>${$(s.comps[m.k])}</td>`).join('')}<td>${s.countPct != null ? (s.countPct * 100).toFixed(2) + '%' : '—'}${s.uncountedFC ? ` <span class="r">(${s.uncountedFC} F/C)</span>` : ''}</td>${CLASS_META.map(m => { const p = s.classPct[m.k]; return `<td>${p != null ? (p * 100).toFixed(2) + '%' : '—'}</td>`; }).join('')}<td>${s.believesDone ? '✓' : s.countPct > 0.01 ? 'counting' : '—'}</td></tr>`).join('');
    const table = `<h1 style="margin-top:18px">By store</h1><table><thead><tr><th>Store</th><th>FOB % (±tgt)</th><th>FOB $</th>${COMP_META.map(m => `<th>${m.label}</th>`).join('')}<th>Count</th>${CLASS_META.map(m => `<th>${m.short}</th>`).join('')}<th>Ready</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
    return head + table;
  };

  // ── Scan exports (Save CSV / Print) — supporting facts for coaching + records ──
  const scopeLabel = () => `${patch ? `patch: ${patch}` : (scope === 'all' ? 'all stores' : scope)}${oneStore ? ` · ${nm(oneStore)}` : ''}`;
  const relCsv = () => {
    const H = ['Store', 'Grade', 'Score %', 'Items scored', 'Inconsistent', 'Fluctuating', 'WRIN', 'Item', 'Class', 'Swing $', 'High $', 'High period', 'Low $', 'Low period'];
    const out = [];
    for (const s of (rel?.stores || [])) {
      if (!s.worst?.length) { out.push([nm(s.loc), s.grade, s.score, s.nItems, s.nInconsistent, s.nFluct, '', '(no flagged items)', '', '', '', '', '', '']); continue; }
      for (const w of s.worst) out.push([nm(s.loc), s.grade, s.score, s.nItems, s.nInconsistent, s.nFluct, w.wrin, w.descr || '', w.cls || '', Math.round(w.swing || 0), Math.round(w.swingHi || 0), w.swingHiP || '', Math.round(w.swingLo || 0), w.swingLoP || '']);
    }
    return toCsv(H, out);
  };
  const relPrintHtml = () => {
    const p = rel?.periods || [];
    const body = (rel?.stores || []).map(s => {
      const items = (s.worst || []).map(w => `<tr><td class="mono">${w.wrin}</td><td>${w.descr || ''}</td><td>${w.cls || ''}</td><td class="r">$${Math.round(w.swing || 0).toLocaleString()}</td><td>+$${Math.round(w.swingHi || 0).toLocaleString()} (${w.swingHiP || ''}) &rarr; -$${Math.abs(Math.round(w.swingLo || 0)).toLocaleString()} (${w.swingLoP || ''})</td></tr>`).join('') || '<tr><td colspan="5">No flagged items — consistent.</td></tr>';
      return `<h1 style="margin-top:20px">${nm(s.loc)} — <span class="g">${s.grade}</span> (${s.score}%)</h1><p class="sub">${s.nInconsistent} inconsistent of ${s.nItems} scored${s.nFluct ? ` &middot; ${s.nFluct} fluctuating` : ''}</p><table><thead><tr><th>WRIN</th><th>Item</th><th>Class</th><th>Swing</th><th>Biggest over &rarr; short (period)</th></tr></thead><tbody>${items}</tbody></table>`;
    }).join('');
    return `<h1>Count Reliability — ${scopeLabel()}</h1><p class="sub">${p[0] || ''} &rarr; ${p[p.length - 1] || ''} &middot; ${(rel?.nRows || 0).toLocaleString()} rows read &middot; least reliable first</p>${body}`;
  };
  const chronicCsv = () => {
    const H = ['Item', 'WRIN', 'Worst pattern', 'Stores affected', '$ at stake'];
    return toCsv(H, (chronic?.items || []).map(it => [it.descr || it.wrin, it.wrin, (PATTERN_META[it.worst]?.label) || it.worst || '', it.nStores, Math.round(it.totalDol || 0)]));
  };
  const chronicPrintHtml = () => {
    const p = chronic?.periods || [];
    const rowsHtml = (chronic?.items || []).map(it => `<tr><td>${it.descr || it.wrin}</td><td class="mono">${it.wrin}</td><td>${(PATTERN_META[it.worst]?.label) || it.worst || ''}</td><td>${it.nStores}</td><td class="r">$${Math.round(it.totalDol || 0).toLocaleString()}</td></tr>`).join('');
    return `<h1>Chronic Offenders — ${scopeLabel()}</h1><p class="sub">${p[0] || ''} &rarr; ${p[p.length - 1] || ''} &middot; ${(chronic?.nRows || 0).toLocaleString()} rows &middot; worst across the most stores first</p><table><thead><tr><th>Item</th><th>WRIN</th><th>Worst pattern</th><th>Stores</th><th>$ at stake</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  };
  const rbCsv = () => {
    const H = ['Store', 'Rubber-band items', 'Total snap $', 'WRIN', 'Item', 'Class', 'Snap $', 'Over periods', 'Over $ built up', 'Snapped period'];
    const out = [];
    for (const s of (rb?.stores || [])) {
      for (const w of s.worst) out.push([nm(s.loc), s.nItems, Math.round(s.totalSnap), w.wrin, w.descr || '', w.cls || '', Math.round(w.snap || 0), `${w.overN} (${w.from || ''})`, Math.round(w.overSum || 0), w.to || '']);
    }
    return toCsv(H, out);
  };
  const rbPrintHtml = () => {
    const p = rb?.periods || [];
    const body = (rb?.stores || []).map(s => {
      const items = (s.worst || []).map(w => `<tr><td class="mono">${w.wrin}</td><td>${w.descr || ''}</td><td>${w.cls || ''}</td><td class="r">$${Math.round(w.snap || 0).toLocaleString()}</td><td>+$${Math.round(w.overSum || 0).toLocaleString()} over ${w.overN} mo (from ${w.from || ''}) &rarr; snapped ${w.to || ''}</td></tr>`).join('') || '<tr><td colspan="5">No rubber-band items.</td></tr>';
      return `<h1 style="margin-top:20px">${nm(s.loc)} — ${s.nItems} item(s), $${Math.round(s.totalSnap || 0).toLocaleString()} snap exposure</h1><table><thead><tr><th>WRIN</th><th>Item</th><th>Class</th><th>Snap $</th><th>Padding built up &rarr; collapse</th></tr></thead><tbody>${items}</tbody></table>`;
    }).join('');
    return `<h1>Rubber-band (padding &rarr; collapse) — ${scopeLabel()}</h1><p class="sub">${p[0] || ''} &rarr; ${p[p.length - 1] || ''} &middot; ${(rb?.nRows || 0).toLocaleString()} rows &middot; biggest snap exposure first</p>${body}`;
  };

  // Build a store's follow-up draft (same diagnosis the 🔬 button uses → a real action plan, not just
  // ── Shared diagnosis result + report opts (used by BOTH the full-report modal and the message
  // draft, so the recap can never drift from the report). buildDiagResult mirrors openDiag's data
  // shape exactly; diagOptsFor returns the report options incl. the FOB one-liner inputs.
  const buildDiagResult = useCallback((loc, name, components, screen = null) => {
    const c = components || {};
    return runDiagnosis({
      store: loc, storeName: name, period, asOf: new Date(), checks: [...activeChecks, WASTE_PERIOD_CHECK],
      data: {
        fob: c.sales ? { sales: c.sales, compWaste: c.comp, rawWaste: c.raw, condiments: c.cond, empMgrMeals: c.emp, statVariance: c.statv, unexplained: c.unex } : null,
        // dispatch #176's key-name-sync fix made the fob-components CHECK correct, but never
        // wired -- this data object never carried a `targets` key at all, so `ctx.data.targets`
        // was always {} and the check's `t[tk]` lookup always failed silently, for every store,
        // ever. Same tg-building pattern diagOptsFor() already uses for the report narrative.
        targets: { ...(DEFAULT_TARGETS[unpad(loc)] || {}), ...(monthlyOverrideFor(loc, period) || {}) },
        onHand: (byLoc[loc] || []).map(r => ({
          wrin: r.wrin, cls: r.cls, descr: r.descr, onHandAmt: r.on_hand_amt ?? r.onHandAmt,
          totalUnits: r.total_units ?? r.totalUnits,
          lastCounted: r.last_counted ? new Date(r.last_counted + 'T00:00:00') : (r.lastCounted || null),
          lastSubmitted: r.last_submitted ? new Date(r.last_submitted + 'T00:00:00') : (r.lastSubmitted || null),
        })),
        variance: varByLoc[loc] || [], waste: wasteByLoc[loc] || [], wastePeriods: wastePeriodsByLoc[loc] || [], transfers: xferByLoc[loc] || [],
        unmatchedTransfers: unmatchedXfer, selfServeTower: selfServeTowers.has(unpad(loc)), rawItems: rawByLoc[loc] || [],
        fountainBaseline: fountainBaselineByLoc[unpad(loc)] || null, screen,
      },
    });
  }, [byLoc, varByLoc, wasteByLoc, wastePeriodsByLoc, xferByLoc, rawByLoc, unmatchedXfer, selfServeTowers, activeChecks, period, fountainBaselineByLoc, monthlyOverrideFor]);

  // Hidden from the report for now (owner, 2026-12-31: "Take it off" — cash controls are still part of FOB, it's a
  // matter of timing). Flip SHOW_CASH_CONTROLS to bring the section back; the work behind it is unchanged.
  // Cash Controls — EOM/FOB linkage (2026-08-31, owner req): "at some point we have to link cash
  // controls to food cost and report that as well." Generalized at the STORE level, never a
  // register number or an employee name -- register-audit.js's own Register Audit report already
  // does per-employee attribution BY DESIGN (dispatch #200 removed its redaction gate on purpose),
  // so this section stays store-level and points there for the person-level dig-in instead of
  // duplicating it. Sourced via metric-source.js's auto-first per-day helpers (CLAUDE.md's data-
  // sourcing standard) -- never by filtering ctrlRows/cashRows/glimpseRows directly. discPct/
  // tRedAPct/tRedBPct use metricSumRatio (true Sum-num/Sum-den) rather than metricAvg's mean-of-
  // daily, since an in-progress "today" would otherwise distort a still-open EOM period the same
  // way #153 found for OEPE/TPPH (CLAUDE.md's own "watch for incomplete DAR days" note). $/count
  // metrics are plain period sums. manualRefAmt deliberately excluded -- its own METRIC_SOURCES
  // chain can fall back to auditRows (the per-EMPLOYEE table), and this section must never
  // silently pull an employee-attributed number into a store-level line.
  const controlsRange = useMemo(() => ({ s: `${period}-01`, e: isoDay(reportAsOf) }), [period, reportAsOf]);
  const controlsSummaryFor = useCallback((loc) => {
    const sum = (key) => Object.values(metricSeries(ds, loc, controlsRange, key)).reduce((s, v) => s + (v || 0), 0);
    const ratio = (key) => { const r = metricSumRatio(ds, loc, controlsRange, key); return r ? r.value : null; };
    const cashOSAmt = sum('cashOSAmt'), posOverAmt = sum('posOverAmt');
    const refundAmt = sum('cashRefAmt') + sum('cashlessRefAmt');
    const tRedACnt = sum('tRedACnt'), tRedBCnt = sum('tRedBCnt');
    const discPct = ratio('discPct'), tRedAPct = ratio('tRedAPct'), tRedBPct = ratio('tRedBPct');
    const hasAny = Math.abs(cashOSAmt) >= 1 || posOverAmt >= 1 || refundAmt >= 1 || tRedACnt >= 1 || tRedBCnt >= 1 || discPct != null;
    return hasAny ? { cashOSAmt, posOverAmt, refundAmt, tRedACnt, tRedBCnt, discPct, tRedAPct, tRedBPct } : null;
  }, [ds, controlsRange]);

  const diagOptsFor = useCallback((loc, components) => {
    const incomplete = diagnoseIncompleteCount(byLoc[loc] || [], { period, asOf: new Date(), acceptEarly: !!exceptions[loc] });
    const caseSzByWrin = {};
    for (const it of (rawByLoc[loc] || [])) { if (it.caseSz > 0) caseSzByWrin[String(it.wrin)] = it.caseSz; }
    const c = components || {};
    // 2026-08-31 fix -- this `tg` feeds the RECAP/FULL REPORT TEXT itself (the "vs 4.00% target"
    // line, and formatDiagnosisReport()'s driver-analysis that names which component is driving
    // an overage), not just a UI chip -- so a stale DEFAULT_TARGETS-only value here was wrong in
    // the actual message body sent to stores, not just on-screen.
    const tg = { ...(DEFAULT_TARGETS[unpad(loc)] || {}), ...(monthlyOverrideFor(loc, period) || {}) };
    const pct = c.fobPct != null ? c.fobPct : (c.sales ? (c.fob / c.sales) : null);
    const fob = pct != null ? { pct, tgt: tg.tFOBTarget != null ? Number(tg.tFOBTarget) : null, dollars: c.fob ?? null, components: fobComponentDeltas(c, tg) } : null;
    return { incomplete, caseSzByWrin, selfServeTower: selfServeTowers.has(unpad(loc)), fob, exception: exceptions[loc] || null, controls: SHOW_CASH_CONTROLS ? controlsSummaryFor(loc) : null };
  }, [byLoc, rawByLoc, period, selfServeTowers, exceptions, monthlyOverrideFor, controlsSummaryFor]);

  // The report's three short depths for one store (Glance / Start here / Patterns), from the same diagnosis and the same FOB numbers as the full one.
  const levelsFor = useCallback((loc, result, opts) => {
    const u = unpad(loc), info = rawInfoByLoc[u] || rawInfoByLoc[loc] || {}, caseSz = { ...opts.caseSzByWrin };
    for (const w in info) if (info[w].caseQty > 0) caseSz[w] = info[w].caseQty;
    const history = priorVar ? { periods: priorVar.periods, rows: priorVar.byLoc[u] || [] } : null;
    return { ...buildEomLevels(result, { ...opts, caseSz, history, transfers: xferByLoc[u] || xferByLoc[loc] || [] }), history, caseSz };
  }, [rawInfoByLoc, priorVar, xferByLoc]);

  // Pure — returns the draft object with BOTH the abbreviated recap (default message, Notes 37 C1)
  // and the full report one click away. Reused by openDraft AND the bulk "Message all" generator.
  const computeDraft = useCallback((loc, name, components) => {
    let recapBody = '', fullBody = '', followupBody = '', patternsBody = '', levels = null, diagRows = [], actionItems = [];
    const opts = diagOptsFor(loc, components);
    if (hasDiagData.has(loc) || (components && components.sales)) {
      try {
        const result = buildDiagResult(loc, name, components);
        // The store message IS the report's "Start here" depth (owner, 2026-12-31), so the email, the GM's screen and the report never disagree.
        levels = levelsFor(loc, result, opts);
        recapBody = levels.start; patternsBody = levels.patterns;
        fullBody = formatDiagnosisReport(result, { ...opts, mode: 'full' });
        // Housekeeping (2026-08-31, owner req) — obsolete/discontinued/inactive verify-and-clear,
        // split out of Full so a less-technical store manager isn't handed routine maintenance
        // alongside this cycle's actual food-cost action items. One click away, not gone.
        followupBody = formatDiagnosisReport(result, { ...opts, mode: 'followup' });
        actionItems = result.actionItems || [];
        diagRows = (result.findings || []).filter(f => (f.severity ?? 0) >= 1).map(f => ({
          sev: f.severity ?? 0, sevWord: String(f.severityWord || '').toUpperCase(),
          item: f.title, wrin: f.data?.wrin || '', dollars: f.dollars, note: f.detail,
        }));
      } catch { /* diagnosis is best-effort */ }
    }
    // Fall back to the plain recount nudge if the diagnosis produced nothing (e.g. no FOB/variance yet).
    if (!recapBody) {
      const msg = buildIncompleteCountMessage(name, byLoc[loc] || [], { period, asOf: new Date() });
      recapBody = msg.body; fullBody = msg.body;
    }
    const inc = opts.incomplete;
    const uncounted = (inc && inc.uncounted) ? inc.uncounted.slice(0, 20) : [];
    const hasGaps = !!(inc && inc.uncountedCount);
    // Subject leads with FOB vs target — NOT a raw findings count. "(239 to do now)" overwhelmed
    // (owner Notes 38); the focused Top-5 lives in the body, so the subject just frames the result.
    const fp = opts.fob;
    let fobTail = '';
    if (fp && fp.pct != null) {
      const dpp = fp.tgt != null ? (fp.pct - fp.tgt) : null;
      fobTail = dpp == null ? `: ${(fp.pct * 100).toFixed(2)}%` : dpp > 0.00005 ? `: ${(dpp * 100).toFixed(2)} points over target` : ': target met';
    }
    const subject = `${name} month-end food cost${fobTail}`;
    return { loc, name, subject, components, levels, body: recapBody, recapBody, patternsBody, fullBody, followupBody, hasGaps, hasPlan: actionItems.length > 0, rows: diagRows, uncounted, fob: components || {} };
  }, [buildDiagResult, diagOptsFor, levelsFor, hasDiagData, byLoc, period]);

  const openDraft = useCallback((loc, name, components) => {
    setCopied(false); setDraftView('recap'); setDraftText(false);
    setResendMsg(null); // dispatch #228 — never carry a prior store's resend result into a new modal
    setDraft(computeDraft(loc, name, components));
  }, [computeDraft]);
  // Opened before the past months arrived: fill the short depths in once they do.
  useEffect(() => {
    if (!priorVar) return;
    setDraft(d => d && !(d.levels && d.levels.hasHistory) ? computeDraft(d.loc, d.name, d.components) : d);
    setBulkDrafts(list => list.map(d => d.levels && !d.levels.hasHistory ? { ...d, ...computeDraft(d.loc, d.name, d.components) } : d));
  }, [priorVar]); // eslint-disable-line react-hooks/exhaustive-deps

  // Create an opaque, scoped, read-only SHARE LINK for a store's EOM report (Phase 1 sandbox) — snapshots
  // the recap + full report + FOB strip into the link, then copies the no-login URL to paste anywhere.
  const createShare = useCallback(async (loc, name, components) => {
    if (!priorVar) { setShareMsg('Still checking past months. Try again in a few seconds.'); return; }
    setShareMsg(`Creating link for ${name}…`);
    try {
      const result = buildDiagResult(loc, name, components);
      const opts = diagOptsFor(loc, components);
      const lv = levelsFor(loc, result, opts);
      const recapMd = dropEmployeeIds(lv.start);
      const fullMd = dropEmployeeIds(formatDiagnosisReport(result, { ...opts, mode: 'full' }));
      const { token, error } = await createEomShareLink({ loc, period, storeName: name, title: `EOM FOB ${period}`, fob: { ...(components || {}), levels: { ...packHistory(lv.history, period), caseSz: lv.caseSz } }, recapMd, fullMd });
      if (error || !token) { setShareMsg(`Share failed: ${error || 'no token'}`); return; }
      const url = `${location.origin}${import.meta.env.BASE_URL || '/'}`.replace(/\/+$/, '/') + `?share=${token}`;
      // No `text` field (owner report, 2026-09-28): shareOrCopy() hands {title,text,url} straight
      // to navigator.share() (share-util.test.js's own test (a) confirms this app never touches
      // the clipboard itself on that path) -- but on desktops where navigator.share() exists, the
      // OS's own native share sheet's "Copy" affordance combines `text`+`url` into the clipboard,
      // dropping `title`. The owner pastes that combined string somewhere and has to manually
      // strip the extra line before sending just the link. Dropping `text` here (title stays, for
      // share TARGETS that show it, e.g. Mail/Slack link previews) means there's nothing left for
      // that OS-level "Copy" to combine with the url.
      const shared = await shareOrCopy({ url, title: `EOM FOB ${period} — ${name}` });
      if (shared.cancelled) { setShareMsg(''); }
      else if (shared.ok) { setShareMsg(shared.method === 'share' ? `✓ Shared — ${name}` : `✓ Read-only link copied — ${name}`); }
      else { setShareMsg(`✓ Link (copy it): ${url}`); }
    } catch (e) { setShareMsg(`Share failed: ${e?.message || e}`); }
  }, [buildDiagResult, diagOptsFor, period, levelsFor, priorVar]);

  // 🔗 Manage Share Links — createShare above makes a link but never showed anywhere to see or
  // revoke one afterward (loadEomShareLinks/revokeEomShareLink existed in supabase.js with zero
  // consumers). Scoped to the current period, same as the digest/report modals.
  const [linksOpen, setLinksOpen] = useState(false);
  const [linksBusy, setLinksBusy] = useState(false);
  const [shareLinks, setShareLinks] = useState([]);
  const [linksMsg, setLinksMsg] = useState('');
  const refreshLinks = useCallback(async () => {
    setLinksBusy(true);
    try { setShareLinks(await loadEomShareLinks({ period })); }
    finally { setLinksBusy(false); }
  }, [period]);
  const openLinks = useCallback(() => { setLinksOpen(true); setLinksMsg(''); refreshLinks(); }, [refreshLinks]);
  const doRevoke = useCallback(async (token, storeName) => {
    if (!(await confirmAction({ title: `Turn off ${storeName}'s link?`, body: 'It stops working right away for anyone who has it. To share again you would create a new link.', confirmLabel: 'Turn off link' }))) return;
    setLinksMsg(`Revoking — ${storeName}…`);
    const { error } = await revokeEomShareLink(token, true);
    if (error) { setLinksMsg(`Revoke failed: ${error}`); return; }
    setLinksMsg(`✓ Revoked — ${storeName}`);
    refreshLinks();
  }, [refreshLinks]);

  // Waste analysis (Notes 40 #2): run the Second-Look waste rules across the current scope on demand.
  const runWasteScan = useCallback(() => {
    const scoped = new Set(rows.map(r => unpad(r.loc)));
    const w = scanWasteRows.filter(x => scoped.has(unpad(x.loc)));
    setWasteScan(scanWaste(w, { period }));
    setWasteDrill(null);
    setWasteOpen(true);
  }, [rows, scanWasteRows, period]);

  // The raw waste events behind a flagged store — sorted biggest-$ first (drill-in for the scan card).
  const wasteEventsFor = useCallback((loc) => scanWasteRows
    .filter(x => unpad(x.loc) === unpad(loc) && Number(x.amount) > 0)
    .sort((a, b) => Number(b.amount) - Number(a.amount)), [scanWasteRows]);

  // Hand a flagged store's waste picture to SAGE for a deeper, non-accusatory read (owner: "expound").
  const askSageWaste = useCallback((store) => {
    const evs = wasteEventsFor(store.loc);
    const byMgr = {}; for (const e of evs) { const m = e.manager || '?'; byMgr[m] = (byMgr[m] || 0) + Number(e.amount || 0); }
    const mgrLines = Object.entries(byMgr).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([m, $]) => `  ${m}: $${Math.round($).toLocaleString()}`).join('\n');
    const flagLines = store.flags.map(f => `  • [${f.kind}] ${f.label}`).join('\n');
    const topEvents = evs.slice(0, 20).map(e => `  ${e.dt}${e.tm ? ' ' + e.tm : ''} · ${e.type || 'waste'} · $${Number(e.amount).toFixed(2)} · ${e.manager || '?'}${e.edited ? ' · EDITED' : ''}${e.reason ? ' · ' + e.reason : ''}`).join('\n');
    const context = `Waste analysis — ${nm(store.loc)} (#${unpad(store.loc)}), period ${period}\n`
      + `Total logged waste: $${Math.round(store.total).toLocaleString()} across ${store.nEvents} entries.\n\n`
      + `Second-Look flags:\n${flagLines || '  (none)'}\n\n`
      + `Waste $ by manager:\n${mgrLines}\n\n`
      + `Largest waste events:\n${topEvents}`;
    try {
      window.__MF_SAGE_SEED__ = { context, prompt: `Here is ${nm(store.loc)}'s waste picture for ${period} with our Second-Look flags. Help me read it WITHOUT accusing anyone: which flags are most likely real behavior vs benign (self-serve beverage free-refills, a legit big toss, a travel-path multi-count)? Weight FOOD + CONDIMENT waste over paper/non-product (paper is seldom raw-wasted). If a manager's session or a uniform/static value looks like a guessed/copy-paste entry rather than a real toss, say what a coach should ASK — not conclude (note: most items are eyeballed — few stores have a scale; only ice cream mix and fries are realistically weighed). Give me 3 short, specific coaching questions for the GM and one thing to verify on the floor. Keep it professional and non-accusatory.` };
      window.dispatchEvent(new CustomEvent('mf:open-sage'));
    } catch {}
    setWasteOpen(false);
    onClose && onClose();
  }, [wasteEventsFor, period, onClose]);

  // Hand ONE item's own journey (verdict + variance reconciliation + already-computed
  // facts/inferences) to SAGE -- a drill-down level deeper than askSageWaste's whole-store
  // picture, for the single item a coach is already looking at in ItemJourneyView.
  const askSageItemJourney = useCallback((item, storeName) => {
    const signalLines = (item.signals || []).map(s => `  • [${s.kind === 'fact' ? 'verified' : 'inference'}] ${s.text}`).join('\n');
    const context = `Item journey — ${item.descr || item.wrin}${item.itemClass ? ` (${item.itemClass})` : ''}, ${storeName}, ${period}\n`
      + `Verdict: ${item.verdict.text}\n`
      + (item.netCountDollars != null ? `Net count variance: ${item.netCountDollars < 0 ? '-' : '+'}$${Math.abs(item.netCountDollars).toFixed(2)}` +
          (item.netCountUnits != null && Math.abs(item.netCountUnits) >= 0.5 ? ` (${item.netCountUnits > 0 ? '+' : ''}${Math.round(item.netCountUnits)} ${item.uom || 'units'})` : '') + '\n' : '')
      + (item.reportDollars != null ? `Variance Stat report: ${item.reportDollars < 0 ? '-' : '+'}$${Math.abs(item.reportDollars).toFixed(2)}\n` : '')
      + (signalLines ? `\nWhat the data shows:\n${signalLines}` : '');
    try {
      window.__MF_SAGE_SEED__ = { context, prompt: `For this one item's count-cycle variance, give me a short read: is this a real loss worth fixing, a locked one-off that washes out of the monthly figure, or something to verify before assuming it's a loss? If it's real and recurring, name the likely cause (portion/yield/theft/process/UOM entry) and one thing to check on the floor. Keep it to 3-4 sentences — this is a single-item drill-down, not a full report.` };
      window.dispatchEvent(new CustomEvent('mf:open-sage'));
    } catch {}
  }, [period]);

  // Generate a follow-up draft for EVERY store in scope — the ones that need a message first.
  const openBulk = useCallback(() => {
    const drafts = rows.map(r => ({ ...computeDraft(r.loc, r.name, r.components), commsSent: r.comms === 'sent' }));
    drafts.sort((a, b) => ((b.hasGaps || b.hasPlan) - (a.hasGaps || a.hasPlan)) || a.name.localeCompare(b.name));
    setBulkDrafts(drafts); setBulkCopied(''); setBulkOpen(true);
  }, [rows, computeDraft]);
  const copyText = (t, tag) => {
    try { navigator.clipboard.writeText(t); setBulkCopied(tag); setTimeout(() => setBulkCopied(c => c === tag ? '' : c), 1800); }
    catch { /* clipboard may be blocked */ }
  };

  const copyDraft = useCallback(async () => {
    if (!draft) return;
    const activeBody = bodyForDraftView(draft, draftView);
    const text = `${draft.subject}\n\n${draftView === 'recap' || draftView === 'patterns' ? plainText(activeBody) : activeBody}`;
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  }, [draft, draftView]);

  // Run the full diagnosis engine for one store from the cloud streams.
  const openDiag = useCallback((loc, name, components) => {
    const result = buildDiagResult(loc, name, components);
    const first = userRole ? levelForAltitude(altitudeForRole(userRole)) : 'everything';
    // The full report is where some people start, not a page they chose, so it only joins Copy/Print while it is open or once it is clicked.
    setDiagCopied(false); setDiagDepth(first); setDiagSeen(first === 'everything' ? [] : [first]);
    // Report opts (count-integrity never/early/stale, case sizes, self-serve, FOB one-liner inputs).
    const opts = diagOptsFor(loc, components);
    const { incomplete, caseSzByWrin } = opts;
    setDiag({ loc, name, result, opts, report: formatDiagnosisReport(result, opts), history: null, caseSzByWrin, incomplete, fob: components || {}, files: null });
    loadVarianceFiles({ loc }).then(files => setDiag(prev => (prev && prev.loc === loc) ? { ...prev, files } : prev)).catch(() => {});
    // #38: load any saved verify-&-clear dispositions for this store/period so the panel shows state.
    setDispByWrin({});
    loadEomItemDisposition({ period, loc }).then(rows => {
      const m = {}; for (const r of rows) m[String(r.wrin)] = r.disposition;
      setDispByWrin(m);
    }).catch(() => {});
    // Provenance: pull a look-back window of variance history for this store so each action item
    // can nest its month-over-month trend + a pattern chip. On-demand (per modal open), scoped to
    // the loc + an explicit period list → bounded egress. Fetch a generous 12-period window once;
    // the look-back selector slices it client-side (no re-fetch). Best-effort — the report stands
    // on its own if this fails or the table is empty.
    const histPeriods = lastPeriods(period, 12);
    loadQsrVarianceHistory({ loc, periods: histPeriods }).then(rows => {
      setDiag(prev => (prev && prev.loc === loc) ? { ...prev, history: { rows, periods: histPeriods } } : prev);
    }).catch(() => {
      setDiag(prev => (prev && prev.loc === loc) ? { ...prev, history: { rows: [], periods: histPeriods } } : prev);
    });
  }, [buildDiagResult, diagOptsFor, period, userRole]);
  // Opened before this month's sales finished loading: the FOB % was blank then, so redo the numbers once the store has one. Same page stays open.
  useEffect(() => {
    if (!diag || diag.fob?.fobPct != null) return;
    const c = (allRows.find(r => unpad(r.loc) === unpad(diag.loc)) || {}).components;
    if (!c || c.fobPct == null) return;
    const result = buildDiagResult(diag.loc, diag.name, c), opts = diagOptsFor(diag.loc, c);
    setDiag(d => d && d.loc === diag.loc ? { ...d, result, opts, report: formatDiagnosisReport(result, opts), fob: c } : d);
  }, [allRows, diag]); // eslint-disable-line react-hooks/exhaustive-deps
  const diagLevels = useMemo(() => diag ? levelsFor(diag.loc, diag.result, diag.opts) : null, [diag && diag.result, diag && diag.opts, levelsFor]);

  const [fcY, fcM] = period.split('-').map(Number), fcLastDay = new Date(fcY, fcM, 0).getDate(), closeFrom = `${period}-${String(fcLastDay - 2).padStart(2, '0')}`;

  // ── Owner's view: rule out what the store always does before calling an item out (src/engine/food-cost-screen.js) ──
  const fcWanted = ownerPreview && (!!diag || fcListOpen || recapOpen);
  useEffect(() => {
    if (!fcWanted || (fcHist && fcHist.period === period && !fcHist.error)) return;
    let live = true; setFcHist(null);
    loadQsrVarianceHistoryAll({ periods: [...priorPeriods(period, SCREEN.everyOf - 1), period], usage: true })
      .then(rows => { if (live) setFcHist(rows.length ? { period, rows } : { period, error: true }); }).catch(() => { if (live) setFcHist({ period, error: true }); });
    return () => { live = false; };
  }, [fcWanted, period]); // eslint-disable-line react-hooks/exhaustive-deps
  const fcStatus = !fcHist || fcHist.period !== period ? 'loading' : fcHist.error ? 'error' : 'ready';
  const fc = useMemo(() => { if (fcStatus !== 'ready') return null; const idx = indexHistory(fcHist.rows); return { idx, every: everywhereItems(idx, period), list: districtShortList(idx, period) }; }, [fcHist, fcStatus, period]);
  const fcDiag = useMemo(() => {
    if (!ownerPreview || !fc || !diag || !diagLevels) return null;
    const open = new Set(openItems(diag.opts.incomplete).left.map(u => String(u.wrin)));
    const screen = screenStore({ loc: diag.loc, period, variance: varByLoc[diag.loc] || [], idx: fc.idx, every: fc.every, open, tooEarly: diagLevels.tooEarly, partial: businessDate() < closeFrom,
      caseSz: diagLevels.caseSz, transfers: xferByLoc[unpad(diag.loc)] || xferByLoc[diag.loc] || [] });
    const result = buildDiagResult(diag.loc, diag.name, diag.fob, screen);
    return { result, report: formatDiagnosisReport(result, diag.opts) };
  }, [ownerPreview, fc, diag && diag.loc, diag && diag.opts, diag && diag.fob, diagLevels, varByLoc, xferByLoc, buildDiagResult, period]); // eslint-disable-line react-hooks/exhaustive-deps
  const fcMonth = new Date(period + '-15T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  // Supervisor recap notes: one draft per supervisor from every store's numbers on this screen, whatever is picked above. Reads only.
  const recaps = useMemo(() => {
    if (!ownerPreview || !recapOpen || fcStatus === 'loading') return { list: [], waiting: [] };
    const lastDay = `${period}-${String(fcLastDay).padStart(2, '0')}`, groups = groupsAt(lastDay), supOf = {};
    for (const s in groups) for (const l of groups[s]) supOf[unpad(l)] = s;
    const prevFob = {}, raw = fobByStore(fobNow, priorPeriods(period, 1)[0]); for (const k in raw) prevFob[unpad(k)] = raw[k];
    const waiting = [], list = [];
    for (const r of allRows) {
      const loc = unpad(r.loc), c = r.components; if (!supOf[loc] || !isStoreActive(loc, lastDay)) continue;
      if (!c || c.fobPct == null || c.stalePeriod) { waiting.push(r.name); continue; }
      const opts = diagOptsFor(r.loc, c), { left, toys } = openItems(opts.incomplete), variance = varByLoc[r.loc] || varByLoc[loc] || [], info = rawInfoByLoc[loc] || {}, caseSz = { ...opts.caseSzByWrin };
      for (const w in info) if (info[w].caseQty > 0) caseSz[w] = info[w].caseQty;
      const transfers = xferByLoc[loc] || [], tooEarly = left.length / (variance.length || 1) > 0.25;
      list.push({ loc, sup: supOf[loc], state: INV_ORG_COORDS[loc]?.state, pct: c.fobPct, tgt: opts.fob?.tgt || null, prevPct: prevFob[loc]?.fobPct ?? null, c, pc0: prevFob[loc] || null, left, toys: toys.length, tooEarly, caseSz, transfers,
        screen: fc ? screenStore({ loc, period, variance, idx: fc.idx, every: fc.every, open: new Set(left.map(u => String(u.wrin))), tooEarly, partial: businessDate() < closeFrom, caseSz, transfers }) : null });
    }
    return { list: buildSupervisorRecaps(list, { period, order: Object.keys(groups), from: String(ownerName || '').trim().split(/\s+/)[0] }), waiting };
  }, [ownerPreview, recapOpen, fcStatus, fc, period, allRows, fobNow, varByLoc, xferByLoc, rawInfoByLoc, diagOptsFor, ownerName]); // eslint-disable-line react-hooks/exhaustive-deps
  const diagShown = fcView === 'screened' && fcDiag ? fcDiag : diag;

  // #38 verify-&-clear: record a manager's decision for one obsolete/inactive item (optimistic +
  // persisted to eom_item_disposition). No QSRSoft write-back in v1 — logs the decision only.
  const setDisposition = useCallback(async (loc, item, disp) => {
    setDispBusy(String(item.wrin));
    setDispByWrin(prev => ({ ...prev, [String(item.wrin)]: disp }));
    try { await saveEomItemDisposition([{ loc, period, wrin: item.wrin, disposition: disp, cls: item.cls, descr: item.descr, onHandAmt: item.onHandAmt }]); }
    catch (e) { console.warn('disposition save failed', e); }
    setDispBusy(null);
  }, [period]);

  // Open the visual Item Journeys for a store (worst-net-variance first).
  // Enrich each with the authoritative Variance Stat report figure for the same
  // WRIN+period so the journey can be reconciled EXACT to the report (Note 30 A3).
  const openJourneys = useCallback((loc, name) => {
    const list = buildStoreJourneys(rawByLoc[loc] || [], { period, asOf: new Date() });
    const vmap = {}; (varByLoc[loc] || []).forEach(v => { vmap[String(v.wrin)] = v; });
    const enriched = list.map(j => {
      const v = vmap[String(j.wrin)];
      // Variance Stat rows carry the qty variance as `variance` (not `unitVar`) — using the
      // wrong field made reportUnits 0/undefined so journeys couldn't reconcile to the report.
      return v ? { ...j, reportDollars: v.dolDiff, reportUnits: v.variance } : j;
    });
    setJourneys({ loc, name, list: enriched, selectedWrin: enriched[0]?.wrin || null });
  }, [rawByLoc, varByLoc, period]);

  // ── Flow editor ──
  const openFlow = useCallback(() => {
    setFlowDraft(checksConfig(activeChecks));
    setFlowOpen(true);
  }, [activeChecks]);
  const flowSet = useCallback((id, patch) => {
    setFlowDraft(d => d.map(c => c.id === id ? { ...c, ...patch, params: { ...c.params, ...(patch.params || {}) } } : c));
  }, []);
  const flowMove = useCallback((id, dir) => {
    setFlowDraft(d => {
      const arr = d.slice().sort((a, b) => a.order - b.order);
      const i = arr.findIndex(c => c.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= arr.length) return d;
      const oi = arr[i].order, oj = arr[j].order;
      arr[i] = { ...arr[i], order: oj }; arr[j] = { ...arr[j], order: oi };
      return arr;
    });
  }, []);
  const flowSave = useCallback(async () => {
    setFlowSaving(true);
    const cfg = flowDraft.map(c => ({ id: c.id, order: c.order, enabled: c.enabled, params: c.params }));
    setDiagCfg(cfg);
    try { await saveEomDiagConfig(cfg); } finally { setFlowSaving(false); setFlowOpen(false); }
  }, [flowDraft]);
  const flowReset = useCallback(async () => {
    setDiagCfg(null); setFlowOpen(false);
    try { await saveEomDiagConfig([]); } catch {}
  }, []);

  const copyDiag = useCallback(async () => {
    if (!diag) return;
    try { await navigator.clipboard.writeText(pagesToCopy(pagesText(diagLevels, diagSeen, diagDepth, diagShown.report))); setDiagCopied(true); } catch { setDiagCopied(false); }
  }, [diag, diagShown, diagLevels, diagSeen, diagDepth]);

  // Change Monitor "Copy report" (dispatch-226.md Task 4) -- narrative markdown of the SAME
  // ledgerScopeDiff() output the panel above already renders, and the SAME shape SAGE's
  // query_eom_recount_impact tool returns -- no separate calculation, so it can't drift.
  const copyMonReport = useCallback(async () => {
    if (!mon?.diff || !mon.ledger) return;
    try { await navigator.clipboard.writeText(formatRecountReport(mon.diff, { period })); setMonCopied(true); setTimeout(() => setMonCopied(false), 1800); } catch { setMonCopied(false); }
  }, [mon, period]);

  // District CSV export of the (filtered) all-stores table. Store/State/Count%/FOB%/FOB$ columns
  // read scoreboardRowFields(r) (dispatch #227) — the same helper eom-team-snapshot.js's "send to
  // teams" report reuses, so the two views can never drift on these 5 numbers.
  // v6.201: feeds the shared Export menu (Print / CSV / Excel / PDF; Share is the shell's) with the
  // same all-stores table the old CSV button wrote. Called at click time, so it reflects the
  // current scope / period filters.
  const getEomExport = useCallback(() => {
    const cols = [
      ['Store', r => scoreboardRowFields(r).store], ['State', r => scoreboardRowFields(r).state],
      ['Count %', r => { const v = scoreboardRowFields(r).countPct; return v != null ? (v * 100).toFixed(2) : ''; }],
      ['FOB %', r => { const v = scoreboardRowFields(r).fobPct; return v != null ? (v * 100).toFixed(2) : ''; }],
      ['FOB $', r => { const v = scoreboardRowFields(r).fobDollar; return v != null ? Math.round(v) : ''; }],
      ['Diagnosis', r => DIAG_LABEL[r.diagnosis] || r.diagnosis],
      ['Communication', r => COMMS_LABEL[r.comms] || r.comms],
    ];
    return {
      title: 'Inventory Control', subtitle: `Period ${period} · ${rows.length} store${rows.length === 1 ? '' : 's'} in scope`,
      headers: cols.map(c => c[0]), rows: rows.map(r => cols.map(c => c[1](r))),
    };
  }, [rows, period]);

  const summary = useMemo(() => {
    const n = rows.length;
    const done = rows.filter(r => r.prog.believesDone).length;
    // Item-weighted, not a mean of store percentages (owner 2026-08-06): total items
    // counted across the stores divided by total items in those stores, so a 40-item
    // store at 100% can't offset a 400-item store at 50%. Each store contributes on the
    // SAME basis its own displayed percentage uses — early classes (Food+Condiment+Paper,
    // today's target) when it has any, else all classes — so the summary stays
    // comparable to the per-store column beside it.
    let _cnt = 0, _tot = 0;
    for (const r of rows) {
      const p = r.prog || {};
      const useEarly = (+p.earlyTotal || 0) > 0;
      _cnt += (+(useEarly ? p.earlyCounted : p.itemsCounted) || 0);
      _tot += (+(useEarly ? p.earlyTotal   : p.itemsTotal)   || 0);
    }
    // Fall back to the old mean only when no store reports item counts at all.
    const avg = _tot > 0
      ? _cnt / _tot
      : (n ? rows.reduce((s, r) => s + (r.prog.earlyPctCounted ?? r.prog.pctCounted), 0) / n : 0);
    return { n, done, avg };
  }, [rows]);

  // "Ready for review" = store believes it's done counting AND you haven't started
  // diagnosing yet (diagnosis still 'pending'). Moving diagnosis off 'pending' clears it.
  const readyForReview = useMemo(
    () => rows.filter(r => r.prog.believesDone && r.diagnosis === 'pending'),
    [rows]);

  const updateStatus = useCallback(async (loc, patch) => {
    setSaving(loc);
    const cur = statusMap[loc] || {};
    const next = { ...cur, loc, period, ...patch };
    setStatusMap(m => ({ ...m, [loc]: next }));
    try { await saveEomCountStatus([next]); } finally { setSaving(''); }
  }, [statusMap, period]);

  // Freshness: latest eom_count_status import time (updated_at) = when the count pull last wrote.
  const eomImportedAt = useMemo(() => {
    let m = 0;
    for (const loc in statusMap) { const u = statusMap[loc] && statusMap[loc].updatedAt; if (u) { const t = new Date(u).getTime(); if (t > m) m = t; } }
    return m ? new Date(m) : null;
  }, [statusMap]);

  // Scoreboard buckets — a store moves left→right as you work it (owner EOM checklist).
  const scoreboard = useMemo(() => {
    const tally = { notstarted: 0, counting: 0, ready: 0, reviewed: 0, comms: 0 };
    for (const r of rows) tally[sbBucket(r)]++;
    const sorted = [...rows].sort((a, b) =>
      (SB_ORDER[sbBucket(a)] - SB_ORDER[sbBucket(b)]) || (a.prog.pctCounted - b.prog.pctCounted) || a.name.localeCompare(b.name));
    return { tally, sorted };
  }, [rows]);

  // District completion BY CLASS (owner req 2026-07-30). Food + Condiment are the profit
  // drivers and should be the first classes done; Paper is flexible days 1-2; Non-Product is
  // counted the LAST day — so a low Non-Product % early in the cycle is EXPECTED, not behind.
  const classSummary = useMemo(() => {
    const order = [['food', 'Food', true], ['condiment', 'Condiment', true], ['paper', 'Paper', false], ['nonproduct', 'Non-Product', false]];
    const agg = {}; for (const [k] of order) agg[k] = { total: 0, counted: 0, doneStores: 0, n: 0 };
    for (const r of rows) { const bc = r.prog?.byClass || {}; for (const [k] of order) { const b = bc[k]; if (b && b.total) { agg[k].total += b.total; agg[k].counted += b.counted || 0; agg[k].n++; if (b.done) agg[k].doneStores++; } } }
    return order.map(([k, label, fob]) => ({ k, label, fob, pct: agg[k].total ? agg[k].counted / agg[k].total : null, doneStores: agg[k].doneStores, n: agg[k].n }));
  }, [rows]);

  const inWindow = useMemo(() => {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    return d >= countWindowStart(period);
  }, [period]);

  // Count Cycle's own summary tiles + By-Class basis (dispatch #98) — cadenceByLoc (qsr_onhand,
  // dispatch #97), NOT r.prog/summary/classSummary above (EOM-window-basis, wrong question for
  // a rolling weekly cadence). See cycleSummaryFor's own header comment for why the shape matches.
  const cycleSummary = useMemo(() => cycleSummaryFor(rows, cadenceByLoc), [rows, cadenceByLoc]);

  // ── Spine 1 step 2 (issue #126) — this panel migrates onto PanelChrome + the shared
  // ActionMenus. dispatch #225 Task 1/2 — the location/patch picker below used to be kept as
  // bespoke markup (state pills + a supervisorGroups()-fed patch <select>) on the theory that
  // the shared LocationSelector's Patch tier read a stale static seed. Measured, not assumed
  // (src/__tests__/dispatch-225-location-selector-patch-agreement.test.js): buildLocationHierarchy
  // (PanelControls.js) resolves Patch via supervisorOf(), the SAME live orgAssignments()/
  // whoRan() timeline supervisorGroups() (this panel's own source) is built on — dispatch #139
  // already fixed the raw-static-read problem this comment used to warn about. All 27 real
  // stores agree, store-for-store, so the shared LocationSelector is now the actual control;
  // `scope`/`patch`/`oneStore` state stays exactly as every other consumer in this file already
  // reads it (locSelValue/onLocSelChange above are only the translation layer).
  const dateControlSlot = h('select', {
    value: period, onChange: e => setPeriod(e.target.value),
    style: { background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '6px 10px', fontSize: '13px' },
  }, periods.map(p => h('option', { key: p, value: p }, p)));

  const exportSlotContent = h(ReportExportMenu, { title: 'Inventory Control', filename: `InventoryControl_${period}`, enabled: rows.length > 0, getExportData: getEomExport });

  // dispatch #225 Task 2 — the shared LocationSelector (All → State → Patch → Store, progressive
  // reveal, same mode/pill styling every other consumer uses — feedback-selector-ui-standard.md).
  // value/onChange are locSelValue/onLocSelChange above, which translate into the SAME scope/
  // patch/oneStore state every downstream consumer in this file already reads — this replaces
  // only the widget, not the filtering. "N shown" kept exactly as it was (owner-visible).
  const locationSlot = div({ style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
    h(LocationSelector, { stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: locSelValue, onChange: onLocSelChange, mode: 'progressive', collapsed: true }),
    span({ style: { color: 'var(--text3)', fontSize: '12px' } }, `${rows.length} shown`),
    // Closed-store note (Duet card 5 review, round 4): this panel totals over `stores` = the ACTIVE roster, so a
    // period that starts on/before a store's last day omits that store's counts. Said, not silent.
    h(ClosedStoreNote, { s: `${period}-01` }));

  // mode toggle — EOM count-completion vs year-round cadence vs weekly compliance — is a
  // view-tab selector, so it moves into PanelChrome's tabs slot (band 3, right side) rather
  // than staying an action button.
  // Dispatch #189 — 'progress' relabeled 'Cadence' (it always described itself as "🗓 Weekly
  // Count Cadence" internally; the DISPLAY label just hadn't matched yet) so the new
  // 'compliance' tab can take the exact "Count Cycle" name/identity the retired standalone
  // panel carried — same underlying qsr_onhand + cycleCompliance() data both tabs already
  // shared (dispatch #97/#98/#112), two different lenses on it: 'progress'/Cadence is the
  // district table with FOB variance trace; 'compliance'/Count Cycle is the exceptions-first,
  // plain-language per-store card view the standalone panel harvested.
  // 'supervisor' (dispatch #202) — EOM Supervisor Summary folded in as a district-wide P&L
  // variance rollup, harvested from the retired standalone eom-summary panel. Same "own
  // self-contained section, no shared filter state with the other tabs" shape as Schedule
  // Retention's rollup tab (schedule-retention.js's ScheduleRetentionRollupSection) — it brings
  // its own period/group controls (see the mode==='supervisor' branch below, which hides
  // PanelChrome's location/date/export/actions bands rather than showing two unrelated pickers
  // side by side).
  // Dispatch #227 — three new report tabs appended after Supervisor Rollup: 'missing' (district
  // missing/uncounted-items report), 'snapshot' (simplified "send to teams" EOM Count snapshot),
  // 'recount' (recount-impact report). Same tab-button mechanism as every prior tab addition —
  // no new selector, no second tab strip.
  // 'swing' (owner req, 2026-08-31) — the month's count-swing ledger, added after 'recount' as the
  // 4th report tab, same mechanism.
  const TAB_TITLES = {
    scoreboard: 'Completion checklist — who is ready for your review, who is still counting, what you\'ve cleared',
    eom: 'Count-completion tracking (meaningful in the last-3-day window)',
    progress: 'Year-round: last-count freshness + FOB/diagnosis results',
    compliance: 'Weekly compliance — every store\'s Food+Condiment weekly count and mid-month Paper count, exceptions first',
    supervisor: 'Monthly P&L variance by store — filter by supervisor, operator, or all',
    missing: 'District-wide missing/uncounted items, sorted by location then class, with last-count date and a recommendation per row. Print-friendly.',
    snapshot: 'A plain, printable Store/State/Count%/FOB%/FOB$ snapshot to send to a team — no diagnosis/communication workflow columns.',
    recount: 'Which items were recounted in the EOM close window and whether the recount helped or hurt the final result — sorted by class.',
    swing: 'Every material count-swing this period, locked (real loss, no recovery chance) vs recovered (washed out by a later count), with manager attribution and a coaching list of top items to recount at count time.',
    files: 'Which month-end reports have arrived for each store, and what still has to be downloaded.',
    mystore: 'Your store\'s month-end food cost: where you stand, then what to check, one thing at a time.',
  };
  // Single-store roles (GM/SM-AM-DM) see ONLY their own store's recap — the other 9 tabs are all
  // inherently district/multi-store constructs that don't apply once accessible_locs resolves to
  // one location (owner req, 2026-09-27). Every other role's tab strip is completely unchanged.
  const TAB_LIST = singleStoreLoc
    ? [['mystore', 'My Store']]
    : [['scoreboard', 'Scoreboard'], ['eom', 'EOM Count'], ['progress', 'Cadence'], ['compliance', 'Count Cycle'], ['supervisor', 'Supervisor Rollup'],
       ['missing', 'Missing Items'], ['snapshot', 'Team Snapshot'], ['recount', 'Recount Impact'], ['swing', 'Count Swings'],
       ...(ownerPreview ? [['files', 'Reports In']] : [])];   // only the person who downloads the reports
  const tabsSlot = div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden', flexShrink: 0 } },
    TAB_LIST.map(([k, label]) =>
      h('button', {
        key: k, onClick: () => setMode(k),
        title: TAB_TITLES[k],
        style: {
          background: mode === k ? '#f5bc00' : 'var(--surf3)', color: mode === k ? '#0f1117' : 'var(--text2)',
          border: 'none', padding: '6px 11px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
        },
      }, label)));

  // 16 buttons -> 4 grouped dropdowns (issue #126's worked example was 3 — Reports/Scans/
  // Pulls — this panel has grown a 4th distinct category, Monitor, since the issue was
  // scoped; grouping it in with Reports or Scans would have been the wrong fit for either).
  // ActionMenu items don't carry per-item color the way the old buttons did — that's the
  // point of collapsing a 16-color wall into labeled groups, not a fidelity loss to fix.
  // title text is preserved per-item via ActionMenu's title passthrough so the long
  // descriptions aren't lost, just no longer visible until the menu is open.
  const actionGroups = [
    {
      label: 'Reports',
      items: [
        ...(ownerPreview ? [{ label: 'Supervisor recap notes (only you)', onClick: () => setRecapOpen(true), disabled: allRows.length === 0, title: 'One draft note for each supervisor from this month\'s food cost numbers, for you to read, change and copy. Nothing is sent.' }] : []),
        { label: '📊 FOB breakdown', onClick: () => setFobOpen(true), disabled: rows.length === 0, title: 'Side-by-side FOB component breakdown across stores — spot where overruns originate' },
        { label: '📊 Summary report', onClick: () => setSumOpen(true), disabled: rows.length === 0, title: 'District EOM Summary — FOB + all components ($/%/vs target), count completion, and the $ opportunity across the current scope. CSV + Print.' },
        { label: '🔬 FOB Analysis', onClick: () => { setRiddleStore(null); setRiddleOpen(true); }, disabled: rows.length === 0, title: 'FOB Root-Cause Analysis — for the current scope: which stores\' RECOUNTS add loss (net-harmful = the coaching opportunities) and which stores hold the most CONSISTENT FOB month-to-month. Same math as the batch analysis; every number is decomposable.' },
        { label: '📊 FOB Report', onClick: () => { setFobRepStore(null); setFobRepOpen(true); }, disabled: rows.length === 0, title: 'FOB Report — all-location EOM-lean read for the current scope: OK/FL summary, biggest opportunities, then patch → store with each store\'s FOB vs target, month-over-month trend (improving/regressing), worst component, top item losers, a masking check, and a plain-language action plan. Reusable for one / all / patch.' },
        { label: '⏱ Count Timing Report', onClick: () => setCountTimingOpen(true), disabled: rows.length === 0, title: 'When each store\'s count began, ended, and how long it took, sortable — latest count, this period\'s sessions, or a monthly trend. Spot whether a store is counting as trained (spread out) or bulk-submitting (rushed/from memory).' },
        { label: '🗓 Missed on Current Count', onClick: () => setMissedCountOpen(true), disabled: rows.length === 0, title: 'Items whose own last-counted/last-submitted date doesn\'t match this store\'s current count date — blank, early, or just different. Grouped by location then class, date-selectable, ready to send to stores.' },
        { label: '📣 Message all', onClick: openBulk, disabled: rows.length === 0, title: 'Generate the EOM follow-up message for every location in scope at once — copy each and send (recount lists / action plans, freshest-wins).' },
        { label: '📧 Generate Report', onClick: openDigest, disabled: rows.length === 0, title: 'Roll up the current scope\'s count completion + FOB(vs target) to Patch / Market / District — view it here immediately, or send it as email(s) from the same panel.' },
        { label: '🔗 Manage Share Links', onClick: openLinks, title: 'List every read-only share link created for this period — view count, last viewed, acknowledged, and revoke.' },
      ],
    },
    {
      label: 'Scans',
      items: [
        ...(ownerPreview ? [{ label: 'Short almost everywhere (only you)', onClick: () => setFcListOpen(true), title: 'Items short at nearly every store, month after month. Sorted by whether any store gets them right.' }] : []),
        { label: chronicBusy ? '🔁 Chronic offenders…' : '🔁 Chronic offenders', onClick: () => runChronicScan(), disabled: rows.length === 0 || chronicBusy, title: 'Scan the current location scope across a past window — which items are chronically High-Variance / Loss-Forming across stores (on our own pattern principles). Reads on demand.' },
        { label: relBusy ? '📊 Count reliability…' : '📊 Count reliability', onClick: () => runReliabilityScan(), disabled: rows.length === 0 || relBusy, title: 'Count Reliability — grades each store on how CONSISTENTLY it counts (big count-error reversals hurt; real losses do not). Accuracy + consistency is king. Reads on demand.' },
        { label: rbBusy ? '🪃 Rubber-band…' : '🪃 Rubber-band', onClick: () => runRubberBandScan(), disabled: rows.length === 0 || rbBusy, title: 'Rubber-band — the padding→collapse integrity pattern: items that ran OVER (inventory padded) for months then snapped to a big short. Catches the "variance collapse" before it explodes. Reads on demand across the scope.' },
        { label: '🗑 Waste', onClick: runWasteScan, disabled: rows.length === 0, title: 'Waste analysis — run the Second-Look waste rules across the scope: uniform/static values (a guessed/copy-paste entry, not a real toss), high-$ manager sessions, manager concentration, and count-window spikes.' },
        { label: '🔍 AI Cross-Check', onClick: () => setXcOpen(true), disabled: rows.length === 0, title: 'AI Cross-Check — paste an external AI\'s FOB analysis (e.g. CoachQ) and reconcile it against Meridian\'s real numbers. Catches fabricated rows (components that don\'t sum to their own FOB$) + divergences.' },
      ],
    },
    {
      label: 'Monitor',
      items: [
        { label: locking ? '📌 Snapshot… Locking' : '📌 Snapshot (optional)', onClick: lockBaseline, disabled: allRows.length === 0 || locking, title: 'Optional: freeze an extra snapshot of the current state to watch the authoritative FOB drift over days. NOT required — the Change Monitor auto-derives each store\'s baseline from the count ledger (variance at count-completion).' },
        { label: '📸 Change Monitor', onClick: openMonitor, disabled: rows.length === 0, title: 'Change Monitor — diff the current live state against the locked baseline. Shows per store the FOB Δ and, per item, whether a recount HELPED (variance moved toward $0) or HURT (moved away). This is the day-2 secondary review.' },
        { label: diagCfg ? '⚙ Flow *' : '⚙ Flow', onClick: openFlow, title: 'Edit the diagnosis flow — reorder/toggle checks and tune thresholds' },
      ],
    },
    {
      label: 'Pulls',
      items: [
        { label: pulling === 'onhand' ? '↻ On-Hand…' : '↻ On-Hand', onClick: () => doPull('onhand', 'On-Hand'), disabled: pulling === 'onhand', title: 'Pull fresh On-Hand count progress now (forces a run regardless of the count-window / 8a–10p CT gate)' },
        { label: pulling === 'variance' ? '↻ Variance…' : '↻ Variance', onClick: () => doPull('variance', 'Variance'), disabled: pulling === 'variance', title: 'Pull fresh Variance / Raw-Item detail now' },
      ],
    },
  ];

  const actionsSlot = h(React.Fragment, null,
    h(ActionMenus, { groups: actionGroups }),
    // Owner req (2026-11-02, Elgin's late Business Day Close): re-pull FOB (Product Net Sales)
    // + Operations Report (Cash +/-) on demand, same trigger-dar-sync mechanism the Data
    // Manager's own Sync buttons use — see src/components/EOMDataRefreshButton.js. Shown for
    // every EOM Dashboard mode/tab this actionsSlot already renders on (mystoreMode excludes
    // the whole actions band already, at the PanelChrome call site below).
    h(EOMDataRefreshButton, { compact: true }),
    lockMsg ? span({ style: { fontSize: '11px', color: lockMsg.startsWith('✓') ? '#4ade80' : '#fb923c' } }, lockMsg) : null,
    pullMsg ? span({ style: { fontSize: '11px', color: pullMsg.ok ? '#4ade80' : 'var(--crit)', maxWidth: '260px' } }, pullMsg.text) : null,
  );

  const subtitleText = (mode === 'eom'
    ? `Count-completion mode · count window is the last 3 days (from the ${countWindowStart(period).getDate()})`
    : mode === 'compliance'
    ? 'Weekly Count Cycle · every store\'s Food+Condiment weekly count and mid-month Paper count, exceptions first'
    : mode === 'supervisor'
    ? 'Monthly P&L variance by store — filter by supervisor, operator, or all'
    : mode === 'missing'
    ? 'District-wide missing/uncounted items · sorted by location, then class · print-friendly'
    : mode === 'snapshot'
    ? 'Team snapshot · Store / State / Count % / FOB % / FOB $ · read-only, print-friendly'
    : mode === 'recount'
    ? 'Recount-impact report · which items were recounted this close window and whether it helped or hurt · sorted by class'
    : mode === 'files'
    ? 'Month-end reports · what is in, what is missing, what to download again'
    : mode === 'swing'
    ? 'Count-swing ledger · every material count swing this period, locked vs recovered, with manager attribution'
    : mode === 'mystore'
    ? 'Your store\'s month-end food cost · where you stand, then what to check, one thing at a time'
    : 'Year-round progress mode · last-count freshness + FOB / diagnosis results (count % fills in during the last 3 days)')
    + ((mode === 'supervisor' || mode === 'missing' || mode === 'snapshot' || mode === 'recount' || mode === 'swing' || mode === 'files' || mode === 'mystore') ? '' : (dataAsOf ? ` · data as of ${dataAsOf.toLocaleDateString()}` : ''));

  // Dispatch #202 originally hid PanelChrome's location/date/export/action bands entirely for
  // mode==='supervisor', since EOMSupervisorPanel brought its own internal month+year+groupType
  // pickers — a second, unrelated pair of location/period controls on screen at once. Dispatch
  // #225 Task 3/4 removed that internal month+year picker (EOMSupervisorPanel now takes the
  // shared `period` + the shared LocationSelector's resolved `scopedLocs` as props instead, see
  // eom-supervisor.js) — so location/date are no longer a second unrelated pair, they're the SAME
  // shared controls every tab reads, and now show for Supervisor Rollup too. Its own groupType/
  // selGroup toggle (a different axis — which rollup grouping, not which stores are in scope)
  // stays inside EOMSupervisorPanel. Export/actions still only make sense for the 4-tab onhand-
  // shaped `rows`/`allRows` data (CSV export, Reports/Scans/Monitor/Pulls), not Supervisor
  // Rollup's own P&L variance rows — those two bands stay hidden for this mode.
  const supervisorMode = mode === 'supervisor';
  // Dispatch #227 — the three new report tabs are the same shape as Supervisor Rollup: their own
  // self-contained Print button + print-CSS class hooks, not the 4-tab CSV/action bands. `printableMode`
  // gates the RoutePanelShell class hooks below for all four "own print button" tabs together.
  const reportMode = mode === 'missing' || mode === 'snapshot' || mode === 'recount' || mode === 'swing' || mode === 'files';
  const printableMode = supervisorMode || reportMode;
  // 'mystore' (owner req, 2026-09-27) — self-contained like Supervisor Rollup/the report tabs
  // (own header, own Share action), and the district-wide location filter + CSV export + Reports/
  // Scans/Monitor/Pulls action groups none apply to a single, already-known store.
  const mystoreMode = mode === 'mystore';
  // The GM's own row, found in `allRows` (computed live from `ds` above, never a stale snapshot)
  // — and its draft (recap/full markdown) computed FRESH every render via the existing computeDraft
  // (the same function the "🔬 Diagnose"/"✉️ Draft" buttons use), deliberately NOT memoized/stored
  // in state so it can never go stale across a data refresh (owner req: "live when dashboard
  // opens" and "re-evaluate on next data pull" must both fall out for free).
  const myRow = singleStoreLoc ? allRows.find(r => unpad(r.loc) === unpad(singleStoreLoc)) : null;
  const myDraft = (mystoreMode && myRow) ? computeDraft(myRow.loc, myRow.name, myRow.components) : null;
  // Print-CSS class hooks (see eom-supervisor.js's PRINT_STYLE comment) — only meaningful while
  // the active tab's own Print button can be clicked; harmless no-ops otherwise (they only take
  // effect under body.eom-printing, which nothing else in this panel ever sets).
  return h(RoutePanelShell, {
    title: '📦 Inventory Control', subtitle: h('span', null, subtitleText, h(InfoIcon, { articleKey: 'eom_dashboard_guide' })), onBack: onClose,
    bodyStyle: { padding: '20px' },
    className: printableMode ? 'mf-eom-print-modal mf-eom-print-card' : undefined,
    headerClassName: printableMode ? 'mf-eom-modal-chrome' : undefined,
  },

    // .md-rpt (rendered-markdown) styles, hoisted here so they're in the DOM regardless of which
    // modal is open — this used to live inside the Diagnose modal's own JSX (`diag && h(ModalShell,
    // ...)` below), so it only existed while THAT modal was mounted. The Draft/Store-Message modal
    // (`draft && h(ModalShell, ...)`) uses the SAME className for its own markdown body but is a
    // separate, mutually-exclusive modal — so its table never had these rules at all, borders
    // included, no matter what color they were set to (2026-08-31, owner: grid lines still missing
    // specifically under Draft > Store Message > Full Report after the --bdr2 color fix).
    h('style', null, `.md-rpt{font-size:12.5px;line-height:1.5;color:var(--text);max-height:60vh;overflow:auto;background:var(--surf3);border:1px solid var(--bdr);border-radius:6px;padding:12px 14px}
      .md-rpt h1{font-size:15px;margin:2px 0 6px;color:var(--text)}
      .md-rpt h2{font-size:13px;margin:12px 0 4px;color:var(--text);border-bottom:1px solid var(--bdr);padding-bottom:3px}
      .md-rpt table{border-collapse:collapse;width:100%;margin:4px 0 8px;font-size:11.5px;border:1px solid var(--bdr2)}
      .md-rpt th{background:var(--surf2);text-align:left;padding:3px 7px;border:1px solid var(--bdr2);color:var(--text2)}
      .md-rpt td{padding:3px 7px;border:1px solid var(--bdr2)}
      .md-rpt hr{border:none;border-top:1px solid var(--bdr);margin:14px 0}
      .md-rpt ul,.md-rpt ol{margin:3px 0;padding-left:18px}
      .md-rpt li{margin:2px 0}
      .md-rpt p{margin:4px 0}
      .md-rpt code{background:var(--surf2);padding:1px 4px;border-radius:3px;font-size:11px}
      .md-rpt .chip{display:inline-block;font-size:10px;font-weight:700;padding:1px 7px;border-radius:9px;margin:0 2px;border:1px solid}
      .md-rpt .chip-warn{background:rgba(245,188,0,.14);border-color:#f5bc00;color:#f5bc00}
      .md-rpt .chip-bad{background:rgba(244,63,94,.14);border-color:var(--crit);color:var(--crit)}
      .md-rpt .chip-good{background:rgba(74,222,128,.14);border-color:#4ade80;color:#4ade80}
      .md-rpt .chip-info{background:rgba(91,155,213,.14);border-color:#5b9bd5;color:#7fb0e0}`),

    div({ className: 'eom-no-print' },
      h(PanelChrome, {
        location: mystoreMode ? undefined : locationSlot,
        dateControl: dateControlSlot,
        exportSlot: (printableMode || mystoreMode) ? undefined : exportSlotContent,
        // Owner req (2026-11-01): "let's keep them visible no matter which panel is currently
        // being used" — the Reports/Scans/Monitor/Pulls action menus used to hide for every
        // printableMode tab (Supervisor Rollup + the 4 report tabs), which is exactly where the
        // new Count Timing Report / Missed on Current Count entries became unreachable. Export
        // CSV still only makes sense for the 4-tab onhand-shaped rows (left as-is); actions
        // itself doesn't depend on that data shape, so only mystoreMode (a locked single store,
        // where district-wide Reports/Scans/Monitor/Pulls genuinely don't apply) still hides it.
        actions: mystoreMode ? undefined : actionsSlot,
        tabs: tabsSlot,
      })),

    // On the page itself, not only inside the Reports menu, where the owner could not find it.
    ownerPreview && !mystoreMode && div({ className: 'eom-no-print', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', margin: '12px 0' } },
      h('button', { type: 'button', onClick: () => setRecapOpen(true), disabled: allRows.length === 0,
        style: { background: 'var(--surf)', color: 'var(--text)', border: '1px solid #f5bc00', borderRadius: '8px', padding: '10px 16px', minHeight: '44px', fontSize: '14px', fontWeight: 700, cursor: allRows.length ? 'pointer' : 'default' } }, 'Supervisor recap notes'),
      span({ style: { fontSize: '12px', color: 'var(--text2)' } }, 'One draft for each supervisor. Only you see these, and nothing is sent.')),

    // Count Cycle (mode==='compliance') renders its OWN compact summary line inline
    // (CountCycleSection) instead of these tiles — SummaryTiles only knows the EOM/Cadence
    // shapes (dispatch #98 fixed exactly this "wrong tiles for the mode" bug for Cadence;
    // giving Count Cycle a third undefined branch here would reintroduce it, not extend it).
    // Supervisor Rollup (dispatch #202), the 3 dispatch #227 report tabs, and 'mystore' (2026-09-27)
    // are excluded the same way — none of their data has any relationship to SummaryTiles' EOM/
    // Cadence shapes.
    mode !== 'compliance' && !printableMode && !mystoreMode && h(SummaryTiles, { mode, summary, cycleSummary, classSummary, inWindow, hasRows: rows.length > 0 }),

    // "ready for review" notification banner — unconditional on mode (matches the existing
    // scoreboard/eom/progress/compliance precedent, no new per-mode judgment introduced here).
    // Wrapped in 'eom-no-print' (dispatch #202) so it doesn't leak into Supervisor Rollup's own
    // print output, which never carried this banner in the standalone panel it was folded from —
    // a no-op for every other mode's print (openPrintWindow, unrelated to body.eom-printing).
    readyForReview.length > 0 && div({ className: 'eom-no-print' }, div({
      style: {
        display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px',
        padding: '10px 14px', borderRadius: '8px',
        background: 'rgba(74,222,128,.08)', border: '1px solid rgba(74,222,128,.4)',
      },
    },
      span({ style: { fontSize: '18px' } }, '🔔'),
      div(null,
        div({ style: { fontWeight: 700, color: '#4ade80', fontSize: '13px' } },
          `${readyForReview.length} store${readyForReview.length !== 1 ? 's' : ''} ready for review`),
        div({ style: { fontSize: '12px', color: 'var(--text2)', marginTop: '2px' } },
          readyForReview.map(r => r.name).join(', ') + ' — count ≥90%. Set Diagnosis to "In review" to begin.')))),

    // Cadence view (mode==='progress') → weekly-cadence monitor above the store table (Notes 40
    // #1). Renders only when it has cadence data; hidden in Scoreboard/EOM/Count Cycle modes —
    // Count Cycle (mode==='compliance') is its own self-contained tab below, not layered with this.
    // fobPending folded in (PM review, 2026-08-12): loading is driven by the other 7 loads and
    // doesn't know about FOB's own copy-then-fallback path, so without this the panel could
    // flip to its "no data" branch while FOB was still genuinely unresolved.
    (mode === 'progress' && !(loading || fobPending) && rows.length) ? h(CadenceMonitor, { rows, cadenceByLoc, rawByLoc, fobRows, period, nm }) : null,

    // Count Cycle (mode==='compliance', dispatch #189) — self-contained: its own loading/empty
    // states (matching the standalone panel it was harvested from) rather than reusing the EOM
    // completion table's loading/empty branches below, which talk about EOM/FOB data that has
    // nothing to do with weekly count compliance. Same fobPending-aware loading gate as
    // CadenceMonitor just above (dispatch-98's own "don't show a wrong empty state while a
    // slower-resolving stream is still pending" rule) — a bare "no data" while onHand is still
    // loading would misreport every store as never-counted for a moment on every open.
    mode === 'compliance'
      ? (loading || fobPending)
        ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
        : h(CountCycleSection, { rows: complianceOnHand, period, newWrinsByLoc, onOpenModal })
      : null,

    // Supervisor Rollup (mode==='supervisor', dispatch #202) — self-contained, same shape as
    // Count Cycle above: EOMSupervisorPanel is unchanged (harvested verbatim from the retired
    // standalone eom-summary panel), reads ds/settings/supabase directly, and owns its own
    // period/group filters + loading/empty states rather than this panel's `rows`/`loading`.
    supervisorMode ? h(EOMSupervisorPanel, { ds, settings, supabase, period, scopedLocs }) : null,

    // 'mystore' (owner req, 2026-09-27) — the promoted single-store recap default for a GM/SM-AM-DM:
    // Recount Candidates → Waste flags → Missed/uncounted items (the reordered mode:'recap' output,
    // via the SAME computeDraft() the existing "🔬 Diagnose"/"✉️ Draft" flow uses — never a separate
    // rendering path that could drift from it), plus a prominent, one-click Share (reuses the
    // existing createShare()/createEomShareLink()/shareOrCopy() mechanism verbatim). The existing
    // per-store "🔬 Diagnose" button + its draft modal, used by supervisors reviewing OTHER stores,
    // is completely untouched — this is a new default landing surface, not a replacement for it.
    mystoreMode
      ? (loading || fobPending)
        ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
        : !myRow
          ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, `No EOM data yet for your store this period (${period}).`)
          : div({ className: 'eom-no-print', style: { maxWidth: '840px' } },
              div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' } },
                div(null,
                  div({ style: { fontSize: '17px', fontWeight: 800, color: 'var(--text)' } }, myRow.name),
                  div({ style: { fontSize: '12px', color: 'var(--text2)', marginTop: '2px' } },
                    `EOM FOB recap · ${period}${myRow.fobPct != null ? ` · FOB ${(myRow.fobPct * 100).toFixed(2)}%` : ''}`)),
                div({ style: { display: 'flex', gap: '8px' } },
                  h('button', {
                    title: 'Create a read-only, no-login share link to this page (scoped + expiring). Copies the URL.',
                    onClick: () => createShare(myRow.loc, myRow.name, myRow.components),
                    style: { background: '#f5bc00', border: 'none', borderRadius: '6px', color: '#0f1117', cursor: 'pointer', fontSize: '13px', fontWeight: 700, padding: '7px 14px' },
                  }, '🔗 Share'),
                  h('button', {
                    title: 'Open the full diagnosis report + message draft (recap / full / housekeeping)',
                    onClick: () => openDraft(myRow.loc, myRow.name, myRow.components),
                    style: { background: 'none', border: '1px solid var(--bdr2)', borderRadius: '6px', color: 'var(--text2)', cursor: 'pointer', fontSize: '13px', padding: '7px 14px' },
                  }, 'Full report'))),
              myDraft && myDraft.levels
                ? h(EomLevels, { levels: myDraft.levels, depth: myDepth, onDepth: setMyDepth, loading: !priorVar }, div({ className: 'md-rpt', dangerouslySetInnerHTML: { __html: mdToHtml(myDraft.fullBody) } }))
                : div({ className: 'md-rpt', dangerouslySetInnerHTML: { __html: mdToHtml(myDraft ? myDraft.recapBody : 'No diagnosis data yet for this period.') } }))
      : null,

    // Dispatch #227 — the three new report tabs, same "own loading/empty state, own Print button"
    // shape as Count Cycle/Supervisor Rollup above. Each is presentation-only over data this hub
    // already computed above (missingItemsRows/rows/recountImpactRows) — see each file's own
    // header comment for exactly which upstream fields it reads.
    mode === 'missing'
      ? (loading || fobPending)
        ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
        : h(EOMMissingItemsReportPanel, { rows: missingItemsRows, period, reportAsOf, scopeLabel: scopeLabel() })
      : null,
    mode === 'snapshot'
      ? (loading || fobPending)
        ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
        : h(EOMTeamSnapshotPanel, { rows, period, scopeLabel: scopeLabel(), monthlyOverrideFor })
      : null,
    mode === 'recount'
      ? (loading || fobPending)
        ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
        : h(EOMRecountImpactPanel, { rows: recountImpactRows, crossStore: crossStoreConsistency, period, scopeLabel: scopeLabel(), locationSummary: recountLocationSummary, mode: recountMode, onModeChange: setRecountMode })
      : null,
    mode === 'files' && ownerPreview ? h(EOMReportChecklist, { locs: checklistLocs, period }) : null,
    mode === 'swing'
      ? (loading || fobPending)
        ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
        : h(EOMSwingLedgerReportPanel, { rows: swingLedgerRows.rows, totalDollars: swingLedgerRows.totalDollars, topSwingers: swingLedgerRows.topSwingers, reconstructions: swingLedgerRows.reconstructions, period, scopeLabel: scopeLabel() })
      : null,

    // mode==='compliance'/'supervisor'/the 4 report tabs short-circuit this entire EOM-completion/
    // scoreboard chain — its content (loading/empty/table) is all about EOM+FOB data, not weekly
    // count compliance, district P&L variance, or the report tabs, and CountCycleSection/
    // EOMSupervisorPanel/the report panels above already handle their own loading/empty states.
    mode === 'compliance' || printableMode ? null
    : (loading || fobPending) ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } }, 'Loading…')
      : rows.length === 0 ? div({ style: { padding: '40px', textAlign: 'center', color: 'var(--text3)' } },
          allRows.length === 0
            ? `No EOM data for ${period} yet. Variance / waste / transfers pull daily; On-Hand count progress fills in the last 3 days of the month.`
            : 'No stores match this filter — try All.')
      : mode === 'scoreboard' ? div(null,
          // Granularity toggle (owner req, 2026-10-12) — 'monthly' is the existing EOM checklist
          // below, completely unchanged; 'weekly'/'daily' swap in GranularityScoreboard instead.
          div({ style: { display: 'flex', gap: '6px', marginBottom: '10px' } },
            [['monthly', 'Monthly'], ['weekly', 'Weekly'], ['daily', 'Daily']].map(([k, label]) =>
              h('button', {
                key: k, onClick: () => setSbGran(k),
                style: {
                  background: sbGran === k ? 'var(--accent,#f5bc00)' : 'var(--surf3)',
                  color: sbGran === k ? '#1a1a1a' : 'var(--text2)',
                  border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '4px 11px',
                  fontSize: '11px', fontWeight: 700, cursor: 'pointer',
                },
              }, label))),
          sbGran !== 'monthly'
            ? h(GranularityScoreboard, { rows, fobRows, cadenceByLoc, weeklyStatusByLoc, granularity: sbGran, period })
            : div(null,
          // freshness — when the count data was last imported (on-hand pull writes eom_count_status)
          div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '8px' } },
            eomImportedAt
              ? `Count data imported ${eomImportedAt.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · On-Hand pull runs ~8a/10a/2p CT`
              : 'Count data populates in the last 3 days of the month (On-Hand pull ~8a/10a/2p CT).'),
          // tally band
          div({ style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' } },
            [['notstarted', 'Not started'], ['counting', 'Counting'], ['ready', 'Ready for you'], ['reviewed', 'Reviewed'], ['comms', 'Comms sent']].map(([k, label]) => {
              const p = SB_PILL[k];
              return div({ key: k, style: { flex: '1 1 120px', border: '1px solid var(--bdr)', borderLeft: `3px solid ${p.c}`, borderRadius: '8px', padding: '8px 10px', background: 'var(--surf2)' } },
                div({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, label),
                div({ style: { fontSize: '22px', fontWeight: 700, color: 'var(--text)' } }, String(scoreboard.tally[k])));
            })),
          // per-store checklist rows (ready-for-you first)
          div({ style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            scoreboard.sorted.map(r => {
              const p = SB_PILL[sbBucket(r)];
              const reviewed = (r.diagnosis || 'pending') !== 'pending';
              const commsSent = (r.comms || 'none') !== 'none';
              const chk = (on, label, onClick) => h('button', {
                onClick, disabled: saving === r.loc,
                style: { background: on ? 'rgba(74,222,128,.14)' : 'var(--surf3)', color: on ? '#4ade80' : 'var(--text2)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '4px 9px', fontSize: '11px', fontWeight: 600, cursor: saving === r.loc ? 'wait' : 'pointer', whiteSpace: 'nowrap' },
              }, (on ? '☑ ' : '☐ ') + label);
              return div({ key: r.loc, style: { display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 12px', border: '1px solid var(--bdr)', borderLeft: `3px solid ${p.c}`, borderRadius: '8px', background: 'var(--surf2)', flexWrap: 'wrap' } },
                div({ style: { flex: '1 1 150px', minWidth: '150px' } },
                  span({ style: { fontWeight: 700, color: 'var(--text)' } }, r.name),
                  span({ style: { fontSize: '10px', color: 'var(--text3)', marginLeft: '6px', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(r.loc)}`),
                  span({ style: { fontSize: '10px', color: r.org === 'emerald' ? '#38bdf8' : '#f5bc00', marginLeft: '6px' } }, r.org === 'emerald' ? 'FL' : 'OK'),
                  (() => { const cd = preferredCountDate(r); return cd ? span({ style: { fontSize: '10px', color: 'var(--text3)', marginLeft: '8px' } }, 'counted ' + cd.toLocaleDateString()) : null; })()),
                div({ style: { flex: '1 1 160px', minWidth: '140px' } }, h(ProgressBar, { value: r.prog.earlyPctCounted ?? r.prog.pctCounted })),
                span({ style: { fontSize: '11px', fontWeight: 700, color: p.c, background: p.bg, borderRadius: '12px', padding: '3px 10px', whiteSpace: 'nowrap' } }, p.t),
                div({ style: { display: 'flex', gap: '6px' } },
                  h('button', {
                    onClick: () => openDiag(r.loc, r.name, r.components),
                    title: 'Open the full FOB variance report + action plan for this store',
                    style: { background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--accent,#f5bc00)', borderRadius: '6px', padding: '4px 9px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' },
                  }, '📋 Report'),
                  chk(reviewed, 'Reviewed', () => updateStatus(r.loc, { diagnosisStatus: reviewed ? 'pending' : 'reviewed' })),
                  chk(commsSent, 'Comms', () => updateStatus(r.loc, { commsStatus: commsSent ? 'none' : 'sent' }))));
            }))))
      // Its own sideways scroll: without it this 1,200px table slides the whole page on a phone.
      : div({ style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', minWidth: '900px', borderCollapse: 'collapse', fontSize: '13px' } },
        h('thead', null, h('tr', { style: { textAlign: 'left', color: 'var(--text3)', fontSize: '11px', textTransform: 'uppercase' } },
          [['Store'], ['Count progress'], ['By class'], ['Last count'],
           ['FOB % vs tgt', 'Food-Over-Base as a % of product sales, MTD, dollar-weighted (Σ FOB $ ÷ Σ product sales), against the store\'s FOB target. Red = over target (worse food cost) → prioritize the diagnosis; green = under.'],
           ['FOB $', 'Total Food-Over-Base dollars for the period MTD — the sum of the 6 controllable components: completed waste + raw waste + condiments + emp/mgr meals + stat variance + unexplained'],
           ['Diagnosis'], ['Communication']].map(([c, tip], i) =>
            h('th', { key: i, title: tip || '', style: { padding: '8px 10px', borderBottom: '1px solid var(--bdr)', whiteSpace: 'nowrap', cursor: tip ? 'help' : 'default' } }, c)))),
        h('tbody', null, rows.map(r =>
          h('tr', { key: r.loc, style: { borderBottom: '1px solid var(--bdr)' } },
            h('td', { style: { padding: '8px 10px' } },
              div({ style: { fontWeight: 600, color: 'var(--text)' } }, r.name,
                span({ style: { fontSize: '10px', color: 'var(--text3)', marginLeft: '6px', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(r.loc)}`)),
              span({ style: { fontSize: '10px', color: r.org === 'emerald' ? '#38bdf8' : '#f5bc00' } }, r.org === 'emerald' ? 'FL' : 'OK'),
              // Count-date exception (accept early count) — green tag when active (click to remove), else a grant link.
              r.exception
                ? span({ onClick: () => toggleException(r.loc, r.exception), title: `Early count (full count ${r.exception.acceptedDate || '?'}) accepted as this store's EOM count${r.exception.approvedBy ? ` — approved by ${r.exception.approvedBy}` : ''}${r.exception.note ? `\n${r.exception.note}` : ''}\n(click to remove)`, style: { display: 'inline-block', marginTop: '3px', fontSize: '9.5px', fontWeight: 700, color: '#4ade80', border: '1px solid #4ade80', borderRadius: '4px', padding: '0 5px', cursor: 'pointer' } }, `✓ count accepted${r.exception.acceptedDate ? ` ${r.exception.acceptedDate}` : ''}${r.exception.approvedBy ? ` · ${r.exception.approvedBy}` : ''}`)
                : h('button', { onClick: () => toggleException(r.loc, null), title: "Accept this store's early count as its EOM count (logged + attributed to the approver)", style: { display: 'block', marginTop: '3px', fontSize: '9px', color: 'var(--text3)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' } }, 'grant count exception')),
            h('td', { style: { padding: '8px 10px' } }, h(ProgressBar, { value: r.prog.earlyPctCounted ?? r.prog.pctCounted })),
            h('td', { style: { padding: '8px 10px' } }, h(ClassChips, {
              // Count Cycle → weekly-session basis (see weeklyByClassFor); Scoreboard/EOM Count → the
              // EOM-window basis (computeCountProgress), unchanged.
              byClass: mode === 'progress' ? weeklyByClassFor(cadenceByLoc[String(r.loc)]) : r.prog.byClass,
              uncounted: r.uncountedByClass, npDueToday: r.prog.nonProductDueToday,
            })),
            h('td', { style: { padding: '8px 10px', color: 'var(--text2)', whiteSpace: 'nowrap', fontSize: '12px' } },
              (() => { const cd = preferredCountDate(r); return cd ? cd.toLocaleDateString() : '—'; })(),
              mode === 'progress' && (() => {
                const cd = preferredCountDate(r); if (!cd) return null;
                const a = daysAgo(cd.getTime());
                return a == null ? null : span({ style: { fontSize: '10px', color: a > 40 ? 'var(--crit)' : 'var(--text3)', marginLeft: '5px' } }, a === 0 ? 'today' : `${a}d ago`);
              })()),
            (() => {
              // 2026-08-31 fix -- mergedTgts (DEFAULT_TARGETS < this period's monthly_targets
              // override) instead of the raw fobTgtOf(), so the main Scoreboard/EOM Count FOB
              // column stops showing a stale target after a fresh monthly upload.
              const tgtRow = mergedTgts[unpad(r.loc)];
              const tgt = tgtRow && tgtRow.tFOBTarget != null ? Number(tgtRow.tFOBTarget) : null;
              const d = (r.fobPct != null && tgt != null) ? r.fobPct - tgt : null;
              const over = d != null && d > 0.0005, under = d != null && d < -0.0005;
              const c = over ? 'var(--crit)' : under ? '#4ade80' : 'var(--text)';
              return h('td', { style: { padding: '8px 10px', fontWeight: 600, whiteSpace: 'nowrap' },
                  title: tgt != null ? `Target ${(tgt * 100).toFixed(2)}% · ${over ? 'OVER target — prioritize diagnosis' : under ? 'under target' : 'on target'}` : 'No FOB target on file' },
                span({ style: { color: c } }, pct2(r.fobPct)),
                d != null ? div({ style: { fontSize: '10px', color: c, fontWeight: 600, fontVariantNumeric: 'tabular-nums' } },
                  `tgt ${(tgt * 100).toFixed(2)}% · ${d >= 0 ? '+' : ''}${(d * 100).toFixed(2)}pp`) : null);
            })(),
            h('td', { style: { padding: '8px 10px', color: 'var(--text2)' } }, money(r.fob$)),
            h('td', { style: { padding: '8px 10px' } },
              div({ style: { display: 'flex', gap: '6px', alignItems: 'center' } },
                h('select', {
                  value: r.diagnosis, disabled: saving === r.loc,
                  onChange: e => updateStatus(r.loc, { diagnosisStatus: e.target.value }),
                  style: { background: 'var(--surf3)', color: statusColor(r.diagnosis), border: `1px solid ${statusColor(r.diagnosis)}`, borderRadius: '5px', padding: '3px 6px', fontSize: '12px', fontWeight: 600 },
                }, DIAG_OPTS.map(o => h('option', { key: o, value: o }, DIAG_LABEL[o]))),
                h('button', {
                  title: hasDiagData.has(r.loc) ? 'Run the FOB / food-cost diagnosis' : 'No variance/waste/transfer data pulled for this period yet',
                  onClick: () => openDiag(r.loc, r.name, r.components),
                  disabled: !hasDiagData.has(r.loc) && !(r.components && r.components.sales),
                  style: {
                    background: 'none', border: '1px solid var(--bdr2)', borderRadius: '5px',
                    color: hasDiagData.has(r.loc) ? '#38bdf8' : 'var(--text3)',
                    cursor: hasDiagData.has(r.loc) ? 'pointer' : 'not-allowed', fontSize: '12px', padding: '3px 7px',
                  },
                }, '🔬 Diagnose'))),
            h('td', { style: { padding: '8px 10px' } },
              div({ style: { display: 'flex', gap: '6px', alignItems: 'center' } },
                h('select', {
                  value: r.comms, disabled: saving === r.loc,
                  onChange: e => updateStatus(r.loc, { commsStatus: e.target.value }),
                  style: { background: 'var(--surf3)', color: statusColor(r.comms), border: `1px solid ${statusColor(r.comms)}`, borderRadius: '5px', padding: '3px 6px', fontSize: '12px', fontWeight: 600 },
                }, COMMS_OPTS.map(o => h('option', { key: o, value: o }, COMMS_LABEL[o]))),
                h('button', {
                  title: 'Draft a store message — recount gaps + the food-cost diagnosis action plan',
                  onClick: () => openDraft(r.loc, r.name, r.components),
                  style: { background: 'none', border: '1px solid var(--bdr2)', borderRadius: '5px', color: 'var(--text2)', cursor: 'pointer', fontSize: '12px', padding: '3px 7px' },
                }, '✉️ Draft'),
                h('button', {
                  title: 'Create a read-only, no-login share link to this store\'s EOM report (scoped + expiring). Copies the URL.',
                  onClick: () => createShare(r.loc, r.name, r.components),
                  style: { background: 'none', border: '1px solid var(--bdr2)', borderRadius: '5px', color: 'var(--text2)', cursor: 'pointer', fontSize: '12px', padding: '3px 7px', marginLeft: '4px' },
                }, '🔗 Share')))))))),
    shareMsg ? div({ style: { position: 'fixed', bottom: '16px', left: '50%', transform: 'translateX(-50%)', zIndex: 500, background: 'var(--surf)', border: '1px solid var(--bdr2)', borderRadius: '8px', padding: '9px 14px', fontSize: '12.5px', color: shareMsg.startsWith('✓') ? '#4ade80' : shareMsg.startsWith('Share failed') ? 'var(--crit)' : 'var(--text2)', boxShadow: '0 6px 20px rgba(0,0,0,.4)', maxWidth: '90vw' }, onClick: () => setShareMsg('') }, shareMsg) : null,

    // 📊 FOB Report modal (Notes 42 #1) — OK/FL summary → opportunities → patch → store, scoped.
    fobRepOpen && (() => {
      const R = fobReport;
      const ppf = f => (f == null ? '—' : (f * 100).toFixed(2) + '%');
      const trendChip = (t) => t.dir === 'improving' ? span({ style: { color: '#4ade80', fontWeight: 700 } }, `▼ improving ${t.deltaPP}pp`)
        : t.dir === 'regressing' ? span({ style: { color: 'var(--crit)', fontWeight: 700 } }, `▲ regressing +${t.deltaPP}pp`)
        : t.dir === 'flat' ? span({ style: { color: 'var(--text3)' } }, 'flat') : span({ style: { color: 'var(--text3)' } }, 'n/a');
      const sumTile = (label, val, color, sub) => div({ style: { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderRadius: '8px', padding: '8px 12px', minWidth: '120px' } },
        div({ style: { fontSize: '9px', textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--text3)', fontWeight: 700 } }, label),
        div({ style: { fontSize: '18px', fontWeight: 800, color } }, val),
        sub ? div({ style: { fontSize: '10px', color: 'var(--text3)' } }, sub) : null);
      const orgBlock = (o) => {
        const sm = o.summary;
        return div({ key: o.org, style: { marginBottom: '16px' } },
          div({ style: { display: 'flex', alignItems: 'baseline', gap: '10px', borderBottom: '2px solid var(--bdr2)', paddingBottom: '4px', marginBottom: '8px' } },
            span({ style: { fontWeight: 800, fontSize: '14px', color: o.org === 'FL' ? '#38bdf8' : '#f5bc00' } }, o.label),
            span({ style: { fontSize: '11px', color: 'var(--text3)' } }, `${sm.nStores} stores · avg FOB ${sm.avgFobPP != null ? sm.avgFobPP + '%' : '—'} · ${sm.overTarget} over target · ${sm.regressing} regressing · ${sm.improving} improving`),
            sm.oppDollars > 0 ? span({ style: { marginLeft: 'auto', fontSize: '11px', color: 'var(--crit)', fontWeight: 700 } }, `${$(sm.oppDollars)}/mo opportunity`) : null),
          o.patches.map(pg => div({ key: pg.patch, style: { marginBottom: '6px' } },
            pg.patch !== '—' ? div({ style: { fontSize: '10px', textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--text3)', fontWeight: 700, margin: '4px 0 2px' } }, pg.patch) : null,
            pg.stores.map(r => {
              const iso = fobRepStore === r.loc;
              const gc = r.overTarget ? 'var(--crit)' : '#4ade80';
              return div({ key: r.loc, style: { borderBottom: '1px solid var(--bdr)' } },
                div({ onClick: () => setFobRepStore(o => o === r.loc ? null : r.loc), style: { display: 'flex', alignItems: 'baseline', gap: '8px', padding: '5px 2px', cursor: 'pointer', flexWrap: 'wrap' } },
                  span({ style: { color: 'var(--text3)', fontSize: '10px' } }, iso ? '▾' : '▸'),
                  span({ style: { fontWeight: 600, color: 'var(--text)', minWidth: '140px' } }, r.name || nm(r.loc)),
                  span({ style: { fontVariantNumeric: 'tabular-nums', fontWeight: 800, color: gc } }, ppf(r.fobPct)),
                  span({ style: { fontSize: '10px', color: 'var(--text3)' } }, `tgt ${ppf(r.target)}`),
                  r.gapPP != null ? span({ style: { fontSize: '10px', fontWeight: 700, color: gc } }, `${r.gapPP > 0 ? '+' : ''}${r.gapPP}pp`) : null,
                  trendChip(r.trend),
                  r.masking ? span({ style: { fontSize: '9px', fontWeight: 700, color: '#f5bc00', border: '1px solid #f5bc00', borderRadius: '4px', padding: '0 5px' } }, 'masking') : null),
                iso ? div({ style: { padding: '4px 4px 12px 20px' } },
                  r.actions.length ? div({ style: { marginBottom: '8px' } }, div({ style: { fontSize: '10px', textTransform: 'uppercase', color: 'var(--text3)', fontWeight: 700, marginBottom: '3px' } }, 'Action plan'),
                    r.actions.map((a, i) => div({ key: i, style: { fontSize: '11.5px', color: 'var(--text2)', lineHeight: 1.5, marginBottom: '2px' } }, '• ' + a))) : null,
                  r.comps.some(c => c.deltaPP != null) ? div({ style: { marginBottom: '6px' } }, div({ style: { fontSize: '10px', textTransform: 'uppercase', color: 'var(--text3)', fontWeight: 700, marginBottom: '3px' } }, 'Components vs target'),
                    div({ style: { display: 'flex', gap: '10px', flexWrap: 'wrap', fontSize: '11px' } }, r.comps.filter(c => c.actualPP != null).map(c => span({ key: c.key, style: { color: c.deltaPP > 0.02 ? 'var(--crit)' : 'var(--text3)' } }, `${c.label} ${c.actualPP}%${c.tgtPP != null ? ` (t ${c.tgtPP}%)` : ''}`)))) : null,
                  r.topItems.length ? div(null, div({ style: { fontSize: '10px', textTransform: 'uppercase', color: 'var(--text3)', fontWeight: 700, marginBottom: '3px' } }, 'Top item losers'),
                    div({ style: { fontSize: '11px', color: 'var(--text2)' } }, r.topItems.map(i => `${i.descr} ${$(i.dolDiff)}${fobCaseSuffix(r.loc, i.wrin, i.variance)}`).join(' · '))) : null,
                  r.masking ? div({ style: { fontSize: '10.5px', color: '#f5bc00', marginTop: '4px' } }, `Masking: ${$(r.grossLoss)} losses offset by ${$(r.grossGain)} gains (net ${$(r.net)}) — verify the offsetting counts are real.`) : null) : null);
            }))));
      };
      return h(ModalShell, { title: `📊 FOB Report — ${scopeLabel()}`, onClose: () => setFobRepOpen(false), maxWidth: 980, closeOnBackdrop: true },
          div({ style: { display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' } },
            h('button', { onClick: () => openPrintWindow('FOB Report', fobRepPrintHtml()), style: MODAL_TOOLBTN, title: 'Full report → PDF (summary + opportunities + every store)' }, '⎙ Print (full)'),
            h('button', { onClick: () => openPrintWindow('FOB Leadership Summary', leadershipPrintHtml()), style: { ...MODAL_TOOLBTN, color: '#34d399', borderColor: '#34d399' }, title: 'Detailed-yet-summarized report for above-store leaders: where we are, who is where, the math of focus stores vs top performers, and what to do' }, '⎙ Leadership Summary'),
            h('button', { onClick: () => downloadFile(fobRepCsv(), `fob-report-${R.reportPeriod}.csv`), style: MODAL_TOOLBTN, title: 'Download the report as CSV' }, '⬇ CSV')),
          // Leadership narrative — the district position + the math of laggards eroding achiever gains.
          (() => { const lines = leadershipLines(); return lines.length ? div({ style: { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderLeft: '3px solid #34d399', borderRadius: '8px', padding: '10px 14px', marginBottom: '12px' } },
            div({ style: { fontSize: '10px', textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--text3)', fontWeight: 700, marginBottom: '5px' } }, 'Leadership summary — the math'),
            ...lines.map((l, i) => div({ key: i, style: { fontSize: '12px', color: 'var(--text2)', lineHeight: 1.55, marginBottom: i < lines.length - 1 ? '5px' : 0 } }, l))) : null; })(),
          div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '12px' } }, `Reporting ${R.reportPeriod}${R.reportPeriod !== period ? ` (latest month with real FOB — ${period} MTD not populated yet)` : ''} · ${R.summary.nStores} store(s) · dollar-weighted FOB vs target · trend = month-over-month final FOB%. Opportunities ranked by gap-to-target, regression, and masking.`),
          // Summary tiles
          div({ style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' } },
            sumTile('Stores', String(R.summary.nStores), 'var(--text)', `${R.summary.overTarget} over target`),
            sumTile('Avg FOB', R.summary.avgFobPP != null ? R.summary.avgFobPP + '%' : '—', 'var(--text)'),
            sumTile('Regressing', String(R.summary.regressing), 'var(--crit)', `${R.summary.improving} improving`),
            sumTile('Opportunity', $(R.summary.oppDollars) + '/mo', '#f5bc00', 'over-target $ vs target'),
            ...Object.keys(R.summary.byOrg).sort().map(k => sumTile(k, (R.summary.byOrg[k].avgFobPP ?? '—') + '%', k === 'FL' ? '#38bdf8' : '#f5bc00', `${R.summary.byOrg[k].overTarget}/${R.summary.byOrg[k].nStores} over tgt`))),
          // Biggest opportunities — distinguish "checked N stores, none over target" (genuinely clean) from
          // "0 stores returned FOB data at all" (nothing was checked; a data/keying bug, not an all-clear —
          // rendering a green checkmark on zero data is the exact false-all-clear the v4.870 rule exists for).
          R.opportunities.length ? div({ style: { marginBottom: '16px' } },
            div({ style: { fontWeight: 700, color: 'var(--text)', fontSize: '13px', marginBottom: '6px' } }, `Biggest opportunities (${R.opportunities.length})`),
            R.opportunities.slice(0, 8).map(r => div({ key: r.loc, onClick: () => { setFobRepStore(r.loc); }, style: { display: 'flex', gap: '8px', alignItems: 'baseline', padding: '3px 0', fontSize: '12px', cursor: 'pointer', flexWrap: 'wrap' } },
              span({ style: { fontWeight: 700, color: 'var(--text)', minWidth: '150px' } }, `${r.name || nm(r.loc)}`, span({ style: { fontSize: '9px', color: 'var(--text3)', marginLeft: '4px' } }, r.org)),
              span({ style: { color: 'var(--crit)', fontWeight: 800, fontVariantNumeric: 'tabular-nums' } }, ppf(r.fobPct)),
              span({ style: { fontSize: '10px', color: 'var(--text3)' } }, `+${r.gapPP}pp vs tgt`),
              trendChip(r.trend),
              span({ style: { fontSize: '11px', color: 'var(--text2)' } }, r.actions[0] || ''))))
            : R.summary.nStores === 0 && R.summary.nInputStores > 0
            ? div({ style: { color: '#f5bc00', fontSize: '12px', marginBottom: '14px' } }, `⚠ No FOB data resolved for any of the ${R.summary.nInputStores} store(s) in scope — this is NOT confirmed clean, it means the report couldn't match FOB data to a store. Check the data pull / loc keying before trusting this scope.`)
            : div({ style: { color: '#4ade80', fontSize: '12px', marginBottom: '14px' } }, 'No over-target or regressing stores in scope — clean. ✓'),
          // Hierarchy
          div({ style: { fontWeight: 700, color: 'var(--text)', fontSize: '13px', marginBottom: '6px', borderTop: '1px solid var(--bdr2)', paddingTop: '10px' } }, 'By market → patch → store'),
          R.orgs.map(orgBlock));
    })(),
    // 📧 EOM Digest modal (dispatch #215 Task 2/4) — the roll-up view renders INLINE the instant
    // it opens (pure buildEomDigest() call on data already in this panel, no fetch/Edge Function).
    // "Send email(s)" is a SEPARATE, explicit action below — viewing never silently emails anyone.
    digestOpen && (() => {
      const levelTab = (k, label) => h('button', {
        key: k, onClick: () => setDigestLevel(k),
        style: {
          background: digestLevel === k ? '#f5bc00' : 'var(--surf3)', color: digestLevel === k ? '#0f1117' : 'var(--text2)',
          border: 'none', padding: '6px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
        },
      }, label);
      const classLine = (g) => DIGEST_CLASS_ORDER.map(k => {
        const c = g.completion[k];
        return `${DIGEST_CLASS_LABELS[k]} ${c.complete}/${c.total}`;
      }).join(' · ');
      // dispatch #224 Task 5 — per-store FOB+components table (5 columns: Component | Actual $ |
      // Actual % | Target % | Δ) + recount-opportunities list. No shared 5-column React renderer
      // existed anywhere in the app before this dispatch (#219's own 5-column table lives ONLY in
      // the email — resend-notify.mjs's fobSectionHtml() — this panel's existing FOB Report modal
      // renders comps as a wrapped chip strip, not a table); writing ONE local renderer here and
      // reusing it for every store in every rollup group is the "check before writing a second
      // table renderer" call for the app side, mirrored on the email side by extracting
      // fobComponentsTableHtml() out of resend-notify.mjs (Task 6) — the SAME comps/fobTarget
      // shape feeds both, just two different render targets (React vs. HTML string).
      const th2 = (t, r) => h('th', { key: t, style: { textAlign: r ? 'right' : 'left', padding: '3px 8px 3px 0', borderBottom: '1px solid var(--bdr2)', fontSize: '9.5px', textTransform: 'uppercase', color: 'var(--text3)', whiteSpace: 'nowrap' } }, t);
      const td2 = (v, r) => h('td', { style: { textAlign: r ? 'right' : 'left', padding: '3px 8px 3px 0', color: 'var(--text2)' } }, v);
      // Owner feedback (dispatch #224 follow-up): a store with no count-complete FOB snapshot
      // YET still has the most recent number it has — showing nothing at all is worse than
      // showing that number with a plain caveat. `fob.stalePeriod` (set upstream when this
      // period has zero qsr_fob rows and the fallback reached back to the last one available,
      // any period) and `countComplete` (this store's own believesDone) both drive the caption;
      // only genuinely no-data-ever falls back to the blank message.
      const fobCompsTable = (fob, fobTarget, comps, countComplete) => {
        if (!fob || fob.fobPct == null) return div({ style: { fontSize: '11px', color: 'var(--text3)', padding: '2px 0 8px' } }, 'No FOB data on record for this store yet.');
        const headlinePct = `${(fob.fobPct * 100).toFixed(2)}%`;
        const gapLine = fobTarget && fobTarget.fobPct != null
          ? ` · target ${(fobTarget.fobPct * 100).toFixed(2)}% · ${fobTarget.gapPP > 0 ? '+' : ''}${fobTarget.gapPP}pp ${fobTarget.overTarget ? 'OVER' : 'under'}`
          : '';
        const caveat = fob.stalePeriod
          ? ' · no fresh data posted this period yet — showing the last available snapshot'
          : (countComplete === false ? ' · count in progress, not yet complete' : '');
        return div({ style: { marginBottom: '8px' } },
          div({ style: { fontSize: '11.5px', color: 'var(--text2)', marginBottom: '4px' } },
            span({ style: { fontWeight: 700, color: fobTarget && fobTarget.overTarget ? 'var(--crit)' : 'var(--text)' } }, headlinePct), ' of sales', gapLine, fob.asOf ? ` (as of ${fob.asOf})` : '', caveat),
          (comps && comps.length) ? div({ style: { overflowX: 'auto' } },
            h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11.5px' } },
              h('thead', null, h('tr', null, th2('Component'), th2('Actual $', 1), th2('Actual %', 1), th2('Target %', 1), th2('Δ', 1))),
              h('tbody', null, comps.map(c => h('tr', { key: c.key },
                td2(c.label), td2(money(fob[c.key]), 1),
                td2(c.actualPP != null ? `${c.actualPP}%` : '—', 1),
                td2(c.tgtPP != null ? `${c.tgtPP}%` : '—', 1),
                td2(c.deltaPP != null ? `${c.deltaPP > 0 ? '+' : ''}${c.deltaPP}pp` : '—', 1)))))) : null);
      };
      const RECOUNT_CLS_LABEL = { food: 'Food', condiment: 'Condiment', paper: 'Paper', nonproduct: 'Non-Product' };
      const recountList = (items) => {
        if (!items || !items.length) return div({ style: { fontSize: '11px', color: '#4ade80' } }, 'No uncounted-item gaps flagged — not a signal to skip the routine of recounting top stat/variance items for consistency.');
        return div(null,
          div({ style: { fontSize: '10px', textTransform: 'uppercase', color: 'var(--text3)', fontWeight: 700, margin: '2px 0 3px' } }, `Recount opportunities (${items.length})`),
          div({ style: { overflowX: 'auto' } },
            h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11.5px' } },
              h('thead', null, h('tr', null, th2('WRIN'), th2('Description'), th2('Class'), th2('$ at risk', 1))),
              h('tbody', null, items.slice(0, 25).map((it, i) => h('tr', { key: i },
                td2(it.wrin || '—'), td2(it.descr || '—'), td2(RECOUNT_CLS_LABEL[it.cls] || it.cls || '—'),
                td2(money(it.valueAtRisk), 1)))))),
          items.length > 25 ? div({ style: { fontSize: '10px', color: 'var(--text3)', marginTop: '2px' } }, `+${items.length - 25} more`) : null);
      };
      const storeRow = (g, s) => {
        const rowKey = `${g.key}|${s.loc}`;
        const isOpen = digestStoreOpen === rowKey;
        return div({ key: s.loc, style: { borderTop: '1px solid var(--bdr)' } },
          div({ onClick: () => setDigestStoreOpen(o => o === rowKey ? null : rowKey), style: { display: 'flex', alignItems: 'baseline', gap: '8px', padding: '5px 2px', cursor: 'pointer', flexWrap: 'wrap' } },
            span({ style: { color: 'var(--text3)', fontSize: '10px' } }, isOpen ? '▾' : '▸'),
            span({ style: { fontWeight: 600, color: 'var(--text)', minWidth: '140px' } }, s.name || s.loc),
            s.fob && s.fob.fobPct != null ? span({ style: { fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: s.fobTarget && s.fobTarget.overTarget ? 'var(--crit)' : 'var(--text2)' } }, `${(s.fob.fobPct * 100).toFixed(2)}%`) : null,
            (s.recountItems || []).length ? span({ style: { fontSize: '10px', color: '#f5bc00', fontWeight: 700, border: '1px solid #f5bc00', borderRadius: '4px', padding: '0 5px' } }, `${s.recountItems.length} recount opp${s.recountItems.length === 1 ? '' : 's'}`) : null),
          isOpen ? div({ style: { padding: '2px 4px 12px 20px' } },
            fobCompsTable(s.fob, s.fobTarget, s.fobComps, s.countComplete),
            recountList(s.recountItems)) : null);
      };
      const groupCard = (g) => div({ key: g.key, style: { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderRadius: '8px', padding: '12px 14px', marginBottom: '10px' } },
        div({ style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' } },
          span({ style: { fontWeight: 800, fontSize: '13px', color: g.key === UNASSIGNED_KEY ? '#fb923c' : 'var(--text)' } }, g.label),
          span({ style: { fontSize: '11px', color: 'var(--text3)' } }, `${g.storeCount} store${g.storeCount === 1 ? '' : 's'}`),
          g.fob.overTargetCount > 0 ? span({ style: { marginLeft: 'auto', fontSize: '11px', color: 'var(--crit)', fontWeight: 700 } }, `${g.fob.overTargetCount} over FOB target`) : null),
        div({ style: { fontSize: '12.5px', color: 'var(--text2)', lineHeight: 1.5, marginBottom: '6px' } }, g.headline),
        div({ style: { fontSize: '11px', color: 'var(--text3)' } }, classLine(g)),
        g.fob.worstStores.length ? div({ style: { fontSize: '11px', color: 'var(--text2)', marginTop: '4px' } },
          'Worst: ', g.fob.worstStores.slice(0, 3).map(s => `${s.name || s.loc} (+${s.gapPP}pp)`).join(', ')) : null,
        // dispatch #224 Task 5 — every store in the group, expandable to its full FOB+components
        // table and recount-opportunities list (decision 2: full detail everywhere, no leaner
        // variant even for a large District group).
        g.stores.length ? div({ style: { marginTop: '8px' } }, g.stores.map(s => storeRow(g, s))) : null);
      return h(ModalShell, { title: `📧 EOM Digest — ${scopeLabel()}`, onClose: () => setDigestOpen(false), maxWidth: 720, closeOnBackdrop: true },
        // owner req 2026-10-30 ("oh, you mean on the main screen. Can we include that in the pop
        // up window?") — the SAME shared LocationSelector locationSlot (PanelChrome, above) uses,
        // a second instance here driven by the identical scope/patch/oneStore state via
        // locSelValue/onLocSelChange. No separate state, no sync logic needed -- both instances
        // are just two rendered views of one controlled value, so narrowing to a store here (or
        // on the main screen, modal open or not) immediately re-scopes digestStoreRows -> digest
        // -> this whole modal, live, without closing it first.
        div({ style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' } },
          h(LocationSelector, { stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, value: locSelValue, onChange: onLocSelChange, mode: 'progressive', collapsed: true })),
        div({ style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' } },
          div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
            levelTab('district', 'District'), levelTab('patch', 'Patch'), levelTab('org', 'Market'), levelTab('operator', 'Operator'), levelTab('store', 'Store')),
          h('button', {
            onClick: sendDigest, disabled: digestSending || digest.groups.length === 0,
            style: { marginLeft: 'auto', ...MODAL_TOOLBTN, color: '#34d399', borderColor: '#34d399', cursor: digestSending ? 'wait' : 'pointer' },
            title: digestLevel === 'store'
              ? 'Send one email per store currently in scope — narrow Scope above to one store first to send just that one location.'
              : 'Send one email per group at this level (Data Manager -> EOM Digest workflow) — separate from viewing above, always explicit',
          }, digestSending ? '📧 Sending…' : `📧 Email ${digest.groups.length} group${digest.groups.length === 1 ? '' : 's'}`)),
        digestMsg ? div({ style: { fontSize: '11px', color: digestMsg.ok ? '#4ade80' : 'var(--crit)', marginBottom: '10px' } }, digestMsg.text) : null,
        div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '12px' } }, `Reporting ${period} · scope: ${scopeLabel()} · view updates live from data already on screen; nothing is emailed until you click Send.`),
        // 📬 Recipients (owner req 2026-10-30: "make the pre-determined email group selectable...
        // unselect that person") — the SAME role-based+GM list sendDigest() would resolve,
        // shown as a checklist so a specific address can be dropped from THIS send without
        // touching the underlying routing rules. Everyone defaults to checked; the Send button's
        // title doesn't change, but Send only passes an `exclude` input when something's
        // unchecked, matching the normal-case "nobody excluded" path exactly as before.
        !dirHealth.complete ? div({ 'data-testid': 'eom-digest-directory-banner', style: { background: 'var(--surf2)', border: dirHealth.state === 'restricted' ? '1px solid var(--bdr2)' : '1px solid var(--crit)', borderRadius: '8px', padding: '8px 12px', marginBottom: '10px', fontSize: '11.5px', color: dirHealth.state === 'restricted' ? 'var(--text3)' : 'var(--crit)' } },
          dirHealth.state === 'restricted'
            ? '📬 Recipient addresses are visible to Admin/Owner only. The send still resolves its own recipients server-side.'
            : `⚠️ ${dirHealth.message}`) : null,
        digestRecipients.length ? div({ style: { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderRadius: '8px', padding: '10px 12px', marginBottom: '14px' } },
          div({ style: { fontWeight: 700, fontSize: '12px', color: 'var(--text)', marginBottom: '8px' } },
            `📬 Recipients (${digestRecipients.length - excludedEmails.size}/${digestRecipients.length})`),
          div({ style: { display: 'flex', flexWrap: 'wrap', gap: '6px 14px', maxHeight: '140px', overflowY: 'auto' } },
            digestRecipients.map(email => h('label', {
              key: email,
              style: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: excludedEmails.has(email) ? 'var(--text3)' : 'var(--text2)', cursor: 'pointer', textDecoration: excludedEmails.has(email) ? 'line-through' : 'none' },
            },
              h('input', { type: 'checkbox', checked: !excludedEmails.has(email), onChange: () => toggleExcluded(email) }),
              email))),
          excludedEmails.size ? div({ style: { fontSize: '10.5px', color: 'var(--text3)', marginTop: '6px' } }, 'Unchecked addresses are dropped from this send only — nothing about who automatically qualifies is changed.') : null) : null,
        // ⚙️ Scheduled send (dispatch #217) — which levels the DAILY auto email includes + what
        // hour it sends. Deliberately separate from the level tabs above: those pick what THIS
        // MODAL is showing you right now; this picks what goes out automatically every day,
        // regardless of what a viewer happens to have open at the time.
        div({ style: { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderRadius: '8px', padding: '10px 12px', marginBottom: '14px' } },
          div({ style: { fontWeight: 700, fontSize: '12px', color: 'var(--text)', marginBottom: '8px' } }, '⚙️ Scheduled send'),
          !schedLoaded
            ? div({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'Loading current schedule…')
            : div(null,
                div({ style: { display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', marginBottom: '8px' } },
                  [['district', 'District'], ['patch', 'Patch'], ['org', 'Market'], ['operator', 'Operator']].map(([k, label]) =>
                    h('label', { key: k, style: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', color: 'var(--text2)', cursor: 'pointer' } },
                      h('input', { type: 'checkbox', checked: schedLevels.includes(k), onChange: () => toggleSchedLevel(k) }),
                      label)),
                  div({ style: { display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto' } },
                    span({ style: { fontSize: '11px', color: 'var(--text3)' } }, 'Send at'),
                    h('select', {
                      value: schedHourUtc, onChange: e => setSchedHourUtc(Number(e.target.value)),
                      style: { fontSize: '12px', background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '5px', padding: '3px 6px' },
                    }, Array.from({ length: 24 }, (_, hUtc) => h('option', { key: hUtc, value: hUtc }, utcHourToCtLabel(hUtc)))))),
                div({ style: { display: 'flex', alignItems: 'center', gap: '10px' } },
                  h('button', {
                    onClick: saveSched, disabled: schedSaving || schedLevels.length === 0,
                    style: { ...MODAL_TOOLBTN, cursor: schedSaving ? 'wait' : 'pointer' },
                    title: 'Save which levels the daily scheduled email includes and what UTC hour it sends',
                  }, schedSaving ? 'Saving…' : 'Save schedule'),
                  schedLevels.length === 0 ? span({ style: { fontSize: '11px', color: 'var(--crit)' } }, 'Pick at least one level') : null,
                  schedMsg ? span({ style: { fontSize: '11px', color: schedMsg.ok ? '#4ade80' : 'var(--crit)' } }, schedMsg.text) : null))),
        div({ style: { overflowX: 'auto' } }, digest.groups.length
          ? digest.groups.map(groupCard)
          : div({ style: { color: 'var(--text3)', fontSize: '12px' } }, 'No stores with EOM data in the current scope.')));
    })(),
    // 🔗 Manage Share Links modal — list every read-only share link for this period, with revoke.
    linksOpen && h(ModalShell, { title: `🔗 Share Links — ${period}`, onClose: () => setLinksOpen(false), maxWidth: 820, closeOnBackdrop: true },
      div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '10px' } },
        'Read-only, no-login links created via "🔗 Share" on a store row. Revoking one immediately blocks further access to that link.'),
      linksMsg ? div({ style: { fontSize: '11.5px', color: linksMsg.startsWith('✓') ? '#4ade80' : linksMsg.startsWith('Revoke failed') ? 'var(--crit)' : 'var(--text2)', marginBottom: '10px' } }, linksMsg) : null,
      linksBusy ? div({ style: { fontSize: '12px', color: 'var(--text3)' } }, 'Loading…')
        : shareLinks.length === 0 ? div({ style: { fontSize: '12px', color: 'var(--text3)' } }, `No share links found for ${period}.`)
        : div({ style: { overflowX: 'auto' } },
            h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
              h('thead', null, h('tr', null,
                ['Store', 'Created', 'Expires', 'Views', 'Last Viewed', 'Acknowledged', 'Status', ''].map(t =>
                  h('th', { key: t, style: { textAlign: 'left', padding: '5px 9px', borderBottom: '1px solid var(--bdr2)', fontSize: '10px', textTransform: 'uppercase', color: 'var(--text3)', whiteSpace: 'nowrap' } }, t)))),
              h('tbody', null, shareLinks.map(l => {
                const expired = l.expiresAt && new Date(l.expiresAt) < new Date();
                const status = l.revoked ? 'Revoked' : expired ? 'Expired' : 'Active';
                const statusColor = l.revoked ? 'var(--text3)' : expired ? '#fb923c' : '#4ade80';
                return h('tr', { key: l.token, style: { borderBottom: '1px solid var(--bdr)' } },
                  h('td', { style: { padding: '5px 9px', whiteSpace: 'nowrap' } }, l.storeName || nm(l.loc)),
                  h('td', { style: { padding: '5px 9px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, l.createdAt ? new Date(l.createdAt).toLocaleDateString() : '—'),
                  h('td', { style: { padding: '5px 9px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, l.expiresAt ? new Date(l.expiresAt).toLocaleDateString() : '—'),
                  h('td', { style: { padding: '5px 9px', color: 'var(--text2)' } }, l.viewCount ?? 0),
                  h('td', { style: { padding: '5px 9px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, l.lastViewedAt ? new Date(l.lastViewedAt).toLocaleString() : '—'),
                  h('td', { style: { padding: '5px 9px', color: 'var(--text2)', whiteSpace: 'nowrap' } }, l.acknowledgedAt ? new Date(l.acknowledgedAt).toLocaleString() : '—'),
                  h('td', { style: { padding: '5px 9px', fontWeight: 600, color: statusColor, whiteSpace: 'nowrap' } }, status),
                  h('td', { style: { padding: '5px 9px' } }, l.revoked ? null : h('button', {
                    onClick: () => doRevoke(l.token, l.storeName || nm(l.loc)),
                    style: { ...MODAL_TOOLBTN, color: 'var(--crit)', borderColor: 'var(--crit)' },
                  }, 'Revoke')));
              })))),
    ),
    // ⏱ Count Timing Report modal (owner req 2026-10-31) — district-wide, sortable "last count
    // began/ended/duration" + bulk-submit read, with a this-period-sessions and monthly-trend mode.
    countTimingOpen && h(CountTimingReportModal, { stores, rawDetail, period, onClose: () => setCountTimingOpen(false) }),
    // 🗓 Missed on Current Count modal (owner req 2026-11-01) — store-relative "does this item's
    // own count date match the store's current count date" check, grouped by location then class.
    missedCountOpen && h(MissedCountReportModal, { stores, onHand, period, onClose: () => setMissedCountOpen(false) }),
    // 🔬 FOB Root-Cause Analysis modal (Notes 41) — recount impact + FOB consistency, scoped + verifiable.
    riddleOpen && (() => {
      const R = riddle;
      const $ = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n || 0)).toLocaleString();
      const harmful = R.impact.filter(s => s.net < 0);
      const winLbl = R.months.length ? `${R.months[0]} → ${R.months[R.months.length - 1]} (${R.months.length} mo)` : 'no FOB history in scope';
      const th = (t, r) => h('th', { key: t, style: { textAlign: r ? 'right' : 'left', padding: '4px 9px', borderBottom: '1px solid var(--bdr2)', fontSize: '9.5px', textTransform: 'uppercase', color: 'var(--text3)', whiteSpace: 'nowrap' } }, t);
      // Same case-pack suffix as ItemJourneyView (`csOf`) / FOB Report Top item losers
      // (`fobCaseSuffix`, this same file) — never replaces the $ figure, just adds the case-
      // converted read alongside it (backlog-master §6). Anchored to the FINAL (current) unit
      // variance, same as fobCaseSuffix reading the current-period variance.
      const rcCaseSuffix = (unitVar, caseSz) => (caseSz > 0 && unitVar != null) ? ` (≈ ${(Math.abs(unitVar) / caseSz).toFixed(2)} cs)` : '';
      return h(ModalShell, { title: `🔬 FOB Root-Cause Analysis — ${scopeLabel()}`, onClose: () => setRiddleOpen(false), maxWidth: 940, closeOnBackdrop: true },
          div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '10px' } }, `Scope: ${rows.length} store${rows.length === 1 ? '' : 's'} · FOB history ${winLbl} · ${R.nFob.toLocaleString()} daily snapshots · recount impact from the current-period ledger`),
          // Methodology — for trust
          div({ style: { background: 'var(--surf2)', border: '1px solid var(--bdr)', borderRadius: '8px', padding: '10px 12px', marginBottom: '14px', fontSize: '11.5px', color: 'var(--text2)', lineHeight: 1.55 } },
            div({ style: { fontWeight: 700, color: 'var(--text)', marginBottom: '4px' } }, 'How this is computed (audit anything):'),
            div(null, span({ style: { fontWeight: 700, color: '#a78bfa' } }, 'Recount Impact — '), 'for each item counted more than once, compare the FINAL count\'s variance to the FIRST (base) count. Closer to $0 = the recount HELPED (toward); further away = it HURT (away). Read straight from the raw item ledger — the same data the Change Monitor → Progression view shows. Net = toward − away. Net-negative stores are where recounting is adding loss.'),
            div({ style: { marginTop: '4px' } }, span({ style: { fontWeight: 700, color: '#4ade80' } }, 'FOB Consistency — '), 'each store\'s month-final FOB% across every month on record → the average and the standard deviation (sd). Low sd = repeatable results (dialed in). Dollar-weighted FOB (Σ components ÷ Σ sales), same as everywhere else.')),
          // T1 — Recount Impact
          div({ style: { fontWeight: 700, color: 'var(--text)', margin: '4px 0 6px', fontSize: '13px' } }, '① Recount Impact — the opportunities',
            harmful.length ? span({ style: { marginLeft: '8px', fontSize: '11px', color: 'var(--crit)', fontWeight: 700 } }, `${harmful.length} store${harmful.length === 1 ? '' : 's'} net-harmful`) : span({ style: { marginLeft: '8px', fontSize: '11px', color: '#4ade80' } }, 'all net-helpful ✓')),
          !R.impact.length ? div({ style: { color: 'var(--text3)', fontSize: '12px', padding: '4px 0 12px' } }, 'No recounted items in the current-period ledger for this scope yet.')
          : div({ style: { overflowX: 'auto', marginBottom: '16px' } }, h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
              h('thead', null, h('tr', null, th('Store'), th('Toward $0', 1), th('Away', 1), th('Net', 1), th('# recounted', 1))),
              h('tbody', null, R.impact.flatMap(s => {
                const isOpen = riddleStore === s.loc;
                const c = s.net < 0 ? 'var(--crit)' : '#4ade80';
                const els = [h('tr', { key: s.loc, onClick: () => setRiddleStore(o => o === s.loc ? null : s.loc), style: { borderBottom: isOpen ? 'none' : '1px solid var(--bdr)', cursor: 'pointer' } },
                  h('td', { style: { padding: '5px 9px', color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap' } }, `${isOpen ? '▾' : '▸'} ${nm(s.loc)}`, span({ style: { color: 'var(--text3)', fontWeight: 400, marginLeft: '5px', fontFamily: 'ui-monospace,Menlo,monospace', fontSize: '10px' } }, `#${unpad(s.loc)}`)),
                  h('td', { style: { padding: '5px 9px', textAlign: 'right', color: '#4ade80', fontVariantNumeric: 'tabular-nums' } }, $(s.toward)),
                  h('td', { style: { padding: '5px 9px', textAlign: 'right', color: 'var(--crit)', fontVariantNumeric: 'tabular-nums' } }, $(s.away)),
                  h('td', { style: { padding: '5px 9px', textAlign: 'right', fontWeight: 800, color: c, fontVariantNumeric: 'tabular-nums' } }, `${s.net >= 0 ? '+' : ''}${$(s.net)}`),
                  h('td', { style: { padding: '5px 9px', textAlign: 'right', color: 'var(--text3)' } }, s.nRecounted))];
                if (isOpen) els.push(h('tr', { key: s.loc + '-d', style: { borderBottom: '1px solid var(--bdr)' } },
                  h('td', { colSpan: 5, style: { padding: '2px 9px 10px 22px', background: 'var(--surf3)' } },
                    div({ style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', margin: '4px 0 3px' } }, 'Recounts that hurt most (base → final)'),
                    s.items.slice(0, 12).map((it, i) => div({ key: i, style: { fontSize: '11.5px', color: 'var(--text2)', padding: '1px 0' } },
                      span({ style: { fontWeight: 600, color: 'var(--text)' } }, it.descr), ' — ',
                      span({ style: { fontFamily: 'ui-monospace,Menlo,monospace' } }, `${$(it.baseVar)} → ${$(it.finalVar)}${rcCaseSuffix(it.finalUnitVar, it.caseSz)}`), ' · ',
                      span({ style: { fontWeight: 700, color: it.effect < 0 ? 'var(--crit)' : '#4ade80' } }, `${it.effect < 0 ? 'hurt ' : 'helped '}${$(Math.abs(it.effect))}`))))));
                return els;
              })))),
          // T3 — Consistency
          div({ style: { fontWeight: 700, color: 'var(--text)', margin: '4px 0 6px', fontSize: '13px' } }, '② FOB Consistency — steadiest first (lowest sd = most dialed in)'),
          !R.consistency.length ? div({ style: { color: 'var(--text3)', fontSize: '12px', padding: '4px 0' } }, 'Need ≥2 months of FOB history in scope to measure consistency.')
          : div({ style: { overflowX: 'auto' } }, h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '12px' } },
              h('thead', null, h('tr', null, th('Store'), th('Mean FOB%', 1), th('Std dev (pp)', 1), th('# months', 1))),
              h('tbody', null, R.consistency.map((s, i) => h('tr', { key: s.loc, style: { borderBottom: '1px solid var(--bdr)' } },
                h('td', { style: { padding: '5px 9px', color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap' } }, i < 3 ? '🟢 ' : '', nm(s.loc), span({ style: { color: 'var(--text3)', fontWeight: 400, marginLeft: '5px', fontFamily: 'ui-monospace,Menlo,monospace', fontSize: '10px' } }, `#${unpad(s.loc)}`)),
                h('td', { style: { padding: '5px 9px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text2)' } }, `${s.mean.toFixed(2)}%`),
                h('td', { style: { padding: '5px 9px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: s.sd < 0.3 ? '#4ade80' : s.sd < 0.5 ? '#f5bc00' : 'var(--crit)' } }, s.sd.toFixed(2)),
                h('td', { style: { padding: '5px 9px', textAlign: 'right', color: 'var(--text3)' } }, s.n)))))),
          div({ style: { marginTop: '12px', fontSize: '10.5px', color: 'var(--text3)', fontStyle: 'italic' } }, 'Recount impact reads the current selected period\'s ledger; consistency spans all FOB history in scope. Click a store above to see the recounts driving its number.'));
    })(),

    // Waste analysis modal (Notes 40 #2) — Second-Look waste rules across the scope.
    wasteOpen && h(ModalShell, {
      title: `🗑 Waste Analysis — ${scopeLabel()}`, onClose: () => setWasteOpen(false), maxWidth: 860, closeOnBackdrop: true,
    },
        h(WasteEntriesCard, { locs: rows.map(r => r.loc), period }),
        div({ style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '12px' } },
          wasteScan ? `${wasteScan.nFlags} flag${wasteScan.nFlags === 1 ? '' : 's'} across ${wasteScan.nStores} store${wasteScan.nStores === 1 ? '' : 's'} · ${period} · Second-Look waste rules (verify, don't accuse)` : ''),
        (!wasteScan || !wasteScan.stores.length)
          ? div({ style: { color: '#4ade80', padding: '16px', fontSize: '13px' } }, '🏆 No waste patterns flagged across this scope — logging looks clean.')
          : div(null, wasteScan.stores.map(s => {
              const drilled = wasteDrill === s.loc;
              const evs = drilled ? wasteEventsFor(s.loc) : [];
              return div({ key: s.loc, style: { border: '1px solid var(--bdr)', borderLeft: `3px solid ${s.flags.some(f => f.sev >= 3) ? 'var(--crit)' : '#fb923c'}`, borderRadius: '7px', background: 'var(--surf2)', padding: '10px 12px', marginBottom: '8px' } }, [
              div({ key: 'h', style: { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '5px' } },
                span({ onClick: () => setWasteDrill(d => d === s.loc ? null : s.loc), style: { fontWeight: 700, color: 'var(--text)', fontSize: '13px', cursor: 'pointer' }, title: 'Show / hide the raw waste events behind these flags' }, `${drilled ? '▾' : '▸'} ${nm(s.loc)}`),
                span({ style: { color: 'var(--text3)', fontSize: '10px', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(s.loc)}`),
                span({ style: { marginLeft: 'auto', color: 'var(--text3)', fontSize: '10.5px' } }, `$${Math.round(s.total).toLocaleString()} waste · ${s.nEvents} entries`),
                h('button', { onClick: () => askSageWaste(s), title: 'Open SAGE with this store\'s waste picture — coaching questions, not accusations', style: { background: 'none', color: 'var(--accent,#f5bc00)', border: '1px solid var(--accent,#f5bc00)', borderRadius: '5px', padding: '1px 7px', fontSize: '10px', fontWeight: 700, cursor: 'pointer' } }, '🧠 Ask SAGE')),
              ...s.flags.map((f, i) => div({ key: 'f' + i, style: { display: 'flex', gap: '7px', alignItems: 'baseline', fontSize: '12px', color: 'var(--text2)', padding: '2px 0' } },
                span({ style: { fontSize: '9px', fontWeight: 700, color: f.sev >= 3 ? 'var(--crit)' : f.sev >= 2 ? '#fb923c' : '#f5bc00', border: `1px solid ${f.sev >= 3 ? 'var(--crit)' : f.sev >= 2 ? '#fb923c' : '#f5bc00'}`, borderRadius: '4px', padding: '0 5px', textTransform: 'uppercase', whiteSpace: 'nowrap' } }, f.kind),
                span(null, f.label))),
              drilled && div({ key: 'drill', style: { marginTop: '7px', borderTop: '1px dashed var(--bdr)', paddingTop: '6px' } }, [
                div({ key: 'dh', style: { fontSize: '10px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', marginBottom: '3px' } }, `Waste events (largest first) — ${evs.length}`),
                ...evs.slice(0, 40).map((e, i) => div({ key: 'e' + i, style: { display: 'flex', gap: '8px', alignItems: 'baseline', fontSize: '11.5px', color: 'var(--text2)', padding: '1px 0', fontFamily: 'ui-monospace,Menlo,monospace' } },
                  span({ style: { color: 'var(--text3)', minWidth: '92px' } }, `${e.dt}${e.tm ? ' ' + String(e.tm).slice(0, 5) : ''}`),
                  span({ style: { color: 'var(--text)', fontWeight: 600, minWidth: '64px', textAlign: 'right' } }, fmtMoney(Number(e.amount))),
                  span({ style: { flex: 1 } }, `${e.type || 'waste'} · ${e.manager || '?'}`),
                  e.edited && span({ style: { color: '#fb923c', fontSize: '9px', fontWeight: 700 } }, 'EDITED'),
                  e.reason && span({ style: { color: 'var(--text3)', fontSize: '10px' } }, e.reason))),
                evs.length > 40 && div({ key: 'more', style: { fontSize: '10px', color: 'var(--text3)', marginTop: '2px' } }, `+${evs.length - 40} more`),
              ]),
            ]); })),
        div({ style: { fontSize: '10.5px', color: 'var(--text3)', marginTop: '10px', fontStyle: 'italic' } }, 'Uniform = same $ many days (estimated, not weighed) · Session = one manager/day outlier · Concentration = one manager\'s share · Spike = count-window day spike. Verify, don\'t accuse.'),
    ),

    // comms draft modal
    draft && h(ModalShell, {
      title: `✉️ Store message — ${draft.name}`, onClose: () => setDraft(null), maxWidth: 640, closeOnBackdrop: true,
    },
        div({ style: { fontSize: '12px', color: 'var(--text3)', marginBottom: '6px' } }, 'Subject'),
        div({ style: { fontSize: '13px', color: 'var(--text)', fontWeight: 600, marginBottom: '12px', padding: '8px 10px', background: 'var(--surf3)', borderRadius: '6px', border: '1px solid var(--bdr)' } }, draft.subject),
        // FOB component strip verbatim (owner Notes 38) — same tiles the diagnose panel shows on top.
        h(FobStrip, { fob: draft.fob, loc: draft.loc, monthlyOverride: monthlyOverrideFor(draft.loc, period) }),
        div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' } },
          span({ style: { fontSize: '12px', color: 'var(--text3)' } },
            draftView === 'full' ? 'Everything' : draftView === 'patterns' ? 'Patterns to coach (for supervisors)' : draftView === 'followup' ? 'Housekeeping — routine maintenance' : 'Start here (what the store sees)'),
          div({ style: { display: 'flex', gap: '12px', alignItems: 'center' } },
            // 2026-08-31 (owner req) -- Housekeeping is a THIRD view, not a second click on Full: the
            // obsolete/discontinued/inactive verify-and-clear list used to live inside Full report,
            // but it never changes this month's FOB number, so it's split out here (own comment on
            // formatDiagnosisReport's mode==='followup' branch) so a less-technical store manager
            // isn't handed routine maintenance mixed in with this cycle's actual action items. Named
            // "Housekeeping" (not "Follow-Up") to avoid colliding with the existing "📣 EOM Follow-up"
            // bulk-messaging modal elsewhere in this same panel -- different feature, same word. Only
            // shown once a real diagnosis ran (same gate the old Full toggle used).
            (draft.fullBody && draft.fullBody !== draft.recapBody)
              ? div({ style: { display: 'flex', gap: '10px' } },
                  ['recap', 'patterns', 'full', 'followup'].map(v => h('button', {
                    key: v,
                    onClick: () => setDraftView(v),
                    style: { background: 'none', border: 'none', color: draftView === v ? 'var(--gold)' : 'var(--text3)', fontSize: '11px', cursor: 'pointer', fontWeight: draftView === v ? 700 : 400, textDecoration: draftView === v ? 'none' : 'underline' },
                  }, v === 'recap' ? 'Start here' : v === 'patterns' ? 'Patterns' : v === 'full' ? 'Everything' : 'Housekeeping')))
              : null,
            h('button', { onClick: () => setDraftText(t => !t), style: { background: 'none', border: 'none', color: 'var(--text3)', fontSize: '11px', cursor: 'pointer', textDecoration: 'underline' } }, draftText ? 'Formatted' : 'Plain text'))),
        // Message body — the approved abbreviated recap by default (Full report / Housekeeping a
        // click away). Formatted (mdToHtml) reads like the report + copies with styling; Plain text = raw
        // for SMS/Slack. bodyForDraftView() is the ONE place mapping view -> field (module-level,
        // above), so this and copyDraft() can't fall back differently for the same view.
        draftText
          ? h('textarea', {
              readOnly: true, value: bodyForDraftView(draft, draftView),
              style: { width: '100%', minHeight: '240px', background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr)', borderRadius: '6px', padding: '10px', fontSize: '12.5px', fontFamily: 'inherit', lineHeight: 1.5, resize: 'vertical' },
            })
          : h('div', {
              className: 'md-rpt',
              style: { maxHeight: '52vh', overflow: 'auto', border: '1px solid var(--bdr)', borderRadius: '6px', background: 'var(--surf3)', padding: '12px', fontSize: '13px', lineHeight: 1.55 },
              dangerouslySetInnerHTML: { __html: mdToHtml(bodyForDraftView(draft, draftView)) },
            }),
        div({ style: { display: 'flex', gap: '10px', marginTop: '12px', alignItems: 'center' } },
          h('button', {
            onClick: copyDraft,
            style: { background: '#f5bc00', color: '#1a1400', border: 'none', borderRadius: '6px', padding: '8px 14px', fontWeight: 700, cursor: 'pointer', fontSize: '13px' },
          }, copied ? '✓ Copied' : 'Copy message'),
          h('button', {
            onClick: () => { updateStatus(draft.loc, { commsStatus: 'sent', commsSentAt: new Date().toISOString() }); setDraft(null); },
            style: { background: 'none', color: '#4ade80', border: '1px solid #4ade80', borderRadius: '6px', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', fontSize: '13px' },
          }, 'Mark as sent'),
          // dispatch #228 — regenerates the AUTOMATED count-completion notification (email/
          // push, dispatch #209/#211/#216) from CURRENT qsr_onhand/qsr_fob data and resends it.
          // Separate from Copy message/Mark as sent above, which manage this MANUALLY-drafted
          // follow-up nudge, not the automated notification.
          h('button', {
            onClick: () => doResendNotify(draft.loc),
            disabled: resendingLoc === draft.loc,
            title: 'Regenerate the count-completion notification (email/push) from current data and resend it — not a copy of the original notification',
            style: { background: 'none', color: '#38bdf8', border: '1px solid #38bdf8', borderRadius: '6px', padding: '8px 14px', fontWeight: 600, cursor: resendingLoc === draft.loc ? 'wait' : 'pointer', fontSize: '13px', opacity: resendingLoc === draft.loc ? 0.65 : 1 },
          }, resendingLoc === draft.loc ? '🔄 Resending…' : '🔄 Resend'),
          !draft.hasGaps && draft.hasPlan && span({ style: { fontSize: '12px', color: '#38bdf8' } }, 'No count gaps — this is the food-cost action plan.'),
          !draft.hasGaps && !draft.hasPlan && span({ style: { fontSize: '12px', color: '#4ade80' } }, 'No gaps — count looks complete.'),
          resendMsg && span({ style: { fontSize: '12px', color: resendMsg.ok ? '#4ade80' : 'var(--crit)' } }, resendMsg.text))),

    // diagnosis modal — the detailed report + action items (owner downloads/attaches to email)
    diag && h(ModalShell, {
      title: `🔬 Food-Cost Diagnosis — ${diag.name}`, onClose: () => setDiag(null), maxWidth: 720, closeOnBackdrop: true, bodyStyle: { padding: '14px 18px' },
    },
        h(EomLevels, { levels: diagLevels, depth: diagDepth, onDepth: d => { setDiagDepth(d); setDiagSeen(s => s.includes(d) ? s : [...s, d]); setDiagCopied(false); }, loading: !priorVar },
        ownerPreview && h(ScreenSwitch, { value: fcDiag ? fcView : 'full', status: fcStatus, onChange: v => { if (fcDiag) { setFcView(v); setDiagCopied(false); } } }),
        div({ style: { fontSize: '12px', color: 'var(--text3)', marginBottom: '10px' } }, diagShown === diag ? diag.result.summary : `${diagShown.result.screen.ask.length} worth a question, ${diagShown.result.screen.unsure.length} not sure yet, ${diagShown.result.screen.aside.length} set aside with the reason`),
        // Count timing (#45) — the LAST count date's start→end + duration (owner: the final count is
        // the meaningful one; mid-cycle counts telescope out of the EOM result).
        (() => { const t = timingByLoc[diag.loc]; if (!t) return null;
          return div({ style: { fontSize: '11.5px', color: 'var(--text2)', marginBottom: '10px', padding: '5px 9px', background: 'var(--surf3)', borderRadius: '6px', display: 'inline-block' } },
            `⏱ Last count ${t.countDate}: `,
            t.hasTimes
              ? span(null, `${t.beganTm} → ${t.endedTm} · `, span({ style: { fontWeight: 700, color: 'var(--text)' } }, fmtDurationHMS(t.durationMs)))
              : span({ style: { color: 'var(--text3)' } }, 'no time recorded — duration unknown'),
            t.nDays > 1 ? span({ style: { color: 'var(--text3)' } }, ` · counted over ${t.nDays} days`) : null,
            t.bulkSubmit ? span({ style: { color: 'var(--crit)', fontWeight: 700, display: 'block', marginTop: '3px' }, title: 'A single timestamp accounts for the whole count — submitted all at once instead of the lock-in-as-you-go travel path. Variance for items in active use during the count may be skewed.' },
              t.allSame
                ? '⚠ All counts submitted at once — travel-path process not followed (in-use items may be skewed)'
                : `⚠ Whole count submitted at once — ${t.domCount} of ${t.domCount + t.nStragglers} items @ ${t.domTm}${t.nStragglers ? `, ${t.nStragglers} added after` : ''}; travel-path not followed (in-use items may be skewed)`) : null); })(),

        // FOB snapshot strip (owner req) — current period FOB $/% + all 6 components, low-profile,
        // right where the diagnosis works. FOB% vs the store's target: red = over (worse food cost).
        h(FobStrip, { fob: diag.fob, loc: diag.loc, monthlyOverride: monthlyOverrideFor(diag.loc, period) }),

        diag.files && h(DiagSourceNote, diagnosisSources({ period, files: diag.files, variance: varByLoc[unpad(diag.loc)] || varByLoc[diag.loc],
          wasteEntries: wasteEntries.filter(e => unpad(e.loc) === unpad(diag.loc)), fobAsOf: diag.fob?.asOf })),

        // FOB ANALYSIS report FIRST (owner reversed the order — this is where they work from).
        // Rendered markdown (tables, tiers, chips). Copy/Print use the raw text.
        div({ style: { fontSize: '12px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '6px' } }, 'FOB Analysis'),
        // .md-rpt styles are hoisted to the panel's top level (near the RoutePanelShell return)
        // so they apply to every modal that uses this className, not just this one.
        h('div', { className: 'md-rpt', dangerouslySetInnerHTML: { __html: mdToHtml(diagShown.report) } }),

        // Action items now BELOW the analysis (owner reversed the order), each carrying its own
        // provenance: month-over-month history + a pattern chip, click to expand (owner req).
        // (left off the owner's screened version: its questions already carry each item's past months)
        diagShown === diag && h(ActionItemsProvenance, { findings: diag.result.findings, history: diag.history, caseSzByWrin: diag.caseSzByWrin }),

        // #38 — interactive verify-&-clear for obsolete/discontinued/inactive items (class-aware,
        // logs the decision to Supabase; no QSRSoft write-back in v1).
        (() => {
          const stale = (diag.incomplete?.uncounted || []).filter(u => u.state === 'stale').sort((a, b) => (b.valueAtRisk || 0) - (a.valueAtRisk || 0));
          if (!stale.length) return null;
          const perish = cls => { const c = String(cls || '').toLowerCase(); return c === 'food' || c === 'condiment'; };
          const $ = v => `$${Math.round(v || 0).toLocaleString()}`;
          const decided = stale.filter(u => (dispByWrin[String(u.wrin)] || 'pending') !== 'pending').length;
          return div({ style: { marginTop: '14px' } },
            div({ style: { fontSize: '12px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '2px' } },
              `🧹 Verify & clear — obsolete / discontinued / inactive (${decided}/${stale.length} decided)`),
            div({ style: { fontSize: '10.5px', color: 'var(--text3)', marginBottom: '6px' } },
              'Verify with a physical count first, then log the decision. Food/Condiment: waste to zero if it won\'t be used before expiration. Non-product (promo/paper): keep if usable — don\'t discard. Deactivate the WRIN only at a verified zero on-hand.'),
            div({ style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              stale.slice(0, 20).map(u => {
                const cur = dispByWrin[String(u.wrin)] || 'pending';
                const busy = dispBusy === String(u.wrin);
                const mk = (val, label, color) => h('button', {
                  key: val, disabled: busy, onClick: () => setDisposition(diag.loc, u, val),
                  style: { background: cur === val ? color : 'var(--surf)', color: cur === val ? '#0f1117' : 'var(--text2)', border: `1px solid ${color}`, borderRadius: '5px', padding: '2px 8px', fontSize: '10.5px', fontWeight: 700, cursor: busy ? 'default' : 'pointer', whiteSpace: 'nowrap' },
                }, label);
                return div({ key: u.wrin, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px', background: 'var(--surf3)', borderRadius: '6px', borderLeft: `3px solid ${cur !== 'pending' ? '#4ade80' : '#f5bc00'}`, flexWrap: 'wrap' } },
                  div({ style: { flex: 1, minWidth: '150px' } },
                    div({ style: { fontSize: '12px', color: 'var(--text)' } }, `${u.descr || u.wrin} `,
                      span({ style: { color: 'var(--text3)', fontSize: '10.5px' } }, `· ${u.cls || 'item'} · on-hand ${$(u.onHandAmt)}`))),
                  div({ style: { display: 'flex', gap: '4px' } },
                    mk('counted', '✓ Counted', '#38bdf8'),
                    perish(u.cls) ? mk('wrote_off', '✗ Wrote off', 'var(--crit)') : mk('kept_usable', '◦ Kept (usable)', '#4ade80')));
              }),
              stale.length > 20 ? div({ style: { fontSize: '10.5px', color: 'var(--text3)', padding: '4px' } }, `+${stale.length - 20} more.`) : null));
        })(),

        // pending checks (awaiting a data pull for this period)
        diag.result.pending.length > 0 && (!userRole || altitudeForRole(userRole) === 'district') && div({ style: { marginTop: '10px', fontSize: '11px', color: 'var(--text3)' } },
          'Awaiting data: ' + diag.result.pending.map(p => p.label).join(' · '))),

        div({ style: { fontSize: '12px', color: 'var(--text3)', marginTop: '14px' } }, `Copy and Print include: ${openedPages(diagSeen, diagDepth).map(l => l.label).join(', ')}`),
        div({ style: { display: 'flex', gap: '10px', marginTop: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          h('button', {
            onClick: copyDiag, disabled: !priorVar && diagDepth !== 'everything',
            style: { background: '#f5bc00', color: '#1a1400', border: 'none', borderRadius: '6px', padding: '8px 14px', fontWeight: 700, cursor: 'pointer', fontSize: '13px' },
          }, diagCopied ? '✓ Copied' : 'Copy'),
          h('button', {
            onClick: () => printDiagnosis(diag.name, period, pagesText(diagLevels, diagSeen, diagDepth, diagShown.report)), disabled: !priorVar && diagDepth !== 'everything',
            style: { background: 'none', color: 'var(--text2)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', fontSize: '13px' },
          }, '🖨 Print / PDF'),
          diagDepth === 'everything' && h('button', {
            title: 'Open SAGE with this report loaded — ask follow-ups (recount list, GM message, root cause)',
            onClick: () => {
              try { window.__MF_SAGE_SEED__ = { context: diag.report, prompt: `From this ${diag.name} FOB variance report, give me a prioritized recount list and a short GM message. Respect the Count-integrity section: NEVER-counted items are the only true "go count it" recovery; EARLY-counted items are already counted (recount only if the count looks wrong — the dollars are locked this period); STALE / obsolete / discontinued / inactive items need a verify-and-count before close, not a recount — and the disposal is CLASS-SPECIFIC: for FOOD/CONDIMENT, verify & enter a count and if it will not be used before its expiration, waste it to zero to account for the balance, then deactivate the WRIN at a verified zero on-hand; for NON-PRODUCT (promotional/Happy Meal items like HM26, paper, supplies), count and KEEP it in inventory if it is still usable (donation / local giveaway) and deactivate the WRIN only once it is genuinely used up and verified at zero — never tell a manager to discard usable non-product. Don't tell the GM to "count $X of blanks" unless that $ is in the NEVER bucket. Apply the Decision guide 2x2: a mid-month COUNT ERROR washes out of the monthly figure (QSRSoft anchors period-to-period) — don't chase a locked, verified one-off. But a locked REAL loss that RECURS still needs its cause fixed (portion/yield/theft/process) because it returns next month; and an early count never re-counted at EOM is still fixable — recount it to protect next month's opening. Separate "drop it" (locked one-off) from "fix the cause" (recurring) from "recount now" (still-fixable count). Flag any UOM-sanity items as verify-first, not confirmed losses. Weight the direction by CLASS: Food + Condiment are ~22-29% of revenue and are where variance/waste attention actually moves the P&L — lead the recount list and the GM message with them. Paper / Non-Product are ~3-4% of revenue and raw paper is very seldom wasted on its own (it's normally captured inside a completed-product waste), so do NOT send the GM to chase paper/non-product waste as an opportunity unless a number is clearly and materially out of line — keep it to a brief mention, not an action item.` }; } catch {}
              try { window.dispatchEvent(new CustomEvent('mf:open-sage')); } catch {}
              // Close BOTH the diagnose panel AND the EOM Dashboard modal — otherwise SAGE
              // (rendered at the App level) opens BEHIND these overlays and looks like nothing
              // happened (owner report, Notes 36). Closing them lands the manager in seeded SAGE.
              setDiag(null);
              onClose && onClose();
            },
            style: { background: 'none', color: 'var(--text2)', border: '1px solid var(--accent,#f5bc00)', borderRadius: '6px', padding: '8px 14px', fontWeight: 700, cursor: 'pointer', fontSize: '13px' },
          }, '🧠 Ask SAGE'),
          diagDepth === 'everything' && (rawByLoc[diag.loc] || []).length > 0 && h('button', {
            title: 'See the count-cycle path of each item — where the variance was realized',
            onClick: () => openJourneys(diag.loc, diag.name),
            style: { background: 'none', color: '#c084fc', border: '1px solid #c084fc', borderRadius: '6px', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', fontSize: '13px' },
          }, '📊 Item journeys'),
          h('button', {
            onClick: () => { updateStatus(diag.loc, { diagnosisStatus: 'diagnosed' }); setDiag(null); },
            style: { background: 'none', color: '#38bdf8', border: '1px solid #38bdf8', borderRadius: '6px', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', fontSize: '13px' },
          }, 'Mark diagnosed'))),

    // item-journey modal — the visual count-cycle guide (worst items first)
    journeys && (() => {
      const sel = journeys.list.find(j => j.wrin === journeys.selectedWrin) || journeys.list[0];
      return h(ModalShell, {
        title: `📊 Item journeys — ${journeys.name}`, onClose: () => setJourneys(null), maxWidth: 760, closeOnBackdrop: true,
      },
          div({ style: { fontSize: '12px', color: 'var(--text3)', marginBottom: '10px' } },
            `${journeys.list.length} item${journeys.list.length !== 1 ? 's' : ''} pulled for ${period}, worst net-variance first. Pick an item to trace its count cycle.`),

          journeys.list.length === 0
            ? div({ style: { fontSize: '13px', color: 'var(--text3)', padding: '20px', textAlign: 'center' } }, 'No raw-item detail pulled for this store this period.')
            : div(null,
              // item picker — worst-first chips
              div({ style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' } },
                journeys.list.slice(0, 24).map(j => {
                  const active = j.wrin === (sel && sel.wrin);
                  const tone = VERDICT_TONE[j.verdict.tone];
                  return h('button', {
                    key: j.wrin,
                    onClick: () => setJourneys(s => ({ ...s, selectedWrin: j.wrin })),
                    title: j.verdict.text,
                    style: {
                      background: active ? 'var(--surf3)' : 'transparent', color: 'var(--text)',
                      border: `1px solid ${active ? tone : 'var(--bdr2)'}`, borderRadius: '6px',
                      padding: '4px 8px', fontSize: '11.5px', cursor: 'pointer', fontWeight: active ? 700 : 500,
                      display: 'flex', alignItems: 'center', gap: '5px',
                    },
                  },
                    span({ style: { width: '7px', height: '7px', borderRadius: '50%', background: tone } }),
                    (j.descr || j.wrin), Math.abs(j.netCountDollars) >= 1 && span({ style: { color: 'var(--text3)' } }, jMoney(j.netCountDollars)));
                })),
              // selected item's journey
              h(ItemJourneyView, { key: sel && sel.wrin, journey: sel, onAskSage: (item) => askSageItemJourney(item, journeys.name) })))
    })(),

    // FOB multi-location variance matrix modal
    relOpen && h(ModalShell, {
      title: `📊 Count Reliability — ${scope === 'all' ? 'all stores' : scope}${oneStore ? ` · ${nm(oneStore)}` : ''}`,
      onClose: () => setRelOpen(false), maxWidth: 720, closeOnBackdrop: true,
      headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--text3)' }, title: 'Prior monthly count periods scored (one EOM count = one month).' },
        'Look back (months)',
        div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
          [1, 2, 3, 6, 12].map(n => h('button', { key: n, onClick: () => { setRelLookback(n); runReliabilityScan(n); }, disabled: relBusy,
            style: { background: relLookback === n ? '#f5bc00' : 'var(--surf3)', color: relLookback === n ? '#0f1117' : 'var(--text2)', border: 'none', padding: '3px 9px', fontSize: '11px', fontWeight: 700, cursor: relBusy ? 'default' : 'pointer' } }, n)))),
    },
        div({ style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '10px' } },
          'How CONSISTENTLY each store counts — a store whose same items swing wildly month-to-month (big over-count→correction reversals) is counting unreliably, which skews its numbers AND risks a bad opening for next month. Real losses do NOT count against the grade. Accuracy + consistency is king. Least reliable first. Click a store to see the items behind its grade.'),
        rel && rel.stores.length ? div({ style: { display: 'flex', gap: '7px', marginBottom: '10px' } },
          h('button', { onClick: () => downloadText(`count-reliability_${scope}_${period}.csv`, relCsv()), style: MODAL_TOOLBTN, title: 'Download the full store×item detail as CSV' }, '⤓ Save CSV'),
          h('button', { onClick: () => openPrintWindow('Count Reliability', relPrintHtml()), style: MODAL_TOOLBTN, title: 'Open a printable report (Save as PDF or print)' }, '⎙ Print')) : null,
        relBusy ? div({ style: { padding: '30px', textAlign: 'center', color: 'var(--text3)' } }, 'Scoring count consistency across the scope…')
          : rel?.error ? div({ style: { padding: '20px', textAlign: 'center', color: 'var(--crit)', fontSize: '13px' } }, `Scan failed: ${rel.error}`)
          : rel && !rel.stores.length ? div({ style: { padding: '20px', textAlign: 'center', color: '#f5bc00', fontSize: '13px' } },
              !rel.nRows ? 'No variance history for this scope/window — run the Variance pull or widen the look-back.'
                : rel.periods && rel.periods.length < 2 ? `Only 1 period in this window (${rel.nRows.toLocaleString()} rows) — consistency needs at least 2 periods to compare. Choose a 2+ look-back.`
                : `Read ${rel.nRows.toLocaleString()} rows, but no store has enough multi-period items to score yet — widen the look-back.`)
          : rel ? div({ style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              rel.stores.map(s => {
                const gc = s.grade === 'A' ? '#4ade80' : s.grade === 'B' ? '#a3e635' : s.grade === 'C' ? '#f5bc00' : s.grade === 'D' ? '#fb923c' : 'var(--crit)';
                const isOpen = relOpenRows[s.loc];
                const canOpen = (s.worst || []).length > 0;
                return div({ key: s.loc, style: { background: 'var(--surf3)', borderRadius: '6px', borderLeft: `3px solid ${gc}`, overflow: 'hidden' } },
                  div({ onClick: () => canOpen && setRelOpenRows(o => ({ ...o, [s.loc]: !o[s.loc] })),
                    style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 10px', cursor: canOpen ? 'pointer' : 'default' } },
                    span({ style: { color: 'var(--text3)', fontSize: '11px', width: '10px', flexShrink: 0 } }, canOpen ? (isOpen ? '▾' : '▸') : ''),
                    div({ style: { minWidth: '34px', textAlign: 'center' } },
                      div({ style: { fontSize: '18px', fontWeight: 800, color: gc, lineHeight: 1 } }, s.grade),
                      div({ style: { fontSize: '10px', color: 'var(--text3)' } }, `${s.score}%`)),
                    div({ style: { flex: 1, minWidth: 0 } },
                      div({ style: { fontSize: '12.5px', color: 'var(--text)', fontWeight: 600 } }, nm(s.loc)),
                      div({ style: { fontSize: '11px', color: 'var(--text3)' } },
                        `${s.nInconsistent} inconsistent-count item${s.nInconsistent === 1 ? '' : 's'}${s.nFluct ? ` · ${s.nFluct} fluctuating` : ''} of ${s.nItems} scored${canOpen ? '' : ' — consistent ✓'}`))),
                  isOpen && div({ style: { padding: '2px 12px 10px 30px', borderTop: '1px solid var(--bdr)' } },
                    div({ style: { fontSize: '10.5px', color: 'var(--text3)', margin: '8px 0 6px', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Items behind the grade — biggest count swing first'),
                    div({ style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                      (s.worst || []).map(w => div({ key: w.wrin, style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', fontSize: '11.5px' } },
                        span({ style: { color: 'var(--text)', fontWeight: 600 } }, w.descr || w.wrin),
                        span({ style: { color: 'var(--text3)', fontSize: '10px' } }, `${w.cls || ''} · WRIN ${w.wrin}`),
                        span({ style: { color: 'var(--crit)', fontWeight: 700 } }, `swing $${Math.round(w.swing || 0).toLocaleString()}`),
                        span({ style: { color: 'var(--text3)' } }, `+$${Math.round(w.swingHi || 0).toLocaleString()} (${w.swingHiP || ''}) → -$${Math.abs(Math.round(w.swingLo || 0)).toLocaleString()} (${w.swingLoP || ''})`))))));
              }))
          : null),

    rbOpen && h(ModalShell, {
      title: `🪃 Rubber-band — ${scope === 'all' ? 'all stores' : scope}${oneStore ? ` · ${nm(oneStore)}` : ''}`,
      onClose: () => setRbOpen(false), maxWidth: 760, closeOnBackdrop: true,
      headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--text3)' }, title: 'Prior monthly count periods scanned. Rubber-band needs at least 3 to see a run then a snap.' },
        'Look back (months)',
        div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
          [3, 6, 12].map(n => h('button', { key: n, onClick: () => { setRbLookback(n); runRubberBandScan(n); }, disabled: rbBusy,
            style: { background: rbLookback === n ? '#f5bc00' : 'var(--surf3)', color: rbLookback === n ? '#0f1117' : 'var(--text2)', border: 'none', padding: '3px 9px', fontSize: '11px', fontWeight: 700, cursor: rbBusy ? 'default' : 'pointer' } }, n)))),
    },
        div({ style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '10px' } },
          'The padding→collapse pattern: an item that ran OVER (a gain — inventory padded, a "loan against next month") for 2+ months and then SNAPPED to a big short. That snap is the accumulated padding catching up. Biggest snap exposure first. Click a store for the items. Verify each — a real explanation clears it.'),
        rb && rb.stores.length ? div({ style: { display: 'flex', gap: '7px', marginBottom: '10px' } },
          h('button', { onClick: () => downloadText(`rubber-band_${scope}_${period}.csv`, rbCsv()), style: MODAL_TOOLBTN, title: 'Download the full store×item detail as CSV' }, '⤓ Save CSV'),
          h('button', { onClick: () => openPrintWindow('Rubber-band', rbPrintHtml()), style: MODAL_TOOLBTN, title: 'Open a printable report' }, '⎙ Print')) : null,
        rbBusy ? div({ style: { padding: '30px', textAlign: 'center', color: 'var(--text3)' } }, 'Scanning for padding→collapse across the scope…')
          : rb?.error ? div({ style: { padding: '20px', textAlign: 'center', color: 'var(--crit)', fontSize: '13px' } }, `Scan failed: ${rb.error}`)
          : rb && !rb.stores.length ? div({ style: { padding: '20px', textAlign: 'center', color: rb.nRows ? '#4ade80' : '#f5bc00', fontSize: '13px' } },
              !rb.nRows ? 'No variance history for this scope/window — run the Variance pull or widen the look-back.'
                : rb.periods && rb.periods.length < 3 ? `Only ${rb.periods.length} period(s) in this window — rubber-band needs at least 3 to see a run then a snap. Choose a 3+ look-back.`
                : `✓ No rubber-band patterns — no store shows an over-run that snapped to a short across ${rb.periods.length} periods.`)
          : rb ? div({ style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              rb.stores.map(s => {
                const isOpen = rbOpenRows[s.loc];
                return div({ key: s.loc, style: { background: 'var(--surf3)', borderRadius: '6px', borderLeft: '3px solid #fb923c', overflow: 'hidden' } },
                  div({ onClick: () => setRbOpenRows(o => ({ ...o, [s.loc]: !o[s.loc] })),
                    style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 10px', cursor: 'pointer' } },
                    span({ style: { color: 'var(--text3)', fontSize: '11px', width: '10px', flexShrink: 0 } }, isOpen ? '▾' : '▸'),
                    div({ style: { flex: 1, minWidth: 0 } },
                      div({ style: { fontSize: '12.5px', color: 'var(--text)', fontWeight: 600 } }, nm(s.loc)),
                      div({ style: { fontSize: '11px', color: 'var(--text3)' } }, `${s.nItems} rubber-band item${s.nItems === 1 ? '' : 's'} — e.g. ${s.worst.slice(0, 3).map(w => w.descr || w.wrin).join(', ')}`)),
                    div({ style: { textAlign: 'right', flexShrink: 0 } },
                      div({ style: { fontSize: '13px', fontWeight: 800, color: '#fb923c' } }, `$${Math.round(s.totalSnap || 0).toLocaleString()}`),
                      div({ style: { fontSize: '10px', color: 'var(--text3)' } }, 'snap exposure'))),
                  isOpen && div({ style: { padding: '2px 12px 10px 30px', borderTop: '1px solid var(--bdr)' } },
                    div({ style: { fontSize: '10.5px', color: 'var(--text3)', margin: '8px 0 6px', textTransform: 'uppercase', letterSpacing: '.05em' } }, 'Items — padding built up, then snapped'),
                    div({ style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                      (s.worst || []).map(w => div({ key: w.wrin, style: { display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', fontSize: '11.5px' } },
                        span({ style: { color: 'var(--text)', fontWeight: 600 } }, w.descr || w.wrin),
                        span({ style: { color: 'var(--text3)', fontSize: '10px' } }, `${w.cls || ''} · WRIN ${w.wrin}`),
                        span({ style: { color: '#fb923c', fontWeight: 700 } }, `snap $${Math.round(w.snap || 0).toLocaleString()}`),
                        span({ style: { color: 'var(--text3)' } }, `+$${Math.round(w.overSum || 0).toLocaleString()} over ${w.overN} mo (from ${w.from || ''}) → snapped ${w.to || ''}`))))));
              }))
          : null),

    sumOpen && (() => {
      const d = districtSummary, r = d.rollup;
      const $ = v => `$${Math.round(v || 0).toLocaleString()}`;
      const pctS = p => p != null ? `${(p * 100).toFixed(2)}%` : '—';
      const box = { padding: '4px 9px', background: 'var(--surf3)', border: '1px solid var(--bdr)', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '1px' };
      const lab = { fontSize: '8px', color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap' };
      const big = c => ({ fontSize: '13px', fontWeight: 800, color: c || 'var(--text)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' });
      const fobOver = r.fobPct != null && r.fobTgt != null && r.fobPct > r.fobTgt;
      const th = t => h('th', { style: { textAlign: 'right', color: 'var(--text3)', fontWeight: 600, padding: '4px 7px', borderBottom: '1px solid var(--bdr2)', fontSize: '9.5px', textTransform: 'uppercase', whiteSpace: 'nowrap' } }, t);
      const stores = d.stores.slice().sort((a, b) => (b.over$ || -1e9) - (a.over$ || -1e9));
      return h(ModalShell, {
        title: `📊 District EOM Summary — ${scopeLabel()}`, onClose: () => setSumOpen(false), maxWidth: 960, closeOnBackdrop: true,
      },
          div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '10px' } }, `${period} · ${r.nStores} store${r.nStores === 1 ? '' : 's'} · dollar-weighted roll-up`),
          div({ style: { display: 'flex', gap: '7px', marginBottom: '12px' } },
            h('button', { onClick: () => downloadText(`eom-summary_${scope}_${period}.csv`, sumCsv()), style: MODAL_TOOLBTN }, '⤓ Save CSV'),
            h('button', { onClick: () => openPrintWindow('District EOM Summary', sumPrintHtml()), style: MODAL_TOOLBTN }, '⎙ Print')),
          // FOB roll-up strip
          div({ style: { display: 'flex', gap: '5px', flexWrap: 'wrap', marginBottom: '10px' } },
            div({ style: box }, span({ style: lab }, 'District FOB'), span({ style: big(fobOver ? 'var(--crit)' : '#f5bc00') }, `${pctS(r.fobPct)} · ${$(r.fob$)}`),
              r.fobTgt != null ? span({ style: { fontSize: '8.5px', fontWeight: 600, color: fobOver ? 'var(--crit)' : '#4ade80' } }, `${r.fobPct != null ? `${r.fobPct >= r.fobTgt ? '+' : ''}${((r.fobPct - r.fobTgt) * 100).toFixed(2)} vs ` : ''}tgt ${pctS(r.fobTgt)}`) : null),
            ...COMP_META.map(m => { const dpp = r.compDeltaPp && r.compDeltaPp[m.k]; const tgt = r.compTgt && r.compTgt[m.k]; const over = dpp != null && dpp > 0.001;
              return div({ key: m.k, style: box }, span({ style: lab }, m.label), span({ style: big() }, $(r.comps[m.k])),
                span({ style: { fontSize: '8.5px', fontWeight: 600, color: dpp == null ? 'var(--text3)' : over ? 'var(--crit)' : '#4ade80', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } },
                  `${pctS(r.compPct[m.k])}${dpp != null ? ` · ${dpp >= 0 ? '+' : ''}${dpp.toFixed(2)}` : ''}${tgt != null ? ` (tgt ${pctS(tgt)})` : ''}`)); }),
            div({ style: box }, span({ style: lab }, 'Prod Sales'), span({ style: big() }, $(r.sales)),
              span({ style: { fontSize: '8.5px', fontWeight: 600, color: 'var(--text3)' } }, `${r.nStores} ${scopeLabel()} store${r.nStores === 1 ? '' : 's'} · MTD`))),
          // Completion + opportunity + analysis
          div({ style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '12px' } },
            span(null, span({ style: { color: '#4ade80', fontWeight: 700 } }, `${d.completion.ready} ready`), ` · ${d.completion.counting} counting · ${d.completion.notStarted} not started · avg ${d.completion.avgCountPct != null ? (d.completion.avgCountPct * 100).toFixed(2) + '%' : '—'}`),
            d.completion.storesWithUncountedFC ? span({ style: { color: '#fb923c', fontWeight: 700 } }, `⚠ ${d.completion.storesWithUncountedFC} Location${d.completion.storesWithUncountedFC === 1 ? '' : 's'} with uncounted Food/Condiment${d.completion.totalUncountedFC ? ` (${d.completion.totalUncountedFC} Item${d.completion.totalUncountedFC === 1 ? '' : 's'} Total)` : ''}`) : null),
          // District per-class completion (owner req) — Non-Product muted (not due today).
          div({ style: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '11.5px', color: 'var(--text3)' } },
            span({ style: { textTransform: 'uppercase', letterSpacing: '.04em', fontSize: '10px' } }, 'By class:'),
            ...CLASS_META.map(m => { const p = d.completion.byClass[m.k]; const late = m.k === 'nonproduct';
              return span({ key: m.k, style: { color: p == null ? 'var(--text3)' : late ? 'var(--text3)' : p >= 0.999 ? '#4ade80' : p >= 0.5 ? '#f5bc00' : '#fb923c', fontWeight: 600, opacity: late ? 0.7 : 1 } },
                `${m.label} ${p != null ? (p * 100).toFixed(2) + '%' : '—'}${late ? ' (due last day of month)' : ''}`); })),
          div({ style: { display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '12px' } },
            span(null, span({ style: { color: '#f5bc00', fontWeight: 700 } }, `💰 ${$(d.totalOver$)} over target`), ` across ${d.opportunity.length} store${d.opportunity.length === 1 ? '' : 's'}`),
            d.analysis.anyOverTarget
              ? span({ style: { color: 'var(--text2)' } }, `Biggest opportunity vs target: ${d.analysis.biggestComp.label} (${d.analysis.biggestComp.deltaPp != null ? `+${d.analysis.biggestComp.deltaPp.toFixed(2)}pp · ` : ''}${$(d.analysis.biggestComp.over$)} over)`)
              : span({ style: { color: '#4ade80' } }, 'All components at/under target ✓')),
          // Per-store table. width:'100%' alone caps the table at the wrapper's width, so a
          // browser's table auto-layout compresses/cuts off columns instead of overflowing —
          // width:max-content + minWidth:100% lets it grow to its natural content width (never
          // squeezed) while still filling the container when there's room (#192, 2026-08-11).
          div({ style: { overflowX: 'auto' } },
            h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11.5px' } }, [
              h('thead', { key: 'h' }, h('tr', null,
                h('th', { style: { textAlign: 'left', color: 'var(--text3)', fontWeight: 600, padding: '4px 7px', borderBottom: '1px solid var(--bdr2)', fontSize: '9.5px', textTransform: 'uppercase' } }, 'Store'),
                th('FOB % (±tgt)'), th('FOB $'), ...COMP_META.map(m => th(m.label)), th('Count'), ...CLASS_META.map(m => th(m.short)), th('Ready'), th('$ over'))),
              h('tbody', { key: 'b' }, stores.map((s, i) => {
                const sc = s.deltaPp > 0.001 ? 'var(--crit)' : s.deltaPp < -0.001 ? '#4ade80' : 'var(--text)';
                return h('tr', { key: i, style: { borderBottom: '1px solid var(--bdr)' } }, [
                  h('td', { style: { padding: '4px 7px', color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap' } }, nm(s.loc), span({ style: { color: 'var(--text3)', fontWeight: 400, fontSize: '9px', marginLeft: '4px' } }, `#${unpad(s.loc)}`)),
                  h('td', { style: { padding: '4px 7px', textAlign: 'right', color: sc, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, `${pctS(s.fobPct)}${s.deltaPp != null ? ` (${s.deltaPp >= 0 ? '+' : ''}${s.deltaPp.toFixed(2)})` : ''}`),
                  h('td', { style: { padding: '4px 7px', textAlign: 'right', color: 'var(--text2)', fontVariantNumeric: 'tabular-nums' } }, $(s.fobD)),
                  ...COMP_META.map(m => h('td', { key: m.k, style: { padding: '4px 7px', textAlign: 'right', color: 'var(--text3)', fontVariantNumeric: 'tabular-nums' } }, $(s.comps[m.k]))),
                  h('td', { style: { padding: '4px 7px', textAlign: 'right', color: s.uncountedFC ? '#fb923c' : 'var(--text2)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, s.countPct != null ? `${(s.countPct * 100).toFixed(2)}%` : '—', s.uncountedFC ? ` ·${s.uncountedFC}` : ''),
                  ...CLASS_META.map(m => { const p = s.classPct[m.k]; const late = m.k === 'nonproduct';
                    return h('td', { key: m.k, style: { padding: '4px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: p == null ? 'var(--text3)' : late ? 'var(--text3)' : p >= 0.999 ? '#4ade80' : p >= 0.5 ? '#f5bc00' : '#fb923c', opacity: late ? 0.7 : 1 } }, p != null ? `${(p * 100).toFixed(2)}%` : '—'); }),
                  h('td', { style: { padding: '4px 7px', textAlign: 'center', color: s.believesDone ? '#4ade80' : 'var(--text3)' } }, s.believesDone ? '✓' : ''),
                  h('td', { style: { padding: '4px 7px', textAlign: 'right', color: s.over$ > 0 ? '#f5bc00' : 'var(--text3)', fontVariantNumeric: 'tabular-nums' } }, s.over$ != null && s.over$ > 0 ? $(s.over$) : ''),
                ]);
              })),
            ])));
    })(),

    // ── Change Monitor modal — day-2 diff of live state vs the locked baseline ──────
    monOpen && (() => {
      const V = { helping: '#4ade80', hurting: 'var(--crit)', flat: 'var(--text3)', unknown: 'var(--text3)', tie: 'var(--text3)', counted: '#38bdf8' };
      const VLABEL = { helping: 'helping', hurting: 'hurting', flat: 'flat', unknown: '—', counted: 'var posted' };
      const box = { background: 'var(--surf2)', border: '1px solid var(--bdr2)', borderRadius: '7px', padding: '7px 10px', display: 'flex', flexDirection: 'column', gap: '1px', minWidth: '96px' };
      const lab = { fontSize: '9px', textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--text3)', fontWeight: 700 };
      const th = (t, extra) => h('th', { key: t, style: { textAlign: extra?.left ? 'left' : 'right', color: 'var(--text3)', fontWeight: 600, padding: '4px 7px', borderBottom: '1px solid var(--bdr2)', fontSize: '9.5px', textTransform: 'uppercase', whiteSpace: 'nowrap' } }, t);
      const dpp = v => v == null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(2)}pp`;
      const d = mon?.diff;
      const stores = d ? d.stores : [];
      const takenLbl = mon?.takenAt ? new Date(mon.takenAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
      return h(ModalShell, {
        title: `📸 EOM Change Monitor — ${scopeLabel()}`, subtitle: freshBadge(ds, 'variance', 'Variance Stat pull'),
        onClose: () => setMonOpen(false), maxWidth: 1000, closeOnBackdrop: true,
      },
          div({ style: { fontSize: '11px', color: 'var(--text3)', marginBottom: '10px' } },
            monView === 'progression'
              ? 'Per-item variance progression — read straight from the raw count ledger (no lock needed), for the selected period.'
              : (mon?.ledger
                  ? `The EOM count + qualifying recounts — baseline is each store's variance at count-completion, read from the ledger (no lock, no $0 ghosts). Changes below are recounts made since. ${mon.nAsCounted || 0} store${mon.nAsCounted === 1 ? '' : 's'} carry an as-counted FOB.`
                  : (takenLbl ? `Live now vs baseline locked ${takenLbl} · ${mon.nBaseline} store${mon.nBaseline === 1 ? '' : 's'} baselined` : 'No baseline found for this period yet.'))),
          div({ style: { display: 'flex', gap: '7px', marginBottom: '12px', alignItems: 'center' } },
            div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
              [['progression', '📈 Progression'], ['diff', '📸 Baseline diff']].map(([k, l]) =>
                h('button', { key: k, onClick: () => { setMonView(k); if (k === 'diff' && !mon && !monBusy) openMonitor(); },
                  style: { background: monView === k ? 'var(--accent,#f5bc00)' : 'var(--surf3)', color: monView === k ? '#0f1117' : 'var(--text2)', border: 'none', padding: '5px 11px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' } }, l))),
            monView === 'diff' ? h('button', { onClick: openMonitor, style: MODAL_TOOLBTN, disabled: monBusy }, monBusy ? '… Refreshing' : '↻ Refresh') : null,
            monView === 'diff' && mon?.ledger && mon?.diff ? h('button', { onClick: copyMonReport, style: MODAL_TOOLBTN, title: 'Copy a shareable markdown report of this Change Monitor view' }, monCopied ? '✓ Copied' : '📋 Copy report') : null),

          monView === 'progression' ? h(VarianceProgressionView, { rows, progByLoc, nm, period })
          : monBusy ? div({ style: { color: 'var(--text3)', padding: '30px', textAlign: 'center' } }, 'Diffing live data against the baseline…')
          : mon?.error ? div({ style: { color: '#fb923c', padding: '16px', fontSize: '12.5px', lineHeight: 1.5 } }, mon.error)
          : !mon?.nBaseline ? div({ style: { color: 'var(--text3)', padding: '16px', fontSize: '12.5px', lineHeight: 1.5 } },
              'No count-ledger data for these stores in this period yet — the baseline is derived from the raw item counts as they post. Check back once the stores have counted.')
          : [
            // District roll-up strip
            div({ key: 'roll', style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' } },
              div({ style: box }, span({ style: lab, title: 'Stores that recounted flagged items and moved the variance toward zero (better FOB)' }, 'Improving'), span({ style: { fontSize: '17px', fontWeight: 800, color: '#4ade80' } }, String(d.improved))),
              div({ style: box }, span({ style: lab, title: 'Stores whose recounts moved the variance away from zero (worse FOB)' }, 'Made worse'), span({ style: { fontSize: '17px', fontWeight: 800, color: 'var(--crit)' } }, String(d.worsened))),
              div({ style: box }, span({ style: lab, title: 'Stores with no qualifying recount on their flagged items since count-completion' }, 'No action'), span({ style: { fontSize: '17px', fontWeight: 800, color: 'var(--text)' } }, String(d.noAction ?? (d.nStores - d.improved - d.worsened)))),
              div({ style: box }, span({ style: lab }, '$ moved toward 0'), span({ style: { fontSize: '15px', fontWeight: 800, color: '#4ade80' } }, money(d.totalHelped))),
              div({ style: box }, span({ style: lab }, '$ moved away'), span({ style: { fontSize: '15px', fontWeight: 800, color: 'var(--crit)' } }, money(d.totalHurt)))),
            d.active === 0 ? div({ key: 'noact', style: { color: 'var(--text3)', fontSize: '12px', padding: '4px 2px 12px' } }, 'No recounts since count-completion — nothing has moved. This is the honest read for a period the stores have finished; the signal fills in when they recount flagged items.') : null,
            div({ key: 'floor', style: { color: 'var(--text3)', fontSize: '10.5px', marginBottom: '10px', lineHeight: 1.5 } },
              'Baseline = each store\'s variance ', span({ style: { fontWeight: 700, color: 'var(--text2)' } }, 'at count-completion'), ' (from the ledger). Helped / hurt count only ', span({ style: { fontWeight: 700, color: 'var(--text2)' } }, 'material recounts (≥ $25 toward/away zero)'), '. ', span({ style: { color: '#f5bc00', fontWeight: 700 } }, '↻'), ' = a recount actually occurred since count-completion. The ', span({ style: { fontWeight: 700 } }, 'Verdict'), ' is the store\'s engagement: did it act on its flagged items and improve FOB.'),

            // Per-store table
            div({ key: 'tbl', style: { overflowX: 'auto' } },
              h('table', { style: { width: 'max-content', minWidth: '100%', borderCollapse: 'collapse', fontSize: '11.5px' } }, [
                h('thead', { key: 'h' }, h('tr', null,
                  th('Store', { left: true }), th('FOB base→now'), th('Δ'), th('Verdict'),
                  th('Count'), th('Helped'), th('Hurt'), th('Recounted'), th('2nd review'))),
                h('tbody', { key: 'b' }, stores.flatMap((s) => {
                  const loc = s.loc; const open = !!monOpenRows[loc];
                  const sr = secReview[unpad(loc)] || secReview[String(loc)] || {};
                  const rowEls = [
                    h('tr', { key: loc, onClick: () => setMonOpenRows(m => ({ ...m, [loc]: !m[loc] })),
                      style: { cursor: 'pointer', borderBottom: '1px solid var(--bdr)', background: open ? 'var(--surf2)' : 'transparent' } },
                      h('td', { style: { padding: '5px 7px', color: 'var(--text)', fontWeight: 600, whiteSpace: 'nowrap' } },
                        span({ style: { color: 'var(--text3)', marginRight: '5px' } }, open ? '▾' : '▸'), nm(loc), span({ style: { color: 'var(--text3)', fontWeight: 400 } }, ` #${unpad(loc)}`),
                        (mon.baselineKind && mon.baselineKind[unpad(loc)] === 'count-complete') ? span({ title: 'This store has an auto as-counted FOB baseline (captured when its count completed). Item variances + recounts are read live from the ledger, not this snapshot.', style: { marginLeft: '6px', fontSize: '8.5px', fontWeight: 700, color: '#4ade80', border: '1px solid #4ade80', borderRadius: '4px', padding: '0 4px', cursor: 'help' } }, 'as-counted FOB') : null,
                        s.baselineIncomplete ? span({ title: 'Most items had ~$0 variance at lock — the Variance/Stat data was not yet populated in the snapshot when the baseline was captured (QSRSoft\'s variance report lags the physical count, and an early auto-lock can precede the daily pull). This is NOT proof the store hadn\'t counted. The diff below shows the variance data landing, not moves that helped or hurt.', style: { marginLeft: '6px', fontSize: '8.5px', fontWeight: 700, color: '#38bdf8', border: '1px solid #38bdf8', borderRadius: '4px', padding: '0 4px', cursor: 'help' } }, 'baseline: var not yet posted') : null),
                      h('td', { style: { padding: '5px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: 'var(--text2)' } }, `${pct2(s.fob.baseFobPct)} → ${pct2(s.fob.curFobPct)}`),
                      h('td', { style: { padding: '5px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: V[s.fob.verdict] } }, dpp(s.fob.dFobPct)),
                      (() => {
                        const EV = { improving: '#4ade80', worsened: 'var(--crit)', mixed: '#f5bc00', 'no-action': 'var(--text3)' };
                        const e = s.engagement || {};
                        return h('td', { title: e.readLabel || '', style: { padding: '5px 7px', textAlign: 'right', fontWeight: 700, color: EV[e.verdict] || 'var(--text3)' } }, e.label || '—');
                      })(),
                      h('td', { style: { padding: '5px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text3)', whiteSpace: 'nowrap' } }, s.count.basePct != null && s.count.curPct != null ? `${(s.count.basePct * 100).toFixed(2)}→${(s.count.curPct * 100).toFixed(2)}%` : '—'),
                      h('td', { style: { padding: '5px 7px', textAlign: 'right', color: s.nHelped ? '#4ade80' : 'var(--text3)', fontWeight: s.nHelped ? 700 : 400 } }, s.nHelped || ''),
                      h('td', { style: { padding: '5px 7px', textAlign: 'right', color: s.nHurt ? 'var(--crit)' : 'var(--text3)', fontWeight: s.nHurt ? 700 : 400 } }, s.nHurt || ''),
                      h('td', { title: s.nRecounted ? `${s.nRecounted} item${s.nRecounted === 1 ? '' : 's'} were RE-COUNTED since the baseline (their last-counted date changed). ↻ = a recount occurred, not a recommendation.` : '', style: { padding: '5px 7px', textAlign: 'right', color: s.nRecounted ? '#f5bc00' : 'var(--text3)', fontWeight: s.nRecounted ? 700 : 400 } }, s.nRecounted ? `↻ ${s.nRecounted}` : ''),
                      h('td', { style: { padding: '5px 7px', textAlign: 'right', whiteSpace: 'nowrap' }, onClick: e => e.stopPropagation() },
                        h('button', { onClick: () => markSecondary(loc, sr.status === 'reviewed' ? 'pending' : 'reviewed'),
                          style: { fontSize: '10px', fontWeight: 700, borderRadius: '5px', padding: '2px 7px', cursor: 'pointer', border: '1px solid', ...(sr.status === 'reviewed' ? { color: '#4ade80', borderColor: '#4ade80', background: 'transparent' } : sr.status === 'flagged' ? { color: 'var(--crit)', borderColor: 'var(--crit)', background: 'transparent' } : { color: 'var(--text3)', borderColor: 'var(--bdr2)', background: 'var(--surf3)' }) } },
                          sr.status === 'reviewed' ? '✓ reviewed' : sr.status === 'flagged' ? '⚑ flagged' : 'mark'),
                        h('button', { onClick: () => markSecondary(loc, sr.status === 'flagged' ? 'pending' : 'flagged'), title: 'Flag for follow-up',
                          style: { marginLeft: '4px', fontSize: '10px', fontWeight: 700, borderRadius: '5px', padding: '2px 6px', cursor: 'pointer', border: '1px solid var(--bdr2)', background: 'var(--surf3)', color: sr.status === 'flagged' ? 'var(--crit)' : 'var(--text3)' } }, '⚑'))),
                  ];
                  if (open) {
                    const its = s.items.slice(0, 40);
                    const qv = v => v == null ? '—' : (Math.round(v * 10) / 10).toLocaleString();
                    // Case-pack reference (issue #141) — same lookup diagOptsFor already uses for this
                    // exact purpose elsewhere in this file (case_sz parsed from the item's UOM string,
                    // threaded onto rawByLoc's items as .caseSz). A missing/zero case_sz renders the raw
                    // qty alone below (caseSuffix returns '' rather than dividing by zero or guessing).
                    const caseSzByWrin = {};
                    for (const it of (rawByLoc[loc] || [])) { if (it.caseSz > 0) caseSzByWrin[String(it.wrin)] = it.caseSz; }
                    const caseSuffix = (qty, wrin) => {
                      const cs = caseSzByWrin[String(wrin)];
                      return (cs > 0 && qty != null) ? ` = ${(Math.abs(qty) / cs).toFixed(2)} case(s)` : '';
                    };
                    // Per-recount columns (Notes 45 #83): show the variance at the SESSION (original) count and
                    // at EACH recount in the close window — as many R-columns as the busiest item needs (capped).
                    const RDIR = { helped: '#4ade80', hurt: 'var(--crit)', held: '#f5bc00' };
                    const maxR = Math.min(6, its.reduce((m, it) => Math.max(m, (it.recounts || []).length), 0));
                    rowEls.push(h('tr', { key: loc + '-d' }, h('td', { colSpan: 9, style: { padding: '2px 7px 10px 24px', background: 'var(--surf2)' } },
                      s.items.length === 0 ? div({ style: { color: 'var(--text3)', fontSize: '11px', padding: '6px 0' } }, 'No item-level changes since baseline.')
                      : h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: '11px' } }, [
                        h('thead', { key: 'ih' }, h('tr', null, [
                          th('Item', { left: true }), th('Class', { left: true }),
                          th('Session $'),
                          ...Array.from({ length: maxR }, (_, k) => th(`Recount ${k + 1}`)),
                          th('Final $'), th('Δ|var|'), th('Move'), th('Recounted')])),
                        h('tbody', { key: 'ib' }, its.map((it, j) => {
                          const recs = it.recounts || [];
                          return h('tr', { key: j, style: { borderBottom: '1px solid var(--bdr)' } }, [
                            h('td', { key: 'nm', style: { padding: '3px 7px', color: 'var(--text2)' } }, it.descr || it.wrin, it.isNew ? span({ style: { color: '#38bdf8', fontSize: '9px', marginLeft: '4px' } }, 'NEW') : it.isGone ? span({ style: { color: 'var(--text3)', fontSize: '9px', marginLeft: '4px' } }, 'GONE') : null),
                            h('td', { key: 'cl', style: { padding: '3px 7px', color: 'var(--text3)', textTransform: 'capitalize' } }, it.cls || '—'),
                            // Session (original) count variance + the day it was counted + qty (issue #141:
                            // qty was already computed (baseQtyVar) but never rendered — raw qty stays
                            // primary, cases are a secondary reference in the same cell, never a replacement).
                            h('td', { key: 'se', title: it.baseCounted ? `Original session count ${it.baseCounted}` : '', style: { padding: '3px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text2)', fontWeight: 600, whiteSpace: 'nowrap' } },
                              it.baseVar != null ? money(it.baseVar) : '—', it.baseCounted ? span({ style: { display: 'block', fontSize: '8.5px', color: 'var(--text3)', fontWeight: 400 } }, it.baseCounted.slice(5)) : null,
                              it.baseQtyVar != null ? span({ style: { display: 'block', fontSize: '8.5px', color: 'var(--text3)', fontWeight: 400 } }, qv(it.baseQtyVar) + caseSuffix(it.baseQtyVar, it.wrin)) : null),
                            // One column per recount — its variance AND qty at that recount, colored toward/away zero.
                            ...Array.from({ length: maxR }, (_, k) => { const r = recs[k];
                              return h('td', { key: 'r' + k, title: r ? `Recount ${k + 1} on ${r.day}${r.tm ? ' ' + r.tm : ''} — variance ${money(r.dolVar)}; moved ${r.direction === 'helped' ? 'toward zero (+' + money(r.deltaDollars) + ')' : r.direction === 'hurt' ? 'away from zero (−' + money(Math.abs(r.deltaDollars)) + ')' : 'about the same'} vs the prior count${r.manager ? ' · ' + r.manager : ''}` : '', style: { padding: '3px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: r ? (RDIR[r.direction] || 'var(--text2)') : 'var(--bdr2)', fontWeight: r ? 700 : 400 } },
                                r ? [money(r.dolVar), r.day ? span({ key: 'd', style: { display: 'block', fontSize: '8.5px', color: 'var(--text3)', fontWeight: 400 } }, r.day.slice(5)) : null,
                                  r.unitVar != null ? span({ key: 'q', style: { display: 'block', fontSize: '8.5px', fontWeight: 400 } }, qv(r.unitVar) + caseSuffix(r.unitVar, it.wrin)) : null] : '·'); }),
                            // Final EOM-binding variance + qty — this is the number the day is judged on,
                            // visually distinct (bold, primary text color) from the session/recount steps above it.
                            h('td', { key: 'fi', title: it.curCounted ? `Final (binding) count ${it.curCounted}` : '', style: { padding: '3px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text)', fontWeight: 700, whiteSpace: 'nowrap' } },
                              it.curVar != null ? money(it.curVar) : '—', it.curCounted ? span({ style: { display: 'block', fontSize: '8.5px', color: 'var(--text3)', fontWeight: 400 } }, it.curCounted.slice(5)) : null,
                              it.curQtyVar != null ? span({ style: { display: 'block', fontSize: '8.5px', color: 'var(--text3)', fontWeight: 700 } }, qv(it.curQtyVar) + caseSuffix(it.curQtyVar, it.wrin)) : null),
                            (() => { const dMag = (it.baseVar != null && it.curVar != null) ? Math.abs(it.curVar) - Math.abs(it.baseVar) : null;
                              return h('td', { key: 'dm', title: 'Change in variance magnitude session→final: −$ = moved toward zero (helping), +$ = grew away (hurting).', style: { padding: '3px 7px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 700, color: V[it.verdict] } }, dMag != null ? `${dMag > 0 ? '+' : ''}${money(dMag)}` : '—'); })(),
                            h('td', { key: 'mv', style: { padding: '3px 7px', textAlign: 'right', fontWeight: 700, color: V[it.verdict] } }, VLABEL[it.verdict]),
                            h('td', { key: 'rc', title: it.recounted ? `Re-counted ${recs.length} time${recs.length === 1 ? '' : 's'} in the close window.` : '', style: { padding: '3px 7px', textAlign: 'center', color: it.recounted ? '#f5bc00' : 'var(--text3)' } }, it.recounted ? (recs.length > 1 ? `↻${recs.length}` : '↻') : '')]);
                        }))]),
                      maxR > 0 ? div({ style: { color: 'var(--text3)', fontSize: '9.5px', paddingTop: '4px' } }, 'Session = the original close-window count; each Recount column = a later-day re-verify (green = variance moved toward zero, red = away). Final = the EOM-binding count. The small qty line under each $ figure is the raw unit variance; where the item\'s case size is known, "= X.XX case(s)" is shown alongside it — never in place of it.') : null,
                      s.items.length > 40 ? div({ style: { color: 'var(--text3)', fontSize: '10px', paddingTop: '4px' } }, `+${s.items.length - 40} more changed items`) : null)));
                  }
                  return rowEls;
                })),
              ])),
          ],
        );
    })(),

    bulkOpen && h(ModalShell, {
      title: `📣 EOM Follow-up — ${bulkDrafts.length} location${bulkDrafts.length === 1 ? '' : 's'}`, onClose: () => setBulkOpen(false), maxWidth: 760, closeOnBackdrop: true,
    },
        (() => { const needed = bulkDrafts.filter(d => d.hasGaps || d.hasPlan).length; return div({ style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '12px' } },
          `${needed} need a follow-up (count gap or food-cost action plan); the rest look clean. Copy each and send to the store, then Mark sent. Ordered by who needs it first.`); })(),
        div({ style: { display: 'flex', flexDirection: 'column', gap: '7px' } },
          bulkDrafts.map(d => {
            const needs = d.hasGaps || d.hasPlan;
            return div({ key: d.loc, style: { border: '1px solid var(--bdr)', borderLeft: `3px solid ${needs ? '#f5bc00' : '#4ade80'}`, borderRadius: '7px', background: 'var(--surf2)', padding: '9px 11px' } },
              div({ style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
                span({ style: { fontWeight: 700, color: 'var(--text)', fontSize: '12.5px' } }, d.name),
                span({ style: { color: 'var(--text3)', fontSize: '10px', fontFamily: 'ui-monospace,Menlo,monospace' } }, `#${unpad(d.loc)}`),
                d.commsSent ? span({ style: { fontSize: '10px', color: '#4ade80', fontWeight: 700 } }, '✓ sent') : null,
                span({ style: { marginLeft: 'auto', display: 'flex', gap: '6px' } },
                  needs ? h('button', { onClick: () => copyText(d.body, d.loc), style: { ...MODAL_TOOLBTN, color: bulkCopied === d.loc ? '#4ade80' : 'var(--gold)', borderColor: bulkCopied === d.loc ? '#4ade80' : 'var(--bdr2)' } }, bulkCopied === d.loc ? '✓ Copied' : 'Copy') : null,
                  h('button', { onClick: () => { openDraft(d.loc, d.name, allRows.find(r => r.loc === d.loc)?.components); setBulkOpen(false); }, style: MODAL_TOOLBTN, title: 'Open the single-store message (recap + Full report toggle)' }, 'Open'),
                  h('button', { onClick: () => updateStatus(d.loc, { commsStatus: 'sent', commsSentAt: new Date().toISOString() }), style: { ...MODAL_TOOLBTN, color: '#4ade80', borderColor: '#4ade80' } }, 'Mark sent'))),
              div({ style: { fontSize: '11.5px', color: needs ? 'var(--text2)' : 'var(--text3)', marginTop: '4px' } }, needs ? d.subject : 'Count looks complete — no action items. Nothing to send.'));
          }))),

    xcOpen && h(ModalShell, {
      title: '🔍 AI Cross-Check — external FOB vs Meridian', onClose: () => setXcOpen(false), maxWidth: 820, closeOnBackdrop: true,
    },
        div({ style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '10px' } },
          'Paste an external AI\'s FOB analysis (one store per line — store number, then Prod Sales, FOB$, FOB%, and the 6 components). Meridian reconciles it against its own real numbers and flags: ',
          span({ style: { color: 'var(--crit)', fontWeight: 700 } }, 'fabricated'), ' (the external row\'s own components don\'t sum to its stated FOB$), ',
          span({ style: { color: '#f5bc00', fontWeight: 700 } }, 'diverge'), ' (>$50 off Meridian), and ',
          span({ style: { color: '#4ade80', fontWeight: 700 } }, 'match'), '.'),
        h('textarea', {
          value: xcText, onChange: e => setXcText(e.target.value), placeholder: '3708  $307,503.52  $13,252.22  4.31%  $944.88  $878.93  $6,477.45  $650.28  $1,440.48  $4,323.90  -$23.22\n5183  …',
          style: { width: '100%', minHeight: '120px', background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr)', borderRadius: '6px', padding: '10px', fontSize: '11.5px', fontFamily: 'ui-monospace,Menlo,monospace', lineHeight: 1.5, resize: 'vertical' },
        }),
        div({ style: { display: 'flex', gap: '8px', margin: '10px 0' } },
          h('button', { onClick: runXcheck, disabled: !xcText.trim(),
            style: { background: '#f5bc00', color: '#1a1400', border: 'none', borderRadius: '6px', padding: '7px 14px', fontWeight: 700, cursor: xcText.trim() ? 'pointer' : 'default', fontSize: '13px' } }, 'Reconcile'),
          xcResult ? h('button', { onClick: () => { setXcText(''); setXcResult(null); }, style: MODAL_TOOLBTN }, 'Clear') : null),
        xcResult ? div(null, [
          div({ key: 'sum', style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px', fontSize: '12px', fontWeight: 700 } },
            span({ style: { color: '#4ade80' } }, `✓ ${xcResult.tally.match || 0} match`),
            span({ style: { color: '#f5bc00' } }, `⚠ ${xcResult.tally.diverge || 0} diverge`),
            span({ style: { color: 'var(--crit)' } }, `🚩 ${xcResult.tally.fabricated || 0} fabricated`),
            (xcResult.tally['no-meridian'] || 0) ? span({ style: { color: 'var(--text3)' } }, `· ${xcResult.tally['no-meridian']} no Meridian data`) : null,
            span({ style: { color: 'var(--text3)', fontWeight: 400 } }, `of ${xcResult.total} parsed`)),
          !xcResult.total ? div({ key: 'none', style: { padding: '16px', textAlign: 'center', color: '#f5bc00', fontSize: '12.5px' } }, 'No store rows recognized — check the paste includes store numbers (one of your 27) at the start of each line.')
            : h('table', { key: 'tbl', style: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' } }, [
                h('thead', null, h('tr', null, ['Store', 'Meridian FOB$', 'External FOB$', 'Δ$', 'Meridian FOB%', 'External FOB%', 'Δ%', 'Status'].map((hd, i) =>
                  h('th', { key: i, style: { textAlign: i >= 1 && i <= 6 ? 'right' : 'left', color: 'var(--text3)', fontWeight: 600, padding: '5px 8px', borderBottom: '1px solid var(--bdr2)', fontSize: '10.5px', textTransform: 'uppercase', letterSpacing: '.04em', whiteSpace: 'nowrap' } }, hd)))),
                h('tbody', null, xcResult.rows.map((r, i) => {
                  const sc = r.status === 'match' ? '#4ade80' : r.status === 'diverge' ? '#f5bc00' : r.status === 'fabricated' ? 'var(--crit)' : 'var(--text3)';
                  const label = r.status === 'no-meridian' ? 'no Meridian data' : r.status;
                  const merFob = r.meridian ? `$${Math.round(r.meridian.fob).toLocaleString()}` : '—';
                  const merPct = r.meridian && r.meridian.fobPct != null ? `${(r.meridian.fobPct * 100).toFixed(2)}%` : '—';
                  return h('tr', { key: i, style: { borderBottom: '1px solid var(--bdr)' } }, [
                    h('td', { style: { padding: '5px 8px', color: 'var(--text)', fontWeight: 600 } }, nm(r.store), span({ style: { color: 'var(--text3)', fontWeight: 400, fontSize: '10px', marginLeft: '5px' } }, `#${r.store}`)),
                    h('td', { style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, merFob),
                    h('td', { style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontVariantNumeric: 'tabular-nums' } }, r.extFob != null ? `$${Math.round(r.extFob).toLocaleString()}` : '—'),
                    h('td', { style: { padding: '5px 8px', textAlign: 'right', color: sc, fontVariantNumeric: 'tabular-nums', fontWeight: 600 } }, r.dFob != null ? `${r.dFob >= 0 ? '+' : ''}$${Math.round(r.dFob).toLocaleString()}` : '—'),
                    h('td', { style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text)', fontVariantNumeric: 'tabular-nums' } }, merPct),
                    h('td', { style: { padding: '5px 8px', textAlign: 'right', color: 'var(--text2)', fontVariantNumeric: 'tabular-nums' } }, r.extFobPct != null ? `${r.extFobPct.toFixed(2)}%` : '—'),
                    h('td', { style: { padding: '5px 8px', textAlign: 'right', color: sc, fontVariantNumeric: 'tabular-nums', fontWeight: 600 } }, r.dPct != null ? `${r.dPct >= 0 ? '+' : ''}${r.dPct.toFixed(2)} pp` : '—'),
                    h('td', { style: { padding: '5px 8px' } },
                      span({ style: { fontSize: '10px', fontWeight: 700, color: sc, border: `1px solid ${sc}`, borderRadius: '4px', padding: '1px 6px', whiteSpace: 'nowrap' }, title: r.status === 'fabricated' ? `External components sum to $${Math.round(r.sum6 || 0).toLocaleString()}, not its stated $${Math.round(r.extFob || 0).toLocaleString()} — the external tool's own numbers don't reconcile (likely fabricated).` : r.status === 'diverge' ? `External $${Math.round(r.extFob || 0).toLocaleString()} vs Meridian $${Math.round((r.meridian?.fob) || 0).toLocaleString()}.` : '' }, label)),
                  ]);
                })),
              ]),
        ]) : null),

    ownerPreview && fcListOpen && h(DistrictListModal, { list: fc ? fc.list : [], status: fcStatus, label: fcMonth, onClose: () => setFcListOpen(false),
      onCsv: () => downloadText(`short-almost-everywhere_${period}.csv`, districtCsvRows(fc.list).map(r => r.map(csvCell).join(',')).join('\n')), onPrint: () => openPrintWindow('Short almost everywhere', districtPrintHtml(fc.list, fcMonth)) }),

    ownerPreview && recapOpen && h(SupervisorRecapModal, { key: period, recaps: recaps.list, waiting: recaps.waiting, status: loading ? 'loading' : fcStatus, label: fcMonth, period, open: businessDate() < closeFrom,
      onClose: () => setRecapOpen(false), onPrint: notes => openPrintWindow('Supervisor recap notes', recapsPrintHtml(notes, fcMonth)) }),

    chronicOpen && h(ModalShell, {
      title: `🔁 Chronic Offenders — ${scope === 'all' ? 'all stores' : scope}${oneStore ? ` · ${nm(oneStore)}` : ''}`,
      onClose: () => setChronicOpen(false), maxWidth: 860, closeOnBackdrop: true,
      headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--text3)' }, title: 'How many prior monthly count periods to scan across (one EOM count = one month).' },
        'Look back (months)',
        div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
          [1, 2, 3, 6, 12].map(n => h('button', {
            key: n, title: `last ${n} monthly count periods`,
            onClick: () => { setChronicLookback(n); runChronicScan(n); }, disabled: chronicBusy,
            style: { background: chronicLookback === n ? '#f5bc00' : 'var(--surf3)', color: chronicLookback === n ? '#0f1117' : 'var(--text2)', border: 'none', padding: '3px 9px', fontSize: '11px', fontWeight: 700, cursor: chronicBusy ? 'default' : 'pointer' },
          }, n)))),
    },
        div({ style: { fontSize: '11.5px', color: 'var(--text3)', marginBottom: '10px' } },
          chronicBusy ? 'Scanning…'
            : chronic?.error ? `Scan failed: ${chronic.error}`
            : chronic ? `${chronic.items.length} chronic item${chronic.items.length === 1 ? '' : 's'} across ${chronic.periods.length} periods (${chronic.periods[0]}→${chronic.periods[chronic.periods.length - 1]}) · ${chronic.nRows.toLocaleString()} rows read. Items bad across the MOST stores rank first — a systemic/spec issue, not a one-store fluke.`
            : 'Run the scan.'),
        chronic && chronic.items.length ? div({ style: { display: 'flex', gap: '7px', marginBottom: '10px' } },
          h('button', { onClick: () => downloadText(`chronic-offenders_${scope}_${period}.csv`, chronicCsv()), style: MODAL_TOOLBTN, title: 'Download the chronic-item list as CSV' }, '⤓ Save CSV'),
          h('button', { onClick: () => openPrintWindow('Chronic Offenders', chronicPrintHtml()), style: MODAL_TOOLBTN, title: 'Open a printable report (Save as PDF or print)' }, '⎙ Print')) : null,
        chronicBusy ? div({ style: { padding: '30px', textAlign: 'center', color: 'var(--text3)' } }, 'Reading variance history across the scope…')
          : chronic && !chronic.items.length && !chronic.error ? (() => {
              // Distinguish "no data" from "clean" so an empty result is never ambiguous.
              const nP = new Set((chronic._rows || []).map(r => r.period)).size;
              if (!chronic.nRows) return div({ style: { padding: '20px', textAlign: 'center', color: '#f5bc00', fontSize: '13px' } },
                'No variance history found for this scope + window. Either the Variance pull has not populated these months yet (run it / widen the look-back), or this scope has no items. ',
                span({ style: { display: 'block', fontSize: '11px', color: 'var(--text3)', marginTop: '4px' } }, `(0 rows across ${chronic.periods.join(', ')})`));
              if (nP < 2) return div({ style: { padding: '20px', textAlign: 'center', color: '#f5bc00', fontSize: '13px' } },
                `Only ${nP} period of variance data in this window (${chronic.nRows.toLocaleString()} rows) — chronic patterns need at least 2 periods to compare. Run more Variance pulls or widen the look-back.`);
              return div({ style: { padding: '20px', textAlign: 'center', color: '#4ade80', fontSize: '13px' } }, `✓ No chronic offenders — read ${chronic.nRows.toLocaleString()} rows across ${nP} periods, all within tolerance or one-off.`);
            })()
          : chronic ? div({ style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              chronic.items.slice(0, 40).map(it => {
                const isOpen = chronicOpenRows[it.wrin];
                const worstMeta = it.worst ? PATTERN_META[it.worst] : null;
                return div({ key: it.wrin, style: { background: 'var(--surf3)', borderRadius: '6px', borderLeft: `3px solid ${worstMeta?.color || 'var(--bdr2)'}`, overflow: 'hidden' } },
                  div({ onClick: () => setChronicOpenRows(o => ({ ...o, [it.wrin]: !o[it.wrin] })),
                    style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 10px', cursor: 'pointer' } },
                    span({ style: { color: 'var(--text3)', fontSize: '11px', width: '10px', flexShrink: 0 } }, isOpen ? '▾' : '▸'),
                    div({ style: { flex: 1, minWidth: 0 } },
                      div({ style: { fontSize: '12.5px', color: 'var(--text)', fontWeight: 600 } },
                        it.descr || it.wrin, span({ style: { color: 'var(--text3)', fontWeight: 400 } }, ` · WRIN ${it.wrin}`)),
                      worstMeta ? div({ style: { marginTop: '3px' } }, h(PatternChip, { chip: { ...worstMeta, id: it.worst }, title: `worst pattern across ${it.nStores} store(s)` })) : null),
                    div({ style: { textAlign: 'right', flexShrink: 0 } },
                      div({ style: { fontSize: '13px', fontWeight: 800, color: 'var(--crit)' } }, `${it.nStores} store${it.nStores === 1 ? '' : 's'}`),
                      div({ style: { fontSize: '11px', color: 'var(--text3)' } }, `${dolStr(it.totalDol)} at stake`))),
                  isOpen && div({ style: { padding: '2px 10px 9px 28px', borderTop: '1px solid var(--bdr)' } },
                    it.stores.map(s => div({ key: s.loc, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0', borderBottom: '1px solid var(--bdr)', fontSize: '11.5px' } },
                      span({ style: { minWidth: '120px', color: 'var(--text2)', fontWeight: 600 } }, nm(s.loc)),
                      s.primary ? h(PatternChip, { chip: s.primary }) : null,
                      span({ style: { marginLeft: 'auto', fontWeight: 700, color: s.latestDol < 0 ? 'var(--crit)' : '#fbbf24' } }, dolStr(s.latestDol)),
                      span({ style: { color: 'var(--text3)', fontSize: '10.5px', minWidth: '150px', textAlign: 'right' } },
                        s.series.map(p => dolStr(p.dol)).join(' → '))))));
              }),
              chronic.items.length > 40 ? div({ style: { fontSize: '11px', color: 'var(--text3)', padding: '6px' } }, `+${chronic.items.length - 40} more.`) : null)
          : null),

    fobOpen && h(ModalShell, {
      title: `📊 FOB component breakdown — ${period}`, onClose: () => setFobOpen(false), maxWidth: 900, closeOnBackdrop: true,
    },
        div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' } },
          div({ style: { fontSize: '12px', color: 'var(--text3)' } },
            `${rows.length} store${rows.length !== 1 ? 's' : ''} in view · where each store's food-cost dollars are leaking`),
          div({ style: { display: 'flex', border: '1px solid var(--bdr2)', borderRadius: '6px', overflow: 'hidden' } },
            [[false, '% of sales'], [true, '$']].map(([v, label]) =>
              h('button', {
                key: String(v), onClick: () => setFobDollars(v),
                style: { background: fobDollars === v ? '#f5bc00' : 'var(--surf3)', color: fobDollars === v ? '#0f1117' : 'var(--text2)', border: 'none', padding: '5px 11px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' },
              }, label)))),
        h(FobVarianceMatrix, { rows, showDollars: fobDollars, sortKey: fobSort, onSort: setFobSort, period, monthlyOverrideFor })),

    // flow-editor modal — reorder/toggle checks + tune thresholds (persists to cloud)
    flowOpen && h(ModalShell, {
      title: '⚙ Edit diagnosis flow', onClose: () => setFlowOpen(false), maxWidth: 620, closeOnBackdrop: true,
    },
        div({ style: { fontSize: '12px', color: 'var(--text3)', marginBottom: '12px' } },
          'Reorder, enable/disable, and tune each check. Applies to every store’s 🔬 Diagnose. Saved to the cloud.'),

        div({ style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
          flowDraft.slice().sort((a, b) => a.order - b.order).map((c, i, arr) => {
            const PARAM_LABEL = { threshold: '±$', topN: 'Top N', shareFlag: 'Mgr share', band: 'FOB band', minValue: 'Min $', minDollar: 'Min $', largeAmt: 'Large $' };
            const paramKeys = Object.keys(c.params || {});
            return div({ key: c.id, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', background: 'var(--surf2)', border: '1px solid var(--bdr)', borderRadius: '7px', opacity: c.enabled ? 1 : 0.55 } },
              // reorder
              div({ style: { display: 'flex', flexDirection: 'column' } },
                h('button', { onClick: () => flowMove(c.id, -1), disabled: i === 0, style: { background: 'none', border: 'none', color: 'var(--text3)', cursor: i === 0 ? 'default' : 'pointer', fontSize: '10px', lineHeight: 1, padding: 0 } }, '▲'),
                h('button', { onClick: () => flowMove(c.id, 1), disabled: i === arr.length - 1, style: { background: 'none', border: 'none', color: 'var(--text3)', cursor: i === arr.length - 1 ? 'default' : 'pointer', fontSize: '10px', lineHeight: 1, padding: 0 } }, '▼')),
              // enable toggle
              h('input', { type: 'checkbox', checked: c.enabled, onChange: e => flowSet(c.id, { enabled: e.target.checked }), style: { cursor: 'pointer' } }),
              // label
              div({ style: { flex: 1, fontSize: '12.5px', color: 'var(--text)', fontWeight: 600 } },
                c.label, c.pending && span({ style: { fontSize: '10px', color: 'var(--text3)', fontWeight: 400, marginLeft: '6px' } }, '(awaiting data)')),
              // tunable params
              ...paramKeys.map(k => div({ key: k, style: { display: 'flex', alignItems: 'center', gap: '4px' } },
                span({ style: { fontSize: '10px', color: 'var(--text3)' } }, PARAM_LABEL[k] || k),
                h('input', {
                  type: 'number', value: c.params[k],
                  onChange: e => flowSet(c.id, { params: { [k]: k === 'band' || k === 'shareFlag' ? parseFloat(e.target.value) : Number(e.target.value) } }),
                  style: { width: '58px', background: 'var(--surf3)', color: 'var(--text)', border: '1px solid var(--bdr2)', borderRadius: '5px', padding: '3px 5px', fontSize: '12px' },
                }))));
          })),

        div({ style: { display: 'flex', gap: '10px', marginTop: '14px', alignItems: 'center' } },
          h('button', {
            onClick: flowSave, disabled: flowSaving,
            style: { background: '#f5bc00', color: '#1a1400', border: 'none', borderRadius: '6px', padding: '8px 16px', fontWeight: 700, cursor: 'pointer', fontSize: '13px' },
          }, flowSaving ? 'Saving…' : 'Save flow'),
          h('button', {
            onClick: flowReset,
            style: { background: 'none', color: 'var(--text3)', border: '1px solid var(--bdr2)', borderRadius: '6px', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', fontSize: '13px' },
          }, 'Reset to defaults'))),

    mode !== 'files' && div({ style: { marginTop: '14px', fontSize: '11px', color: 'var(--text3)' } },
      'Count progress is inferred from each item\'s last-counted / last-submitted date landing inside the count window. ',
      'FOB % is dollar-weighted MTD (Σ components ÷ Σ product sales). 🔬 Diagnose runs the food-cost decision tree ',
      '(top-5 variance, ±$50, incomplete count, waste patterns, transfers) on the cloud-pulled streams. ',
      'Diagnosis & Communication status save to the cloud.'));
}
