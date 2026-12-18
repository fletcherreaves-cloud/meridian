// @ts-nocheck
// ── Panel usage aggregations (owner request, live 2026-12-10) ────────────────────────────────
// Pure functions over app_panel_sessions rows (src/lib/supabase.js's loadAppPanelSessions) plus
// panel-registry.js's own id list — every function here is a plain reducer, no React/DOM/
// network, so src/__tests__/panel-usage.test.js drives them with plain fixture arrays. The UI
// layer (src/views/access-log.js) only calls these and renders the result. See
// memory/project-access-log.md for the scope-addition this file covers (owner-approved, live,
// 2026-12-10): never/rarely-opened panels, bounce visits, repeat-view cadence, role breakdown,
// action-taken. Explicitly OUT of scope, raised and declined by the owner directly: correlating
// usage with store performance metrics — not built here, not anywhere in this pass.
import { PANELS, PANEL_BY_ID } from '../app/panel-registry.js';
import { BOUNCE_THRESHOLD_MS } from '../lib/panel-tracking.js';

import { isRealUsageRow } from '../lib/usage-context.js';

const DAY_MS = 86400000;

// Phase 0 (2026-12-17): reports count REAL usage by default — developer/test accounts and View-as
// previews are excluded unless the viewer flips the "include" toggle. Works on both
// app_panel_sessions and app_access_log rows (same tag columns).
export function filterRealUsage(rows, includeTest = false) {
  const list = rows || [];
  return includeTest ? list : list.filter(isRealUsageRow);
}

function rowTotalMs(row) {
  return ((row.active_seconds || 0) + (row.idle_seconds || 0) + (row.hidden_seconds || 0)) * 1000;
}

export function isBounceRow(row) {
  return rowTotalMs(row) < BOUNCE_THRESHOLD_MS;
}

// Every panel-registry id, even one with ZERO sessions — "never opened" must show up as a zero
// row, not be silently absent because there's nothing to group over. A session for an id no
// longer in the live registry (a retired/renamed panel) still counts as real history and is
// included, just without a registry label/section.
export function buildPanelSummary(sessions, { now = Date.now(), neverOpenedDays = 30 } = {}) {
  const byPanel = new Map();
  for (const p of PANELS) {
    byPanel.set(p.id, {
      panelId: p.id, label: p.label, section: p.section, kind: p.kind, inRegistry: true,
      sessionCount: 0, totalSeconds: 0, activeSeconds: 0, idleSeconds: 0, hiddenSeconds: 0,
      bounceCount: 0, lastViewedAt: null,
    });
  }
  for (const row of (sessions || [])) {
    let entry = byPanel.get(row.panel_id);
    if (!entry) {
      entry = {
        panelId: row.panel_id, label: row.panel_id, section: null, kind: null, inRegistry: false,
        sessionCount: 0, totalSeconds: 0, activeSeconds: 0, idleSeconds: 0, hiddenSeconds: 0,
        bounceCount: 0, lastViewedAt: null,
      };
      byPanel.set(row.panel_id, entry);
    }
    entry.sessionCount += 1;
    entry.totalSeconds += Math.round(rowTotalMs(row) / 1000);
    entry.activeSeconds += row.active_seconds || 0;
    entry.idleSeconds += row.idle_seconds || 0;
    entry.hiddenSeconds += row.hidden_seconds || 0;
    if (isBounceRow(row)) entry.bounceCount += 1;
    const t = +new Date(row.started_at);
    if (!Number.isNaN(t) && (entry.lastViewedAt == null || t > entry.lastViewedAt)) entry.lastViewedAt = t;
  }
  return [...byPanel.values()].map(e => ({
    ...e,
    daysSinceLastViewed: e.lastViewedAt == null ? null : Math.floor((now - e.lastViewedAt) / DAY_MS),
    // "Never opened recently" -- zero sessions ever, OR last viewed longer ago than
    // neverOpenedDays. A genuinely never-viewed panel (lastViewedAt===null) always qualifies
    // regardless of threshold.
    neverOpenedRecently: e.lastViewedAt == null || (now - e.lastViewedAt) > neverOpenedDays * DAY_MS,
  }));
}

