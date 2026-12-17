// @ts-nocheck
// ── Patch front door (card 6, role front door for Area Supervisor, OM and DO) ────────────────────────────────
// Reuses the Patch Heatmap component exactly as Home mounts it, handing it ONLY this user's stores (the app's
// already-scoped list, narrowed again by the profile's accessible_locs), plus their own exceptions through the single
// alert call site (front-door-alerts.js). Nothing is recomputed here.
import * as React from 'react';
import { PatchHeatmap } from './patch-heatmap.js';
import { useTopAlertsFor } from './front-door-alerts.js';
import { storesInScope } from '../engine/role-front-door.js';
import { Eyebrow } from '../components/PersonBadge.js';

const h = React.createElement;

export function PatchFrontDoorPanel({ ds, stores, accessibleLocs, dateRange, onOpenStore, onCoachingSaved, onPayEventSaved, onHome, onNav }) {
  const scoped = React.useMemo(() => storesInScope(stores, accessibleLocs), [stores, accessibleLocs]);
  const alerts = useTopAlertsFor({ ds, stores: scoped, dateRange }, 8);
  return h('div', { 'data-testid': 'patch-front-door', style: { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, maxWidth: '100%' } },
    h('div', null, h(Eyebrow, null, 'My patch'), h('div', { style: { fontSize: 18, fontWeight: 800, color: 'var(--text)' } }, scoped.length + ' store' + (scoped.length === 1 ? '' : 's'))),
    h('div', { style: { overflowX: 'auto', maxWidth: '100%', borderRadius: 10, border: '.5px solid var(--bdr)' } },
      h(PatchHeatmap, { ds, stores: scoped, onOpenStore, onCoachingSaved, onPayEventSaved })),
    h('div', { style: { background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 10, padding: '8px 10px' } },
      h('div', { style: { fontSize: 11, fontWeight: 800, color: 'var(--text)', marginBottom: 4 } }, '\u{1F534} My exceptions'),
      !alerts.length ? h('div', { style: { fontSize: 11, color: 'var(--text3)' } }, 'Nothing is flagged across your stores right now.')
        : alerts.map((a, i) => h('div', { key: a.id || i, 'data-testid': 'exception-row', onClick: () => onOpenStore && a.loc && onOpenStore(a.loc, 'overview'),
          style: { display: 'flex', gap: 6, padding: '5px 0', borderTop: i ? '.5px solid var(--bdr)' : 'none', cursor: 'pointer', minWidth: 0 } },
        h('span', { style: { width: 16, textAlign: 'center', flexShrink: 0 } }, a.icon || '\u2022'),
        h('div', { style: { minWidth: 0, flex: 1 } },
          h('div', { style: { fontSize: 11.5, fontWeight: 700, color: 'var(--text)' } }, a.title),
          h('div', { style: { fontSize: 10, color: 'var(--text3)' } }, a.detail))))),
    onHome ? h('button', { onClick: onHome, style: { alignSelf: 'center', fontSize: 11, background: 'none', border: 'none', color: 'var(--amber,#f5bc00)', cursor: 'pointer', padding: 4 } }, 'Open the full Home \u2192') : null);
}
