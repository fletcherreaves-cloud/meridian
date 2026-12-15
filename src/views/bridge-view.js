// @ts-nocheck
// The Bridge — the new front-facing District/VP/Owner/Admin home screen (the 4th and last of the
// "Four Decks" role-based home-screen builds — Game Plan/The Patch/Shift Scoreboard already
// shipped real; see memory/plan-the-bridge-front-door-2026-12-05.md). Same discipline as every
// other Deck: every number here is real or it doesn't render; nothing is a scaled-up single-
// store dashboard — this altitude gets district/company-wide rollups and cross-store
// comparisons, the things only someone at the top of the role ladder would want first.
//
// Pure render layer; src/engine/bridge-home.js owns all computation (itself reusing, not
// re-deriving, the engines The Patch/The Ledger/Composite Indices/Stream Health already proved).
//
// Cascading-views ask, continued from The Patch's own forward-looking note ("Bridge will embed
// The Patch the same way later"): clicking a PATCH in Patch Standings drills straight into that
// patch's own real The Patch (PatchPlanFormat, the exact DO/OM/Area-Supervisor view); clicking a
// STORE in Needs You Today drills straight into that store's own real Game Plan (GamePlanFormat)
// — one real drill-down per tier, composable, never a summarized stand-in for either.
import * as React from 'react';
import { withAlpha } from '../utils/fmt.js';
import { unpadLoc, supervisorOf } from '../constants.js';
import {
  computeDistrictRollup, computeStateComparison, computeAllPatchStandings,
  districtNeedsAttention, computeDistrictComposite, districtDataHealth,
} from '../engine/bridge-home.js';
import { leakVerdict, coherenceVerdict } from '../engine/composite-indices.js';
import { RULE_PANEL, RULE_PANEL_LABEL, RULE_PANEL_PARAMS } from '../engine/game-plan.js';
import { severityColor } from '../engine/stream-freshness.js';
import { RollupStat, NeedsAttentionList, PatchStandingsCard, fmtPct, fmtDollar } from './patch-plan-view.js';
import { RegionCard } from './operator-ledger-view.js';
import { GamePlanFormat, StoreChip } from './game-plan-view.js';
import { PatchPlanFormat } from './patch-plan-view.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

// Daybreak pass (2026-12-10): this file's own standalone section labels ("By state, right now",
// "Who needs coaching this week", "Needs attention today") were checked against `Eyebrow` and
// declined for the same reason recorded once in patch-plan-view.js (grepped every real `Eyebrow`
// call site -- always paired with a `PageTitle` right after; these have no paired title, a map/
// list/card grid follows instead -- not re-explained per-instance here).
//
// A real stream name + its own measured age, or nothing at all when every loaded stream is
// healthy — reuses worstStream() verbatim (via districtDataHealth), never a second, possibly-
// disagreeing freshness read. Drills to the real Stream Health panel (v5.908), not a summary.
function DataHealthBanner({ stream, onNav }) {
  if (!stream) return null;
  const color = severityColor(stream.severity);
  const ageLabel = stream.staleDays === Infinity ? null
    : stream.staleDays <= 0 ? 'less than a day stale'
    : stream.staleDays + ' day' + (stream.staleDays === 1 ? '' : 's') + ' stale';
  return div({ style: {
    display: 'flex', alignItems: 'center', gap: 10, background: withAlpha(color, '10'),
    border: '1px solid ' + withAlpha(color, '45'), borderRadius: 10, padding: '9px 14px', marginBottom: 2,
  } },
    span({ style: { width: 7, height: 7, borderRadius: '50%', background: color, flexShrink: 0 } }),
    span({ style: { fontSize: 12.5, color: 'var(--text,#2b241a)', flex: 1, minWidth: 0 } },
      stream.label + (ageLabel == null ? ' has no date received yet' : ' is ' + ageLabel) + ' — some numbers below may not reflect today.'),
    onNav && h('button', {
      type: 'button', onClick: () => onNav('stream-health'),
      style: { flexShrink: 0, fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
        border: '1px solid ' + withAlpha(color, '50'), background: 'var(--surf,#fffdf7)', color, cursor: 'pointer' },
    }, 'Stream Health →'),
  );
}

