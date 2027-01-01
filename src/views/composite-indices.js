// @ts-nocheck
// ── Composite Indices panel ─────────────────────────────────────────────────────
// Profit-Leak Index + Operational Coherence Score (memory/vision-and-roadmap.md Workstream E).
// Same transparent, per-store top-driver treatment as Visit Readiness — every score shows its
// driving legs, their basis (store target vs district benchmark), and a plain-language verdict
// next to the exact numbers, never instead of them. See engine/composite-indices.js for the
// formulas and memory/finding-composite-indices-2026-12-04.md for the full writeup.
import * as React from 'react';
import {
  computeProfitLeakIndex, leakVerdict,
  computeOperationalCoherence, coherenceVerdict,
} from '../engine/composite-indices.js';
import { STORE_NAMES, INV_ORG_COORDS, activeStoreLocs, lazyRoster } from '../constants.js';
import { RoutePanelShell } from '../components/ModalShell.js';
import { LocationSelector, buildLocationHierarchy, useCustomLocationGroups } from '../components/PanelControls.js';
import { Bar } from './visit-readiness.js';
import { withAlpha } from '../utils/fmt.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const sName = loc => STORE_NAMES?.[String(loc)] || ('Store ' + loc);
// Fallback only -- used when no `stores` prop is given at all (e.g. a caller/test that predates
// the prop), never when a real, deliberately-narrowed (including empty) array is passed.
const _FULL_STORES_FALLBACK = lazyRoster(() => activeStoreLocs().map(loc => ({ loc })));

const scoreColor = s => s == null ? '#6b7280' : s >= 85 ? '#10b981' : s >= 70 ? '#f59e0b' : '#ef4444';
const BAND_LABEL = {
  'low-leak': 'Low leak', watch: 'Watch', 'high-leak': 'High leak',
  coherent: 'Coherent', incoherent: 'Not coherent',
};
const fmtPer1000 = v => v == null ? '—' : '$' + v.toFixed(1);
const fmtScore = v => v == null ? '—' : v.toFixed(1);
const pctOf = v => v == null ? '—' : (v * 100).toFixed(0) + '%';

// Resolves a LocationSelector {level,id} value to a concrete loc list, via the SAME hierarchy
// (buildLocationHierarchy) every other LocationSelector consumer uses — so a patch here is the
// same live, Settings-editable patch everywhere else in the app, not a re-derived approximation.
// `hierarchy` is built per-render from the panel's `stores` prop (see CompositeIndicesPanel)
// rather than a module-level constant, so a View-As-Role simulation's narrowed store list is
// honored — including the 'all' case, which callers must resolve against their own ALL_LOCS
// (this returns null for 'all' on purpose; it never re-introduces the full company list itself).
function locsForSelection(sel, hierarchy) {
  if (!sel || sel.level === 'all') return null;
  if (sel.level === 'state') return (hierarchy.states.find(s => s.id === sel.id) || {}).locs || [];
  if (sel.level === 'patch') return (hierarchy.patches.find(p => p.id === sel.id) || {}).locs || [];
  if (sel.level === 'store') return [sel.id];
  // multi (owner ask 2026-11-02, "multi-select any combination of locations") -- an arbitrary
  // loc list, filtered against the real hierarchy so a stale/removed id can't leak through,
  // same defensiveness locationSelectorLocs's own 'multi' branch has.
  if (sel.level === 'multi') return (sel.ids || []).filter(id => hierarchy.locs.includes(id));
  return null;
}

