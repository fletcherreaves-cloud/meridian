// scripts/lib/eom-count-shared.mjs -- EOM count/FOB helpers shared by LIVE scripts.
//
// Extracted verbatim on 2026-12-17 from scripts/qsrsoft-onhand-pull.mjs when that script (a
// QSRSoft credential-login pull) was archived to archive/qsrsoft-login-pulls/. Five live scripts
// (eom-digest-send, eom-notification-resend, spot-check-ruler-digest, weekly-cycle-digest-send,
// qsrsoft-email-parse) import these functions and kept working after the archive; the archived
// script imports them back from here, so restoring it is still a plain move. Nothing in this
// file logs in to QSRSoft. See memory/archive-qsrsoft-login-pulls-2026-12-17.md.

import { COVER_FRAC, sessionQualities, sessionLabel } from '../../src/engine/count-cycle.js';
import { safeCreateClient } from './safe-supabase-client.mjs';
import { nextMonthStart } from './month-bounds.mjs';
import { FOB_CLASSES, normClass, countedDate, fobSnapshotByStore, BELIEVES_DONE_PCT } from '../../src/engine/eom-inventory.js';
import { buildStoreFobReport } from '../../src/engine/fob-report.js';
import { sendEmailNotification, sendSmsViaCarrierGateway, triggerLabel } from './resend-notify.mjs';
import { sendWebPush } from './webpush-notify.mjs';
import { STORE_NAMES, DEFAULT_TARGETS, unpadLoc } from '../../src/constants.js';

const pad2 = n => String(n).padStart(2, '0');
const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);


// dispatch #216 — base URL the push notification's click-through deep-links into. Overridable
// (MERIDIAN_APP_URL) for a future non-prod deploy; CLAUDE.md's own Stack table names this as the
// one real production URL, so it's the correct hardcoded default, not a guess.
const APP_URL = process.env.MERIDIAN_APP_URL || 'https://meridianbi.vercel.app';

// ── Count-completion notifications (dispatch #209) ────────────────────────────
// QSRSoft KB grounding — confirmed LIVE against qsrsoft_kb 2026-08-29 (service-role read,
// real title/html_url from the corpus, not guessed): the corpus has exactly one "Best Counting
// Practices" article. Dispatch #213 replaced its URL with the owner's own corrected
// search-results link (verbatim, including the `utf8=✓` query param — not re-encoded) and
// turned BOTH the Physical Inventory and On-Hand Inventory links from static KB articles into
// live, per-store (and for On-Hand, per-date/per-class) links straight into QSRSoft's own
// counting/reporting tool, since that's what the owner actually asked for over a generic article.
const KB_BEST_COUNTING = { title: 'What are the Best Counting Practices Using the Mobile Inventory App', url: 'https://support.qsrsoft.com/hc/en-us/search?utf8=✓&query=Best+counting+practices' };
// dispatch #213 — normClass()'s own single-letter mapping (F=food, C=condiment, P=paper,
// else=nonproduct — src/engine/eom-inventory.js) confirms food→F/condiment→C/paper→P/
// nonproduct→N is the real QSRSoft class-code vocabulary this script already speaks
// (TYPES/ONHAND_TYPES default 'F,C,P,N'), not an assumption.
const CLASS_LETTER = { food: 'F', condiment: 'C', paper: 'P', nonproduct: 'N' };
// NOT a KB article — a live link into QSRSoft's own counting tool, parameterized by this store's
// own NSN (unpadded, matching the owner's own example `location=3708`).
function physicalInventoryLink(nsn) {
  return { title: 'Physical Inventory (this store)', url: `https://v3.myqsrsoft.com/cimt/inventory/inventory?location=${nsn}&tab=itemsToInventory&countFrequency=A&temperatureZone=all&class=all&rangeIndicator=all&duplicatePrefix=false` };
}
// NOT a KB article either — a live link into QSRSoft's On-Hand report, per store/date/class
// (dispatch #213 amendment). One link per triggered class, since the class param changes the URL.
// dispatch #219 Task 3 — a food_condiment trigger fires this twice (once per class), and both
// used to render as the IDENTICAL title ('On-Hand Inventory (this store)'), so the email showed
// what looked like the same link twice with no way to tell them apart. Title now carries the
// resolved class letter, matching fobToolLinks()'s own '(F)'/'(C)' convention (dispatch #214) —
// reuses the SAME CLASS_LETTER lookup already used for the URL's own class= param, never a
// second mapping. Letters (not spelled-out 'Food'/'Condiment') chosen for consistency with #214's
// existing links, which already appear in the very same email section.
function onHandLink(nsn, cls, dateStr) {
  const classLetter = CLASS_LETTER[cls] || 'F';
  return { title: `On-Hand Inventory (${classLetter})`, url: `https://v3.myqsrsoft.com/cimt/inventory/on-hand-inventory?location=${nsn}&class=${classLetter}&recipe=all&nonzero=true&duplicates=false&date=${dateStr}` };
}
export function kbLinksForClasses(classes, nsn, dateStr) {
  const linksByClass = {
    food:       [KB_BEST_COUNTING, physicalInventoryLink(nsn), onHandLink(nsn, 'food', dateStr)],
    condiment:  [KB_BEST_COUNTING, physicalInventoryLink(nsn), onHandLink(nsn, 'condiment', dateStr)],
    paper:      [physicalInventoryLink(nsn), KB_BEST_COUNTING, onHandLink(nsn, 'paper', dateStr)],
    nonproduct: [onHandLink(nsn, 'nonproduct', dateStr), KB_BEST_COUNTING],
  };
  const seen = new Map();
  for (const c of (classes || [])) for (const link of (linksByClass[c] || [])) seen.set(link.url, link);
  return [...seen.values()];
}