// "Today's biggest pattern" — the single biggest systemic issue across the whole district (the
// same district-altitude pattern item buildCuratedHomeItems() already produces, e.g. "6 of 27
// stores flagging Staffed-Slow"), or an honest all-clear with the one real district number
// (today's dollar-weighted vs-LY) when nothing is flagged. Never invents a problem, never
// claims a time window (e.g. "this week") the underlying number doesn't actually cover.
// Same colored-label / clamp()-title / <h2>-vs-<div> three-way mismatch against `Eyebrow`+
// `PageTitle` recorded once on game-plan-view.js's `PriorityCard` applies here verbatim -- this
// card shares that exact shape (checked and declined, not re-explained here).
function TodaysPatternCard({ item, rollup, onNav }) {
  if (item) {
    const panelId = RULE_PANEL[item.ruleId];
    return div({ style: {
      background: 'var(--surf,#fffdf7)', border: '1px solid var(--bdr,#e4dac4)', borderRadius: 16,
      padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 8,
    } },
      span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase',
        color: item.severity === 'RED' ? 'var(--crit,#b4432c)' : 'var(--amber,#b2790f)' } }, "Today's biggest pattern"),
      h('h2', { style: { margin: 0, fontSize: 'clamp(16px,2.4vw,19px)', fontWeight: 700, color: 'var(--text,#2b241a)' } }, item.headline),
      item.detail && div({ style: { fontSize: 13, color: 'var(--text3,#7a6f5c)', lineHeight: 1.55 } }, item.detail),
      // Each chip deep-links to that SPECIFIC store's finding (owner ask 2026-12-13: "point them
      // to the exact issue without them having to search or dig deeper... if they are going to
      // do that they might as well stay in QSRSoft") -- same StoreChip curated-home.js's own
      // identical chip list uses, falling back to a plain tag when no real loc/destination
      // panel resolves (never a dead click target).
      item.storesAffected?.length > 0 && div({ style: { display: 'flex', flexWrap: 'wrap', gap: 5 } },
        item.storesAffected.slice(0, 8).map((s, i) => h(StoreChip, {
          key: s, name: s, loc: item.storesAffectedLocs?.[i], ruleId: item.ruleId, onNav,
          color: 'var(--text3,#7a6f5c)', bg: 'var(--bg,#f6f1e4)',
        }))),
      panelId && onNav && h('button', { type: 'button', onClick: () => onNav(panelId, RULE_PANEL_PARAMS[item.ruleId]), style: {
        marginTop: 2, padding: '4px 10px', borderRadius: 999, border: '1px solid var(--bdr,#e4dac4)',
        background: 'var(--bg,#f6f1e4)', color: 'var(--text3,#7a6f5c)', fontSize: 11, fontWeight: 700,
        cursor: 'pointer', alignSelf: 'flex-start',
      } }, 'Go to ' + RULE_PANEL_LABEL[panelId] + ' →'),
    );
  }
  const vs = rollup.vsLYPct;
  return div({ style: {
    background: 'var(--surf,#fffdf7)', border: '1px solid var(--bdr,#e4dac4)', borderRadius: 16,
    padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 6,
  } },
    span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: 'var(--good,#2f8f5b)' } },
      'Nothing flagged district-wide'),
    h('h2', { style: { margin: 0, fontSize: 'clamp(16px,2.4vw,19px)', fontWeight: 700, color: 'var(--text,#2b241a)' } },
      'Every store is clean right now.'),
    vs != null && div({ style: { fontSize: 13, color: 'var(--text3,#7a6f5c)' } },
      `District running ${vs >= 0 ? '+' : ''}${vs.toFixed(1)}% vs last year today.`),
  );
}

