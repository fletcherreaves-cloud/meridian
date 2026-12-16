// @ts-nocheck
// ── Swing feed + acknowledgement ─────────────────────────────────────────────
// Notes 58 #4. Turns the calibrated detector in swing-detect.js into per-store alerts,
// and holds the acknowledgement state that makes a critical swing impossible to scroll
// past.
//
// ── THE ACKNOWLEDGEMENT RULE THAT MATTERS ───────────────────────────────────
// An acknowledgement is keyed to the SITUATION, not just the store:
//     ack key = `${storeId}:${latestWeek}:${severity}`
// So acknowledging Atoka's 08-07 critical swing does NOT suppress the 08-14 one, and it
// does NOT suppress an escalation from warn to critical. Otherwise one click would go
// blind on a store that keeps getting worse — the precise failure the owner is trying to
// prevent ("there needs to be no reason it is not surfaced").
//
// Acks persist to user_settings under `swing_acks` so they follow the user across
// devices, using the same load/save pattern as every other setting.
//
// ── A SECOND ACK DOMAIN (issue #115) ─────────────────────────────────────────
// The Needs Attention merge reuses this same ack machinery for attention-feed items
// (src/engine/attention-feed.js), which are NOT swing items — they carry no `.swing`
// field. Two real traps if you copy-paste instead of generalizing:
//   Trap 1 — the default key `${loc}:${swing?.to||''}:${severity}` collides for
//   attention items: two different crit findings at the SAME store both key as
//   `10422::crit`, so acknowledging one silently acknowledges the other. Attention
//   items already carry a unique `item.id` (`finding-${loc}-${rule}`, `fob-${loc}`,
//   etc.) — every function below takes an optional `keyFn` so a caller can key on
//   that instead. Swing callers pass nothing and get the original behavior.
//   Trap 2 — do NOT share the storage key. `pruneAcks` keeps a key only if it's in
//   `liveItems` or younger than `maxAgeDays`; if both domains shared one blob,
//   pruning against one feed's live items would silently drop the other domain's
//   acks past the cutoff. Use `ATTENTION_ACK_SETTING_KEY`, a separate user_settings
//   row, for attention acks.
//
// ── A PERSISTENT HOME FOR BOTH (issue #140) ──────────────────────────────────
// Acknowledging used to be a one-way door: the item vanished with no record of what
// was cleared, by whom, or when. `buildAckHistory` below reads both `swing_acks` and
// `attention_acks` directly and returns one merged, sorted list — still two separate
// stores (Trap 2 above still applies to how they're WRITTEN), just one shared VIEW for
// reading. It does not fight `pruneAcks`' 120-day aging; it makes that aging answerable
// instead of surprising, by showing every ack still in Supabase, including ones whose
// underlying finding has since resolved.

import { detectSwing, swingItem } from './swing-detect.js';
// businessDate/lastClosedBusinessDay moved to utils/date.js (issue #131 PR review) so a
// UI-layer caller (src/components/PanelControls.js) can use the ABC-cutover-aware "last
// closed day" logic without importing engine/ code. Re-exported here, unchanged signature,
// so this file's existing 13 importers don't need to change.
import { businessDate, lastClosedBusinessDay } from '../utils/date.js';
export { businessDate, lastClosedBusinessDay };
// WARN_GRACE_DAYS/CRIT_GRACE_DAYS reused, not reinvented — see swingFeedFreshness below.
// STREAMS imported too (2026-12-13) so swingFeedFreshness can tell an ALREADY-KNOWN staleness
// (the dar stream's standing QSR_COMPLIANCE_PAUSE) from a genuinely new one — see that function's
// own comment for why this matters.
import { WARN_GRACE_DAYS, CRIT_GRACE_DAYS, STREAMS } from './stream-freshness.js';
// buildSwingFeedFromDs (below) reads current + last-year through the SAME auto-first, matched-day
// per-(loc,day) resolver every vs-LY panel uses, instead of trusting one array's own `lySales`.
import { autoFirstDaily } from './vs-ly.js';

