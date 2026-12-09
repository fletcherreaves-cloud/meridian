// @ts-nocheck
// Invite-email precedence flip (owner ask, 2026-12-09): "we told everyone at the 2027 planning
// meeting yesterday (GMs and Supervisors) that we would use the email addresses in LifeLenz to
// send invites to... Primary should become LifeLenz email on file (unless it is a LifeLenz email
// due to it defaulting to meet their setup requirements), secondary should be their MCDOK or
// emeraldarches email. If their primary is a LifeLenz [placeholder], then use the MCDOK or
// emeraldarches account."
//
// The "defaulting to meet their setup requirements" placeholder was measured, not guessed: a live
// query against lifelenz_employee_contact (2026-12-09) found 15 real rows carrying the exact
// domain `noop.lifelenz.net`, clearly distinct from every real provider in the same table
// (1354 @gmail.com, 138 @icloud.com, 88 @yahoo.com, 15 @outlook.com, 14 @hotmail.com, plus a
// handful of real @mcdok.com/@emeraldarches.com work addresses already entered directly into
// LifeLenz for some people).
import { describe, it, expect } from 'vitest';
import { buildEligibleRoster, isSyntheticLifelenzEmail } from '../engine/time-off.js';

describe('isSyntheticLifelenzEmail', () => {
  it('recognizes the real measured placeholder domain', () => {
    expect(isSyntheticLifelenzEmail('geid12345@noop.lifelenz.net')).toBe(true);
  });

  it('is case-insensitive on the domain', () => {
    expect(isSyntheticLifelenzEmail('geid12345@NOOP.LIFELENZ.NET')).toBe(true);
  });

  it('does not flag a real provider domain', () => {
    expect(isSyntheticLifelenzEmail('real.person@gmail.com')).toBe(false);
    expect(isSyntheticLifelenzEmail('real.person@mcdok.com')).toBe(false);
    expect(isSyntheticLifelenzEmail('real.person@emeraldarches.com')).toBe(false);
  });

  it('does not flag a lookalike domain that merely contains the placeholder as a substring', () => {
    expect(isSyntheticLifelenzEmail('someone@notnoop.lifelenz.net.evil.com')).toBe(false);
  });

  it('handles null/empty/malformed input without throwing', () => {
    expect(isSyntheticLifelenzEmail(null)).toBe(false);
    expect(isSyntheticLifelenzEmail('')).toBe(false);
    expect(isSyntheticLifelenzEmail('not-an-email')).toBe(false);
  });
});

describe('buildEligibleRoster -- LifeLenz email is primary by default (owner ask, 2026-12-09)', () => {
  it('a real LifeLenz contact email wins as preferredEmail over a work-domain email', () => {
    const profiles = [{ id: 'u1', name: 'Gina GM', role: 'gm', person: 'geid-1', accessible_locs: ['3708'] }];
    const lifelenzContact = [{ personKey: 'geid-1', email: 'gina.real@gmail.com' }];
    const orgEmails = [{ loc: '3708', name: 'Gina GM', email: 'Gina@mcdok.com', roleHint: 'gm' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact, orgEmails });
    const row = roster.find(r => r.name === 'Gina GM');
    expect(row.preferredEmail).toBe('gina.real@gmail.com');
    expect(row.domainEmail).toBe('Gina@mcdok.com'); // kept, just not the winner
  });

  it('a placeholder LifeLenz email (noop.lifelenz.net) falls through to the work-domain email', () => {
    const profiles = [{ id: 'u2', name: 'Sam Supervisor', role: 'area_supervisor', person: 'geid-2', accessible_locs: ['3708'] }];
    const lifelenzContact = [{ personKey: 'geid-2', email: 'geid-2@noop.lifelenz.net' }];
    const orgEmails = [{ loc: '3708', name: 'Sam Supervisor', email: 'Sam@mcdok.com', roleHint: 'supervisor' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact, orgEmails });
    const row = roster.find(r => r.name === 'Sam Supervisor');
    expect(row.preferredEmail).toBe('Sam@mcdok.com');
    expect(row.email).toBe('geid-2@noop.lifelenz.net'); // still shown on file, never hidden
  });

  it('a placeholder LifeLenz email with NO domain email available falls through to null, not the placeholder', () => {
    const profiles = [{ id: 'u3', name: 'No Domain Email', role: 'gm', person: 'geid-3', accessible_locs: ['3708'] }];
    const lifelenzContact = [{ personKey: 'geid-3', email: 'geid-3@noop.lifelenz.net' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact });
    const row = roster.find(r => r.name === 'No Domain Email');
    expect(row.preferredEmail).toBe(null);
    expect(row.email).toBe('geid-3@noop.lifelenz.net');
  });

  it('a real work email already entered directly into LifeLenz (not via org_email_directory) still wins as LifeLenz, unaffected', () => {
    const profiles = [{ id: 'u4', name: 'Direct Work Email', role: 'gm', person: 'geid-4', accessible_locs: ['3708'] }];
    const lifelenzContact = [{ personKey: 'geid-4', email: 'direct@mcdok.com' }];
    const roster = buildEligibleRoster({ profiles, lifelenzContact });
    const row = roster.find(r => r.name === 'Direct Work Email');
    expect(row.preferredEmail).toBe('direct@mcdok.com');
  });

  it('no LifeLenz contact at all still falls back to the profile/manual email, then domain email, as before', () => {
    const profiles = [{ id: 'u5', name: 'No Contact Row', role: 'gm', accessible_locs: ['5183'], email: 'manual@example.com' }];
    const roster = buildEligibleRoster({ profiles });
    const row = roster.find(r => r.name === 'No Contact Row');
    expect(row.preferredEmail).toBe('manual@example.com');
  });
});