// ── FOB investigation tool links (dispatch #214) ────────────────────────────────
// NOT KB articles — live links into QSRSoft's own inventory-investigation tools (Variance
// Stat/Yields, Waste, Transfers, Raw Items, Purchases, Inventory Analysis), owner-supplied
// verbatim (memory/dispatch-214.md). Diagnostically tied to a FOB number, not to "how do I
// count" — a SEPARATE array from kbLinksForClasses()'s "Helpful links" set (untouched by this
// dispatch) and rendered only alongside the FOB section itself (resend-notify.mjs's
// fobSectionHtml()), never mixed into "Helpful links". Two of the six (Variance Stat/Yields,
// Inventory Analysis) take a per-class `class=<letter>` param and get one link PER triggered FOB
// class (Food and/or Condiment — reuses CLASS_LETTER, never redefined here); the other four
// (Waste/Transfers/Raw Items/Purchases) are class-agnostic, exactly as the owner's own example
// URLs show — no invented class/date params where his examples had none.
//
// Class-variant judgment call (the dispatch's own open question, raised explicitly rather than
// silently decided): a food_condiment trigger keeps BOTH class letters for Variance Stat and
// Inventory Analysis (up to 8 links total) rather than capping to "the worse offender". Checked
// whether that cap was cheaply derivable from fobTargetReport/buildFobTargetReport()'s
// comps/topDriver (src/engine/fob-report.js) — it is NOT: that data is keyed by FOB dollar
// COMPONENT (statv/comp/raw/cond/emp/unex — cost categories), not by inventory CLASS
// (Food/Condiment); the two axes don't map onto each other, so "worse class" would be a new,
// unproven computation, not a reuse of existing math. The owner asked for these six tools by
// name — trust him to skim 8 links rather than silently under-deliver on an explicit request.
//
// Returns [] ENTIRELY (not just the per-class links) when triggerClasses has no Food/Condiment
// member — all six tools are FOB-diagnostic and irrelevant to a Paper/Non-Product-only trigger,
// same "show nothing rather than something irrelevant" discipline the freshness gate already
// uses. `nsn` = unpadLoc(loc) (owner's own example used the unpadded `3708`); `period` is this
// run's own `YYYY-MM`; `dateStr` is this run's own businessDate(), both already threaded through
// buildNotificationRow since #213.
export function fobToolLinks(nsn, triggerClasses, period, dateStr) {
  const fobClasses = (triggerClasses || []).filter(c => FOB_CLASSES.includes(c));
  if (!fobClasses.length) return [];
  const start = `${period}-01`;
  const links = [];
  for (const c of fobClasses) {
    const letter = CLASS_LETTER[c] || 'F';
    links.push({ title: `Variance Stat/Yields (${letter})`, url: `https://v3.myqsrsoft.com/cimt/inventory/stat-variance?location=${nsn}&tab=varianceStat&start=${start}&period=M&class=${letter}` });
  }
  links.push({ title: 'Waste (this store)', url: `https://v3.myqsrsoft.com/cimt/inventory/waste?location=${nsn}` });
  links.push({ title: 'Transfers (this store)', url: `https://v3.myqsrsoft.com/cimt/inventory/transfers?location=${nsn}&tab=transfers&start=${start}&end=${dateStr}` });
  links.push({ title: 'Raw Items (this store)', url: `https://v3.myqsrsoft.com/cimt/inventory/raw-item-information?location=${nsn}&start=${start}&end=${dateStr}` });
  links.push({ title: 'Purchases (this store)', url: `https://v3.myqsrsoft.com/cimt/inventory/purchases?location=${nsn}&tab=approvePending` });
  for (const c of fobClasses) {
    const letter = CLASS_LETTER[c] || 'F';
    links.push({ title: `Inventory Analysis (${letter})`, url: `https://v3.myqsrsoft.com/cimt/inventory/inventory-analysis?location=${nsn}&class=${letter}&start=${start}&end=${dateStr}` });
  }
  return links;
}

