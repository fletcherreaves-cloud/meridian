// @ts-nocheck
// GitHub starts scheduled runs 6-8 hours late, so the Time Off jobs with a send window need the database timer too
// (memory/finding-timeoff-jobs-late-github-cron-2026-12-22.md). Each timer must name a real workflow that can be
// dispatched, never overlaps its own GitHub run, and fires inside the 8am Chicago window in winter and in summer.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSummaryHour } from '../engine/time-off-comms.js';
import { isDigestWindow } from '../engine/time-off-digest.js';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');
const sql = read('supabase/schema-external-heartbeat-time-off-2026-12-22.sql');
const jobs = [...sql.matchAll(/cron\.schedule\('external-heartbeat-([a-z-]+)', '([^']+)'[\s\S]*?workflows\/([a-z-]+)\.yml/g)].map(m => ({ name: m[1], cron: m[2], workflow: m[3] }));

describe('Time Off database timers', () => {
  it('covers the four jobs, each pointing at its own dispatchable, non-overlapping workflow', () => {
    expect(jobs.map(j => j.name).sort()).toEqual(['time-off-comm-summary', 'time-off-coverage-digest', 'time-off-escalate', 'time-off-invite-reminders']);
    for (const j of jobs) {
      expect(j.workflow).toBe(j.name);
      const wf = read(`.github/workflows/${j.workflow}.yml`);
      expect(wf).toMatch(/workflow_dispatch:/);
      expect(wf).toMatch(/concurrency:\n {2}group: [^\n]+\n {2}cancel-in-progress: false/);
    }
  });
  it('the two 8am emails fire inside their window, winter and summer', () => {
    const fires = (name, day) => { const [m, h] = jobs.find(j => j.name === name).cron.split(' '); return h.split(',').map(x => new Date(`${day}T${x.padStart(2, '0')}:${m.padStart(2, '0')}:00Z`)); };
    for (const day of ['2027-01-04', '2027-07-05']) { // both Mondays: CST, CDT
      expect(fires('time-off-comm-summary', day).some(isSummaryHour)).toBe(true);
      expect(fires('time-off-coverage-digest', day).some(isDigestWindow)).toBe(true);
    }
    expect(jobs.find(j => j.name === 'time-off-coverage-digest').cron).toMatch(/ 1$/);
  });
  it('never carries a token', () => {
    expect(sql).not.toMatch(/ghp_|github_pat_[A-Za-z0-9]{10}/);
    expect(sql.match(/vault\.decrypted_secrets/g)).toHaveLength(4);
  });
});
