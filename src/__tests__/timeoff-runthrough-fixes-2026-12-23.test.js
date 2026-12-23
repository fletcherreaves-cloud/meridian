// @ts-nocheck
// Three things the 2026-12-23 run-through on test logins found, each something a new employee would hit on day one.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { balanceCarryoverNote, showsApprovals, timeOffCurrentYear } from '../engine/time-off.js';
import { buildPersonResolver, isTextAlertAddress, TEXT_ALERT_LABEL } from '../engine/time-off-comms.js';

const view = readFileSync('src/views/time-off.js', 'utf8');

describe('the line under a balance names its year', () => {
  it('a December 2026 sign-in is told the days are for 2027, not that they reset in days', () => {
    const year = timeOffCurrentYear(new Date(2026, 11, 28));
    const note = balanceCarryoverNote({ carryoverRule: 'use_it_or_lose_it' }, year);
    expect(note).toBe('For 2027. Use by Dec 31, 2027; unused days are forfeited.');
    expect(note).not.toMatch(/Jan 1/);
  });
  it('carryover rules keep their meaning', () => {
    expect(balanceCarryoverNote({ carryoverRule: 'unlimited_carryover' }, 2027)).toBe('For 2027. Carries over, no cap.');
    expect(balanceCarryoverNote({ carryoverRule: 'capped_carryover', carryoverCapDays: 1 }, 2027)).toBe('For 2027. Carries over up to 1 day.');
    expect(balanceCarryoverNote({ carryoverRule: 'capped_carryover', carryoverCapDays: 5 }, 2027)).toBe('For 2027. Carries over up to 5 days.');
    expect(balanceCarryoverNote(null, 2027)).toBe(null);
  });
  it('the card uses it', () => {
    expect(view).toContain('return balanceCarryoverNote(policies, myYear);');
    expect(view).not.toContain("return 'Resets Jan 1");
  });
});

describe('the Approvals tab is for approvers', () => {
  const coworkerWaiting = [{ personId: 'gm', loc: '3708', status: 'pending' }];
  const shift = { role: 'sm_am_dm', personId: 'me', requests: coworkerWaiting };
  it('a coworker\'s waiting request does not show it', () => {
    expect(showsApprovals(shift)).toBe(false);
    expect(showsApprovals({ ...shift, decidableKeys: new Set() })).toBe(false);
  });
  it('GM and above always have it', () => { expect(showsApprovals({ role: 'gm', personId: 'g' })).toBe(true); });
  it('a shift manager named as an approver has it', () => {
    expect(showsApprovals({ ...shift, routingRows: [{ approverPersonId: 'me' }] })).toBe(true);
    expect(showsApprovals({ ...shift, tempCoverageRows: [{ coveringPersonId: 'me' }] })).toBe(true);
  });
  it('so does anyone the database says can decide a waiting request, but not for their own', () => {
    expect(showsApprovals({ ...shift, decidableKeys: new Set(['3708|gm']) })).toBe(true);
    expect(showsApprovals({ role: 'sm_am_dm', personId: 'me', requests: [{ personId: 'me', loc: '3708', status: 'pending' }], decidableKeys: new Set(['3708|me']) })).toBe(false);
  });
  it('every place that decides the tab uses the one rule', () => {
    expect(view.match(/showsApprovals\(\{/g).length).toBe(4);
    expect(view).not.toMatch(/iOversee(Now)? = (sim)?[rR]equests\.some/);
  });
});

describe('the alerts screen on first sign-in', () => {
  it('describes time off alerts to a Time Off only account', () => {
    const gate = readFileSync('src/components/AuthGate.js', 'utf8');
    expect(gate).toMatch(/getLeanTimeOffStartup\(\)\s*\? 'Get an alert on this device when your time off request is approved or denied/);
  });
});

describe('system text alerts in the Communications log', () => {
  it('are labeled, and a real person keeps their name', () => {
    const resolve = buildPersonResolver({ profiles: [{ id: 'p1', name: 'Pat Example', email: 'pat@example.com' }] });
    expect(resolve('5550100@txt.att.net').name).toBe(TEXT_ALERT_LABEL);
    expect(resolve('pat@example.com').name).toBe('Pat Example');
    expect(resolve('unknown@example.com').name).toBe(null);
  });
  it('offer no Fix email button', () => {
    expect(isTextAlertAddress('5550100@TXT.att.net')).toBe(true);
    expect(isTextAlertAddress('someone@att.net')).toBe(false);
    expect(readFileSync('src/views/time-off-comms.js', 'utf8')).toMatch(/!isTextAlertAddress\(p\.email\) && btn\(/);
  });
});