// ── Profit-Leak Index row + breakdown ──────────────────────────────────────────
function LeakRow({ store, open, onToggle }) {
  return div({ style: { borderBottom: '.5px solid var(--bdr)' } },
    div({
      onClick: onToggle, style: {
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', cursor: 'pointer',
      },
    },
      span({ style: { width: 16, fontSize: 10, color: 'var(--text3)' } }, open ? '▾' : '▸'),
      div({ style: { width: 150, fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, sName(store.loc)),
      h(Bar, { score: store.score, w: 60 }),
      span({ style: { fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, minWidth: 48, textAlign: 'right', color: scoreColor(store.score) } }, fmtScore(store.score)),
      span({
        style: {
          fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 99,
          background: withAlpha(scoreColor(store.score), '22'), color: scoreColor(store.score),
        },
      }, BAND_LABEL[store.band] || store.band),
      span({ style: { fontFamily: 'var(--mono)', fontSize: 11, color: 'var(--text3)', minWidth: 90, textAlign: 'right' } }, fmtPer1000(store.totalLeakPer1000) + '/$1k'),
      span({ style: { flex: 1, fontSize: 11, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, leakVerdict(store))),
    open && div({ style: { padding: '0 14px 12px 40px' } },
      div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', minWidth: 560 } },
          h('thead', null, h('tr', null,
            ...['Leg', '$/$1,000 sales', 'Benchmark', 'Basis', '$ Weight', 'Score'].map(lbl =>
              h('th', { key: lbl, style: { padding: '4px 8px', fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.3px', color: 'var(--text3)', textAlign: lbl === 'Leg' ? 'left' : 'right', borderBottom: '.5px solid var(--bdr)' } }, lbl)))),
          h('tbody', null, ...store.legs.map(l => h('tr', { key: l.key, style: { borderBottom: '.5px solid var(--bdr)' } },
            h('td', { style: { padding: '4px 8px', fontSize: 11 } }, l.label),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontFamily: 'var(--mono)' } }, fmtPer1000(l.leakPer1000)),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' } }, fmtPer1000(l.benchmarkPer1000)),
            h('td', { style: { padding: '4px 8px', fontSize: 10, textAlign: 'right', color: 'var(--text3)' } }, l.basis?.label || '—'),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontFamily: 'var(--mono)' } }, pctOf(l.weight)),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontWeight: 700, color: scoreColor(l.score) } }, fmtScore(l.score)))))),
      ),
      !!store.missing.length && div({ style: { fontSize: 10, color: 'var(--text3)', marginTop: 6 } },
        'No data this window: ' + store.missing.map(m => m.label).join(', ') + '.'),
    ),
  );
}

