// @ts-nocheck
// ── Alert quality: ONE usability filter, ONE dedupe, ONE ranking, ONE card shape ────────────────────
// Card req-1797365100007 ("Alert quality, before any alert reaches a store role"). Seen on v6.146:
// a cash card per store with the same canned sentence, 22 stores under Needs Attention, a bell at
// "99+", a Daily Brief with 33 flags where every store read "OEPE 0s".
//
// Every surface that lists alerts reads THIS file instead of keeping its own copy:
//   - Needs You Today + Needs Attention  -> attention-feed.js's buildAttentionFeed() calls
//                                           prepareAlerts() on the merged detector output
//   - Needs You Today's five cards       -> topAlertsFor()
//   - Daily Brief                        -> dedupeBriefFlags() (same causeOf()/rank, brief flag shape)
//   - the bell                           -> dedupeNotifications() (same rule: one row per cause)
//
// The rules, in the order they run:
//   (e) isUsableAlert  — a card never fires on a value that came from a thin window (fewer than
//                        MIN_COVERAGE_DAYS real days behind it), a fallback window, a feed that has
//                        gone quiet, or an input the finding rules themselves flagged implausible.
//   (a) dedupeAlerts   — one card per store per ROOT CAUSE (causeOf). The best item of a group wins
//                        (severity, then dollars); the rest are folded into `merged`, not shown.
//   (b) rankByDollars  — dollars at stake, largest first. Severity only breaks a tie, and an alert
//                        with no honest dollar figure sorts after every one that has one (it is
//                        never given an invented number to climb the list).
//   (c) topAlertsFor   — at most MAX_CARDS_PER_USER cards, plus the count behind a "see all" link. A
//                        critical with no dollar figure always gets one of those slots (owner 2026-12-17).
//   (d) actionFor      — every card carries ONE thing a GM can do today.

export const MAX_CARDS_PER_USER = 5;
// Same floor cash-integrity.js (CASH_OS_MIN_DAYS) and the v6.132 coverage guard use: fewer real
// days than this is "not enough to judge".
export const MIN_COVERAGE_DAYS = 5;

const SEV = { crit: 3, warn: 2, info: 1 };
const unpad = (l) => { const s = String(l == null ? '' : l); return s.replace(/^0+/, '') || s; };

// ── Root causes ─────────────────────────────────────────────────────────────────────────────────
// A "cause" is what a GM would go and look at, not which detector noticed it. Two detectors that
// point at the same thing in the same store (a cash over/short finding AND a deposit-shortfall
// finding; the OEPE finding AND the slow-drive-thru detector) are one card.
const RULE_CAUSE = {
  // cash
  cashOS: 'cash', cashOSUnverified: 'cash', deposit: 'cash', pettyCash: 'cash',
  // register / POS activity
  tRedAfter: 'register', compound: 'register', r2p: 'register', posOver: 'register', discounts: 'register',
  // drive-thru speed
  oepe: 'speed', oepeTrend: 'speed', oepeRecord: 'speed', r2pDineIn: 'speed', parking: 'speed', tolKvst: 'speed',
  // labor
  labor: 'labor', laborTrend: 'labor', overtime: 'labor', tpph: 'labor', tolCrewlbr: 'labor',
  // scheduling
  floorCrit: 'scheduling', floorWatch: 'scheduling',
  // food cost
  tolBaseFd: 'food-cost', tolFob: 'food-cost', tolFobTot: 'food-cost', tolCompW: 'food-cost',
  tolRawW: 'food-cost', tolCond: 'food-cost', tolEmpMl: 'food-cost', tolStatV: 'food-cost',
  // sales
  salesCrit: 'sales', salesWatch: 'sales',
};
// attention-feed.js detector ids are `<prefix>-<loc>...`.
const ID_PREFIX_CAUSE = [
  ['fobtgt-', 'food-cost'], ['fob-', 'food-cost'], ['dt-', 'speed'], ['ly-', 'sales'],
  ['gc-', 'traffic'], ['trafficdiv-', 'traffic'], ['csat-', 'guest-voice'],
  ['fs-', 'food-safety'], ['visit-', 'visit-readiness'], ['opp-', 'opportunity'],
  ['xfer-', 'inventory-transfer'], ['wrin-', 'inventory-wrin'], ['erosion-', 'competitive'],
  ['calgap-', 'forecast'], ['exc-', 'count-exception'],
];
// morning-brief.js rule ids.
const BRIEF_CAUSE = {
  CASH_OS: 'cash',
  DRAWER_OPENS: 'register', REFUND_OVERRING: 'register', TRED_SPIKE: 'register',
  GC_SALES_DIVERGE: 'traffic',
  STAFFED_SLOW: 'speed', STAFFED_NO_PARK: 'speed', KVS_USAGE_LOW: 'speed', DAYPART_OEPE: 'speed',
  TIMER_GAMING: 'timer-integrity',
  FOOD_COST_HIGH: 'food-cost', SMG_OSAT_LOW: 'guest-voice',
};