// dispatch #216 — the third delivery channel: a real push to every subscribed device (no
// per-role routing yet, matching #211/#215's own "everyone gets it for now" scope — this app
// doesn't have per-role notification recipients modeled). `supabase` guarded null-check matches
// this file's own module-scope client (see its definition below main()'s helpers) — a test
// importing notifyRow directly with no VITE_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY in the
// environment gets a clean no-op here, same as every other supabase-gated function in this file.
async function sendPushNotifications(row, storeInfo) {
  if (!supabase) return;
  const { data, error } = await supabase.from('push_subscriptions').select('id,endpoint,p256dh,auth_key');
  if (error) { console.warn('[onhand-pull] push_subscriptions read error:', error.message); return; }
  const label = storeInfo.name && storeInfo.name !== storeInfo.loc ? `${storeInfo.name} (${storeInfo.loc})` : String(storeInfo.loc);
  const trig = triggerLabel(row.trigger_kind);
  // Same 'eom-dashboard:<loc>' deep-link shape the in-app bell already uses (App.js's
  // eomInitialStore / onOpenModal('eom-dashboard:<loc>'), dispatch #209) — carried as a real
  // URL (?panel=eom-dashboard&store=<loc>) since a push has to open a URL, not call a JS
  // function. App.js reads this same `store` param on mount (see eomInitialStore's own
  // initializer) so the two paths land on the identical panel state.
  const payload = {
    title: `${label} — ${trig} count complete`,
    body: `EOM count update for ${row.period}. Tap to view the Scoreboard.`,
    url: `${APP_URL}/?panel=eom-dashboard&store=${encodeURIComponent(row.loc)}`,
  };
  for (const sub of (data || [])) {
    await sendWebPush({ id: sub.id, endpoint: sub.endpoint, p256dh: sub.p256dh, authKey: sub.auth_key }, payload);
  }
}

// Dispatch #211 — deliver a single fired notification over BOTH channels (email + SMS-via-
// carrier-gateway). Exported (rather than inlined in the run loop below) so the hook-point
// wiring itself is unit-testable against a mocked resend-notify module, per this repo's own
// "would this verification still pass if the change were reverted" rule — a test that only
// exercises resend-notify.mjs directly could not tell "wired in" from "wired in, then deleted".
// dispatch #216 extended this to a THIRD channel (sendPushNotifications, above) — comment left
// as "BOTH" historically accurate to #211's own scope; see the #216 comment above for the add.
export async function notifyRow(row) {
  const storeInfo = { loc: row.loc, name: STORE_NAMES[unpadLoc(row.loc)] || row.loc };
  await sendEmailNotification(row, storeInfo);
  await sendSmsViaCarrierGateway(row, storeInfo);
  await sendPushNotifications(row, storeInfo);
}

// Every fired notification gets BOTH channels (owner asked for both, not a per-notification
// choice) — no per-row filtering or channel selection here.
export async function deliverNotifications(rows) {
  for (const row of (rows || [])) await notifyRow(row);
}