// ── Operational Coherence row + breakdown ──────────────────────────────────────
function CoherenceRow({ store, open, onToggle }) {
  return div({ style: { borderBottom: '.5px solid var(--bdr)' } },
    div({
      onClick: onToggle, style: {
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', cursor: 'pointer',
      },
    },
      span({ style: { width: 16, fontSize: 10, color: 'var(--text3)' } }, open ? '▾' : '▸'),
      div({ style: { width: 150, fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, sName(store.loc)),
      h(Bar, { score: store.score, w: 60 }),
      span({ style: { fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, minWidth: 48, textAlign: 'right', color: scoreColor(store.score) } }, fmtScore(store.score)),
      span({
        style: {
          fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 99,
          background: withAlpha(scoreColor(store.score), '22'), color: scoreColor(store.score),
        },
      }, BAND_LABEL[store.band] || store.band),
      store.aligned === false && span({ title: 'Speed/Labor/Accuracy disagree by more than the alignment threshold',
        style: { fontSize: 9, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: '#f59e0b22', color: '#f59e0b' } }, '⚠ not aligned'),
      span({ style: { flex: 1, fontSize: 11, color: 'var(--text2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, coherenceVerdict(store))),
    open && div({ style: { padding: '0 14px 12px 40px' } },
      div({ style: { display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 8 } },
        ...store.areas.map(a => div({ key: a.key, style: { minWidth: 140 } },
          div({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.3px' } }, a.label + ' · ' + pctOf(a.effWeight) + ' wt'),
          div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h(Bar, { score: a.score, w: 60 }),
            span({ style: { fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, color: scoreColor(a.score) } }, fmtScore(a.score))))),
      ),
      store.spread != null && div({ style: { fontSize: 10, color: 'var(--text3)', marginBottom: 8 } },
        `Best − worst area gap: ${store.spread.toFixed(1)} pts.`),
      div({ style: { overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse', minWidth: 460 } },
          h('thead', null, h('tr', null,
            ...['Driver', 'Actual', 'Target', 'Score'].map(lbl =>
              h('th', { key: lbl, style: { padding: '4px 8px', fontSize: 8, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.3px', color: 'var(--text3)', textAlign: lbl === 'Driver' ? 'left' : 'right', borderBottom: '.5px solid var(--bdr)' } }, lbl)))),
          h('tbody', null, ...store.topDrivers.map((d, i) => h('tr', { key: i, style: { borderBottom: '.5px solid var(--bdr)' } },
            h('td', { style: { padding: '4px 8px', fontSize: 11 } }, d.label),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontFamily: 'var(--mono)' } }, d.actual == null ? '—' : d.actual.toFixed(3)),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' } }, d.target == null ? '—' : d.target.toFixed(3)),
            h('td', { style: { padding: '4px 8px', fontSize: 11, textAlign: 'right', fontWeight: 700, color: scoreColor(d.score * 100) } }, (d.score * 100).toFixed(0))))))),
      !!store.missing.length && div({ style: { fontSize: 10, color: 'var(--text3)', marginTop: 6 } },
        'No data this window: ' + store.missing.map(m => m.label).join(', ') + '.'),
    ),
  );
}

export function CompositeIndicesPanel({ ds, stores, onClose }) {
  const { useState, useMemo } = React;
  const [tab, setTab] = useState('leak'); // 'leak' | 'coherence'
  const [sel, setSel] = useState({ level: 'all', id: null });
  const customGroups = useCustomLocationGroups();
  const [openRow, setOpenRow] = useState(null);

  // View As Role scoping (2026-12-06, dispatch #88 follow-up) -- ALL_LOCS/the hierarchy used to
  // be built from activeStoreLocs() at module scope regardless of the `stores` prop, so
  // the location picker (and the 'all' selection it defaults to) could reach any store in the
  // company even while an admin was simulating a lower role's narrower scope. Derive from the
  // `stores` prop instead -- identical to the full company list for a real, unscoped login.
  // Same fix shape as district-lens.js/labor-tools.js's DARDaypartPanel.
  const ALL_LOCS = useMemo(
    () => (stores === undefined ? _FULL_STORES_FALLBACK : (stores || [])).filter(s => /^\d+$/.test(s.loc)).map(s => s.loc),
    [stores]
  );
  const hierarchy = useMemo(
    () => buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES),
    [ALL_LOCS]
  );
  // 'all' resolves to null from locsForSelection on purpose (see its own comment) -- fold in
  // ALL_LOCS here so the engine call below always gets an explicit locs list, even for the
  // default 'all' selection, instead of falling through to computeProfitLeakIndex's own
  // unscoped DEFAULT_TARGETS-wide default.
  const locs = useMemo(() => locsForSelection(sel, hierarchy) || ALL_LOCS, [sel, hierarchy, ALL_LOCS]);
  const leak = useMemo(() => computeProfitLeakIndex(ds || {}, { locs }), [ds, locs]);
  const coherence = useMemo(() => computeOperationalCoherence(ds || {}, { locs }), [ds, locs]);

  const TabBtn = (id, label) => btn({
    onClick: () => { setTab(id); setOpenRow(null); },
    style: {
      padding: '6px 14px', borderRadius: 'var(--r)', border: '.5px solid ' + (tab === id ? 'var(--amber)' : 'var(--bdr)'),
      background: tab === id ? 'var(--adim)' : 'transparent', color: tab === id ? 'var(--amber)' : 'var(--text2)',
      fontSize: 11, fontWeight: 700, cursor: 'pointer',
    },
  }, label);

  const data = tab === 'leak' ? leak : coherence;
  const Row = tab === 'leak' ? LeakRow : CoherenceRow;

  return h(RoutePanelShell, {
    icon: '🧮',
    title: 'Composite Indices',
    subtitle: tab === 'leak'
      ? `Profit-Leak Index — waste + discount + cash O/S + overtime, dollar-weighted. Window: ${leak.windowDays} days.`
      : 'Operational Coherence Score — speed + labor + accuracy, equally weighted, with an alignment check.',
    onBack: onClose,
    headerExtra: div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
      TabBtn('leak', '💸 Profit-Leak Index'),
      TabBtn('coherence', '🧭 Operational Coherence'),
      h(LocationSelector, {
        stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES, customGroups,
        mode: 'full', variant: 'checklist', multi: true, collapsed: true, value: sel, onChange: setSel,
      })),
  },
    div({ style: { display: 'flex', flexDirection: 'column', gap: 12 } },
      !data.stores.length
        ? div({ style: { padding: '24px 14px', fontSize: 12, color: 'var(--text3)', textAlign: 'center' } },
            'No stores had enough data in range to score.')
        : div({ style: { border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', overflow: 'hidden' } },
            ...data.stores.map(s => h(Row, {
              key: s.loc, store: s, open: openRow === s.loc,
              onToggle: () => setOpenRow(o => o === s.loc ? null : s.loc),
            }))),
      tab === 'leak' && !!leak.district?.legBenchmarks?.length && div({ style: { fontSize: 10, color: 'var(--text3)' } },
        'District benchmarks (Σ$ ÷ Σ sales, same window): ' +
        leak.district.legBenchmarks.filter(b => b.per1000 != null)
          .map(b => `${b.label} ${fmtPer1000(b.per1000)}/$1k`).join(' · ') + '.'),
    ),
  );
}