// swingFeedFreshness (below) tracks ds.qsrActSummaryRows specifically — that's stream-freshness.js's
// 'dar' STREAMS entry (dsField:'qsrActSummaryRows'). Looked up BY dsField rather than hardcoded to
// a specific array index, so a future re-ordering of STREAMS can't silently break this lookup.
const DAR_STREAM = STREAMS.find(s => s.dsField === 'qsrActSummaryRows') || null;

export const ACK_SETTING_KEY = 'swing_acks';
export const ATTENTION_ACK_SETTING_KEY = 'attention_acks';

const dKey = (d) => (d instanceof Date ? d : new Date(d)).toISOString().slice(0, 10);

/**
 * Bucket a store's daily rows into complete trailing weeks, most recent last.
 * Only COMPLETE weeks are returned — a partial current week would read as a collapse
 * every single time, which is exactly how an alarm trains people to ignore it.
 */
export function weeklyBuckets(rows = [], { weeks = 8, asOf = null, now = null } = {}) {
  const sorted = [...(rows || [])].filter(r => r && r.date).sort((a, b) => a.date - b.date);
  if (!sorted.length) return [];
  // Only CLOSED business days count. `asOf` is an explicit override for replay/tests and
  // is taken at face value; otherwise everything from the current business date onward is
  // dropped because that day is still accumulating.
  const cutoff = asOf ? dKey(asOf) : null;
  const openDay = businessDate(now || new Date());
  const usable = sorted.filter(r => {
    const k = dKey(r.date);
    return cutoff ? k <= cutoff : k < openDay;
  });

  const out = [];
  for (let i = usable.length; i > 0; i -= 7) {
    const chunk = usable.slice(Math.max(0, i - 7), i);
    if (chunk.length < 7) continue;                       // incomplete week — skip
    const sum = (f) => chunk.reduce((a, r) => a + (r[f] || 0), 0);
    out.push({
      label: dKey(chunk[chunk.length - 1].date),
      cur: sum('sales'), base: sum('lySales'),
      curGuests: sum('gc'), baseGuests: sum('lyGc'),
    });
    if (out.length >= weeks) break;
  }
  return out.reverse();
}

/**
 * Build swing alerts for every store present in the data.
 * `rows` is ds.qsrActSummaryRows (or anything with {loc, date, sales, gc, lySales, lyGc}).
 */
export function buildSwingFeed(rows = [], { storeName = String, asOf = null, now = null, weeks = 8, opts = {} } = {}) {
  const byLoc = {};
  for (const r of (rows || [])) {
    if (!r || !r.loc) continue;
    (byLoc[r.loc] || (byLoc[r.loc] = [])).push(r);
  }
  const out = [];
  for (const loc of Object.keys(byLoc)) {
    const periods = weeklyBuckets(byLoc[loc], { weeks, asOf, now });
    if (periods.length < 2) continue;                     // can't judge a run on one week
    const swing = detectSwing(periods, opts);
    const item = swingItem(loc, swing, storeName);
    if (item) out.push(item);
  }
  // Worst first: critical before watch, then by dollars at stake.
  const SEV = { crit: 3, warn: 2, info: 1 };
  return out.sort((a, b) => (SEV[b.severity] - SEV[a.severity]) ||
                            (Math.abs(b.dollars || 0) - Math.abs(a.dollars || 0)));
}