// Build the eom_count_notifications row for a fired detection. `diag` is this store's
// diagnoseIncompleteCount() output for the period (unscoped) — uncounted items are filtered
// down to the trigger class(es) here (Task 3.1): for a just-completed class that's what's left
// of its own residual ~2% (CLASS_DONE_PCT is 98%, not 100%) worth a final glance before close;
// for a stale-timeout event the "done" class is the trigger, so this is that class's own
// leftover items, not the still-in-progress partner's (which is already fully described by its
// %, in class_statuses).
const UNCOUNTED_ITEMS_CAP = 25;
// `fobSnapshot` (dispatch #213 Task 3) — the store's fobSnapshotByStore() output when the
// freshness check passed, or null/undefined when it didn't (or the trigger doesn't touch
// Food/Condiment at all). `dateStr` (dispatch #213 amendment) — this run's own businessDate(),
// threaded through to the per-class On-Hand link. `fobTargetReport` (dispatch #215 Task 1) —
// buildFobTargetReport()'s output (target/gapPP/overTarget/comps/topDriver), or null/undefined
// when no target resolved OR fobSnapshot itself is absent (target math is meaningless without a
// fresh actual to compare it to). `fob_tool_links` (dispatch #214) — the six investigation-tool
// links, built ONLY alongside a fresh fobSnapshot (the same gate fob_snapshot/fob_target already
// use — never a second freshness check), else null; matches the fob_snapshot/fob_target
// null-when-stale pattern so resend-notify.mjs's "empty or absent" check covers this the same way.
export function buildNotificationRow(loc, period, detection, diag, fobSnapshot, dateStr, fobTargetReport) {
  const scoped = (diag.uncounted || [])
    .filter(u => detection.triggerClasses.includes(u.cls))
    .sort((a, b) => b.valueAtRisk - a.valueAtRisk);
  const items = scoped.slice(0, UNCOUNTED_ITEMS_CAP);
  return {
    loc, period,
    trigger_kind: detection.triggerKinds.join('+'),
    class_statuses: { ...detection.classStatuses, lateBulk: diag.lateBulk, lateBulkDay: diag.lateBulkDay },
    uncounted_items: {
      items,
      totalCount: scoped.length,
      totalValue: scoped.reduce((s, u) => s + u.valueAtRisk, 0),
      truncated: scoped.length > items.length,
    },
    kb_links: kbLinksForClasses(detection.triggerClasses, unpadLoc(loc), dateStr),
    fob_snapshot: fobSnapshot || null,
    fob_target: fobTargetReport || null,
    fob_tool_links: fobSnapshot ? fobToolLinks(unpadLoc(loc), detection.triggerClasses, period, dateStr) : null,
  };
}

// Exported (dispatch #215 Task 3) — scripts/eom-digest-send.mjs reads the exact same 27-store
// list rather than a second copy that could drift.
export const STORE_NSNS = [
  3708, 5183, 5985, 6178, 6838, 6972,
  10034, 10422, 10915, 11657, 13113, 18213,
  20475, 24471, 29760, 31357, 32525, 33109,
  33222, 33704, 34222, 35064, 35242, 37566,
  38609, 43380, 43701, 44689,
];