// One compact composite-index card — shared shape for Profit-Leak and Coherence, since both are
// "a district average + the real worst N stores, with that store's own real verdict line"
// (composite-indices.js's leakVerdict/coherenceVerdict, never re-derived here). Decision this
// earns its place for: WHICH stores the owner/VP coaches this week on margin leak or
// speed/labor/accuracy alignment — a question nothing else on this screen answers.
function CompositeCard({ title, summary, verdictFn, nameFor, onNav, color }) {
  if (summary.avgScore == null) return null;
  return div({ style: { flex: '1 1 280px', minWidth: 260, background: 'var(--surf,#fffdf7)',
    border: '1px solid var(--bdr,#e4dac4)', borderRadius: 16, padding: '15px 17px' } },
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 } },
      span({ style: { fontSize: 11, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--text3,#7a6f5c)' } }, title),
      span({ style: { fontSize: 20, fontWeight: 800, color } }, summary.avgScore.toFixed(0))),
    span({ style: { fontSize: 11, color: 'var(--text3,#7a6f5c)' } }, 'district avg · ' + summary.nScored + ' of ' + summary.nTotal + ' stores scored'),
    div({ style: { marginTop: 10, display: 'flex', flexDirection: 'column', gap: 7 } },
      summary.worst.map(s => div({ key: s.loc, style: { fontSize: 11.5, color: 'var(--text2,#4b5563)', lineHeight: 1.5 } },
        h('b', { style: { color: 'var(--text,#2b241a)' } }, nameFor(s.loc) + ' '),
        verdictFn(s),
      ))),
    onNav && h('button', { type: 'button', onClick: () => onNav('composite-indices'), style: {
      marginTop: 10, fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 999,
      border: '1px solid var(--bdr,#e4dac4)', background: 'var(--bg,#f6f1e4)', color: 'var(--text3,#7a6f5c)', cursor: 'pointer',
    } }, 'Open Composite Indices →'),
  );
}

