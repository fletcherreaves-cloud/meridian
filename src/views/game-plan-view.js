// @ts-nocheck
// Game Plan — the new front-facing GM/SM/AM/DM home screen (owner request 2026-11-07, following
// the "Four Decks" mockup exploration: "I would maybe say create a new set of main overlay. Keep
// the other intact and make it optional for users, but make this the front facing version.").
//
// Renders from the SAME role-voice items/summary curated-home.js already computes (no second
// data engine, no fabricated content) plus one real addition: a trailing 7-closed-business-day
// sales-vs-plan trend + a matched-day vs-LY "win" read (src/engine/game-plan.js). Every number
// on this screen is real or it doesn't render -- a zero-item day gets an honest all-clear, a flat
// or negative week gets no celebration, a day with no plan data gets no fabricated percentage.
import * as React from 'react';
import { withAlpha, f$ } from '../utils/fmt.js';
import { dKey } from '../utils/date.js';
import { computeGamePlanWeek, gamePlanActions, RULE_PANEL, RULE_PANEL_LABEL, RULE_PANEL_PARAMS } from '../engine/game-plan.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

const SEV_COLOR = { RED: 'var(--crit,#f43f5e)', AMBER: 'var(--amber,#f59e0b)' };

// Each store chip deep-links to that SPECIFIC store's finding when a real loc is available and
// the rule has a real destination panel -- owner ask 2026-12-13: "can we take users to specific
// events to speed up the click to deep dive... point them to the exact issue without them having
// to search or dig deeper. If they are going to do that they might as well stay in QSRSoft."
// Shared (exported) rather than duplicated because both curated-home.js's own store-chip list
// (ItemCard) and bridge-view.js's (TodaysPatternCard) need the exact same behavior, and neither
// file can import it from the other -- curated-home.js already imports BridgeFormat FROM
// bridge-view.js, so the reverse import would be circular (same reason RULE_PANEL/
// RULE_PANEL_LABEL live in engine/game-plan.js rather than either view file). This file imports
// neither of those two, so it's a safe shared home. Falls back to a plain (non-interactive) tag
// exactly as before when a real loc/destination panel doesn't resolve (no panel for this rule,
// no onNav, or an older/fixture item with no storesAffectedLocs) -- never a dead click target.
export function StoreChip({ name, loc, ruleId, onNav, color, bg }) {
  const panelId = RULE_PANEL[ruleId];
  const clickable = !!(onNav && panelId && loc);
  const style = {
    fontSize: 10.5, fontWeight: 600, padding: '2px 8px', borderRadius: 999,
    background: bg, color,
  };
  if (!clickable) return span({ key: name, style }, name);
  return h('button', {
    key: name, type: 'button',
    onClick: (e) => { e.stopPropagation(); onNav(panelId, { ...RULE_PANEL_PARAMS[ruleId], loc }); },
    title: `Go to ${name}'s ${RULE_PANEL_LABEL[panelId]} finding →`,
    style: { ...style, border: 'none', cursor: 'pointer', fontFamily: 'inherit' },
  }, name);
}

function greeting() {
  const hr = new Date().getHours();
  return hr < 11 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}