export function recentPeriodKeys(period, n) {
  const [y, m] = period.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`);
  }
  return out;
}

// dispatch #219 Task 1 — DB-shaped `deduped` rows → the camelCase shape the engine
// (computeCountProgress/diagnoseIncompleteCount, src/engine/eom-inventory.js) expects. Exported
// (not left inline in main()'s loop) so an end-to-end test exercises the REAL mapping — including
// the `descr` fix below — rather than a test re-implementing it, which couldn't tell "fixed" from
// "fixed then reverted" (this repo's own "would this verification still pass if the change were
// reverted" rule). Previously omitted `descr` entirely even though mapOnHandRow() (above) already
// captures it correctly and diagnoseIncompleteCount() already reads it — so every uncounted item
// in a live notification carried zero descr keys, and resend-notify.mjs's "show descr+wrin
// together" rendering (#213) had nothing to render. `descr: r.descr` is the whole data-side fix.
export function toEngineRows(deduped) {
  return (deduped || []).map(r => ({
    wrin: r.wrin, cls: r.cls, onHandAmt: r.on_hand_amt, unitPrice: r.unit_price, totalUnits: r.total_units,
    cases: r.cases, packs: r.packs, loose: r.loose, descr: r.descr,
    lastCounted: r.last_counted ? new Date(r.last_counted + 'T00:00:00') : null,
    lastSubmitted: r.last_submitted ? new Date(r.last_submitted + 'T00:00:00') : null,
    // 2026-08-31 fix -- these two were silently dropped here, which made diagnoseIncompleteCount()'s
    // active===false / droppedFromCurrentPull() deactivation signals inert for every server-side
    // caller of toEngineRows() (eom-digest-send.mjs, eom-notification-resend.mjs): both signals
    // read r.active / r.updatedAt directly, and a missing field silently reads as "no signal" rather
    // than throwing, so this went unnoticed until traced. src/lib/supabase.js's loadQsrOnHand()
    // (the browser-side loader) already carried both through; this brings the server-side mapping
    // in line with it so the emailed digest/notifications see the same deactivation state the
    // in-app dashboard does.
    active: r.active, updatedAt: r.updated_at,
  }));
}

// ── FOB freshness check (dispatch #213 Task 3) ─────────────────────────────────
// The store-level "count-completion time" that feeds FOB: the max last_counted/last_submitted
// across this store's Food+Condiment on-hand items (FOB_CLASSES) THIS run — reuses
// eom-inventory.js's own countedDate()/normClass() rather than re-deriving "counted or
// submitted, whichever is later" a second time.
export function foodCondimentCountCompletedAt(ohForEngineRows) {
  let latest = null;
  for (const r of (ohForEngineRows || [])) {
    if (!FOB_CLASSES.includes(normClass(r.cls))) continue;
    const d = countedDate(r);
    if (d && (!latest || d > latest)) latest = d;
  }
  return latest;
}

// The literal freshness rule, exactly as the owner stated it: the FOB pull is "as recent or
// newer than the in-hand [count]" iff its updated_at falls AT OR AFTER the count's own
// completion time. Both real timestamps, compared directly — no fudge/grace window (out of
// scope per dispatch #213 unless a concrete reason surfaces). Pulled out as its own pure,
// exported function so it's unit-testable without a live Supabase round-trip.
export function isFobFresh(fobUpdatedAt, countCompletedAt) {
  if (!fobUpdatedAt || !countCompletedAt) return false;
  const a = fobUpdatedAt instanceof Date ? fobUpdatedAt : new Date(fobUpdatedAt);
  const b = countCompletedAt instanceof Date ? countCompletedAt : new Date(countCompletedAt);
  if (isNaN(a) || isNaN(b)) return false;
  return a.getTime() >= b.getTime();
}

// Fetches this store's qsr_fob rows for the period and reduces them through the SAME
// fobSnapshotByStore() aggregation the app uses everywhere else (never a second hand-rolled sum
// — the FOB-30x bug this function's own doc-comment warns about). Also surfaces the LATEST row's
// own `updated_at` (the real per-row pull timestamp — explicitly set on every upsert in
// scripts/qsrsoft-pull.mjs, not just a DB default) since fobSnapshotByStore's return shape
// doesn't carry it — needed here purely for the freshness comparison below, not a second
// aggregation of the FOB dollars themselves.
export async function fetchFobSnapshotForStore(loc, period) {
  if (!supabase) return null;
  // NOT `.lte('date', \`${period}-31\`)` -- that literal is an invalid date for any month with
  // fewer than 31 days and Postgres rejects it outright ("date/time field value out of range").
  // Found live-armed 2026-09-04 while fixing the identical bug (already crashing in production)
  // in scripts/eom-snapshot-pull.mjs -- see scripts/lib/month-bounds.mjs for why this is a shared
  // helper now, the third independent occurrence of the same mistake in this repo.
  const { data, error } = await supabase.from('qsr_fob')
    .select('loc,date,prod_sales_amt,comp_waste_amt,raw_waste_amt,condiments_amt,emp_mgr_meals_amt,stat_variance_amt,unexplained_amt,updated_at')
    .eq('loc', loc)
    .gte('date', `${period}-01`)
    .lt('date', nextMonthStart(period))
    .order('date', { ascending: false });
  if (error) { console.warn('[qsr_fob] load error:', error.message); return null; }
  if (!data || !data.length) return null;
  const rows = data.map(r => ({
    loc: r.loc, date: r.date,
    prodSalesAmt: r.prod_sales_amt, compWasteAmt: r.comp_waste_amt, rawWasteAmt: r.raw_waste_amt,
    condimentsAmt: r.condiments_amt, empMgrMealsAmt: r.emp_mgr_meals_amt,
    statVarianceAmt: r.stat_variance_amt, unexplainedAmt: r.unexplained_amt,
  }));
  const snap = fobSnapshotByStore(rows, period)[loc];
  if (!snap) return null;
  const latestRow = data.reduce((best, r) => (!best || r.date > best.date) ? r : best, null);
  return { snap, updatedAt: latestRow?.updated_at ? new Date(latestRow.updated_at) : null };
}

// ── FOB targets alongside components (dispatch #215 Task 1) ───────────────────
// `t` shape below is the SAME one computeFoodCostHeadline() (src/views/store-cockpit.js) reads:
// target: t.tFOBTarget (headline), compTarget: {statv,comp,raw,cond,emp,unex} from
// t.tStatLoss/tCompWaste/tRawWaste/tCondiment/tEmpFood/tUnex. This resolves that same `t` for a
// bare Node script, which (unlike the browser) has no `settings.targets`/App.js startup merge.
//
// SCOPE (a real judgment call, not mechanical — stated per the dispatch): resolves
// DEFAULT_TARGETS[loc] (src/constants.js, imported the same way this file already imports
// STORE_NAMES/unpadLoc from it) with a LIVE monthly_targets override for this exact (loc, year,
// month) layered on top when one exists — monthly_targets is the table Projections/Performance
// Review already treat as the current-period source of truth for these exact fields (see
// src/lib/supabase.js's loadMonthlyTargets, same column names used below). Deliberately does
// NOT also consult yearly_targets or target_overrides (the separate company/state/patch/store
// cascade, src/engine/target-overrides.js) — those sit at other tiers of the app's real
// precedence (review-engine.js's mergedTargetsForLocMonth: DEFAULT_TARGETS < yearly <
// monthly < target_overrides), but pulling that whole 4-tier resolution into this script for a
// v1 email section risks importing review-engine.js's heavier transitive graph (metric-source.js,
// one-pager-data.js, schedule-summary.js, assignment-graph.js) into a Playwright pull script for
// a nice-to-have upgrade. monthly_targets is the tier an owner/GM actually edits mid-month
// (Projections' own "apply Smart Targets to the OFFICIAL monthly_targets" flow), so it's the one
// most likely to matter here. Report this scope choice in the PR body — a later dispatch can
// extend to the full cascade if a store's Targets-editor override should also show here.
async function fetchMonthlyTargetOverride(unpaddedLoc, year, month) {
  if (!supabase) return null;
  const { data, error } = await supabase.from('monthly_targets')
    .select('comp_waste_pct,raw_waste_pct,condiment_pct,emp_food_pct,stat_loss_pct,unex_diff_pct,fob_target_pct')
    .eq('loc', unpaddedLoc).eq('year', year).eq('month', month).maybeSingle();
  if (error) { console.warn('[monthly_targets] load error:', error.message); return null; }
  return data || null;
}

export async function resolveFobTargets(loc, period) {
  const u = unpadLoc(loc);
  const base = { ...(DEFAULT_TARGETS[u] || {}) };
  const [year, month] = String(period).split('-').map(Number);
  const override = await fetchMonthlyTargetOverride(u, year, month);
  if (override) {
    // Never let a present-but-null column erase a good default (same _stripNullTargets
    // discipline src/lib/supabase.js's loadMonthlyTargets uses).
    if (override.comp_waste_pct  != null) base.tCompWaste = override.comp_waste_pct;
    if (override.raw_waste_pct   != null) base.tRawWaste  = override.raw_waste_pct;
    if (override.condiment_pct   != null) base.tCondiment = override.condiment_pct;
    if (override.emp_food_pct    != null) base.tEmpFood   = override.emp_food_pct;
    if (override.stat_loss_pct   != null) base.tStatLoss  = override.stat_loss_pct;
    if (override.unex_diff_pct   != null) base.tUnex      = override.unex_diff_pct;
    if (override.fob_target_pct  != null) base.tFOBTarget = override.fob_target_pct;
  }
  return base;
}

// Builds the target-vs-actual read for the notification's FOB section, via buildStoreFobReport()
// (src/engine/fob-report.js) — the SAME comps/overTarget/gapPP/topDriver math the FOB Report
// panel and Store Cockpit already show, never a second hand-rolled version. `fobSnap` is
// fobSnapshotByStore()'s per-store output (the same object attached as fob_snapshot); `t` is
// resolveFobTargets()'s output. Returns null when no FOB% target is resolvable — omit the
// target comparison rather than guess, matching #213's own freshness-gate philosophy (show
// nothing sooner than show something wrong).
export function buildFobTargetReport(loc, period, fobSnap, t) {
  if (!fobSnap || !t || t.tFOBTarget == null) return null;
  const compActual = fobSnap.sales ? {
    statv: fobSnap.statv / fobSnap.sales, comp: fobSnap.comp / fobSnap.sales, raw: fobSnap.raw / fobSnap.sales,
    cond: fobSnap.cond / fobSnap.sales, emp: fobSnap.emp / fobSnap.sales, unex: fobSnap.unex / fobSnap.sales,
  } : null;
  const compTarget = { statv: t.tStatLoss, comp: t.tCompWaste, raw: t.tRawWaste, cond: t.tCondiment, emp: t.tEmpFood, unex: t.tUnex };
  const report = buildStoreFobReport(String(loc), {
    name: STORE_NAMES[unpadLoc(loc)] || loc, org: null, patch: null,
    fob: fobSnap, target: Number(t.tFOBTarget), monthly: { [period]: fobSnap.fobPct },
    varRows: [], compActual, compTarget,
  });
  // `fobPct` (not `target`) — matches src/engine/eom-digest.js's roll-up shape (Task 2), which
  // reads `s.fobTarget.fobPct` when computing a group's avg gap/over-target count; keeping both
  // Task 1 and Task 2 consumers on the same field name avoids a silent shape mismatch where the
  // roll-up's FOB-vs-target aggregation would quietly exclude every store.
  return { fobPct: report.target, gapPP: report.gapPP, overTarget: report.overTarget, comps: report.comps, topDriver: report.topDriver };
}

// ── Count-session derivation ─────────────────────────────────────────────────
// Groups a store's on-hand rows into sessions by last_counted, one row per class, and
// tags coverage using the SAME threshold as src/engine/count-cycle.js. Imported from the
// engine rather than redefined so the script and the UI can never disagree about what
// "a complete count" means.
//
// #357-D — session_kind is stored for display convenience only; it is derived from
// sessionQualities/sessionLabel (the same independent-flags logic the panel now uses),
// but it is NOT the source of truth for compliance. count-cycle.js's own header (#357-D
// correction) says it plainly: this table is built from qsr_onhand's rolling-latest
// last_counted, the same structural blind spot documented there (a recount overwrites
// the prior count's date, so an EARLIER session in the same period can silently vanish
// from this table too). Anything reading inv_count_sessions for compliance should treat
// session_kind as advisory and recompute qualities at read time if it matters.
export function deriveSessionRows(loc, period, rows) {
  const totals = {};
  const universeByCls = {}; // cls -> [{wrin, descr, last_counted}], SAME unfiltered population
  // `totals` already counts (deliberately, see this function's own existing convention —
  // no isActive filter here, unlike count-cycle.js's detectSessions()). missing_items below
  // (task #126, 2026-11-08 — memory/plan-count-cycle-classification-2026-11-08.md's open Q3)
  // must stay symmetric with that SAME population, or items_counted + |missing| would stop
  // summing to class_total for no good reason.
  for (const r of rows) {
    if (!r.cls) continue;
    totals[r.cls] = (totals[r.cls] || 0) + 1;
    (universeByCls[r.cls] || (universeByCls[r.cls] = [])).push(r);
  }

  const byDate = {};
  for (const r of rows) {
    if (!r.cls || !r.last_counted) continue;
    ((byDate[r.last_counted] || (byDate[r.last_counted] = {})));
    byDate[r.last_counted][r.cls] = (byDate[r.last_counted][r.cls] || 0) + 1;
  }

  const out = [];
  for (const [date, counts] of Object.entries(byDate)) {
    const n = Object.values(counts).reduce((a, b) => a + b, 0);
    const covered = Object.keys(counts).filter(c =>
      counts[c] >= (totals[c] || Infinity) * COVER_FRAC);
    const kind = sessionLabel(sessionQualities(date, covered, n));
    for (const [cls, items] of Object.entries(counts)) {
      // Everything in this class's universe NOT counted on THIS session's date -- named,
      // not just counted, so a later recount (which moves qsr_onhand's own last_counted
      // forward) can never erase which specific items a past near-miss session still
      // needed. {wrin, descr} stored inline (not just the wrin code) so display never
      // depends on the CURRENT snapshot still carrying that item's description.
      const missingItems = (universeByCls[cls] || [])
        .filter(it => it.last_counted !== date)
        .map(it => ({ wrin: it.wrin, descr: it.descr || '' }));
      out.push({
        loc, count_date: date, cls, period,
        items_counted: items,
        class_total: totals[cls] || 0,
        covered: items >= (totals[cls] || Infinity) * COVER_FRAC,
        session_kind: kind,
        missing_items: missingItems,
        updated_at: new Date().toISOString(),
      });
    }
  }
  return out;
}

// ── Item-level count history (owner request 2026-11-10) ─────────────────────────────────────────
// qsr_onhand and qsr_variance_stat both key on (loc, period, wrin) -- rolling latest, so a recount
// permanently overwrites the previous count's own values. deriveSessionRows() above already fixed
// this at the SESSION level (how many items, was coverage met) but not at the ITEM level (what
// was this specific item's on-hand qty/price/$ at that past count). memory/finding-variance-
// recount-signal-2026-11-10.md's research hit exactly this ceiling: there was no way to measure
// whether an item's variance SHAPE around a recount carries a signal, because there was nowhere
// to read what it looked like before the recount. This closes that gap the same way
// deriveSessionRows() closed its own: one row per (loc, count_date, wrin), appended, never
// overwritten. Idempotent on (loc, count_date, wrin) -- the same count_date seen across
// consecutive daily pull runs upserts the same row; only a genuine recount (last_counted moving
// to a NEW date) creates a new one, so growth tracks real counting activity, not pull frequency.
export function deriveItemHistoryRows(loc, period, rows) {
  const out = [];
  for (const r of rows) {
    if (!r.last_counted) continue; // never counted yet -- nothing to snapshot
    out.push({
      loc, count_date: r.last_counted, wrin: r.wrin, period,
      descr: r.descr || null, cls: r.cls || null,
      cases: r.cases, packs: r.packs, loose: r.loose,
      total_units: r.total_units, unit_price: r.unit_price, on_hand_amt: r.on_hand_amt,
      updated_at: new Date().toISOString(),
    });
  }
  return out;
}

// A class's `*_done_at` (dispatch #209): stamped the FIRST time `done` flips true this run,
// preserved unchanged forever after — never overwritten once set, matching notified_90/
// notified_at's own fire-once spirit on this same table.
export function classDoneAtStamp(prevStamp, isDoneNow, nowIso) {
  if (prevStamp) return prevStamp;       // already stamped — never move it
  return isDoneNow ? nowIso : null;       // first time true this run — stamp it; else still null
}

// Build the per-store status row from the app's engine (zero drift), preserving
// human-set fields and firing the ~90% "believes done" trigger exactly once.
// `p` is this store's ALREADY-COMPUTED computeCountProgress() output (dispatch #209: computed
// once in main()'s loop so detectCountNotifications() and this function share it — no duplicate
// pass over the same rows). `notifyTriggerKinds` is detectCountNotifications()'s triggerKinds
// for THIS run (or undefined/[] if nothing fired) — folded into notified_classes so the next
// run's fire-once guard sees it.
export function buildStatusRow(loc, period, prev, p, notifyTriggerKinds) {
  const believes = p.itemsTotal > 0 && p.pctCounted >= BELIEVES_DONE_PCT;
  const alreadyNotified = prev?.notified_90 === true;
  const fireNow = believes && !alreadyNotified;
  const nowIso = new Date().toISOString();
  const notifiedClasses = Array.from(new Set([...(Array.isArray(prev?.notified_classes) ? prev.notified_classes : []), ...(notifyTriggerKinds || [])]));
  return {
    loc, period,
    items_total:      p.itemsTotal,
    items_counted:    p.itemsCounted,
    pct_counted:      p.pctCounted,
    food_done:        !!p.byClass.food?.done,
    condiment_done:   !!p.byClass.condiment?.done,
    paper_done:        !!p.byClass.paper?.done,
    nonproduct_done:  !!p.byClass.nonproduct?.done,
    food_done_at:       classDoneAtStamp(prev?.food_done_at, !!p.byClass.food?.done, nowIso),
    condiment_done_at:  classDoneAtStamp(prev?.condiment_done_at, !!p.byClass.condiment?.done, nowIso),
    paper_done_at:      classDoneAtStamp(prev?.paper_done_at, !!p.byClass.paper?.done, nowIso),
    nonproduct_done_at: classDoneAtStamp(prev?.nonproduct_done_at, !!p.byClass.nonproduct?.done, nowIso),
    notified_classes: notifiedClasses,
    last_activity_at: p.lastActivityAt instanceof Date ? p.lastActivityAt.toISOString() : (prev?.last_activity_at ?? null),
    notified_90:      alreadyNotified || fireNow,
    notified_at:      fireNow ? nowIso : (prev?.notified_at ?? null),
    // preserve human-set fields
    diagnosis_status: prev?.diagnosis_status ?? 'pending',
    comms_status:     prev?.comms_status ?? 'none',
    comms_recipient:  prev?.comms_recipient ?? null,
    comms_sent_at:    prev?.comms_sent_at ?? null,
    comms_note:       prev?.comms_note ?? null,
    fob_pct:          prev?.fob_pct ?? null,
    total_fc_pct:     prev?.total_fc_pct ?? null,
    updated_at:       nowIso,
    _fireNow:         fireNow, // internal, stripped before upsert
    // Timestamped completion snapshot for the per-location progress LOG (owner req 2026-07-30):
    // builds a trajectory of when each store counts each class through the cycle. Stripped
    // before the eom_count_status upsert; written to eom_count_progress_log instead.
    _log: {
      pct_counted:     p.pctCounted,
      items_counted:   p.itemsCounted,
      items_total:     p.itemsTotal,
      believes_done:   believes,
      food_pct:        p.byClass.food?.pct ?? null,
      condiment_pct:   p.byClass.condiment?.pct ?? null,
      paper_pct:       p.byClass.paper?.pct ?? null,
      nonproduct_pct:  p.byClass.nonproduct?.pct ?? null,
      food_done:       !!p.byClass.food?.done,
      condiment_done:  !!p.byClass.condiment?.done,
      paper_done:      !!p.byClass.paper?.done,
      nonproduct_done: !!p.byClass.nonproduct?.done,
    },
  };
}
