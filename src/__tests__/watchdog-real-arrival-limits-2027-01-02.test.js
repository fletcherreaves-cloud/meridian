// @ts-nocheck
// Late-data emails: each feed's limit matches when its data really lands, and a held-back day still emails (owner go 2027-01-02).
// Runs checkStream, the function the scheduled job calls, with a stand-in for GitHub and for the database.
import { describe, it, expect, vi } from 'vitest';
import { STREAMS, streamFreshness } from '../engine/stream-freshness.js';
import { checkStream } from '../../scripts/scheduled-pull-watchdog.mjs';
import { PULL_REGISTRY } from '../../scripts/lib/scheduled-pull-registry.mjs';

const fetchImpl = async () => ({ ok: true, json: async () => [] });
async function run(key, latest, now) {
  const collect = [];
  const r = await checkStream(key, { fetchLatest: async () => latest, now: new Date(now), token: 't', owner: 'o', repo: 'r', fetchImpl, collect, notifyImpl: vi.fn() });
  return { action: r.action, emailed: collect.length };
}

// Real moments from Dec 31 to Jan 2 when an email went out although the feed was current.
const FALSE_ALARMS = [
  ['squadle', '2027-01-01', '2027-01-02T16:01:00Z'],
  ['complianceAudit', '2027-01-01', '2027-01-02T16:01:00Z'],
  ['lifelenzAttendance', '2026-12-31', '2027-01-02T14:31:00Z'],
  ['employeePerformance', '2026-12-31', '2027-01-02T14:31:00Z'],
  ['glimpse', '2026-12-31', '2027-01-02T14:31:00Z'],
  ['scheduleVariance', '2027-01-01T17:54:00.000+00:00', '2027-01-02T15:31:00Z'],
];
// The latest the next day's rows landed on any day in the two months measured.
const LATEST_NORMAL = [
  ['squadle', '2026-12-27', '2026-12-28T21:40:00Z'],
  ['complianceAudit', '2026-12-27', '2026-12-28T20:43:00Z'],
  ['lifelenzAttendance', '2026-12-26', '2026-12-28T23:49:00Z'],
  ['employeePerformance', '2026-12-26', '2026-12-28T23:48:00Z'],
  ['glimpse', '2026-12-26', '2026-12-28T21:30:00Z'],
  ['scheduleVariance', '2026-12-26T16:00:00.000+00:00', '2026-12-27T23:31:00Z'],
];
// Jan 2's pull never lands: the newest row is still the one from the day before.
const HELD_BACK = [
  ['squadle', '2027-01-01', '2027-01-03T00:31:00Z'],
  ['complianceAudit', '2027-01-01', '2027-01-03T00:31:00Z'],
  ['lifelenzAttendance', '2026-12-31', '2027-01-03T00:31:00Z'],
  ['employeePerformance', '2026-12-31', '2027-01-03T00:31:00Z'],
  ['glimpse', '2026-12-31', '2027-01-03T00:31:00Z'],
  ['scheduleVariance', '2027-01-01T17:54:00.000+00:00', '2027-01-03T12:01:00Z'],
];

describe('late-data emails', () => {
  it.each(FALSE_ALARMS)('%s: quiet at the moment of the false alarm', async (key, latest, now) => {
    expect(await run(key, latest, now)).toEqual({ action: 'ok', emailed: 0 });
  });
  it.each(LATEST_NORMAL)('%s: quiet on its latest normal day', async (key, latest, now) => {
    expect(await run(key, latest, now)).toEqual({ action: 'ok', emailed: 0 });
  });
  it.each(HELD_BACK)('%s: a day held back still emails', async (key, latest, now) => {
    expect(await run(key, latest, now)).toEqual({ action: 'retriggered', emailed: 1 });
  });
  it('dates schedule edits by the last good pull, in the job and in the app', () => {
    expect(PULL_REGISTRY.scheduleVariance.dateCol).toBe('updated_at');
    expect(STREAMS.find(s => s.key === 'scheduleVariance').dateField).toBe('updatedAt');
    const ds = { scheduleVarianceRows: [{ occurredAt: '2026-12-29T22:38:00', updatedAt: '2027-01-02T16:44:47+00:00' }] };
    expect(streamFreshness(ds, new Date('2027-01-02T18:00:00Z'))[0]).toMatchObject({ key: 'scheduleVariance', staleDays: 0, severity: 'ok' });
  });
});