// Daybreak pass (2026-12-10): this card's "small uppercase label above a big bold title" shape
// is close to `Eyebrow`+`PageTitle` at a glance, but checked and declined on three real
// differences, not just one: (1) the label is SEVERITY-colored (crit/amber/good), carrying real
// meaning `Eyebrow`'s fixed `var(--text3)` can't represent (same reason `StatTile` above was
// declined); (2) the title uses a responsive `clamp(17px,2.6vw,21px)` size at weight 700, not a
// plain px number at weight 800 -- `PageTitle`'s `size` prop (added for the AAG hero-title pass)
// takes a number, not a clamp() string, and stretching it to accept one for this single caller
// would be the kind of prop-per-caller creep this dispatch's discipline warns against; (3) it's a
// semantic `<h2>`, and `PageTitle` always renders a `<div>` -- swapping it would be a real (if
// small) heading-semantics regression. Same three differences apply to `TodaysPatternCard` in
// bridge-view.js, which shares this exact shape -- not re-explained there, this comment covers
// both.
function PriorityCard({ item, weekData, onNav }) {
  if (item) {
    return div({ style: {
      background: 'linear-gradient(155deg, var(--surf3,#1f2430), var(--surf2,#17202d))',
      border: '1px solid ' + withAlpha(SEV_COLOR[item.severity] || 'var(--amber)', '45'),
      borderRadius: 'var(--rl,16px)', padding: '22px 24px', color: 'var(--text,#fff)',
      display: 'flex', flexDirection: 'column', gap: 10,
    } },
      span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase',
        color: SEV_COLOR[item.severity] || 'var(--amber)' } }, "Today's one thing"),
      h('h2', { style: { margin: 0, fontSize: 'clamp(17px,2.6vw,21px)', fontWeight: 700, lineHeight: 1.35,
        color: 'var(--text,#fff)' } }, item.headline),
      item.detail && div({ style: { fontSize: 13.5, lineHeight: 1.6, color: 'var(--text2,#c9bfa8)', maxWidth: '52ch' } }, item.detail),
      item.storesAffected?.length > 0 && div({ style: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 } },
        item.storesAffected.map((s, i) => h(StoreChip, {
          key: s, name: s, loc: item.storesAffectedLocs?.[i], ruleId: item.ruleId, onNav,
          color: 'var(--text,#fff)', bg: withAlpha(SEV_COLOR[item.severity] || 'var(--amber)', '20'),
        }))),
    );
  }
  // All-clear -- a real, honest fallback, never an invented problem.
  const vs = weekData.vsLYPct;
  const vsLine = vs != null
    ? `You're running ${vs >= 0 ? '+' : ''}${vs.toFixed(1)}% vs last year this week (${weekData.rangeLabel}).`
    : null;
  return div({ style: {
    background: 'linear-gradient(155deg, var(--surf3,#1f2430), var(--surf2,#17202d))',
    border: '1px solid var(--bdr,#2a303d)', borderRadius: 'var(--rl,16px)', padding: '22px 24px',
    display: 'flex', flexDirection: 'column', gap: 8,
  } },
    span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase',
      color: 'var(--good,#10b981)' } }, 'Nothing flagged today'),
    h('h2', { style: { margin: 0, fontSize: 'clamp(17px,2.6vw,21px)', fontWeight: 700, color: 'var(--text,#fff)' } },
      'Steady as she goes — keep doing what’s working.'),
    vsLine && div({ style: { fontSize: 13.5, color: 'var(--text2,#c9bfa8)' } }, vsLine),
  );
}

// Owner feedback (2026-11-11): "Your Week So Far" was color-only (a GM seeing olive-vs-green
// squares with no key has no idea what the colors mean, and the %-of-plan number only ever
// existed in a hover title, invisible on a touch device). Three additions, all derived straight
// from weekData.bars -- no new data source, no fabricated commentary:
//   1. weekStory() -- a one-line, honest rollup ("4 of 6 days at/above plan"), never invented
//      when there's nothing real to say (a single-day week, or no plan data, says nothing extra).
//   2. The %-of-plan number rendered directly under each bar, not just on hover.
//   3. A 3-swatch legend naming what the colors mean, once, above the bars.
const BAR_COLOR = pct => pct == null ? 'var(--bdr2,#4d4435)' : pct >= 100 ? 'var(--good,#10b981)' : pct >= 90 ? 'var(--amber,#f59e0b)' : 'var(--crit,#f43f5e)';

function weekStory(bars) {
  const real = bars.filter(b => b.pct != null);
  if (real.length < 2) return null; // one data point isn't a "story" yet
  const onPlan = real.filter(b => b.pct >= 100).length;
  const worst = real.reduce((a, b) => (b.pct < a.pct ? b : a));
  let line = `${onPlan} of ${real.length} day${real.length === 1 ? '' : 's'} at or above plan`;
  if (worst.pct < 90) line += `, worst was ${worst.label} at ${Math.round(worst.pct)}% of plan`;
  return line;
}

