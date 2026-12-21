// @ts-nocheck
// Readiness audit B5 (2026-12-19): Time Off email recipient is a SETTING, not a hardcode.
// Pure-logic tests for supabase/functions/send-push/push-targets.js (no Deno runner exists here).
// The index.ts glue (profiles read, Resend fetch) is NOT exercised -- covered by the one-recipient
// live test in memory/plan-timeoff-email-recipients-2026-12-19.md, which needs the owner's go.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import {
  readTimeOffEmailConfig, planTimeOffEmails, timeOffEmailAudience, DEFAULT_TIMEOFF_EMAIL_OWNER,
} from '../../supabase/functions/send-push/push-targets.js';

const decision = { type: 'time_off', title: 'Time off request approved', target_user_ids: ['u1'] };
const newReq = { type: 'time_off', title: 'New time off request to review', target_user_ids: ['u2'], payload: { requestId: 'r1' } };
const emails = new Map([['u1', 'Req@Example.com'], ['u2', 'appr@example.com'], ['u3', 'none-ok@example.com']]);

describe('readTimeOffEmailConfig fails safe', () => {
  it('defaults to owner_only with no secrets set', () => {
    const c = readTimeOffEmailConfig({});
    expect(c).toMatchObject({ mode: 'owner_only', owner: DEFAULT_TIMEOFF_EMAIL_OWNER, allowlist: null, approverEmail: true });
  });
  it('a typo or unknown mode is owner_only, never recipient', () => {
    for (const m of ['Recipients', 'all', '', 'true', undefined]) expect(readTimeOffEmailConfig({ TIMEOFF_EMAIL_MODE: m }).mode).toBe('owner_only');
  });
  it('recipient is case/space tolerant; accepts a Deno.env-style getter', () => {
    expect(readTimeOffEmailConfig({ TIMEOFF_EMAIL_MODE: ' Recipient ' }).mode).toBe('recipient');
    expect(readTimeOffEmailConfig({ get: k => ({ TIMEOFF_EMAIL_MODE: 'recipient' })[k] }).mode).toBe('recipient');
  });
  it('allowlist drops malformed entries and an empty list means unrestricted', () => {
    expect([...readTimeOffEmailConfig({ TIMEOFF_EMAIL_ALLOWLIST: 'A@x.com, nope ,b@y.org' }).allowlist]).toEqual(['a@x.com', 'b@y.org']);
    expect(readTimeOffEmailConfig({ TIMEOFF_EMAIL_ALLOWLIST: '  ' }).allowlist).toBeNull();
  });
  it('invalid owner override falls back to the default owner', () => {
    expect(readTimeOffEmailConfig({ TIMEOFF_EMAIL_OWNER: 'not-an-email' }).owner).toBe(DEFAULT_TIMEOFF_EMAIL_OWNER);
  });
});

