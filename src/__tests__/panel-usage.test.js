// @ts-nocheck
// Owner-approved scope addition, live 2026-12-10: never/rarely-opened panels, bounce visits,
// repeat-view cadence, role breakdown, action-taken -- all pure aggregations in
// src/engine/panel-usage.js over app_panel_sessions rows. Pure functions, plain fixture arrays,
// no DOM/network/React needed.
import { describe, it, expect } from 'vitest';
import {
  buildPanelSummary, buildBounceReport, buildUserPanelCadence, buildRoleBreakdown,
  buildActionTakenSummary, isBounceRow,
} from '../engine/panel-usage.js';
import { PANELS } from '../app/panel-registry.js';

const NOW = new Date('2026-12-10T12:00:00Z').getTime();
function iso(msAgo) { return new Date(NOW - msAgo).toISOString(); }

function row(overrides) {
  return {
    id: 'r-' + Math.random(), actor_id: 'u1', panel_id: 'security',
    started_at: iso(60_000), ended_at: iso(0),
    active_seconds: 50, idle_seconds: 10, hidden_seconds: 0, action_taken: null,
    ...overrides,
  };
}

describe('buildPanelSummary', () => {
  it('includes EVERY registry panel, even with zero sessions, as a zero row', () => {
    const summary = buildPanelSummary([], { now: NOW });
    expect(summary.length).toBe(PANELS.length);
    const sec = summary.find(s => s.panelId === 'security');
    expect(sec.sessionCount).toBe(0);
    expect(sec.lastViewedAt).toBeNull();
    expect(sec.neverOpenedRecently).toBe(true); // never viewed at all -> always "never recently"
  });

  it('aggregates totals/active/idle/hidden across multiple sessions for one panel', () => {
    const sessions = [
      row({ panel_id: 'security', active_seconds: 100, idle_seconds: 20, hidden_seconds: 5 }),
      row({ panel_id: 'security', active_seconds: 30, idle_seconds: 10, hidden_seconds: 0 }),
    ];
    const summary = buildPanelSummary(sessions, { now: NOW });
    const sec = summary.find(s => s.panelId === 'security');
    expect(sec.sessionCount).toBe(2);
    expect(sec.activeSeconds).toBe(130);
    expect(sec.idleSeconds).toBe(30);
    expect(sec.hiddenSeconds).toBe(5);
    expect(sec.totalSeconds).toBe(130 + 30 + 5);
  });

  it('a recent view is NOT flagged "never opened recently"; an old one is', () => {
    const recentSessions = [row({ panel_id: 'security', started_at: iso(2 * 86400000) })]; // 2 days ago
    const staleSessions = [row({ panel_id: 'security', started_at: iso(45 * 86400000) })]; // 45 days ago
    const recent = buildPanelSummary(recentSessions, { now: NOW, neverOpenedDays: 30 }).find(s => s.panelId === 'security');
    const stale = buildPanelSummary(staleSessions, { now: NOW, neverOpenedDays: 30 }).find(s => s.panelId === 'security');
    expect(recent.neverOpenedRecently).toBe(false);
    expect(stale.neverOpenedRecently).toBe(true);
    expect(stale.daysSinceLastViewed).toBe(45);
  });

  it('keeps a session for a retired/renamed panel id, flagged as not in the live registry', () => {
    const sessions = [row({ panel_id: 'some-retired-id' })];
    const summary = buildPanelSummary(sessions, { now: NOW });
    const retired = summary.find(s => s.panelId === 'some-retired-id');
    expect(retired).toBeTruthy();
    expect(retired.inRegistry).toBe(false);
    expect(retired.sessionCount).toBe(1);
  });

  it('counts a bounce (<5s total) into bounceCount', () => {
    const sessions = [row({ active_seconds: 2, idle_seconds: 0, hidden_seconds: 0 })];
    const summary = buildPanelSummary(sessions, { now: NOW });
    expect(summary.find(s => s.panelId === 'security').bounceCount).toBe(1);
  });
});

