// @ts-nocheck
// Invite reminders go out in the daytime only (owner ask 2027-01-01). Two things start the job (GitHub's schedule and the
// database timer), and GitHub can start hours late, so the hours are checked in both and the script refuses at night.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInviteReminders, isReminderHour } from '../../scripts/timeoff-invite-reminders.mjs';

const read = (f) => readFileSync(join(process.cwd(), f), 'utf8');
const yml = [...read('.github/workflows/time-off-invite-reminders.yml').matchAll(/- cron: '(\d+) (\d+) \* \* \*'/g)].map(m => [Number(m[1]), Number(m[2])]);
const sqlCron = read('supabase/schema-timeoff-reminders-daytime-2027-01-01.sql').match(/schedule := '(\d+) ([\d,]+) \* \* \*'/);
const db = sqlCron[2].split(',').map(h => [Number(sqlCron[1]), Number(h)]);
const at = (day, [m, h]) => new Date(Date.UTC(...day, h, m));
const WINTER = [2027, 0, 2], SUMMER = [2027, 6, 2];
const neverDb = { from() { throw new Error('the database must not be touched'); } };

describe('invite reminders run in the daytime', () => {
  it('both starters use the same three times, an hour or more apart', () => {
    expect(yml).toEqual(db);
    expect(yml).toHaveLength(3);
    for (let i = 1; i < yml.length; i++) expect((yml[i][1] * 60 + yml[i][0]) - (yml[i - 1][1] * 60 + yml[i - 1][0])).toBeGreaterThanOrEqual(60);
  });
  it('every start is inside the sending window, winter and summer', () => {
    for (const day of [WINTER, SUMMER]) for (const t of yml) expect(isReminderHour(at(day, t))).toBe(true);
  });
  it('the old overnight hours are outside it', () => {
    for (const day of [WINTER, SUMMER]) for (const t of [[13, 7], [37, 8], [7, 10]]) expect(isReminderHour(at(day, t))).toBe(false);
  });
  it('the window is 8am up to 7pm Chicago', () => {
    expect(isReminderHour(new Date('2027-01-02T13:59:00Z'))).toBe(false);
    expect(isReminderHour(new Date('2027-01-02T14:00:00Z'))).toBe(true);
    expect(isReminderHour(new Date('2027-01-03T00:59:00Z'))).toBe(true);
    expect(isReminderHour(new Date('2027-01-03T01:00:00Z'))).toBe(false);
  });
  it('a run that starts at night sends nothing and never reaches the database or the sign-in service', async () => {
    const otp = { auth: { signInWithOtp() { throw new Error('nothing may be sent'); } } };
    const r = await runInviteReminders({ db: neverDb, otp, now: new Date('2027-01-02T07:13:00Z'), log: () => {} });
    expect(r).toEqual({ skipped: 'hour', sent: 0, failed: 0, deferred: 0 });
  });
  it('a daytime run goes on to read the settings', async () => {
    await expect(runInviteReminders({ db: neverDb, otp: {}, now: new Date('2027-01-02T15:13:00Z'), log: () => {} })).rejects.toThrow('must not be touched');
  });
});
