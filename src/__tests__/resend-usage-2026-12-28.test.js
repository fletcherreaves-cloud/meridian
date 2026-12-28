// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { tally, planLine, categoryOf } from '../../scripts/resend-usage.mjs';
describe('Resend usage check', () => {
  it('counts every recipient, by UTC day, and output holds no address or subject', () => {
    const t = tally([
      { created_at: '2026-12-28T01:00:00Z', subject: 'Your Time Off sign-in link', to: ['a@x.com'] },
      { created_at: '2026-12-28T02:00:00Z', subject: 'Secret words', to: ['a@x.com', 'b@x.com'], cc: ['c@x.com'], bcc: null },
    ]);
    expect(t).toEqual({ days: { '2026-12-28': 4 }, kinds: { 'Invites and sign-in links': 1, Other: 3 } });
  });
  it('tells free from paid by the header only free accounts get', () => {
    expect(planLine(new Headers({ 'x-resend-daily-quota': '7', 'x-resend-monthly-quota': '90' }))).toMatch(/FREE.*: 7\. Used this month: 90/);
    expect(planLine(new Headers({ 'x-resend-monthly-quota': '90' }))).toMatch(/PAID/);
    expect(planLine(new Headers())).toMatch(/unknown/);
    expect(categoryOf('🔴 Meridian scheduled pull still stale: X')).toBe('Data pull warnings');
  });
});
