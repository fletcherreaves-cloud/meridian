// @ts-nocheck
// Panel effectiveness scorecard (owner request via The Pass, built 2026-12-10) — pure
// classification over buildPanelSummary() entries. Plain fixture arrays, no DOM/network/React.
// Real production app_panel_sessions had 0 rows when this was written (measured live, see
// memory/finding-panel-effectiveness-scorecard-2026-12-10.md) — these fixtures exercise the
// classification logic itself, not a claim about current real volume.
import { describe, it, expect } from 'vitest';
import {
  classifyPanelEffectiveness, buildPanelEffectiveness, buildEffectivenessOverview,
  MIN_SESSIONS_FOR_SCORE, HIGH_BOUNCE_RATE, LOW_ACTIVE_RATIO,
} from '../engine/panel-effectiveness.js';
import { buildPanelSummary } from '../engine/panel-usage.js';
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

describe('buildPanelEffectiveness — real-world zero-data state', () => {
  it('with zero sessions (the real measured production state as of 2026-12-10), every panel is insufficient-data', () => {
    const results = buildPanelEffectiveness([], { now: NOW });
    expect(results.length).toBe(PANELS.length);
    expect(results.every(r => r.status === 'insufficient-data')).toBe(true);
    expect(results.every(r => r.reasons[0] === 'zero recorded sessions')).toBe(true);
    const overview = buildEffectivenessOverview(results);
    expect(overview['insufficient-data']).toBe(PANELS.length);
    expect(overview.healthy).toBe(0);
    expect(overview['dead-weight']).toBe(0);
  });
});

describe('classifyPanelEffectiveness', () => {
  function summaryFor(panelId, sessions) {
    return buildPanelSummary(sessions, { now: NOW }).find(s => s.panelId === panelId);
  }

  it('below MIN_SESSIONS_FOR_SCORE stays insufficient-data no matter how bad the other signals are', () => {
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE - 1 },
      () => row({ panel_id: 'security', active_seconds: 1, idle_seconds: 0, hidden_seconds: 0, started_at: iso(60 * 86400000) }));
    const entry = classifyPanelEffectiveness(summaryFor('security', sessions), { now: NOW });
    expect(entry.status).toBe('insufficient-data');
    expect(entry.reasons[0]).toMatch(new RegExp(`only ${MIN_SESSIONS_FOR_SCORE - 1} recorded sessions \\(need ${MIN_SESSIONS_FOR_SCORE}\\+`));
  });

  it('a nav panel with enough sessions, low bounce, high engagement, viewed recently -> healthy', () => {
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE },
      () => row({ panel_id: 'security', active_seconds: 90, idle_seconds: 10, hidden_seconds: 0, started_at: iso(0) }));
    const entry = classifyPanelEffectiveness(summaryFor('security', sessions), { now: NOW });
    expect(entry.kind).toBe('nav'); // security is kind:'nav' in the live registry
    expect(entry.status).toBe('healthy');
    expect(entry.reasons).toEqual([]);
    expect(entry.bounceRate).toBe(0);
    expect(entry.engagementRatio).toBe(0.9);
  });

  it('a live nav/hub-tab surface, enough sessions, but not viewed in 30+ days -> dead-weight', () => {
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE },
      () => row({ panel_id: 'security', active_seconds: 90, idle_seconds: 10, hidden_seconds: 0, started_at: iso(45 * 86400000) }));
    const entry = classifyPanelEffectiveness(summaryFor('security', sessions), { now: NOW, neverOpenedDays: 30 });
    expect(entry.status).toBe('dead-weight');
    expect(entry.reasons[0]).toMatch(/not viewed recently despite 10 lifetime sessions/);
  });

  it('a non-live-surface panel (test-kitchen/internal) that is stale gets "attention", not "dead-weight" (it was never a promoted destination to begin with)', () => {
    const tk = PANELS.find(p => p.kind === 'test-kitchen');
    expect(tk).toBeTruthy();
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE },
      () => row({ panel_id: tk.id, active_seconds: 90, idle_seconds: 10, hidden_seconds: 0, started_at: iso(45 * 86400000) }));
    const entry = classifyPanelEffectiveness(summaryFor(tk.id, sessions), { now: NOW, neverOpenedDays: 30 });
    expect(entry.status).toBe('attention');
  });

  it('high bounce rate alone (recently viewed, enough sessions) -> attention, with the exact rate named', () => {
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE },
      (_, i) => row({
        panel_id: 'security', started_at: iso(0),
        active_seconds: i < 4 ? 1 : 90, idle_seconds: i < 4 ? 0 : 10, hidden_seconds: 0, // 4/10 = 40% bounces
      }));
    const entry = classifyPanelEffectiveness(summaryFor('security', sessions), { now: NOW });
    expect(entry.bounceRate).toBeCloseTo(0.4);
    expect(entry.bounceRate).toBeGreaterThanOrEqual(HIGH_BOUNCE_RATE);
    expect(entry.status).toBe('attention');
    expect(entry.reasons.some(r => r.includes('40% of visits are bounces'))).toBe(true);
  });

  it('low engagement ratio alone (mostly idle while visible) -> attention, with the exact ratio named', () => {
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE },
      () => row({ panel_id: 'security', started_at: iso(0), active_seconds: 10, idle_seconds: 90, hidden_seconds: 0 }));
    const entry = classifyPanelEffectiveness(summaryFor('security', sessions), { now: NOW });
    expect(entry.engagementRatio).toBeCloseTo(0.1);
    expect(entry.engagementRatio).toBeLessThan(LOW_ACTIVE_RATIO);
    expect(entry.status).toBe('attention');
    expect(entry.reasons.some(r => r.includes('10% active of visible time'))).toBe(true);
  });

  it('engagementRatio is null (not 0) when a panel has sessions but zero visible (active+idle) time', () => {
    const sessions = Array.from({ length: MIN_SESSIONS_FOR_SCORE },
      () => row({ panel_id: 'security', started_at: iso(0), active_seconds: 0, idle_seconds: 0, hidden_seconds: 60 }));
    const entry = classifyPanelEffectiveness(summaryFor('security', sessions), { now: NOW });
    expect(entry.engagementRatio).toBeNull();
  });
});
