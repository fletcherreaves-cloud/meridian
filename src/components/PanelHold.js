// @ts-nocheck
// "On hold" banner + nav pill (owner ask 2026-12-15): a panel on the hold list (org_config
// 'globally_disabled_panels', KILL_SWITCH_PANELS in src/engine/panel-bundles.js -- identifiers keep their old names)
// is paused for every role EXCEPT admin/owner. Those two still see it, so the panel itself must say plainly that it
// is on hold and why it is not on for anyone else -- otherwise the owner cannot tell a working panel from one
// nobody else can reach.
//
// ONE shared place, no per-panel edits: ModalShell/RoutePanelShell (ModalShell.js) render <PanelHoldBanner/> from
// the context App.js provides, so every held panel that renders inside either shell gets it. A non-admin never
// reaches a held panel at all (canSeePanel/route guard), and a non-held panel renders no banner.
//
// Which panel is "open" is answered once, in App.js, by holdContextFor() below (route id, plus the two
// hub/tab aliases and the two modals that own a held id) -- not by each panel.
import * as React from 'react';
import { isPanelGloballyEnabled } from '../engine/permissions.js';
import { holdInfoFor } from '../engine/panel-bundles.js';
import { statusFill } from './PersonBadge.js';

export const PanelHoldContext = React.createContext({ heldIds: [], isTopTier: false, roleLabel: '', routeId: null, modalId: null });
// Set by the OUTERMOST shell so a nested RoutePanelShell (hub tabs render their own) does not repeat the banner.
const BannerShown = React.createContext(false);
export const HoldBannerBoundary = ({ children }) => React.createElement(BannerShown.Provider, { value: true }, children);

// Pure: is the panel `id` on hold AND is this viewer one of the (level-1) people who can still see it?
export function isHeldForViewer(ctx, id) {
  return !!(ctx && ctx.isTopTier && id && !isPanelGloballyEnabled(id, ctx.heldIds || []));
}

// Pure: the context value App.js provides. `roleLevel`/`roleLabel` are the viewer's effective role's.
// A hub/tab panel that has no shell of its own (time-punches inside Crew Schedule, skills-matrix inside the
// Scheduling hub) is addressed by the host route + its active tab.
export function holdContextFor({ heldIds, roleLevel, roleLabel, routePanel, crewTab, schedTab, showQuickCapture, showFormsReviews }) {
  const routeId = routePanel === 'crew-schedule' && crewTab === 'punches' ? 'time-punches'
    : routePanel === 'sched-hub' && schedTab === 'skills' ? 'skills-matrix'
    : (routePanel || null);
  const modalId = showQuickCapture ? 'quick-capture' : showFormsReviews ? 'forms-reviews' : null;
  return { heldIds: Array.isArray(heldIds) ? heldIds : [], isTopTier: roleLevel != null && roleLevel <= 1, roleLabel: roleLabel || '', routeId, modalId };
}

export function PanelHoldBanner({ kind = 'route' }) {
  const ctx = React.useContext(PanelHoldContext);
  const already = React.useContext(BannerShown);
  const id = kind === 'modal' ? ctx.modalId : ctx.routeId;
  if (already || !isHeldForViewer(ctx, id)) return null;
  const info = holdInfoFor(id);
  const { bg, fg } = statusFill('warn');
  const h = React.createElement;
  return h('div', {
    role: 'status', 'data-testid': 'panel-hold-banner', 'data-hold-panel': id,
    style: { background: bg, color: fg, padding: '10px 14px', borderRadius: 'var(--r)', margin: '0 0 12px', lineHeight: 1.45, flexShrink: 0 },
  },
    h('div', { style: { fontSize: 13, fontWeight: 800 } },
      `On hold: only ${ctx.roleLabel || 'Admin'} and above can see this panel. It is still in development, so nobody below you has access yet.`),
    info ? h('div', { style: { fontSize: 12, fontWeight: 600, marginTop: 2 } }, `Turns back on when ${info.on}.`) : null,
  );
}

// Small "On hold" pill for a nav row.
export function HoldPill() {
  const { bg, fg } = statusFill('warn');
  return React.createElement('span', {
    'data-testid': 'nav-hold-pill', title: 'On hold: only admin/owner can see this panel right now',
    style: { marginLeft: 'auto', background: bg, color: fg, borderRadius: 999, fontSize: 8, fontWeight: 800, padding: '1px 6px', textTransform: 'uppercase', letterSpacing: '.03em', whiteSpace: 'nowrap', flexShrink: 0 },
  }, 'On hold');
}