/** The root-cause key for an attention-feed item, a finding, or (via .briefId) a brief flag. */
export function causeOf(item) {
  if (!item) return 'other';
  if (item.cause) return item.cause;
  if (item.briefId && BRIEF_CAUSE[item.briefId]) return BRIEF_CAUSE[item.briefId];
  if (item.rule && RULE_CAUSE[item.rule]) return RULE_CAUSE[item.rule];
  const id = String(item.id || '');
  const fm = /^finding-[^-]*-(.+)$/.exec(id);              // findingsToFeedItems ids: finding-<loc>-<rule>
  if (fm && RULE_CAUSE[fm[1]]) return RULE_CAUSE[fm[1]];
  for (const [pre, c] of ID_PREFIX_CAUSE) if (id.startsWith(pre)) return c;
  if (item.category === 'Integrity' && /recount|count/i.test(String(item.title || ''))) return 'inventory-count';
  return 'other:' + (id || item.title || '?');             // unknown = its own cause: never merged away
}

// ── (e) usability: no card on a fallback week, a thin window, or a missing feed ─────────────────
/**
 * False when the item's own `basis` says the number behind it is not trustworthy enough to put in
 * front of a store role: `basis.thin` (fewer than MIN_COVERAGE_DAYS real days resolved),
 * `basis.fallback` (the window silently fell back from the one asked for), `basis.missing` (the feed
 * has gone quiet), `basis.unverified` (a stored value that fails its own verification, e.g. the
 * cash_os_pct masked zero). Also false for a `suspect` item (an input that looked implausible
 * before finding-rules.js capped it): a capped number is still a made-up number.
 * An item with no `basis` is trusted (detectors that gate their own inputs set none).
 */
export function isUsableAlert(item) {
  if (!item) return false;
  if (item.suspect) return false;
  const b = item.basis;
  if (!b) return true;
  return !(b.thin || b.fallback || b.missing || b.unverified);
}

// ── (a) one card per store per root cause ───────────────────────────────────────────────────────
// A rule that IS the one shared evaluator for its cause always speaks for that cause: cash over/short is
// answered once, by cash-integrity.js (settled Operations Report first, owner ruling 2026-12-15). A
// second cash-flavoured finding (a deposit shortfall) is folded into that card, never allowed to replace
// it just because its own dollar estimate is bigger.
const AUTHORITY_RULES = new Set(['cashOS', 'cashOSUnverified']);
const _authority = (it) => {
  const fm = /^finding-[^-]*-(.+)$/.exec(String(it.id || ''));
  const rule = it.rule || (fm && fm[1]);
  return AUTHORITY_RULES.has(rule) ? 1 : 0;
};
const _better = (a, b) => (_authority(b) - _authority(a))
  || (SEV[b.severity] || 0) - (SEV[a.severity] || 0)
  || Math.abs(b.dollars || 0) - Math.abs(a.dollars || 0);

/**
 * Collapse items that share (store, cause). The winner keeps its own fields and gains
 * `merged: [{id,title,severity,dollars}]` (the losers) and `mergedCount`. Dollars are NOT summed:
 * two detectors describing one problem must not double the money. Store-less items (district data
 * health etc.) are keyed on their own id, so they only collapse with an identical id.
 */
export function dedupeAlerts(items = []) {
  const groups = new Map(), order = [];
  for (const it of (items || [])) {
    if (!it) continue;
    const key = it.loc != null ? unpad(it.loc) + '|' + causeOf(it) : 'id|' + (it.id || it.title);
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key).push(it);
  }
  return order.map(key => {
    const g = groups.get(key).slice().sort(_better);
    const [win, ...rest] = g;
    const merged = rest.filter(r => r.id !== win.id).map(r => ({ id: r.id, title: r.title, severity: r.severity, dollars: r.dollars || 0 }));
    return merged.length ? { ...win, cause: causeOf(win), merged, mergedCount: merged.length } : { ...win, cause: causeOf(win) };
  });
}

