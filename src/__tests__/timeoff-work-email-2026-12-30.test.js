// @vitest-environment node
// @ts-nocheck
// Approval emails go to the approver's work address (owner, 2026-12-30). Runs the real hourly escalation and the real weekly
// coverage script against an in-memory database; the edge function has no Deno runner here, so its wiring is read from source.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { timeOffAddressBook, planTimeOffEmails, readTimeOffEmailConfig } from '../../supabase/functions/send-push/push-targets.js';
import { runEscalations } from '../../scripts/time-off-escalate.mjs';
import { loadDigestProfiles } from '../../scripts/lib/timeoff-digest-io.mjs';
import { planCoverageDigests, digestDelivery } from '../engine/time-off-digest.js';
import { createFakeCommsDb } from '../test-utils/fake-comms-db.js';

const people = [
  { id: 'gm', name: 'Gina Manager', email: 'gina.home@example.com', work_email: 'Gina@Work.example' },
  { id: 'as', name: 'Avery Super', email: 'avery@work.example', work_email: null },
  { id: 'bad', name: 'Bad Address', email: 'bad@example.com', work_email: 'not an address' },
];
const toReview = { type: 'time_off', title: 'New time off request to review', payload: { requestId: 'r1' } };
const decided = { type: 'time_off', title: 'Your time off was approved' };
const cfg = readTimeOffEmailConfig({ TIMEOFF_EMAIL_MODE: 'recipient' });
const plan = (row, ids) => planTimeOffEmails({ row, recipientIds: ids, emailByUserId: timeOffAddressBook(row, people), config: cfg }).to;

afterEach(() => { vi.useRealTimers(); });

describe('which address', () => {
  it('an approval request goes to the work address; with none saved, or an unusable one, to the sign-in address', () => {
    expect(plan(toReview, ['gm', 'as', 'bad'])).toEqual(['gina@work.example', 'avery@work.example', 'bad@example.com']);
  });
  it('news about a manager\'s own time off, and announcements, stay with the address they sign in with', () => {
    expect(plan(decided, ['gm'])).toEqual(['gina.home@example.com']);
    expect(plan({ type: 'time_off', title: 'Office closed', payload: { announcementId: 'a1' } }, ['gm'])).toEqual(['gina.home@example.com']);
  });
});

describe('every sender uses it', () => {
  it('the overdue-request email to the next approver', async () => {
    const T0 = Date.parse('2027-01-04T12:00:00Z');
    const steps = [['as', 1], ['gm', 2]].map(([who, n]) => ({ id: 'st' + n, request_id: 'r1', step_order: n, approver_person_id: who, escalate_after_hours: 48, decision: 'pending', decided_at: null, escalated_at: null }));
    const db = createFakeCommsDb({
      time_off_requests: [{ id: 'r1', status: 'pending', current_step: 1, created_at: new Date(T0).toISOString(), person_id: 'crew', loc: '3708', bucket: 'pto', start_date: '2027-02-01', end_date: '2027-02-02', days_requested: 2, time_off_approval_steps: steps }],
      time_off_approval_steps: steps, time_off_audit_log: [], app_notifications: [], email_log: [], email_suppressions: [], user_settings: [],
      profiles: [...people, { id: 'crew', name: 'Casey Crew', email: 'casey@example.com' }],
    });
    const sent = [];
    await runEscalations({ db, env: { TIMEOFF_EMAIL_MODE: 'recipient' }, now: new Date(T0 + 48 * 3600e3), send: async m => { sent.push(m); return { ok: true, id: 'x' }; } });
    expect(sent.map(m => m.to)).toEqual(['gina@work.example']);
    expect(db.tables.email_log.map(e => [e.recipient_email, e.profile_id])).toEqual([['gina@work.example', 'gm']]);
  });
  it('the weekly coverage email, from the real profile read through to delivery', async () => {
    const db = createFakeCommsDb({ profiles: [{ ...people[0], role: 'gm', accessible_locs: ['3708'] }] });
    const profiles = await loadDigestProfiles(db);
    const { digests } = planCoverageDigests({ profiles, requests: [], steps: [], balances: [], prefsByUserId: new Map(), enabledStates: ['OK'], now: new Date('2027-01-04T14:11:00Z'), sendAllClear: true });
    expect(digests.map(d => digestDelivery(d, { config: cfg, planEmails: planTimeOffEmails }).to)).toEqual(['gina@work.example']);
  });
  it('the request email: the edge function reads work_email and builds its addresses with the shared rule', () => {
    const src = readFileSync('supabase/functions/send-push/index.ts', 'utf8');
    expect(src).toMatch(/from\('profiles'\)\.select\('id,email,work_email'\)/);
    expect(src).toMatch(/emailByUserId = timeOffAddressBook\(row, profs \|\| \[\]\)/);
  });
});