// ── Current-data swing feed (2026-12-16, owner: "the momentum watch is not current. list Nov 10-17") ──
// ROOT CAUSE (measured by reading the call path, reproduced in dispatch-momentum-watch-current-
// data-2026-12-16.test.js): buildSwingFeed above reads ONE array, ds.qsrActSummaryRows, and takes
// each row's OWN `lySales`/`lyGc`. Since the 2026-11-17 QSRSoft DAR pause the only rows after that
// day are loadQsrActSummary's compliance-pause TAIL (withDarAutoFallback: LifeLenz / dar_rows),
// and those tiers carry NO last-year columns -- `lySales` is 0 on every one of them. weeklyBuckets
// happily buckets those weeks (cur > 0, base 0) and pctSeries then DROPS every week whose base is
// 0, so the newest week that survives is the last one the paused pull stamped with LY: the week
// ending 2026-11-17. detectSwing judges "the end of the series", which is now a month old, and
// emits an item whose window reads Nov 10-17.
// WHY THE FRESHNESS GUARDS (#224/#229) STAYED SILENT: swingFeedFreshness measures the newest row
// DATE in the array. After the 2026-12-15 tail gap-fill the array runs to yesterday, so it reads
// "ok" -- the rows ARE current; it is the LY comparison that is a month old. Neither the 'crit'
// "(frozen data)" grey-out nor the quiet DAR-paused pill can fire on a feed that is fresh but
// whose comparable window is not.
// FIX: resolve cur AND LY per store-day with vs-ly.js's autoFirstDaily (auto DAR -> Sales Ledger ->
// LifeLenz -> manual last-resort; LY = row's own LY -> ledger LY -> the 364-day-back DAR shadow
// ds.qsrActLyRows -> manual shadow), bucket CALENDAR weeks anchored on the last closed business
// day, count a day only when BOTH sides have it (matched-day), and refuse to present a window
// older than SWING_MAX_WINDOW_AGE_DAYS as current. detectSwing/SWING_DEFAULTS are untouched.
export const SWING_MAX_WINDOW_AGE_DAYS = 7;
const _isoAdd = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const _isoDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5);
const _unpad = (l) => { const n = parseInt(l, 10); return isNaN(n) ? String(l) : String(n); };

/** Whole days between a window's last day ('YYYY-MM-DD', swing.to) and the last CLOSED business day. */
export function swingWindowAgeDays(to, { now = null } = {}) {
  if (!to) return null;
  const closed = _isoAdd(businessDate(now || new Date()), -1);
  return _isoDiff(closed, String(to).slice(0, 10));
}

/**
 * Swing alerts from the whole `ds`, current-data aware. Returns
 *   { items, currentRows, suppressedStale }
 * `items`            — same shape as buildSwingFeed's (swingItem), worst first.
 * `currentRows`      — one {loc, date} per store: the newest day that store has a CURRENT value for
 *                      through any auto/manual leg (feed this to swingFeedFreshness).
 * `suppressedStale`  — stores whose newest evaluable window was older than `maxWindowAgeDays`
 *                      and were therefore NOT shown (a month-old window is never presented as current).
 * `evaluable`/`scoped`/`noCurrentWindow` — how many in-scope stores had a recent run of adjacent full
 *                      matched weeks to judge; noCurrentWindow is true when that is none of them.
 * `allowedLocs` (optional Set of unpadded locs) scopes stores (View-As-Role); null = every store.
 */