describe('isBounceRow / buildBounceReport', () => {
  it('flags a sub-5s row and leaves a real visit alone', () => {
    expect(isBounceRow(row({ active_seconds: 1, idle_seconds: 0, hidden_seconds: 0 }))).toBe(true);
    expect(isBounceRow(row({ active_seconds: 30, idle_seconds: 0, hidden_seconds: 0 }))).toBe(false);
  });

  it('groups bounces by panel, sorted by count descending', () => {
    const sessions = [
      row({ panel_id: 'aiscan', active_seconds: 1, idle_seconds: 0, hidden_seconds: 0 }),
      row({ panel_id: 'aiscan', active_seconds: 1, idle_seconds: 0, hidden_seconds: 0 }),
      row({ panel_id: 'security', active_seconds: 1, idle_seconds: 0, hidden_seconds: 0 }),
      row({ panel_id: 'security', active_seconds: 60, idle_seconds: 0, hidden_seconds: 0 }), // not a bounce
    ];
    const report = buildBounceReport(sessions);
    expect(report.rows.length).toBe(3);
    expect(report.byPanel[0]).toMatchObject({ panelId: 'aiscan', count: 2 });
    expect(report.byPanel[1]).toMatchObject({ panelId: 'security', count: 1 });
  });
});

describe('buildUserPanelCadence', () => {
  it('counts distinct calendar days within the window, not raw view count', () => {
    const sessions = [
      row({ actor_id: 'gm1', panel_id: 'morning-brief', started_at: iso(0) }),
      row({ actor_id: 'gm1', panel_id: 'morning-brief', started_at: iso(0) }), // same day, 2nd view
      row({ actor_id: 'gm1', panel_id: 'morning-brief', started_at: iso(86400000) }), // yesterday
    ];
    const [entry] = buildUserPanelCadence(sessions, { now: NOW, windowDays: 28 });
    expect(entry.totalViews).toBe(3);
    expect(entry.distinctDaysInWindow).toBe(2);
  });

  it('excludes a view outside the window from the distinct-days count but keeps it in totalViews', () => {
    const sessions = [
      row({ actor_id: 'gm1', panel_id: 'morning-brief', started_at: iso(0) }),
      row({ actor_id: 'gm1', panel_id: 'morning-brief', started_at: iso(60 * 86400000) }), // 60 days ago
    ];
    const [entry] = buildUserPanelCadence(sessions, { now: NOW, windowDays: 28 });
    expect(entry.totalViews).toBe(2);
    expect(entry.distinctDaysInWindow).toBe(1);
  });

  it('keeps different users/panels as separate entries', () => {
    const sessions = [
      row({ actor_id: 'gm1', panel_id: 'morning-brief' }),
      row({ actor_id: 'gm2', panel_id: 'morning-brief' }),
      row({ actor_id: 'gm1', panel_id: 'security' }),
    ];
    const cadence = buildUserPanelCadence(sessions, { now: NOW });
    expect(cadence.length).toBe(3);
  });
});

describe('buildRoleBreakdown', () => {
  it('tallies views per panel by role, with percentages derivable from the counts', () => {
    const sessions = [
      row({ actor_id: 'u1', panel_id: 'morning-brief' }),
      row({ actor_id: 'u2', panel_id: 'morning-brief' }),
      row({ actor_id: 'u3', panel_id: 'morning-brief' }),
    ];
    const roleOf = (id) => ({ u1: 'gm', u2: 'gm', u3: 'do' }[id]);
    const [entry] = buildRoleBreakdown(sessions, roleOf);
    expect(entry.panelId).toBe('morning-brief');
    expect(entry.totalViews).toBe(3);
    expect(entry.byRole).toEqual(expect.arrayContaining([
      { role: 'gm', count: 2 }, { role: 'do', count: 1 },
    ]));
  });

  it('falls back to "unknown" when the role resolver has nothing', () => {
    const [entry] = buildRoleBreakdown([row({ actor_id: 'ghost' })], () => null);
    expect(entry.byRole[0]).toEqual({ role: 'unknown', count: 1 });
  });
});

describe('buildActionTakenSummary', () => {
  it('only reports panels where action_taken was actually tracked (not null)', () => {
    const sessions = [
      row({ panel_id: 'admin-panel', action_taken: true }),
      row({ panel_id: 'admin-panel', action_taken: false }),
      row({ panel_id: 'settings', action_taken: null }), // never tracked here
    ];
    const summary = buildActionTakenSummary(sessions);
    expect(summary.length).toBe(1);
    expect(summary[0]).toMatchObject({ panelId: 'admin-panel', tracked: 2, taken: 1 });
  });

  it('returns an empty list when nothing was ever tracked', () => {
    expect(buildActionTakenSummary([row({ action_taken: null })])).toEqual([]);
  });
});