// ── (b) rank by dollars at stake ────────────────────────────────────────────────────────────────
export function rankByDollars(items = []) {
  // A store-less CRITICAL is data health ("sales data is 20 days old"): every dollar figure below it is
  // suspect until it is fixed, so it leads. It is the only exception to dollars-first.
  const pinned = (it) => (!it.loc && it.severity === 'crit' ? 1 : 0);
  return (items || []).filter(Boolean).slice().sort((a, b) => {
    if (pinned(a) !== pinned(b)) return pinned(b) - pinned(a);
    const da = Math.abs(a.dollars || 0), db = Math.abs(b.dollars || 0);
    if ((da > 0) !== (db > 0)) return db > 0 ? 1 : -1;     // a real dollar figure always outranks none
    return (db - da) || ((SEV[b.severity] || 0) - (SEV[a.severity] || 0)) || String(a.id).localeCompare(String(b.id));
  });
}

// ── (d) one action a GM can do today ────────────────────────────────────────────────────────────
// Restaurant words, one sentence, doable inside the store today. Per-cause defaults; a detector can
// set item.action itself and that wins.
const ACTION_BY_CAUSE = {
  cash: 'Count the safe and the last three deposits against the Operations Report before close tonight.',
  register: 'Pull the register audit for the flagged shift and ask the manager on duty about each void and refund.',
  speed: 'Put your best person on the drive-thru window for the next rush and check the pull-forward lane.',
  labor: 'Compare tomorrow\'s schedule to the sales forecast and cut or move hours where the two disagree.',
  scheduling: 'Add the floor-manager hours to the schedule so the labor math is right before you cut anyone.',
  'food-cost': 'Weigh the top three waste items on tonight\'s close and log them.',
  sales: 'Walk the daypart that is behind last year with your shift lead and pick one fix for tomorrow.',
  traffic: 'Check the last week\'s promos and the drive-thru line at lunch; guest counts are the problem, not price.',
  'guest-voice': 'Read this week\'s unhappy-guest comments with the crew at the next huddle and pick one to fix.',
  'food-safety': 'Walk the holding and cooling logs with the manager on duty today.',
  'visit-readiness': 'Run the shift-lead visit walk-through at the weakest area before the next graded visit.',
  opportunity: 'Open the opportunity breakdown and choose the single biggest line to fix this week.',
  'inventory-transfer': 'Call the neighbor store and offer the overstocked items before they expire.',
  'timer-integrity': 'Watch the drive-thru timer for a full rush and compare it to the clock on the wall.',
  'count-exception': 'Confirm the count was redone on the standard day.',
  'inventory-count': 'Recount the flagged items with a second person.',
  forecast: 'Review the forecast against what you actually sold last week and adjust.',
  competitive: 'Drive by the competitor and check for a new deal.',
};
export function actionFor(item) {
  if (!item) return null;
  if (item.action) return item.action;
  if (item.kind === 'coaching-review') return 'Open the coaching review and log whether the number moved.';
  if (item.id === 'stale') return 'Open Data Health and re-run the stalled pull.';
  return ACTION_BY_CAUSE[causeOf(item)] || null;
}