// Bounce visits (owner-approved scope addition, 2026-12-10) -- a distinct signal from low total
// time: surfaced as its own report, never folded into averages. See panel-tracking.js's
// BOUNCE_THRESHOLD_MS for the 5s threshold and why.
export function buildBounceReport(sessions) {
  const rows = (sessions || []).filter(isBounceRow);
  const byPanel = new Map();
  for (const row of rows) {
    const panelId = row.panel_id;
    const e = byPanel.get(panelId) || { panelId, label: (PANEL_BY_ID[panelId]?.label) || panelId, count: 0 };
    e.count += 1;
    byPanel.set(panelId, e);
  }
  return { rows, byPanel: [...byPanel.values()].sort((a, b) => b.count - a.count) };
}

// Repeat-view cadence per (actor, panel) over a rolling window, measured in DISTINCT CALENDAR
// DAYS viewed within that window — a deliberate approximation of "business days" (the owner's
// own framing, "18 of the last 20 business days"): a true business-day count needs a
// holiday/weekend-aware calendar this function has no access to, so this reports calendar days
// instead and names that explicitly in its output/UI rather than silently passing off one for
// the other. windowDays defaults to 28 (4 calendar weeks), the closest round number to "20
// business days" without claiming business-day precision.
export function buildUserPanelCadence(sessions, { now = Date.now(), windowDays = 28 } = {}) {
  const cutoff = now - windowDays * DAY_MS;
  const byKey = new Map();
  for (const row of (sessions || [])) {
    const t = +new Date(row.started_at);
    if (Number.isNaN(t)) continue;
    const key = row.actor_id + '|' + row.panel_id;
    let e = byKey.get(key);
    if (!e) {
      e = {
        actorId: row.actor_id, panelId: row.panel_id, totalViews: 0,
        daysInWindow: new Set(), firstViewedAt: t, lastViewedAt: t,
      };
      byKey.set(key, e);
    }
    e.totalViews += 1;
    if (t < e.firstViewedAt) e.firstViewedAt = t;
    if (t > e.lastViewedAt) e.lastViewedAt = t;
    if (t >= cutoff) e.daysInWindow.add(new Date(t).toISOString().slice(0, 10));
  }
  return [...byKey.values()].map(e => ({
    actorId: e.actorId,
    panelId: e.panelId,
    totalViews: e.totalViews,
    distinctDaysInWindow: e.daysInWindow.size,
    windowDays,
    firstViewedAt: e.firstViewedAt,
    lastViewedAt: e.lastViewedAt,
  })).sort((a, b) => b.distinctDaysInWindow - a.distinctDaysInWindow);
}

// Role breakdown — `actorRoleOf(actorId) => roleId|null`, resolved the same way access-log.js
// already resolves actor identity (a `profiles` lookup); not re-derived here.
export function buildRoleBreakdown(sessions, actorRoleOf) {
  const byPanel = new Map();
  for (const row of (sessions || [])) {
    const panelId = row.panel_id;
    const role = (actorRoleOf && actorRoleOf(row.actor_id)) || 'unknown';
    let e = byPanel.get(panelId);
    if (!e) { e = { panelId, byRole: new Map() }; byPanel.set(panelId, e); }
    e.byRole.set(role, (e.byRole.get(role) || 0) + 1);
  }
  return [...byPanel.values()].map(e => {
    const byRole = [...e.byRole.entries()].map(([role, count]) => ({ role, count })).sort((a, b) => b.count - a.count);
    return { panelId: e.panelId, byRole, totalViews: byRole.reduce((s, r) => s + r.count, 0) };
  }).sort((a, b) => b.totalViews - a.totalViews);
}

// Action-taken vs just-viewed, for the small, deliberately-scoped set of panels that call
// markAction() at all (src/lib/panel-tracking.js's usePanelViewSession return value). A panel
// where action_taken is null on EVERY session is left out entirely — this must only ever report
// on panels actually wired for it, never imply every panel was checked for an action.
export function buildActionTakenSummary(sessions) {
  const byPanel = new Map();
  for (const row of (sessions || [])) {
    if (row.action_taken == null) continue;
    let e = byPanel.get(row.panel_id);
    if (!e) { e = { panelId: row.panel_id, label: (PANEL_BY_ID[row.panel_id]?.label) || row.panel_id, tracked: 0, taken: 0 }; byPanel.set(row.panel_id, e); }
    e.tracked += 1;
    if (row.action_taken) e.taken += 1;
  }
  return [...byPanel.values()];
}
