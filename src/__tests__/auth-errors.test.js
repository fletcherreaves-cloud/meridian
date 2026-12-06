// @ts-nocheck
// src/lib/auth-errors.js -- friendlyAuthError() was extracted out of AuthGate.js (2026-12-06,
// Time Off Profile screen's real change-email flow) so this module has zero heavy deps. This
// file covers the two new mapping cases added for that flow (not reachable from AuthGate.js's
// own login/reset/set-password screens, so never exercised before); every pre-existing case is
// still covered by src/__tests__/authgate-friendly-error.test.js, importing via AuthGate.js's
// re-export, so there is exactly one behavior under test from two entry points, not a duplicate.
import { describe, it, expect } from 'vitest';
import { friendlyAuthError } from '../lib/auth-errors.js';

describe('friendlyAuthError -- change-email-specific cases', () => {
  it('maps an already-registered error to an already-in-use message', () => {
    expect(friendlyAuthError({ message: 'A user with this email address has already been registered' }))
      .toBe('That email address is already in use by another account.');
    expect(friendlyAuthError({ message: 'User already registered' }))
      .toBe('That email address is already in use by another account.');
  });

  it('maps an invalid-email error to a not-a-valid-address message', () => {
    expect(friendlyAuthError({ message: 'Unable to validate email address: invalid format' }))
      .toBe('That doesn\'t look like a valid email address.');
    expect(friendlyAuthError({ message: 'Invalid email' }))
      .toBe('That doesn\'t look like a valid email address.');
  });

  it('does not let the new email-related check swallow an unrelated message that happens to mention neither word together', () => {
    // Sanity: a message containing "invalid" but NOT "email" still falls through to earlier/]
    // later branches rather than mismatching this one.
    expect(friendlyAuthError({ message: 'Invalid token' }))
      .toBe('Code is invalid or expired — request a new one.');
  });

  it('re-exports identically from AuthGate.js', async () => {
    const fromGate = await import('../components/AuthGate.js');
    expect(fromGate.friendlyAuthError).toBe(friendlyAuthError);
  });
});