/** First two sentences of a detail (what happened, the number, the target) without the prose tail. */
export function shortWhat(detail, max = 200) {
  const s = String(detail || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  // sentence break = end punctuation followed by whitespace, so "18.00%" and "$1,200" never split
  const parts = s.split(/(?<=[.!?])\s+/);
  let out = '';
  for (const p of parts.slice(0, 2)) { if (out && (out + ' ' + p).length > max) break; out = out ? out + ' ' + p : p; }
  return out.length > max ? out.slice(0, max - 1).trimEnd() + '…' : out;
}

/** The whole pipeline over a merged detector list: usable -> deduped. (Ranking is applied by callers.) */
export function prepareAlerts(items = []) {
  return dedupeAlerts((items || []).filter(isUsableAlert));
}

// ── (c') critical floor ──────────────────────────────────────────────────────────────────────────
// Owner 2026-12-17: a CRITICAL alert with no dollar figure (a food-safety miss, say) must never fall
// behind the "see all" link just because it has no honest dollar number. rankByDollars still puts it
// after every dollared alert in the full list; here, every undollared critical is guaranteed a slot in
// the top `cap`, displacing the lowest-ranked NON-critical cards. Only if criticals alone outnumber
// `cap` does one go behind the link (then the dollared criticals keep their rank order first).
export function pickWithCriticalFloor(ranked = [], cap = MAX_CARDS_PER_USER) {
  const top = ranked.slice(0, cap);
  const missing = ranked.slice(cap).filter(i => i.severity === 'crit' && !(Math.abs(i.dollars || 0) > 0));
  if (!missing.length) return top;
  const out = top.slice();
  for (const crit of missing) {
    let j = -1;
    for (let k = out.length - 1; k >= 0; k--) if (out[k].severity !== 'crit') { j = k; break; }
    if (j < 0) break;               // every slot is already a critical
    out.splice(j, 1);
    out.push(crit);
  }
  return out;
}

// ── (c) the top-N card list every card surface reads ────────────────────────────────────────────
/**
 * @param {{ items:Array, locs?:string[], isAcked?:(item)=>boolean }} scope
 *   items  — a feed built by buildAttentionFeed() (already usable-filtered + deduped; re-run here so a
 *            caller handing in a raw list still gets the rules)
 *   locs   — optional store scope (padded or unpadded). Store-less items always stay (district-wide).
 *   isAcked — optional predicate for items the viewer already dismissed
 * @param {number} [n=MAX_CARDS_PER_USER]
 * @returns {{ cards:Array<{...item, what:string, action:string}>, total:number, hidden:number }}
 *   cards  — the top n by dollars at stake, every undollared critical guaranteed a slot; total — how many alerts pass the rules; hidden — total - cards
 *            (what the "see all" link opens).
 */
export function topAlertsFor(scope = {}, n = MAX_CARDS_PER_USER) {
  const allow = scope.locs ? new Set(scope.locs.map(unpad)) : null;
  let items = prepareAlerts(scope.items || []);
  if (allow) items = items.filter(i => i.loc == null || allow.has(unpad(i.loc)));
  if (scope.isAcked) items = items.filter(i => !scope.isAcked(i));
  const ranked = rankByDollars(items);
  const cap = Math.max(0, Number.isFinite(n) ? n : MAX_CARDS_PER_USER);
  const cards = pickWithCriticalFloor(ranked, cap).map(i => ({ ...i, what: shortWhat(i.detail), action: actionFor(i) }));
  return { cards, total: ranked.length, hidden: Math.max(0, ranked.length - cards.length) };
}

// ── Daily Brief: same cause map, same winner rule, brief flag shape ─────────────────────────────
// A brief flag is { id (rule id), severity:'RED'|'AMBER', headline, detail, action, ... }. One flag per
// cause per store; the winner is RED over AMBER, then the larger `dollars` (set where the rule has an
// honest figure).
export function dedupeBriefFlags(flags = []) {
  const sev = (f) => (f.severity === 'RED' ? 2 : 1);
  const byCause = new Map(), order = [];
  for (const f of (flags || [])) {
    if (!f) continue;
    const c = causeOf({ briefId: f.id });
    const key = c.startsWith('other:') ? 'id|' + f.id : c;
    if (!byCause.has(key)) { byCause.set(key, []); order.push(key); }
    byCause.get(key).push(f);
  }
  return order.map(key => {
    const g = byCause.get(key).slice().sort((a, b) => (sev(b) - sev(a)) || (Math.abs(b.dollars || 0) - Math.abs(a.dollars || 0)));
    const [win, ...rest] = g;
    return rest.length ? { ...win, cause: key, merged: rest.map(r => ({ id: r.id, name: r.name, headline: r.headline })) } : { ...win, cause: key };
  });
}

// ── Bell: one row per cause, count == the rows that survive ─────────────────────────────────────
/** `resolve_key` is the producer's own identity for "the same condition" (autoClearAppNotifications keys on
 *  it too). Rows that carry one collapse per (type, store, resolve_key); a row with none is a distinct event
 *  (a Time Off decision, a panel-ownership note) and is never merged on a guess. */
export function notificationDedupeKey(row) {
  if (!row.resolve_key) return 'id|' + row.id;
  return [row.type || '', row.loc == null ? '' : unpad(row.loc), row.resolve_key].join('|');
}
/** Collapse UNREAD rows that share a notificationDedupeKey into the newest one (already-read rows are never
 *  touched, so what the list shows and what the badge counts cannot diverge). The survivor carries
 *  `_dupeIds` -- the ids it stands for -- so reading or dismissing it settles all of them. */
export function dedupeNotifications(rows = []) {
  const best = new Map();
  for (const r of (rows || [])) {
    if (!r || r.read_at || !r.resolve_key) continue;
    const k = notificationDedupeKey(r);
    const cur = best.get(k);
    if (!cur || new Date(r.created_at || 0) > new Date(cur.created_at || 0)) best.set(k, r);
  }
  const dupes = new Map();
  for (const r of (rows || [])) {
    if (!r || r.read_at || !r.resolve_key) continue;
    const w = best.get(notificationDedupeKey(r));
    if (w && w !== r) { if (!dupes.has(w)) dupes.set(w, []); dupes.get(w).push(r.id); }
  }
  return (rows || []).filter(r => r && (r.read_at || !r.resolve_key || best.get(notificationDedupeKey(r)) === r))
    .map(r => (dupes.has(r) ? { ...r, _dupeIds: dupes.get(r) } : r));
}