// Daybreak pass (2026-12-10): checked against `StatusPill` and declined. This is a static LEGEND
// (3 fixed entries explaining what the bar colors below mean), not a status badge rendered on a
// specific row of data -- each entry is a bare dot + plain text, never inside a pill background,
// which is a different, already-established "legend key" idiom from `StatusPill`'s "colored text
// inside a tinted pill" shape. Forcing a pill here would misrepresent a legend as a result.
function WeekLegend() {
  const items = [['var(--good,#10b981)', 'At/above plan'], ['var(--amber,#f59e0b)', 'Close (90–99%)'], ['var(--crit,#f43f5e)', 'Behind plan']];
  return div({ style: { display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 10 } },
    items.map(([color, label]) => span({ key: label, style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.5, color: 'var(--text3,#958975)' } },
      span({ style: { width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 } }), label)));
}

// Owner feedback (2026-11-11): a blank "Nothing to show yet" for however many days the
// trailing week has no real data is wasted real estate -- a rolling lookback (same metricSeries()
// helper, just a longer window; see computeGamePlanWeek's `fallback`) fills the space with one
// real, honest number instead. Only when EVEN THAT comes back empty is there genuinely nothing on
// file yet, and the plain empty state is the honest thing to show.
function WeekFallback({ fallback }) {
  if (!fallback) {
    return div({ style: { fontSize: 12.5, color: 'var(--text3,#958975)', padding: '10px 0' } },
      'Nothing to show yet — check back after a day or two of sales.');
  }
  return div({ style: { padding: '6px 0' } },
    div({ style: { fontSize: 11.5, color: 'var(--text3,#958975)' } },
      `Not enough days yet for a weekly trend — here's the last ${fallback.days} day${fallback.days === 1 ? '' : 's'} instead:`),
    div({ style: { fontSize: 20, fontWeight: 700, color: 'var(--text,#fff)', marginTop: 6 } },
      f$(fallback.totalSales) + (fallback.pct != null ? ' · ' + Math.round(fallback.pct) + '% of plan' : '')),
  );
}