export function buildSwingFeedFromDs(ds, { storeName = String, now = null, weeks = 8, allowedLocs = null, opts = {}, maxWindowAgeDays = SWING_MAX_WINDOW_AGE_DAYS } = {}) {
  const closed = _isoAdd(businessDate(now || new Date()), -1);          // last CLOSED business day (4am cutover)
  const startKey = _isoAdd(closed, -(weeks * 7 - 1));
  const range = { s: new Date(startKey + 'T00:00:00'), e: new Date(closed + 'T00:00:00') };
  const locs = new Set();
  for (const r of (ds?.qsrActSummaryRows || [])) if (r && r.loc) locs.add(String(r.loc));
  for (const r of (ds?.salesLedgerRows || [])) if (r && r.loc) locs.add(String(r.loc));
  const items = [], currentRows = [];
  let suppressedStale = 0, evaluable = 0, scoped = 0;
  for (const loc of locs) {
    if (allowedLocs && !allowedLocs.has(_unpad(loc))) continue;
    scoped++;
    const sales = autoFirstDaily(ds, loc, range, 'sales');
    const gc = autoFirstDaily(ds, loc, range, 'gc');
    let newest = null;
    for (const k in sales.curByDate) if (!newest || k > newest) newest = k;
    if (newest) currentRows.push({ loc, date: new Date(newest + 'T00:00:00') });
    // Newest -> oldest. A week that fails the matched-day test is a HOLE in the series, not a week to
    // step over: detectSwing counts consecutive entries as consecutive weeks, so skipping a hole would
    // read weeks ending Dec 8 and Nov 24 as "2 weeks running" and the from-to label would span the gap.
    // So the series is the CONTIGUOUS run of matched weeks starting at the newest evaluable one; the
    // first hole ends it. (detectSwing only judges the END of the series, so older weeks past a hole
    // cannot change today's verdict anyway -- cutting them off loses nothing.)
    const periods = [];
    for (let w = 0; w < weeks; w++) {
      const end = _isoAdd(closed, -7 * w);
      let cur = 0, base = 0, curG = 0, baseG = 0, matched = 0, gMatched = 0;
      for (let d = 0; d < 7; d++) {
        const k = _isoAdd(end, -d);
        if (!(sales.curByDate[k] > 0 && sales.lyByDate[k] > 0)) continue;
        cur += sales.curByDate[k]; base += sales.lyByDate[k]; matched++;
        // Guest legs ride the SAME matched days as the sales legs: a guest day only counts on a day the
        // sales legs counted, so the two ratios never describe different days.
        if (gc.curByDate[k] > 0 && gc.lyByDate[k] > 0) { curG += gc.curByDate[k]; baseG += gc.lyByDate[k]; gMatched++; }
      }
      if (matched < 7) {                                                // hole: not a complete matched-day week
        if (periods.length) break;                                      // the run of adjacent weeks ends here
        continue;                                                       // newest week(s) not evaluable yet: keep looking back
      }
      // Guest counts missing on any matched sales day -> no guest figure for the week (never a partial-day ratio).
      if (gMatched < matched) { curG = 0; baseG = 0; }
      periods.push({ label: end, cur, base, curGuests: curG, baseGuests: baseG });
    }
    periods.reverse();                                                  // oldest -> newest
    if (periods.length < 2) continue;                                   // can't judge a run on one week
    // "Evaluable" = a store with a recent enough run of adjacent matched weeks to judge, swing or no swing.
    if (maxWindowAgeDays == null || _isoDiff(closed, periods[periods.length - 1].label) <= maxWindowAgeDays) evaluable++;
    const swing = detectSwing(periods, opts);
    if (!swing) continue;
    if (maxWindowAgeDays != null && _isoDiff(closed, swing.to) > maxWindowAgeDays) { suppressedStale++; continue; }
    const item = swingItem(loc, swing, storeName);
    if (item) items.push(item);
  }
  const SEV = { crit: 3, warn: 2, info: 1 };
  items.sort((a, b) => (SEV[b.severity] - SEV[a.severity]) || (Math.abs(b.dollars || 0) - Math.abs(a.dollars || 0)));
  // noCurrentWindow: stores are in scope but NONE has a recent run of full matched weeks to judge, so an
  // empty `items` means "cannot tell", not "all quiet" -- the UI says so instead of hiding silently.
  return { items, currentRows, suppressedStale, evaluable, scoped, noCurrentWindow: scoped > 0 && evaluable === 0 };
}

