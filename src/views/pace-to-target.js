// @ts-nocheck
// ── Pace to Target panel ─────────────────────────────────────────────────────
// A direct front door for the current-month "actual vs official projection" pace
// view. The heavy lifting (MTD actual sourcing, run-rate pace, % vs target) is the
// already-tested `CurrentMonthPaceSection` (in analytics.js) — previously reachable
// only inside the heavy Projection Workflow modal. This surfaces it on its own so
// the owner can answer "are we pacing to plan this month?" in one click, against
// the official monthly_targets (tProdSales) that Smart Targets' "Apply as Official"
// writes. A group toggle (Store / Patch / Operator) drives the rollup.
import * as React from 'react';
import { CurrentMonthPaceSection } from './analytics.js';
import { STORE_NAMES, INV_ORG_COORDS, activeStoreLocs, lazyRoster } from '../constants.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs } from '../components/PanelControls.js';

const h = React.createElement;
const ALL_LOCS = lazyRoster(() => activeStoreLocs());

// Narrow-to-one-store/state/patch (dispatch 2026-12-06): this was a flat district-wide table
// with only a flat/group-toggle, no way to find one store short of scanning every row — the
// same shared LocationSelector every other panel uses, `mode:'progressive'` per this repo's
// established convention for a hierarchy this size (feedback-selector-ui-standard.md).
// CurrentMonthPaceSection (analytics.js, untouched) already accepts an arbitrary `locs` subset
// — this just narrows what's passed in, nothing in that component changes.
export function PaceToTargetPanel({ ds, stores, settings, onClose, embedded }) {
  const { useState, useMemo } = React;
  const [groupView, setGroupView] = useState('flat');
  const [locSel, setLocSel] = useState({ level: 'all', id: null });
  const locTree = useMemo(() => buildLocationHierarchy(ALL_LOCS.map(l => ({ loc: l })), INV_ORG_COORDS, STORE_NAMES), []);
  const scopedLocs = useMemo(() => locationSelectorLocs(locSel, locTree), [locSel, locTree]);
  const seg = (val, label) => h('button', { key: val, onClick: () => setGroupView(val), style: { padding: '3px 10px', borderRadius: 6, cursor: 'pointer', fontSize: 11, fontWeight: 700, border: '1px solid ' + (groupView === val ? 'var(--amber)' : 'var(--bdr)'), background: groupView === val ? 'rgba(245,188,0,.14)' : 'var(--surf)', color: groupView === val ? 'var(--amber)' : 'var(--text2)' } }, label);

  // embedded = rendered inside the Planning hub: fill the hub body, no full-screen overlay/backdrop
  const OUTER = embedded ? { position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' } : { position: 'fixed', inset: 0, background: 'rgba(0,0,0,.82)', zIndex: 460, display: 'flex', flexDirection: 'column', paddingTop: 20 };
  const CARD = embedded ? { flex: 1, minHeight: 0, background: 'var(--surf)', width: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' } : { flex: 1, background: 'var(--surf)', maxWidth: 1080, margin: '0 auto', width: 'calc(100% - 24px)', borderRadius: 'var(--rl) var(--rl) 0 0', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 -8px 40px rgba(0,0,0,.4)' };
  return h('div', { style: OUTER },
    !embedded && h('div', { style: { flex: '0 0 20px', cursor: 'pointer' }, onClick: onClose }),
    h('div', { style: CARD },
      // Header
      h('div', { style: { padding: '10px 16px', borderBottom: '.5px solid var(--bdr)', flexShrink: 0, background: 'var(--surf2)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
        h('span', { style: { fontSize: 18 } }, '🏁'),
        h('div', { style: { flex: 1, minWidth: 180 } },
          h('div', { style: { fontSize: 14, fontWeight: 800, color: 'var(--text)' } }, 'Pace to Target'),
          h('div', { style: { fontSize: 9, color: 'var(--text3)' } }, 'Current-month actual sales vs the official monthly projection (tProdSales) · pace = MTD ÷ days elapsed × month. Set targets in Smart Targets → “Apply as Official”.')),
        h(LocationSelector, {
          stores: ALL_LOCS.map(l => ({ loc: l })), invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
          mode: 'progressive', collapsed: true, value: locSel, onChange: setLocSel,
        }),
        h('span', { style: { fontSize: 9, fontWeight: 700, color: 'var(--text3)' } }, 'Group'),
        seg('flat', 'Store'), seg('supervisor', 'Patch'), seg('operator', 'Operator'),
        !embedded && h('button', { className: 'btn btn-sm', style: { color: 'var(--text3)' }, onClick: onClose }, '✕')),
      // Body — the existing, tested pace section. fillHeight:true (#192 P1) so the section grows
      // to the panel's full height instead of sitting in its embedded-elsewhere 240px cap with a
      // large empty gap below it — this panel IS the section, not a page it's one part of.
      h('div', { style: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: '12px 16px' } },
        h(CurrentMonthPaceSection, { ds, stores, settings, mt: ds && ds.monthlyTargets, locs: scopedLocs, groupView, fillHeight: true }))));
}