function WeekBars({ weekData }) {
  if (!weekData.bars.length) {
    return h(WeekFallback, { fallback: weekData.fallback });
  }
  const story = weekStory(weekData.bars);
  return div(null,
    h(WeekLegend),
    div({ style: { display: 'flex', alignItems: 'flex-end', gap: 7, height: 64 } },
      weekData.bars.map(b => div({ key: b.dk, style: { flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%' } },
        div({ title: b.pct != null ? Math.round(b.pct) + '% of plan' : 'No plan data',
          style: { background: BAR_COLOR(b.pct), borderRadius: '5px 5px 0 0',
            height: (b.pct == null ? 4 : Math.max(6, Math.min(100, b.pct * 0.72))) + '%' } })))),
    div({ style: { display: 'flex', gap: 7, marginTop: 6 } },
      weekData.bars.map(b => span({ key: b.dk, style: { flex: 1, textAlign: 'center', fontSize: 10.5, fontWeight: 800, color: BAR_COLOR(b.pct) } },
        b.pct != null ? Math.round(b.pct) + '%' : '—'))),
    div({ style: { display: 'flex', gap: 7, marginTop: 2 } },
      weekData.bars.map(b => span({ key: b.dk, style: { flex: 1, textAlign: 'center', fontSize: 10, fontWeight: 700, color: 'var(--text3,#958975)' } }, b.label))),
    story && div({ style: { fontSize: 11.5, color: 'var(--text3,#958975)', marginTop: 10 } }, story),
  );
}

// Owner feedback (2026-11-11): these items had no drill-through at all (just text), and the
// square markers were purely decorative. Two real additions, same underlying `items` (no new
// data): (1) a "Go to X ->" link reusing RULE_PANEL -- the exact mapping ItemCard's own DrillLink
// already uses elsewhere in Curated Home, not a second one; (2) the square becomes a real,
// clickable "reviewed" checkbox. Persisted to localStorage, keyed by item id + TODAY's date (dKey)
// so it reflects this run of the list, not a stale check from a prior day the same rule also
// fired on -- these items' own `id` (loc+ruleId) is not date-scoped, so a bare per-id key would
// wrongly show as already-reviewed the next time the same rule flags. Clicking the checkbox
// toggles it directly; clicking through to the real panel also marks it reviewed (drilling in
// counts as reviewing), matching the owner's own "viewed or drilled into" framing.
const VIEWED_LS_PREFIX = 'mf_gameplan_viewed_';
function loadViewed(dayKey) {
  try { return JSON.parse(localStorage.getItem(VIEWED_LS_PREFIX + dayKey) || '{}'); } catch { return {}; }
}
function saveViewed(dayKey, obj) {
  try { localStorage.setItem(VIEWED_LS_PREFIX + dayKey, JSON.stringify(obj)); } catch {}
}

// Daybreak pass (2026-12-10): the "reviewed" toggle below was checked against `IconButton` and
// declined. `IconButton` is a CIRCLE (`borderRadius:'50%'`) that fires a one-shot action and
// never carries persisted state in its own rendering; this is a ROUNDED-SQUARE checkbox
// (`borderRadius:6`, a deliberate checkbox metaphor, not a circular icon affordance) whose fill
// toggles on/off to reflect PERSISTED `viewed` state across renders -- different shape, different
// semantics (toggle vs. one-shot action), not a variant of the same component.
function ActionsCard({ actions, onNav }) {
  const dayKey = dKey(new Date());
  const [viewed, setViewed] = React.useState(() => loadViewed(dayKey));
  if (!actions.length) return null;
  const toggleViewed = (id) => {
    const next = { ...viewed, [id]: !viewed[id] };
    setViewed(next);
    saveViewed(dayKey, next);
  };
  const markViewed = (id) => {
    if (viewed[id]) return;
    const next = { ...viewed, [id]: true };
    setViewed(next);
    saveViewed(dayKey, next);
  };
  return div({ style: { background: 'var(--surf,#171b24)', border: '1px solid var(--bdr,#2a303d)',
    borderRadius: 14, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 } },
    span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--text3,#958975)' } },
      actions.length === 1 ? 'The one thing to act on' : actions.length + ' things worth a few minutes'),
    ...actions.map((it, i) => {
      const color = SEV_COLOR[it.severity] || 'var(--amber)';
      const isViewed = !!viewed[it.id];
      const panelId = RULE_PANEL[it.ruleId];
      return div({ key: it.id, style: { display: 'flex', gap: 10, alignItems: 'flex-start' } },
        h('button', {
          type: 'button', onClick: () => toggleViewed(it.id),
          'aria-label': isViewed ? 'Mark as not reviewed' : 'Mark as reviewed',
          title: isViewed ? 'Reviewed -- click to unmark' : 'Mark as reviewed',
          style: {
            flexShrink: 0, width: 20, height: 20, borderRadius: 6, border: '1.5px solid ' + color,
            marginTop: 1, padding: 0, cursor: 'pointer', background: isViewed ? color : 'transparent',
            color: '#0b0f16', fontSize: 13, fontWeight: 800, lineHeight: '17px', textAlign: 'center',
          },
        }, isViewed ? '✓' : ''),
        div({ style: { flex: 1, minWidth: 0 } },
          div({ style: { fontSize: 13, lineHeight: 1.55, color: 'var(--text2,#c9bfa8)' } },
            h('b', { style: { color: 'var(--text,#fff)' } }, it.headline + '. '),
            it.action || ''),
          it.storesAffected?.length > 0 && div({ style: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 } },
            it.storesAffected.map((s, i) => h(StoreChip, {
              key: s, name: s, loc: it.storesAffectedLocs?.[i], ruleId: it.ruleId, onNav,
              color: 'var(--text2,#c9bfa8)', bg: withAlpha(color, '16'),
            }))),
          panelId && h('button', {
            type: 'button', onClick: () => { markViewed(it.id); onNav && onNav(panelId, RULE_PANEL_PARAMS[it.ruleId]); },
            style: {
              marginTop: 6, padding: '3px 10px', borderRadius: 999, border: '1px solid ' + withAlpha(color, '45'),
              background: withAlpha(color, '14'), color, fontSize: 10.5, fontWeight: 700, cursor: 'pointer',
            },
          }, 'Go to ' + RULE_PANEL_LABEL[panelId] + ' →'),
        ),
      );
    }),
  );
}