/**
 * ── Swing-feed staleness (pure observability — Wren's finding #1, 2026-12-12) ──────────────
 * `buildSwingFeed`/`weeklyBuckets` above read `ds.qsrActSummaryRows` with zero recency check
 * against today. `qsr_daily_activity_rollup` (the table behind that field) has been
 * QSR_COMPLIANCE_PAUSE-paused since 2026-11-17 (stream-freshness.js's STREAMS 'dar' entry) —
 * the array stopped growing that day, so `weeklyBuckets()` has returned the exact same "most
 * recent complete week" on every render since, with nothing distinguishing a frozen alarm from
 * a live one. This does NOT change what the alarm reads or add a fallback source (both are
 * sourcing-authority calls, the owner's alone per memory/plan-data-accuracy-auditor-2026-12-12.md)
 * — it only measures how stale the rows the alarm already reads are, so the UI can say so.
 *
 * Deliberately reuses stream-freshness.js's WARN_GRACE_DAYS/CRIT_GRACE_DAYS (not a new
 * threshold) with cadenceDays:1 — the same convention stream-freshness.js's own 'dar' STREAMS
 * entry would use for this exact dsField if it weren't flagged `paused` there (a different,
 * deliberate-silence concept — see that file's header — that has no bearing on whether THIS
 * alarm's own underlying rows are fresh enough to trust right now).
 *
 * `rows` is the same array the alarm itself reads (ds.qsrActSummaryRows, already loc-scoped by
 * the caller if applicable). Returns null when `rows` is empty (nothing loaded this session —
 * no verdict, same "not yet loaded" contract streamFreshness() uses), else
 * { latestDate, staleDays, severity, explainedByPause, pausedReason }, severity one of
 * 'ok' | 'warn' | 'crit'.
 *
 * ── explainedByPause (2026-12-13) ────────────────────────────────────────────────────────────
 * Owner, live, looking at this exact banner: "we need to account for the fact that will remain
 * that way until and if i can resolve auto pulls from qsrsoft. until then, no need to show that
 * constantly." The staleness math above has no opinion on WHY the feed is stale — it's a pure
 * measurement, same as before. `explainedByPause` is the answer to a different question: is this
 * particular staleness already a known, owner-acknowledged standing condition (the dar stream's
 * `paused:true` flag in stream-freshness.js's STREAMS, QSR_COMPLIANCE_PAUSE) rather than a new,
 * unexplained break? The UI layer (SwingAlarm.js) reads this to decide loud-banner vs quiet-badge
 * — this function doesn't downshift anything itself, it just names the fact the UI downshifts on.
 * Read directly off DAR_STREAM's live `paused`/`pausedReason` fields (not cached/snapshotted) —
 * the day the owner resolves the QSRSoft pause and that flag flips back to false, this flips back
 * to loud with zero code change here, same as the rest of this file's "measure it don't assume
 * it stays true" discipline.
 */
export function swingFeedFreshness(rows = [], { now = null } = {}) {
  let latestMs = null;
  for (const r of (rows || [])) {
    if (!r || !r.date) continue;
    const ms = (r.date instanceof Date ? r.date : new Date(r.date)).getTime();
    if (isNaN(ms)) continue;
    if (latestMs === null || ms > latestMs) latestMs = ms;
  }
  if (latestMs === null) return null;
  const closed = lastClosedBusinessDay(now || new Date());
  const staleDays = Math.floor((closed.getTime() - latestMs) / 864e5);
  const cadenceDays = 1; // same daily cadence as the paused 'dar' STREAMS entry
  const warnAt = cadenceDays + WARN_GRACE_DAYS;
  const critAt = cadenceDays + CRIT_GRACE_DAYS;
  const severity = staleDays > critAt ? 'crit' : staleDays > warnAt ? 'warn' : 'ok';
  const paused = !!(DAR_STREAM && DAR_STREAM.paused);
  return {
    latestDate: new Date(latestMs), staleDays, severity,
    explainedByPause: paused,
    pausedReason: paused ? DAR_STREAM.pausedReason : null,
  };
}

const defaultAckKey = (item) => item ? `${item.loc}:${item.swing?.to || ''}:${item.severity}` : '';

/** Stable key for one acknowledgement. Changes when the situation changes.
 *  `keyFn` lets a second ack domain key on something other than the swing shape —
 *  see the module doc above. Swing callers pass nothing and get the original key. */
export function ackKey(item, keyFn = defaultAckKey) {
  return keyFn(item);
}

/** Split a feed into what still needs attention and what's been acknowledged. */
export function partitionAcked(items = [], acks = {}, keyFn = defaultAckKey) {
  const pending = [], acked = [];
  for (const i of (items || [])) {
    (acks && acks[keyFn(i)] ? acked : pending).push(i);
  }
  return { pending, acked };
}