// `items` is the district-altitude PATTERN items (buildCuratedHomeItems(scopedBrief, role).items
// -- "6 of 27 stores flagging X"), used only for the Today's Biggest Pattern headline. `gmItems`
// is the SAME per-store GM-altitude items The Patch/The Ledger already thread through
// (curated-home.js's storeLevelItems) -- used to filter down to one store's own real items when
// drilling into Game Plan, and passed straight through to the embedded PatchPlanFormat for ITS
// own per-store drill-down one level further in. The two are never interchangeable: a pattern
// item's `storesAffected` lists every store the rule fired on, not one store's own detail.
export function BridgeFormat({ ds, stores, items, gmItems, userName, onNav, onShowEverything }) {
  const [drillPatch, setDrillPatch] = React.useState(null);
  const [drillLoc, setDrillLoc] = React.useState(null);

  const withData = React.useMemo(() => (stores || []).filter(s => s.hasData), [stores]);
  const rollup = React.useMemo(() => computeDistrictRollup(withData), [withData]);
  const regions = React.useMemo(() => computeStateComparison(withData), [withData]);
  const standings = React.useMemo(() => computeAllPatchStandings(withData), [withData]);
  const attention = React.useMemo(() => districtNeedsAttention(withData), [withData]);
  const locsKey = withData.map(s => s.loc).sort().join(',');
  const composite = React.useMemo(() => computeDistrictComposite(ds, withData.map(s => s.loc)),
    [ds, locsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const dataHealth = React.useMemo(() => districtDataHealth(ds), [ds]);

  const nameFor = (loc) => withData.find(s => unpadLoc(s.loc) === unpadLoc(loc))?.name || loc;

  if (drillPatch) {
    const patchStores = withData.filter(s => (supervisorOf(s.loc) || 'Unassigned') === drillPatch);
    return div(null,
      h('button', { type: 'button', onClick: () => setDrillPatch(null), style: {
        background: 'none', border: '1px solid var(--bdr,#e4dac4)', borderRadius: 999, padding: '5px 12px',
        fontSize: 11, fontWeight: 600, color: 'var(--text3,#7a6f5c)', cursor: 'pointer', marginBottom: 14,
      } }, '← Back to The Bridge'),
      h(PatchPlanFormat, { ds, stores: patchStores, items: gmItems, userName, onNav }),
    );
  }
  if (drillLoc) {
    const store = withData.find(s => s.loc === drillLoc);
    const storeItems = (gmItems || []).filter(it => it.storesAffected?.[0] === (store?.name || store?.loc));
    return div(null,
      h('button', { type: 'button', onClick: () => setDrillLoc(null), style: {
        background: 'none', border: '1px solid var(--bdr,#e4dac4)', borderRadius: 999, padding: '5px 12px',
        fontSize: 11, fontWeight: 600, color: 'var(--text3,#7a6f5c)', cursor: 'pointer', marginBottom: 14,
      } }, '← Back to The Bridge'),
      h(GamePlanFormat, { ds, loc: drillLoc, storeName: store?.name, items: storeItems,
        summary: { totalFlags: storeItems.length }, userName, onNav }),
    );
  }

  const top = (items || [])[0] || null;

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 900, margin: '0 auto' } },
    h(DataHealthBanner, { stream: dataHealth, onNav }),
    div(null,
      div({ style: { fontSize: 17, fontWeight: 700, color: 'var(--text,#2b241a)' } }, 'The Bridge' + (userName ? ' · ' + userName : '')),
      div({ style: { fontSize: 11.5, color: 'var(--text3,#7a6f5c)', marginTop: 2 } },
        rollup.storeCount + ' store' + (rollup.storeCount !== 1 ? 's' : '') +
        (rollup.needsAttention ? ' · ' + rollup.needsAttention + ' need' + (rollup.needsAttention === 1 ? 's' : '') + ' attention' : ' · all clear')),
    ),
    h(TodaysPatternCard, { item: top, rollup, onNav }),
    div({ style: { display: 'flex', flexWrap: 'wrap', gap: 10 } },
      h(RollupStat, { label: 'District Sales', value: fmtDollar(rollup.totalSales) }),
      h(RollupStat, { label: 'vs Last Year', value: fmtPct(rollup.vsLYPct), tone: rollup.vsLYPct == null ? null : (rollup.vsLYPct >= 0 ? 'var(--good,#2f8f5b)' : 'var(--crit,#b4432c)') }),
      h(RollupStat, { label: 'Labor %', value: rollup.laborPct == null ? '—' : (rollup.laborPct * 100).toFixed(1) + '%' }),
      h(RollupStat, { label: 'OSAT', value: rollup.smgOsat == null ? '—' : rollup.smgOsat.toFixed(1) + '%' }),
    ),
    regions.length > 0 && div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--text3,#7a6f5c)' } },
        'By state, right now'),
      div({ style: { display: 'flex', flexWrap: 'wrap', gap: 14 } },
        regions.map(r => h(RegionCard, { key: r.state, region: r, onPick: setDrillLoc }))),
    ),
    (composite.leak.avgScore != null || composite.coherence.avgScore != null) && div({ style: { display: 'flex', flexDirection: 'column', gap: 8 } },
      span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--text3,#7a6f5c)' } },
        'Who needs coaching this week'),
      div({ style: { display: 'flex', flexWrap: 'wrap', gap: 14 } },
        h(CompositeCard, { title: 'Profit-Leak Index', summary: composite.leak, verdictFn: leakVerdict, nameFor, onNav, color: 'var(--crit,#b4432c)' }),
        h(CompositeCard, { title: 'Operational Coherence', summary: composite.coherence, verdictFn: coherenceVerdict, nameFor, onNav, color: 'var(--teal,#1c6b63)' }),
      ),
    ),
    h(PatchStandingsCard, { standings, onPick: setDrillPatch }),
    div({ style: { background: 'var(--surf,#fffdf7)', border: '1px solid var(--bdr,#e4dac4)', borderRadius: 14, padding: '14px 16px' } },
      div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 } },
        span({ style: { fontSize: 10.5, fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', color: 'var(--text3,#7a6f5c)' } }, 'Needs attention today'),
        onShowEverything && h('button', { type: 'button', onClick: onShowEverything, style: {
          background: 'none', border: 'none', fontSize: 11, fontWeight: 600, color: 'var(--text3,#7a6f5c)', cursor: 'pointer',
        } }, 'See everything flagged →'),
      ),
      div({ style: { marginTop: 8 } }, h(NeedsAttentionList, { ranked: attention.ranked, onPick: setDrillLoc })),
      attention.total > attention.ranked.length && div({ style: { fontSize: 11, color: 'var(--text3,#7a6f5c)', marginTop: 6 } },
        '+' + (attention.total - attention.ranked.length) + ' more flagged — see everything flagged for the full list.'),
    ),
  );
}