function WinCard({ weekData }) {
  if (!weekData.isWin) return null;
  return div({ style: { background: withAlpha('var(--good,#10b981)', '12'), border: '1px solid ' + withAlpha('var(--good,#10b981)', '40'),
    borderRadius: 14, padding: '13px 16px', display: 'flex', gap: 12, alignItems: 'center' } },
    span({ style: { fontSize: 22 } }, '🎉'),
    div({ style: { fontSize: 13, lineHeight: 1.55, color: 'var(--text2,#c9bfa8)' } },
      h('b', { style: { color: 'var(--good,#10b981)' } }, `+${weekData.vsLYPct.toFixed(1)}% vs last year `),
      `this week (${weekData.rangeLabel}) — your best stretch in a while. Tell the crew, they earned it.`),
  );
}

export function GamePlanFormat({ ds, loc, storeName, items, summary, userName, onNav, onShowEverything }) {
  const weekData = React.useMemo(() => loc ? computeGamePlanWeek(ds, loc) : { bars: [], vsLYPct: null, isWin: false, rangeLabel: null }, [ds, loc]);
  const actions = React.useMemo(() => gamePlanActions(items), [items]);
  const top = items[0] || null;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 620, margin: '0 auto' } },
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' } },
      // Daybreak pass (2026-12-10): this header (a bold greeting/title line, then a plain
      // descriptive sentence below it) was checked against `Eyebrow`+`PageTitle` and declined --
      // it's the INVERSE order (big bold text first, small plain text second, never uppercase),
      // not a re-sizing of the same shape. `Eyebrow` is also always a fixed-context label
      // ("Your direct reports", "Admin") in every real call site, never a live, changing stats
      // sentence ("Durant · Tue, Dec 10 · 2 flags") the way the second line here is -- forcing it
      // through `Eyebrow` would also mean uppercasing a live sentence, which reads worse, not
      // better. Same shape, same reasoning, in patch-plan-view.js's "Your Patch"/bridge-view.js's
      // "The Bridge"/operator-ledger-view.js's own header (not re-explained in each of those).
      div(null,
        div({ style: { fontSize: 17, fontWeight: 700, color: 'var(--text,#fff)' } }, greeting() + (userName ? ', ' + userName : '')),
        div({ style: { fontSize: 11.5, color: 'var(--text3,#958975)', marginTop: 2 } },
          (storeName || 'Your store') + ' · ' + new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
          + (summary.totalFlags ? ' · ' + summary.totalFlags + ' flag' + (summary.totalFlags !== 1 ? 's' : '') : '')),
      ),
      onShowEverything && h('button', { type: 'button', onClick: onShowEverything, style: {
        background: 'none', border: '1px solid var(--bdr,#2a303d)', borderRadius: 999, padding: '5px 12px',
        fontSize: 11, fontWeight: 600, color: 'var(--text3,#958975)', cursor: 'pointer',
      } }, 'See everything flagged →'),
    ),
    h(PriorityCard, { item: top, weekData, onNav }),
    div({ style: { background: 'var(--surf,#171b24)', border: '1px solid var(--bdr,#2a303d)', borderRadius: 14, padding: '14px 16px' } },
      span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--text3,#958975)' } },
        'Your week so far' + (weekData.rangeLabel ? ' (' + weekData.rangeLabel + ')' : '')),
      div({ style: { marginTop: 10 } }, h(WeekBars, { weekData })),
    ),
    h(ActionsCard, { actions, onNav }),
    h(WinCard, { weekData }),
  );
}