describe('planTimeOffEmails', () => {
  const owner = readTimeOffEmailConfig({});
  const rec = readTimeOffEmailConfig({ TIMEOFF_EMAIL_MODE: 'recipient' });

  it('owner_only = exactly one owner email per event, whoever it is about (today\'s behaviour)', () => {
    expect(planTimeOffEmails({ row: decision, recipientIds: new Set(['u1']), emailByUserId: emails, config: owner }).to).toEqual([DEFAULT_TIMEOFF_EMAIL_OWNER]);
    expect(planTimeOffEmails({ row: decision, recipientIds: new Set(['u1', 'u2', 'u3']), emailByUserId: emails, config: owner }).to).toEqual([DEFAULT_TIMEOFF_EMAIL_OWNER]);
  });
  it('nobody eligible (everyone opted out) sends nothing in either mode', () => {
    expect(planTimeOffEmails({ row: decision, recipientIds: new Set(), emailByUserId: emails, config: owner }).to).toEqual([]);
    expect(planTimeOffEmails({ row: decision, recipientIds: new Set(), emailByUserId: emails, config: rec }).to).toEqual([]);
  });
  it('recipient mode resolves each person\'s OWN address, lowercased, one message each', () => {
    expect(planTimeOffEmails({ row: decision, recipientIds: new Set(['u1']), emailByUserId: emails, config: rec }).to).toEqual(['req@example.com']);
    expect(planTimeOffEmails({ row: newReq, recipientIds: new Set(['u2']), emailByUserId: emails, config: rec }).to).toEqual(['appr@example.com']);
    const ann = { type: 'time_off', title: 'New announcement', target_user_ids: ['u1', 'u2'] };
    expect(planTimeOffEmails({ row: ann, recipientIds: new Set(['u1', 'u2']), emailByUserId: emails, config: rec }).to).toEqual(['req@example.com', 'appr@example.com']);
  });
  it('recipient mode never falls back to the owner address when a profile has no usable email', () => {
    const p = planTimeOffEmails({ row: decision, recipientIds: new Set(['uX']), emailByUserId: emails, config: rec });
    expect(p.to).toEqual([]);
    expect(p.skipped.noAddress).toBe(1);
  });
  it('allowlist confines recipient mode to the throwaway test address', () => {
    const cfg = readTimeOffEmailConfig({ TIMEOFF_EMAIL_MODE: 'recipient', TIMEOFF_EMAIL_ALLOWLIST: 'appr@example.com' });
    const p = planTimeOffEmails({ row: decision, recipientIds: new Set(['u1', 'u2']), emailByUserId: emails, config: cfg });
    expect(p.to).toEqual(['appr@example.com']);
    expect(p.skipped.notAllowlisted).toBe(1);
  });
  it('duplicate addresses collapse to one message', () => {
    const dup = new Map([['a', 'same@x.com'], ['b', 'SAME@x.com']]);
    expect(planTimeOffEmails({ row: decision, recipientIds: new Set(['a', 'b']), emailByUserId: dup, config: rec }).to).toEqual(['same@x.com']);
  });
  it('TIMEOFF_EMAIL_APPROVER=off keeps only the new-request event in-app, in both modes', () => {
    for (const mode of ['owner_only', 'recipient']) {
      const cfg = readTimeOffEmailConfig({ TIMEOFF_EMAIL_MODE: mode, TIMEOFF_EMAIL_APPROVER: 'off' });
      expect(planTimeOffEmails({ row: newReq, recipientIds: new Set(['u2']), emailByUserId: emails, config: cfg }).to).toEqual([]);
      expect(planTimeOffEmails({ row: decision, recipientIds: new Set(['u1']), emailByUserId: emails, config: cfg }).to.length).toBe(1);
    }
  });
  it('audience: only the event carrying payload.requestId is an approver event', () => {
    expect(timeOffEmailAudience(newReq)).toBe('approver');
    expect(timeOffEmailAudience(decision)).toBe('person');
  });
});

describe('index.ts wiring (revert check: the hardcode must not come back, the planner must be called)', () => {
  const src = fs.readFileSync('supabase/functions/send-push/index.ts', 'utf8');
  it('no hardcoded recipient constant is used any more', () => {
    expect(src).not.toMatch(/to:\s*\[TIMEOFF_EMAIL_TO_OWNER_ONLY\]/);
    expect(src).not.toMatch(/const TIMEOFF_EMAIL_TO_OWNER_ONLY/);
  });
  it('reads config per request and sends through the planner, one message per recipient', () => {
    expect(src).toMatch(/readTimeOffEmailConfig\(Deno\.env\)/);
    expect(src).toMatch(/planTimeOffEmails\(/);
    expect(src).toMatch(/for \(const to of emailPlan\.to\)/);
    // Sender display name now comes from emailFromName(row) ('Time Off' for Time Off events, 2026-12-21); still one
    // message per planned recipient.
    expect(src).toMatch(/body: JSON\.stringify\(\{ from: `\$\{emailFromName\(row\)\} <\$\{RESEND_FROM_ADDRESS\}>`, to: \[to\]/);
  });
  it('the per-user opt-out still runs before any recipient is planned', () => {
    expect(src.indexOf('filterByPersonalEmailPrefs(eligibleUserIds')).toBeGreaterThan(0);
    expect(src.indexOf('filterByPersonalEmailPrefs(eligibleUserIds')).toBeLessThan(src.indexOf('planTimeOffEmails('));
  });
});