/** Items that must block until explicitly acknowledged. */
export const blocking = (items = [], acks = {}) =>
  partitionAcked(items, acks).pending.filter(i => i.requiresAck);

/**
 * Record an acknowledgement. Returns the NEW acks object (never mutates), so callers
 * can persist and set state from one value.
 */
export function acknowledge(acks = {}, item, who = null, keyFn = defaultAckKey) {
  const k = keyFn(item);
  if (!k) return acks;
  return { ...(acks || {}), [k]: { at: new Date().toISOString(), by: who || null } };
}

/**
 * Drop acknowledgements for situations that no longer exist, so the store doesn't grow
 * without bound. Anything older than `maxAgeDays` goes regardless.
 */
export function pruneAcks(acks = {}, liveItems = [], { maxAgeDays = 120, keyFn = defaultAckKey } = {}) {
  const live = new Set((liveItems || []).map(keyFn));
  const cutoff = Date.now() - maxAgeDays * 864e5;
  const out = {};
  for (const [k, v] of Object.entries(acks || {})) {
    const at = v && v.at ? Date.parse(v.at) : 0;
    if (live.has(k) || at > cutoff) out[k] = v;
  }
  return out;
}

/**
 * One merged, sorted acknowledgement history across BOTH ack domains (issue #140 — "a
 * persistent home for acknowledged items," Needs Attention). Built by reading the raw acks
 * blobs directly, not by cross-referencing the live feeds first — an ack whose underlying
 * finding has since resolved still shows up here (with a `resolved:true` flag) until
 * pruneAcks ages it out at `maxAgeDays` (120 by default, unchanged — the request was to make
 * that aging answerable, not to fight it).
 *
 * Swing keys are always parseable: `${loc}:${week}:${severity}`, one producer, one stable
 * shape (see `defaultAckKey` above) — used directly as a fallback "what" description when the
 * swing itself is no longer live. Attention keys are opaque per-detector ids
 * (`finding-${loc}-${rule}`, `fob-${loc}`, `stale`, ...) with no single safely-parseable shape
 * across every detector; a resolved attention ack falls back to showing the raw id rather than
 * guessing a store from it, which would risk silently misattributing an old ack to the wrong
 * store — the exact class of surprise this feature exists to remove, not reintroduce.
 *
 * `swingItems`/`attentionItems` (today's live feeds) are used ONLY to enrich a still-live
 * entry's row with its real title/severity — a row never depends on a live match to appear.
 */
export function buildAckHistory({ swingAcks = {}, attentionAcks = {}, swingItems = [], attentionItems = [], storeName = String } = {}) {
  const bySwingKey = new Map((swingItems || []).map(i => [ackKey(i), i]));
  const byAttnKey = new Map((attentionItems || []).map(i => [i && i.id, i]));

  const rows = [];

  for (const [key, meta] of Object.entries(swingAcks || {})) {
    const [loc, week, severity] = key.split(':');
    const live = bySwingKey.get(key);
    rows.push({
      key: 'swing:' + key, source: 'swing', loc: loc || null,
      storeName: loc ? storeName(loc) : null,
      what: (live && (live.title || live.detail)) || `Sales swing — week ending ${week}`,
      severity: (live && live.severity) || severity || null,
      resolved: !live,
      at: (meta && meta.at) || null, by: (meta && meta.by) || null,
    });
  }

  for (const [key, meta] of Object.entries(attentionAcks || {})) {
    const live = byAttnKey.get(key);
    rows.push({
      key: 'attention:' + key, source: 'attention', loc: (live && live.loc) || null,
      storeName: (live && live.loc) ? storeName(live.loc) : null,
      what: (live && (live.title || live.detail)) || key,
      severity: (live && live.severity) || null,
      resolved: !live,
      at: (meta && meta.at) || null, by: (meta && meta.by) || null,
    });
  }

  rows.sort((a, b) => (Date.parse(b.at || 0) || 0) - (Date.parse(a.at || 0) || 0));
  return rows;
}
