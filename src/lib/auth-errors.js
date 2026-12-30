// @ts-nocheck
// src/lib/auth-errors.js — shared Supabase-auth error → friendly-message mapping.
//
// Extracted out of src/components/AuthGate.js (2026-12-06, Time Off Profile screen's real
// change-email flow) so a second real auth call site (TimeOffProfileScreen in
// src/views/time-off.js) gets the SAME error wording AuthGate.js's own login/reset/set-password
// screens already use, without statically importing AuthGate.js itself — that file also pulls in
// push-subscribe.js and OnboardingTour.js, dead weight for a lazy panel that only needs this one
// pure string-mapping function. Zero dependencies here on purpose; AuthGate.js now imports this
// instead of defining it inline, so there is exactly one copy of this mapping, not two drifting
// ones.
//
// Two cases added for the change-email flow specifically (not reachable from login/reset, so
// never exercised there before): "already registered" (Supabase's real message when the new
// address belongs to another account already) and "unable to validate email address" (Supabase's
// real message for a malformed address the client-side regex didn't already catch).
import { PASSWORD_RULE } from './password-rule.js';
export function friendlyAuthError(err) {
  if (!err) return '';
  const m = (err.message || '').toLowerCase();
  if (m.includes('invalid login credentials') || m.includes('invalid_credentials'))
    return 'Incorrect email or password. Try again or use "Forgot password?"';
  if (m.includes('email not confirmed'))
    return 'Email address not confirmed. Check your inbox for a confirmation email, then try again.';
  if (m.includes('too many requests') || m.includes('rate limit'))
    return 'Too many attempts — please wait a minute and try again.';
  if (m.includes('user not found') || m.includes('no user'))
    return 'No account found for that email address.';
  if (m.includes('token') && (m.includes('invalid') || m.includes('expired')))
    return 'Code is invalid or expired — request a new one.';
  // Supabase's leaked-password check: "Password is known to be weak and easy to guess, please choose a different one."
  if (m.includes('easy to guess') || m.includes('known to be weak'))
    return 'That password is too common or has shown up in a data leak somewhere, so it can\'t be used. Try three unrelated words and a number.';
  // The sign-in service's own wording for the letters-and-numbers rule lists every allowed character.
  if (m.includes('password should contain') || m.includes('password should be at least'))
    return PASSWORD_RULE;
  if (m.includes('same password'))
    return 'New password must be different from the current one.';
  if (m.includes('already registered') || m.includes('already been registered') || m.includes('already exists'))
    return 'That email address is already in use by another account.';
  if (m.includes('unable to validate email') || (m.includes('invalid') && m.includes('email')))
    return 'That doesn\'t look like a valid email address.';
  return err.message || 'Something went wrong. Try again.';
}
