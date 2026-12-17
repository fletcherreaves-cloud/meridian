// @ts-nocheck
// A plain Home outline shown before identity resolves (replaces the bare "Loading Meridian…" screen): greyed
// placeholder tiles in the Home grid shape plus ONE status line.  Deliberately role-blind and data-blind (no sidebar,
// no figures, nothing that could differ per role) -- the identity gate it sits behind exists to close that exact flash.
import * as React from 'react';
const h = React.createElement;
export default function HomeOutline({ message = 'Loading Meridian…', embedded = false }) {
  const tile = i => h('div', { key: i, 'data-home-outline-tile': i, style: { background: 'var(--surf2,#141d2e)', border: '.5px solid var(--bdr,#1e293b)',
    borderRadius: 8, minHeight: 84, opacity: .6 } });
  return h('div', { 'data-home-outline': '1', style: { minHeight: embedded ? 200 : '100vh', background: 'var(--bg,#090e18)', color: 'var(--text3,#6b7280)',
    fontFamily: 'var(--sans)', fontSize: 12, padding: '20px 16px', boxSizing: 'border-box' } },
    h('div', { role: 'status', style: { marginBottom: 16, fontWeight: 600 } }, message),
    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(220px,1fr))', gap: 10 } },
      [0, 1, 2, 3, 4, 5, 6, 7].map(tile)));
}
