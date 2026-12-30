// @ts-nocheck
import * as React from 'react';
import { supabase, checkCurrentPassword, logAppAccess, setNotificationConsent, loadPanelAccessOverrides, clearForceRelogin, clearNewPasswordRequired, writeTimeOffAuditLog } from '../lib/supabase.js';
import { IOS_INSTALL_HINT, detectPushCapability, subscribeToPush } from '../lib/push-subscribe.js';
import { TOUR_PENDING_FLAG_KEY } from './OnboardingTour.js';
import { friendlyAuthError } from '../lib/auth-errors.js';
import { PASSWORD_RULE, passwordProblem } from '../lib/password-rule.js';
import { clearDeviceDataCache, claimSnapshotOwner } from '../lib/device-cache.js';
import { canSeePanel, getOrgRoles, getGloballyDisabledPanels } from '../engine/permissions.js';
import { isRestrictedToTimeOffOnly } from '../app/panel-registry.js';
import { setLeanTimeOffStartup, getLeanTimeOffStartup } from '../lib/lean-startup.js';
import { rememberSignInApp, signInSaysTimeOff } from '../lib/sign-in-app.js';
import { nameHomeScreenAppTimeOff } from '../lib/home-screen-name.js';
import { TimeOffOverlay } from './TimeOffOverlay.js';
import { isLinkLanding, askOtherTabs, answerOtherTabs } from '../lib/fresh-login.js';

const { useState, useEffect, useRef } = React;
const h = React.createElement;
const div  = (p,...c) => h('div',  p, ...c);
const span = (p,...c) => h('span', p, ...c);
const btn  = (p,...c) => h('button', p, ...c);

// ── Design tokens ───────────────────────────────────────────────────────────────
const AMBER  = '#f59e0b';
const SURF   = 'var(--surf,#10172a)';
const SURF2  = 'var(--surf2,#141d2e)';
const TEXT   = 'var(--text,#e2e8f0)';
const TEXT2  = 'var(--text2,#94a3b8)';
const TEXT3  = 'var(--text3,#475569)';
const BDR    = 'var(--bdr,#1e293b)';
const R      = 'var(--r,6px)';
const GREEN  = '#34d399';

// ── Shared sub-components ───────────────────────────────────────────────────────
function ErrBox({ msg }) {
  if (!msg) return null;
  return div({
    // Theme tokens, not a fixed dark red: on the light sign-in card the old box was dark red text on near-black.
    role: 'alert',
    style: { fontSize: 12.5, lineHeight: 1.5, fontWeight: 600, color: TEXT, padding: '8px 11px',
      background: 'color-mix(in srgb, var(--crit) 9%, var(--surf,#10172a))', borderRadius: R, border: '1.5px solid var(--crit)' }
  }, msg);
}

function OkBox({ msg }) {
  if (!msg) return null;
  return div({
    style: { fontSize: 11, color: GREEN, padding: '6px 10px',
      background: 'rgba(52,211,153,.08)', borderRadius: R, border: `1px solid rgba(52,211,153,.3)` }
  }, msg);
}

function FieldLabel({ children }) {
  return div({ style: { fontSize: 11, color: TEXT3, fontWeight: 600, letterSpacing: '.3px', marginBottom: 4 } }, children);
}

function TextInput({ label, type, value, onChange, placeholder, autoFocus, autoComplete, inputMode }) {
  return div({ style: { display: 'flex', flexDirection: 'column' } },
    h(FieldLabel, null, label),
    h('input', {
      type:         type || 'text',
      value,
      onChange:     e => onChange(e.target.value),
      placeholder:  placeholder || '',
      autoFocus:    !!autoFocus,
      autoComplete: autoComplete || 'off',
      inputMode:    inputMode || undefined,
      style: {
        padding: '9px 12px', background: SURF2, border: `1px solid ${BDR}`,
        borderRadius: R, color: TEXT, outline: 'none', width: '100%',
        fontSize: 16, // iPhone zooms the page into any box below 16px and stays zoomed after sign-in (owner phone test, 2026-12-28)
        WebkitAppearance: 'none', boxSizing: 'border-box',
      },
    })
  );
}

function PrimaryBtn({ children, loading, disabled, type }) {
  return btn({
    type: type || 'submit',
    disabled: loading || disabled,
    style: {
      padding: '10px 0', background: loading ? '#78350f' : AMBER,
      color: '#000', border: 'none', borderRadius: R,
      fontSize: 13, fontWeight: 700, width: '100%',
      cursor: loading || disabled ? 'not-allowed' : 'pointer',
      opacity: loading || disabled ? 0.7 : 1, transition: 'all .15s',
    }
  }, loading ? 'Working…' : children);
}

function GhostBtn({ children, onClick }) {
  return btn({
    type: 'button', onClick,
    style: { background: 'none', border: 'none', color: TEXT3, fontSize: 12, cursor: 'pointer', padding: 0 }
  }, children);
}

function LinkBtn({ children, onClick }) {
  return btn({
    type: 'button', onClick,
    style: { background: 'none', border: 'none', color: AMBER, fontSize: 12, cursor: 'pointer', textDecoration: 'underline', padding: 0 }
  }, children);
}

// Map Supabase auth error messages to user-friendly strings. Moved to src/lib/auth-errors.js
// (2026-12-06) so src/views/time-off.js's real change-email flow shares this exact mapping
// without statically importing this whole file — re-exported here so every existing import of
// `friendlyAuthError` from AuthGate.js (this file's own screens below, any test) keeps working
// unchanged.
export { friendlyAuthError };

// ── Session security (owner ask, live, 2026-12-08) ──────────────────────────────────────────────
// Background: Supabase sessions persist indefinitely everywhere (persistSession:true, lib/
// supabase.js's createClient, deliberate) and that is NOT changing here — a global
// persistSession:false would also strip it from every full-access user, which is explicitly not
// wanted. Instead this gates at the app layer, in this file, where session restoration already
// happens.
//
// Two independent triggers for the SAME underlying action ("don't silently restore this
// persisted session — require a real fresh sign-in this page load"):
//   1. ALWAYS-ON for Time-Off-only accounts (access_type:'timeoff_only',
//      panel_access_overrides-locked). These accounts hold personal PTO data and are often used
//      on shared/handoff devices — owner's own framing. Detected with the SAME mechanism
//      src/app/App.js already uses to decide whether to render MinimalTimeOffShell
//      (isRestrictedToTimeOffOnly(sees), fed by the real canSeePanel/panel_access_overrides
//      pipeline) rather than a second, parallel way of answering "is this profile Time-Off-only"
//      — see that function's own header for the full reasoning. No new column for this half.
//   2. ONE-SHOT, admin-triggerable, for ANY profile (`profiles.force_relogin_at`,
//      schema-force-relogin-2026-12-08.sql) — the real-intent mapping of the owner's "force
//      password reset on primary login" fail-safe ask onto an app that has no passwords at all.
//      An admin sets it (adminForceRelogin, src/views/time-off.js's Users tab); it is cleared the
//      moment that person completes a real fresh sign-in (onFreshSignIn below), so it never
//      becomes a standing restriction for a full-access user — one forced reset, not an ongoing
//      one. Kept on its own column, checked independently of #1, so clearing one never touches
//      the other.
//
// The distinguishing signal for "is this a restored session, or a fresh sign-in that just
// happened on this exact page load" is the onAuthStateChange EVENT TYPE, not getSession() (which
// returns the same shape either way) — 'INITIAL_SESSION' fires for a session that already
// existed before this listener attached (a persisted refresh token from localStorage);
// 'SIGNED_IN' fires for a genuine credential-based sign-in (magic link, OTP code, or password)
// completing just now, including a magic-link redirect landing cold on this very page load. This
// file already relies on exactly this distinction for app_access_log login-logging (see the
// listener below) — reusing it here, not inventing a second way to tell the two apart.
// Exported (like friendlyAuthError above) purely so the test suite can exercise this logic
// directly against a mocked '../lib/supabase.js', the house style for this file
// (src/__tests__/dispatch-session-security-2026-12-08.test.js) — not meant to be imported for
// any other reason.
// A 'login' is logged once per real credential check: SIGNED_IN for a user this tab did NOT
// already hold a session for. SIGNED_IN re-fired on tab wake for the same user (measured
// 2026-12-17: 235 of 863 logins within 2 min of the previous one) is not a login.
export function isRealLogin(event, session, authedUserId) {
  if (event !== 'SIGNED_IN') return false;
  const id = session?.user?.id || null;
  return !(id && authedUserId && id === authedUserId);
}

export const FRESH_LOGIN_KEY = 'mf_fresh_login_v1'; // sessionStorage — per-tab, clears on tab/browser close

export function writeFreshLoginProof(userId) {
  try { sessionStorage.setItem(FRESH_LOGIN_KEY, JSON.stringify({ userId, at: Date.now() })); } catch {}
}
export function hasFreshLoginProof(userId) {
  try {
    const raw = sessionStorage.getItem(FRESH_LOGIN_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return parsed && parsed.userId === userId;
  } catch { return false; }
}

// Checks BOTH triggers for a RESTORED session (see header above). Never throws — any failure
// (network, missing table/RPC on a pre-migration database) resolves to {mustReauth:false} so a
// transient error never locks someone out of an app they already have a valid session for; the
// two things this gates are both additive security tightening, not availability-critical reads.
export async function resolveSessionSecurityGate(userId, { fresh = false } = {}) {
  if (!supabase || !userId) return { mustReauth: false };
  setLeanTimeOffStartup(userId, false);   // decided again below, only once the profile + overrides are read
  try {
    const { data: prof } = await supabase.from('profiles').select('role, force_relogin_at, merged_into, disabled_at, new_password_required_at').eq('id', userId).maybeSingle();
    if (!prof) return { mustReauth: false };

    // #0 — profile merge/dedup (2026-12-12): this profile was the DUPLICATE side of a merge, or
    // was otherwise disabled. Unlike #1/#2 below, this is NOT a "require a fresh login" nudge —
    // it is a PERMANENT block, so the caller must check for `reason === 'merged'` on BOTH a
    // restored session (INITIAL_SESSION) AND a genuine fresh sign-in (SIGNED_IN); the other two
    // reasons below are only ever meaningful for a restored session, since a fresh sign-in IS
    // the fresh login they exist to require. `mustReauth: true` here is a convenience for a
    // caller that only checks mustReauth (it still correctly signs the session out either way),
    // but the real signal to act on is `reason`.
    if (prof.merged_into || prof.disabled_at) return { mustReauth: true, reason: 'merged' };

    // #2 — one-shot admin flag always wins outright; it's cleared the instant a fresh sign-in
    // happens (onFreshSignIn below), so by definition reaching here with it still set means no
    // fresh sign-in has occurred since the admin requested one.
    // An admin asked for a new password: independent of the reasons below, so it rides along with every answer.
    const pw = prof.new_password_required_at ? { newPassword: true } : {};
    if (prof.force_relogin_at) return { mustReauth: true, reason: 'admin_force_relogin', ...pw };

    // #1 — Time-Off-only lockdown, same canSeePanel/panel_access_overrides pipeline App.js's
    // own timeOffOnlyRestricted uses (roles/overrides/globalList — see that pipeline's own
    // comments for why each piece is sourced this way).
    const roles = getOrgRoles();
    const roleIds = roles.map(r => r.id);
    const overrides = await loadPanelAccessOverrides(supabase, { userId, roleIds });
    const globalList = getGloballyDisabledPanels();
    const sees = (panel) => canSeePanel(panel, { roleId: prof.role, userId, roles, overrides, globalList });
    const _timeOffOnly = isRestrictedToTimeOffOnly(sees);
    setLeanTimeOffStartup(userId, _timeOffOnly);   // App skips every operational data stage for this user (lib/lean-startup.js)
    rememberSignInApp(_timeOffOnly);               // the screens around sign-in say Time Off or Meridian (lib/sign-in-app.js)
    if (_timeOffOnly && !hasFreshLoginProof(userId)) {
      // Signed in properly in another open tab of this browser: this tab may use that sign-in.
      if (!fresh && await askOtherTabs(userId)) { writeFreshLoginProof(userId); return { mustReauth: false, ...pw }; }
      return { mustReauth: true, reason: 'timeoff_only', ...pw };
    }
    return { mustReauth: false, ...pw };
  } catch (e) {
    console.warn('[session-security] gate check failed, allowing through:', e?.message || e);
    return { mustReauth: false };
  }
}

// Called once per genuine fresh sign-in (SIGNED_IN, never INITIAL_SESSION/TOKEN_REFRESHED).
// Records per-tab proof for #1 above and clears #2's one-shot flag if it was set — both best-
// effort; neither ever blocks entry into the app that was just successfully signed into.
export async function onFreshSignIn(userId) {
  if (!userId) return;
  writeFreshLoginProof(userId);
  try {
    const { cleared } = await clearForceRelogin();
    if (cleared) {
      await writeTimeOffAuditLog({ action: 'profile.force_relogin_cleared', targetType: 'profiles', targetId: userId });
    }
  } catch {}
}

// ── Password required after an emailed-link sign-in (owner ask, 2026-12-19) ───────────────────
// An invite or magic link signs the person straight in with no password, so they could never use
// the email + password login screen afterwards. A session that came from an emailed link (or a
// one-time code) and whose account has never set a password through this app goes to the
// set-password screen before anything else, with no skip. How the session was signed in comes from
// the access token's own `amr` claim (Supabase writes 'password', 'otp', 'magiclink', 'invite',
// 'recovery'), so a password sign-in is never stopped, even for an account that predates the
// marker. The marker is user_metadata.password_set, written with every password this app sets.
const LINK_SIGN_IN_METHODS = new Set(['otp', 'magiclink', 'invite', 'recovery', 'email/signup', 'email_signup']);
export function sessionAuthMethods(session) {
  try {
    const part = String(session?.access_token || '').split('.')[1];
    if (!part) return [];
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(decodeURIComponent(Array.from(atob(b64 + '==='.slice((b64.length + 3) % 4)),
      c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')));
    return (Array.isArray(json?.amr) ? json.amr : []).map(m => String(m?.method || m || '').toLowerCase()).filter(Boolean);
  } catch { return []; }
}
export function mustSetPasswordAfterSignIn(session) {
  if (!session?.user) return false;
  if (session.user.user_metadata?.password_set === true) return false;
  const methods = sessionAuthMethods(session);
  if (methods.includes('password')) return false;
  return methods.some(m => LINK_SIGN_IN_METHODS.has(m));
}
export const PASSWORD_SET_METADATA = { password_set: true };
// This browser's copy of the account can be older than the account (password set in another tab or on
// another device). Before demanding a password, ask the server whether there already is one.
async function passwordAlreadySet(session) {
  try {
    const { data } = await supabase.auth.getUser(session.access_token);
    return data?.user?.id === session.user.id && data.user.user_metadata?.password_set === true;
  } catch { return false; }
}
// Typing the password the account already has is not an error: keep it and carry on. "Same password"
// comes only from comparing against the stored one, so it also proves a password exists.
export async function savePassword(password) {
  const { error } = await supabase.auth.updateUser({ password, data: PASSWORD_SET_METADATA });
  if (error?.code === 'same_password' || /should be different from the old password/i.test(error?.message || '')) {
    await supabase.auth.updateUser({ data: PASSWORD_SET_METADATA }).catch(() => {});
    return { error: null };
  }
  return { error: error || null };
}

// ── Screen A: Email + password login ───────────────────────────────────────────
function LoginScreen({ onForgot, onCode }) {
  const [email,   setEmail]   = useState('');
  const [pass,    setPass]    = useState('');
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  const submit = async e => {
    e.preventDefault();
    if (!email.trim() || !pass) return;
    setLoading(true); setError('');
    const { error: err } = await supabase.auth.signInWithPassword({
      email: email.trim(), password: pass,
    });
    setLoading(false);
    if (err) setError(friendlyAuthError(err));
    // Success → onAuthStateChange fires → AuthGate re-renders with session
  };

  return h('form', { onSubmit: submit, style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    h(TextInput, { label: 'Email', type: 'email', value: email, onChange: setEmail,
      placeholder: 'your@email.com', autoFocus: true, autoComplete: 'username' }),
    h(TextInput, { label: 'Password', type: 'password', value: pass, onChange: setPass,
      placeholder: '••••••••', autoComplete: 'current-password' }),
    h(ErrBox, { msg: error }),
    h(PrimaryBtn, { loading, disabled: !email.trim() || !pass }, 'Sign In'),
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 } },
      h(LinkBtn, { onClick: onForgot }, 'Forgot password?'),
      // Second way in besides the password (owner, 2026-12-20: "include the option to get code on
      // email as another way in addition to forgot password"). Signs in with a 6-digit email code
      // and does NOT reset the password. Also takes the code already printed in an invite email
      // ("I already have a code"), for when its link expired or a mail scanner used it up.
      onCode ? h(LinkBtn, { onClick: onCode }, 'Sign in with an email code') : null
    )
  );
}

// ── Screen B1: Forgot — enter email ────────────────────────────────────────────
function ForgotEmailScreen({ onSent, onBack, codeSignIn = false }) {
  const [email,   setEmail]   = useState('');
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  // Already holding a code from an invite or sign-in email: go straight to the code box without
  // sending. Asking for a new code would replace the one they already have.
  const useExisting = () => { if (email.trim()) onSent(email.trim(), { sent: false }); };

  const submit = async e => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true); setError('');
    // No emailRedirectTo → Supabase sends a 6-digit OTP code instead of a magic link.
    // shouldCreateUser:false ensures only existing accounts can reset.
    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false },
    });
    setLoading(false);
    if (err) setError(friendlyAuthError(err));
    else     onSent(email.trim(), { sent: true });
  };

  return h('form', { onSubmit: submit, style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.6 } },
      codeSignIn
        ? 'Enter your email and we\'ll send you a 6-digit code to sign in with. Your password stays the same.'
        : 'Enter your email. We\'ll send a 6-digit verification code — no magic link, no redirect.'),
    h(TextInput, { label: 'Email', type: 'email', value: email, onChange: setEmail,
      placeholder: 'your@email.com', autoFocus: true, autoComplete: 'username' }),
    h(ErrBox, { msg: error }),
    h(PrimaryBtn, { loading, disabled: !email.trim() }, codeSignIn ? 'Email me a code' : 'Send Code'),
    codeSignIn ? div({ style: { textAlign: 'center' } },
      h(LinkBtn, { onClick: useExisting }, 'I already have a code')) : null,
    div({ style: { textAlign: 'center' } },
      h(GhostBtn, { onClick: onBack }, '← Back to sign in')
    )
  );
}

// ── Screen B2: Enter OTP code ───────────────────────────────────────────────────
function ForgotOTPScreen({ email, onVerified, onBack, codeWasSent = true }) {
  const [code,      setCode]    = useState('');
  const [loading,   setLoading] = useState(false);
  const [error,     setError]   = useState('');
  const [resending, setResend]  = useState(false);
  const [resentMsg, setResMsg]  = useState('');

  const submit = async e => {
    e.preventDefault();
    const token = code.replace(/\D/g, '');
    if (token.length !== 6) return;
    setLoading(true); setError('');
    const { error: err } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
    setLoading(false);
    if (err) setError(friendlyAuthError(err));
    else     onVerified(); // session is now active — caller shows Set Password screen
  };

  const resend = async () => {
    setResend(true); setResMsg('');
    const { error: err } = await supabase.auth.signInWithOtp({
      email, options: { shouldCreateUser: false },
    });
    setResend(false);
    setResMsg(err ? 'Could not resend — ' + err.message : '✓ New code sent to ' + email);
  };

  return h('form', { onSubmit: submit, style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.6 } },
      codeWasSent ? 'We sent a 6-digit code to ' : 'Enter the 6-digit code from the email sent to ',
      h('strong', { style: { color: TEXT } }, email), '.'),
    h(TextInput, { label: 'Verification Code', type: 'text', value: code, onChange: setCode,
      placeholder: '123456', autoFocus: true, inputMode: 'numeric', autoComplete: 'one-time-code' }),
    h(ErrBox,  { msg: error }),
    h(OkBox,   { msg: resentMsg }),
    h(PrimaryBtn, { loading, disabled: code.replace(/\D/g,'').length !== 6 }, 'Verify Code'),
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
      h(GhostBtn, { onClick: onBack }, '← Back'),
      h(LinkBtn, { onClick: resend }, resending ? 'Sending…' : 'Resend code')
    )
  );
}

// ── Screen B3: Set new password (shown after OTP verify, before app access) ────
function PasswordTip() {
  return div({ 'data-testid': 'password-tip', style: { fontSize: 11.5, color: TEXT2, lineHeight: 1.55 } }, PASSWORD_RULE);
}

function SetPasswordScreen({ onDone, onSaving, required = false, asked = false }) {
  const [pass,    setPass]    = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  const submit = async e => {
    e.preventDefault();
    const bad = passwordProblem(pass);
    if (bad) { setError(bad); return; }
    if (pass !== confirm) { setError('Passwords do not match.'); return; }
    setLoading(true); setError('');
    onSaving?.(true);
    const { error: err } = await savePassword(pass);
    setLoading(false);
    if (err) { onSaving?.(false); setError(friendlyAuthError(err)); }
    else     onDone(); // clear the interstitial — app loads
  };

  return h('form', { onSubmit: submit, style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.6 } },
      asked ? 'Please choose a password to continue. You will use it the next time you sign in.'
      : required
        ? 'Set a password to continue. From now on, sign in with your email and this password.'
        : 'Identity verified. Set a password now so you can sign in directly next time.'),
    h(PasswordTip),
    h(TextInput, { label: 'New Password', type: 'password', value: pass, onChange: setPass,
      placeholder: 'Min. 8 characters', autoFocus: true, autoComplete: 'new-password' }),
    h(TextInput, { label: 'Confirm Password', type: 'password', value: confirm, onChange: setConfirm,
      placeholder: 'Re-enter password', autoComplete: 'new-password' }),
    h(ErrBox, { msg: error }),
    h(PrimaryBtn, { loading, disabled: !pass || !confirm }, 'Set Password & Enter'),
    required || asked ? null : div({ style: { textAlign: 'center', fontSize: 11, color: TEXT3 } },
      'You can also skip this and set a password later in Settings.')
  );
}

// ── Screen C: Notification consent (shown once, right after a brand-new user sets their first
// password) — task #91 follow-on, 2026-11-07. Explains what device alerts are for BEFORE the
// browser's own cold permission prompt, and records the choice durably via
// setNotificationConsent() so this is never asked again. See supabase/schema-notification-
// consent.sql for the column + RPC, and src/lib/push-subscribe.js for the shared
// subscribe/capability logic also used by shell.js's bell-dropdown toggle.
// Same visual as PrimaryBtn, but actually forwards onClick — PrimaryBtn only ever worked for
// form-submit buttons (its type defaults to 'submit' and it has no onClick param at all), which
// is fine for every existing screen in this file (each wraps its button in a <form onSubmit>),
// but this screen has two independent actions with no natural single form to submit.
function ActionBtn({ children, loading, disabled, onClick }) {
  return btn({
    type: 'button', onClick, disabled: loading || disabled,
    style: {
      padding: '10px 0', background: loading ? '#78350f' : AMBER,
      color: '#000', border: 'none', borderRadius: R,
      fontSize: 13, fontWeight: 700, width: '100%',
      cursor: loading || disabled ? 'not-allowed' : 'pointer',
      opacity: loading || disabled ? 0.7 : 1, transition: 'all .15s',
    }
  }, loading ? 'Working…' : children);
}

function NotificationConsentScreen({ onDone }) {
  // 'checking' | 'unsupported' | 'ios-install' | 'denied' | 'ready'
  const [capability, setCapability] = useState('checking');
  const [busy,       setBusy]       = useState(false);
  const [err,        setErr]        = useState('');

  useEffect(() => {
    let live = true;
    detectPushCapability().then(s => {
      if (!live) return;
      setCapability(s === 'off' ? 'ready' : s); // 'on' can't happen for a brand-new account
    });
    return () => { live = false; };
  }, []);

  const finish = async (choice) => {
    try { await setNotificationConsent(choice); } catch {} // best-effort -- never blocks entry
    // Task #107 — flags the first-login nav walkthrough (src/components/OnboardingTour.js) to
    // run once the real app mounts. sessionStorage, not a profiles column, deliberately: this is
    // the exact first-sign-in moment (never retroactive for an existing account), and the tour
    // consumes the flag itself on mount, so this is a one-shot signal, not durable state.
    try { sessionStorage.setItem(TOUR_PENDING_FLAG_KEY, '1'); } catch {}
    onDone();
  };

  const enable = async () => {
    setBusy(true); setErr('');
    const res = await subscribeToPush();
    if (!res.ok && res.reason === 'error') {
      setErr(res.error || 'Could not enable device alerts.'); setBusy(false); return;
    }
    // 'denied' (browser-level block) / 'unconfigured' still count as the user having said yes --
    // this records "do you want this," not "did the browser allow it."
    await finish('granted');
  };

  const skip = () => finish('declined');

  if (capability === 'checking') return null; // avoid a flash of the wrong affordance

  // Time Off only accounts never get the operations alerts, so describe the ones they do get (run-through, 2026-12-23).
  const copy = div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.6 } }, getLeanTimeOffStartup()
    ? 'Get an alert on this device when your time off request is approved or denied, or when a request needs your decision. It’s optional, and you can turn it on or off anytime in your Profile.'
    : 'Meridian can send push alerts straight to this device — a sudden sales swing, a schedule change, an inventory count reminder, scoped to your role. It’s entirely optional, and you can turn it on or off anytime from the 🔔 bell in the top bar.');

  if (capability === 'unsupported' || capability === 'ios-install' || capability === 'denied') {
    const note = capability === 'ios-install'
      ? IOS_INSTALL_HINT
      : capability === 'denied'
        ? 'Notifications are currently blocked for this site in your browser settings.'
        : 'Device alerts aren’t supported in this browser.';
    return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
      div({ style: { fontSize: 15, fontWeight: 700, color: TEXT } }, 'Device Alerts'),
      copy,
      div({ style: { fontSize: 11, color: TEXT3 } }, note),
      h(ActionBtn, { onClick: skip, disabled: busy }, 'Continue')
    );
  }

  return div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    div({ style: { fontSize: 15, fontWeight: 700, color: TEXT } }, 'Stay in the Loop'),
    copy,
    h(ErrBox, { msg: err }),
    h(ActionBtn, { loading: busy, onClick: enable }, 'Enable Alerts'),
    div({ style: { textAlign: 'center' } },
      h(GhostBtn, { onClick: skip }, 'Not now')
    )
  );
}

// ── Login card wrapper ──────────────────────────────────────────────────────────
// signedIn: the set-password and alerts steps come after sign-in, so the "if you need access" note is left off (owner, 2026-12-28).
function LoginCard({ children, signedIn = false }) {
  const orgName = (() => { try { return localStorage.getItem('mf_org_name') || ''; } catch { return ''; } })();
  const timeOff = signInSaysTimeOff();
  useEffect(() => { if (timeOff) nameHomeScreenAppTimeOff(); }, [timeOff]); // browser tab and saved-app name match the card
  return div({
    style: {
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      minHeight: '100vh', background: 'var(--bg,#090e18)', padding: 20,
    }
  },
    div({
      style: {
        width: '100%', maxWidth: 380,
        background: SURF, border: `1px solid ${BDR}`,
        borderRadius: 12, padding: '32px 28px',
        boxShadow: '0 24px 64px rgba(0,0,0,.6)',
      }
    },
      div({ style: { marginBottom: 28 } },
        div({ style: {
          fontFamily: "'Syne',-apple-system,sans-serif",
          fontSize: 22, fontWeight: 800, letterSpacing: '-.03em', color: AMBER, marginBottom: 4,
        }}, timeOff ? 'Time Off' : 'Meridian'),
        div({ style: { fontSize: 11, color: TEXT3, textTransform: 'uppercase', letterSpacing: '.6px' } },
          timeOff ? 'Vacation, PTO and holidays' : orgName ? orgName + ' · Operations Intelligence' : 'Operations Intelligence')
      ),
      children,
      !signedIn && div({
        style: { marginTop: 24, paddingTop: 16, borderTop: `1px solid ${BDR}`,
          fontSize: 10, color: TEXT3, textAlign: 'center' }
      },
        'Access controlled by your administrator.',
        h('br'),
        'Contact your supervisor if you need access.'
      )
    )
  );
}

// ── AuthGate ────────────────────────────────────────────────────────────────────
// States: 'login' → 'forgot-email' → 'forgot-otp' → (session set) → 'set-password' → app
export function AuthGate({ children }) {
  const [session,           setSession]      = useState(null);
  const [loading,           setLoading]      = useState(true);
  const [screen,            setScreen]       = useState('login'); // login | forgot-email | forgot-otp | set-password
  const [forgotEmail,       setForgotEmail]  = useState('');
  const [codeSignIn,        setCodeSignIn]   = useState(false); // came in via "Sign in with an email code"
  const [codeWasSent,       setCodeWasSent]  = useState(true);  // false = "I already have a code"
  // pendingPasswordSet: true while user has just verified OTP and still needs to set a password.
  // Kept separate so we can show the Set Password screen even though session is now active.
  const [pendingPwSet,      setPendingPwSet] = useState(false);
  // pwRequired: the set-password screen was forced by an emailed-link sign-in (no skip text).
  const [pwRequired,        setPwRequired]   = useState(false);
  // pendingConsent: true for the one screen right after a brand-new user sets their first
  // password — the notification-consent prompt (task #91 follow-on, 2026-11-07). Deliberately
  // NOT shown on every login — only this exact first-sign-in path, which is how new accounts
  // are onboarded today (see this file's own header: "Access controlled by your administrator").
  const [pendingConsent,    setPendingConsent] = useState(false);
  // mergedBlocked: this profile was the DUPLICATE side of a profile merge (or otherwise
  // disabled) — src/engine/profile-dedup.js + schema-profile-merge-2026-12-12.sql. Deliberately
  // its own state, separate from `screen`/'login': unlike every other not-authenticated state
  // here, this one is NOT recoverable by trying again (a correct password/OTP for a disabled
  // account still re-triggers this, every time — see the SIGNED_IN branch below), so it gets its
  // own explanatory screen instead of silently bouncing back to a blank login form.
  const [mergedBlocked,     setMergedBlocked] = useState(false);

  // Is THIS tab showing the forced set-password screen, and is it the one saving right now? A second
  // open tab gets the same events; without this it kept demanding a password already set elsewhere.
  const pwRequiredRef = useRef(false);
  const [pwAsked, setPwAsked] = useState(false);   // an admin asked this person for a new password
  const pwAskedRef    = useRef(false);
  const pwSavingRef   = useRef(false);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    if (window.location.hostname === 'localhost') { setLoading(false); return; }
    const stopAnswering = answerOtherTabs(hasFreshLoginProof);

    let cancelled = false;
    // Who this tab already has a live session for (usage-logging Phase 0, 2026-12-17). Supabase
    // re-fires SIGNED_IN on tab wake/focus for the SAME user — that is not a credential check.
    let authedUserId = null;

    // Supabase default client already uses localStorage with persistSession:true and
    // autoRefreshToken:true — sessions survive app relaunches and token refreshes happen
    // silently in the background. That is unchanged and deliberate for full-access accounts.
    //
    // Session-security gate (owner ask, live, 2026-12-08 — see this file's own header comment
    // above, just before friendlyAuthError's export, for the full design): driven entirely off
    // the onAuthStateChange event TYPE now, not a separate getSession() call racing against it —
    // 'INITIAL_SESSION' (a restored session) gets checked against resolveSessionSecurityGate
    // BEFORE it is ever exposed to `children`; 'SIGNED_IN' (a genuine fresh sign-in completing
    // this page load) runs onFreshSignIn's bookkeeping instead and is never itself gated — it IS
    // the fresh sign-in the gate exists to require.
    //
    // A saved session past its hour is renewed over the network BEFORE supabase-js reports it, so TOKEN_REFRESHED reaches this
    // listener first and INITIAL_SESSION (which carries the same renewed session and is what the gate runs on) comes after. Letting the
    // renewal open the app showed a Time Off-only person the full app, and started its data loads, until the gate signed them out
    // (2026-12-30). So nothing but a sign-in or sign-out may open the app until the restored session has been decided.
    let restoredDecided = false;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      if (_event === 'SIGNED_IN' || _event === 'SIGNED_OUT') restoredDecided = true;
      else if (_event !== 'INITIAL_SESSION' && !restoredDecided) return;
      // Decided synchronously, before any await, so ordering of concurrent events cannot matter.
      // An emailed link that just landed IS a fresh sign-in, even when reported as a restored session.
      const linkLanding = _event === 'INITIAL_SESSION' && isLinkLanding(s);
      const realLogin = isRealLogin(linkLanding ? 'SIGNED_IN' : _event, s, authedUserId);
      if (_event === 'SIGNED_OUT') { authedUserId = null; clearDeviceDataCache({ signOut: true }).catch(() => {}); } // shared device: the next person starts from nothing
      else if (s?.user?.id && (_event === 'INITIAL_SESSION' || _event === 'SIGNED_IN' || _event === 'TOKEN_REFRESHED')) authedUserId = s.user.id;
      (async () => {
        let newPassword = false;
        // BEFORE anything mounts App (which seeds ds from the OPFS snapshot): a snapshot that belongs to someone else is discarded.
        if ((_event === 'INITIAL_SESSION' || _event === 'SIGNED_IN') && s?.user?.id) await claimSnapshotOwner(s.user.id).catch(() => {});
        if (_event === 'INITIAL_SESSION' && s) {
          if (linkLanding) writeFreshLoginProof(s.user.id);
          const gate = await resolveSessionSecurityGate(s.user.id);
          if (cancelled) return;
          newPassword = !!gate.newPassword;
          if (gate.reason === 'merged') {
            await supabase.auth.signOut().catch(() => {});
            if (cancelled) return;
            setSession(null);
            setMergedBlocked(true);
            setLoading(false);
            return;
          }
          if (gate.mustReauth && !linkLanding) {
            // Time Off-only: end this browser's old session only. Their other devices stay signed in.
            await supabase.auth.signOut(gate.reason === 'timeoff_only' ? { scope: 'local' } : undefined).catch(() => {});
            if (cancelled) return;
            setSession(null);
            setLoading(false);
            return;
          }
        } else if (_event === 'SIGNED_IN' && s) {
          // Profile merge/dedup (2026-12-12): a disabled/merged account that signs in FRESH with
          // genuinely valid credentials must still be rejected — this is the one real gap the
          // existing mustReauth gate above has, since it only ever ran on INITIAL_SESSION (right
          // for a one-shot "require a fresh login" nudge, wrong for a PERMANENT block). Checked
          // here, before onFreshSignIn's bookkeeping, so a merged account never gets a session at
          // all, not even a fleeting one.
          const gate = await resolveSessionSecurityGate(s.user.id, { fresh: true });
          if (cancelled) return;
          newPassword = !!gate.newPassword;
          if (gate.reason === 'merged') {
            await supabase.auth.signOut().catch(() => {});
            if (cancelled) return;
            setSession(null);
            setMergedBlocked(true);
            setLoading(false);
            return;
          }
          onFreshSignIn(s.user.id);
          // A password sign-in proves the account has a password. Accounts that set theirs before
          // the marker existed (v6.269) lack it, and "Sign in with an email code" would then ask
          // them to choose a password again. Record it now; best-effort, never blocks sign-in.
          if (sessionAuthMethods(s).includes('password') && s.user?.user_metadata?.password_set !== true) {
            supabase.auth.updateUser({ data: PASSWORD_SET_METADATA }).catch(() => {});
          }
        }
        if (cancelled) return;
        if (newPassword) { pwAskedRef.current = true; setPwAsked(true); setPendingPwSet(true); }
        // Signed in from an emailed link with no password yet: set one before entering the app.
        if ((_event === 'INITIAL_SESSION' || _event === 'SIGNED_IN') && mustSetPasswordAfterSignIn(s) && !(await passwordAlreadySet(s))) {
          if (cancelled) return;
          pwRequiredRef.current = true;
          setPwRequired(true);
          setPendingPwSet(true);
        } else if (pwRequiredRef.current && !pwAskedRef.current && !pwSavingRef.current && s?.user?.user_metadata?.password_set === true) {
          pwRequiredRef.current = false; // set in another tab: stop asking here
          setPwRequired(false); setPendingPwSet(false);
        }
        if (cancelled) return;
        restoredDecided = true;
        setSession(s);
        setLoading(false);
        // If sign-out happens while pendingPwSet/pendingConsent, clear those too
        if (!s) { pwAskedRef.current = false; setPwAsked(false); pwRequiredRef.current = false; pwSavingRef.current = false; setPendingPwSet(false); setPwRequired(false); setPendingConsent(false); setScreen('login'); }
        // Owner request 2026-10-17 (app_access_log) — log only a REAL credential-based sign-in,
        // never INITIAL_SESSION (an already-persisted session restored on page load/refresh) or
        // TOKEN_REFRESHED (a silent background renewal). Best-effort, never blocks auth.
        if (realLogin) logAppAccess('login').catch(() => {});
      })();
    });

    return () => { cancelled = true; stopAnswering(); subscription.unsubscribe(); };
  }, []);

  // Local-only mode / localhost bypass
  if (!supabase || window.location.hostname === 'localhost') return children;

  // Loading session from storage
  if (loading) {
    return div({
      style: { display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: '100vh', background: 'var(--bg,#090e18)', color: TEXT3, fontSize: 12 }
    }, 'Loading…');
  }

  // Merged/disabled account (2026-12-12) — a permanent block, shown instead of silently bouncing
  // back to a blank login form. "Try again" deliberately just re-shows the ordinary login screen
  // rather than claiming anything will be different — a correct sign-in re-triggers this exact
  // screen every time (see the SIGNED_IN handler above), so the real next step is contacting an
  // admin, same "contact your supervisor" framing LoginCard already gives every blocked user.
  if (mergedBlocked) {
    return h(LoginCard, null,
      div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
        div({ style: { fontSize: 15, fontWeight: 700, color: TEXT } }, 'This account is no longer active'),
        div({ style: { fontSize: 12, color: TEXT2, lineHeight: 1.6 } },
          'It was merged into another account. Sign in with that account instead, or ask your administrator for help.'),
        h(ActionBtn, { onClick: () => setMergedBlocked(false) }, 'Back to sign in')
      )
    );
  }

  // Authenticated + password-set interstitial (OTP verified, need password before entering app)
  if (session && pendingPwSet) {
    return h(LoginCard, { signedIn: true },
      h(SetPasswordScreen, {
        required: pwRequired, asked: pwAsked,
        onSaving: on => { pwSavingRef.current = on; },
        onDone: () => {
          // Someone asked for a new password already has the app: no alerts question again. A failed clear just asks once more.
          if (pwAskedRef.current) clearNewPasswordRequired().catch(() => {});
          setPendingConsent(!pwAskedRef.current || pwRequiredRef.current);
          pwRequiredRef.current = false; pwAskedRef.current = false; pwSavingRef.current = false;
          setPendingPwSet(false); setPwRequired(false); setPwAsked(false); setScreen('login');
        }
      })
    );
  }

  // Authenticated + notification-consent interstitial (task #91 follow-on) — only for the one
  // first-sign-in path right above, never shown again once a choice is recorded.
  if (session && pendingConsent) {
    return h(LoginCard, { signedIn: true },
      h(NotificationConsentScreen, { onDone: () => setPendingConsent(false) })
    );
  }

  // Authenticated and ready — render the app
  if (session) return children;

  // ── Not authenticated ─────────────────────────────────────────────────────────
  const content = (() => {
    switch (screen) {
      case 'forgot-email':
        return h(ForgotEmailScreen, {
          codeSignIn,
          onSent: (email, { sent = true } = {}) => { setForgotEmail(email); setCodeWasSent(sent); setScreen('forgot-otp'); },
          onBack: ()    => setScreen('login'),
        });
      case 'forgot-otp':
        return h(ForgotOTPScreen, {
          email:      forgotEmail,
          codeWasSent,
          // Forgot password: verified -> choose a new password. Code sign-in: verified -> straight
          // in; the password stays. A first-time person with no password yet is still sent to set
          // one by the mustSetPasswordAfterSignIn check in the auth listener above.
          onVerified: () => { if (!codeSignIn) setPendingPwSet(true); }, // session set by verifyOtp
          onBack:     () => setScreen('forgot-email'),
        });
      case 'login':
      default:
        return h(LoginScreen, {
          onForgot: () => { setCodeSignIn(false); setScreen('forgot-email'); },
          onCode:   () => { setCodeSignIn(true);  setScreen('forgot-email'); },
        });
    }
  })();

  return h(LoginCard, null, content);
}

// ── Change-password button + modal (shown when logged in via magic link) ────────
export function ChangePasswordBtn({ style = {} }) {
  if (!supabase) return null;
  const [open,    setOpen]    = useState(false);
  const [account, setAccount] = useState(null);   // { email, hasPassword } of the signed-in person
  const [current, setCurrent] = useState('');
  const [pass,    setPass]    = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');
  const [success, setSuccess] = useState(false);

  const reset = () => { setCurrent(''); setPass(''); setConfirm(''); setError(''); setSuccess(false); };
  const close = () => { setOpen(false); reset(); };

  const openIt = async () => {
    reset(); setAccount(null); setOpen(true);
    const { data } = await supabase.auth.getSession().catch(() => ({ data: null }));
    const u = data?.session?.user;
    // An account that has never set a password has none to type (mustSetPasswordAfterSignIn's marker).
    setAccount({ email: u?.email || '', hasPassword: u?.user_metadata?.password_set === true });
  };
  const askCurrent = !!account?.hasPassword;

  const submit = async e => {
    e.preventDefault();
    const bad = passwordProblem(pass);
    if (bad) { setError(bad); return; }
    if (pass !== confirm)  { setError('Passwords do not match.'); return; }
    setLoading(true); setError('');
    if (askCurrent) {
      const chk = await checkCurrentPassword(account.email, current).catch(e2 => ({ ok: false, error: e2 }));
      if (!chk.ok) {
        setLoading(false);
        const wrong = chk.error?.code === 'invalid_credentials' || /invalid login credentials/i.test(chk.error?.message || '');
        setError(wrong ? 'Your current password is not right. Try again.' : friendlyAuthError(chk.error || {}));
        return;
      }
    }
    const { error: err } = await savePassword(pass).catch(e2 => ({ error: e2 }));
    setLoading(false);
    if (err) setError(friendlyAuthError(err));
    else     setSuccess(true);
  };

  return h(React.Fragment, null,
    btn({
      onClick: openIt,
      style: {
        background: 'none', border: `1px solid ${BDR}`, color: TEXT3,
        borderRadius: R, padding: '4px 10px', fontSize: 11, cursor: 'pointer',
        ...style,
      },
    }, 'Change password'),

    open && h(TimeOffOverlay, { themed: getLeanTimeOffStartup() }, div({
      style: {
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,.65)', padding: 20,
      },
      onClick: e => { if (e.target === e.currentTarget) close(); },
    },
      div({
        style: {
          width: '100%', maxWidth: 340, background: SURF,
          border: `1px solid ${BDR}`, borderRadius: 12,
          padding: '24px 22px', boxShadow: '0 24px 64px rgba(0,0,0,.6)',
        }
      },
        div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 } },
          div({ style: { fontSize: 13, fontWeight: 700, color: TEXT } }, 'Change Password'),
          btn({ onClick: close, style: { background: 'none', border: 'none', color: TEXT3, fontSize: 18, cursor: 'pointer', lineHeight: 1 } }, '✕')
        ),
        success
          ? div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
              h(OkBox, { msg: 'Password changed. Use the new one the next time you sign in.' }),
              btn({
                onClick: close,
                style: { padding: '9px 0', background: BDR, color: TEXT, border: 'none', borderRadius: R, fontSize: 13, cursor: 'pointer' }
              }, 'Done')
            )
          : !account ? null
          : h('form', { onSubmit: submit, style: { display: 'flex', flexDirection: 'column', gap: 12 } },
              askCurrent && h(TextInput, { label: 'Current Password', type: 'password', value: current, onChange: setCurrent,
                placeholder: 'The one you use now', autoFocus: true, autoComplete: 'current-password' }),
              h(TextInput, { label: 'New Password', type: 'password', value: pass, onChange: setPass,
                placeholder: 'At least 8 characters', autoFocus: !askCurrent, autoComplete: 'new-password' }),
              h(PasswordTip),
              h(TextInput, { label: 'Confirm Password', type: 'password', value: confirm, onChange: setConfirm,
                placeholder: 'Re-enter password', autoComplete: 'new-password' }),
              h(ErrBox, { msg: error }),
              h(PrimaryBtn, { loading, disabled: !account || !pass || !confirm || (askCurrent && !current) }, 'Change Password'),
              askCurrent && div({ style: { fontSize: 11.5, color: TEXT3, lineHeight: 1.5 } },
                'Forgot your current one? Sign out, then tap Forgot password? on the sign-in screen.')
            )
      )
    ))
  );
}

const EMAIL_RE_CHANGE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ── Change-email button — "preferred email" in personal settings (owner ask, 2026-12-09:
// every GM/Supervisor's own setting to update their invite/sign-in email) ────────────────────────
// Same real supabase.auth.updateUser({email}) call + confirmation-link flow src/views/time-off.js's
// TimeOffProfileScreen already built (2026-12-06) for its own Account card -- that screen was never
// actually mounted anywhere in the app (confirmed by grep: zero render call sites outside its own
// file, despite its header comment claiming it was "reached from the global top-nav avatar menu").
// Rather than leave that real, working logic unreachable, OR duplicate it a second time inline in
// shell.js's ProfileMenu, it's extracted here as its own self-contained button+modal, matching
// ChangePasswordBtn's exact pattern just above (same file, same place account-mutating actions
// already live) -- so BOTH shell.js's app-wide ProfileMenu and TimeOffProfileScreen's own Account
// card can use the one real implementation.
// Reauthentication: Supabase owns it natively. A successful call sends Supabase's own confirmation
// email to the NEW address; the sign-in email does not change until that link is clicked (and,
// depending on project settings, the OLD address may get a "was this you" notice too). Nothing
// else needs to be built for this -- there is no separate "preferred email" column distinct from
// auth.users.email/profiles.email: that field IS "the actively used email," and it already starts
// at whatever buildEligibleRoster's LifeLenz-first precedence computed as the default (see
// src/engine/time-off.js's own header comment) and only changes once a person acts here -- exactly
// "by default, then by user selection."
export function ChangeEmailBtn({ currentEmail, style = {} }) {
  if (!supabase) return null;
  const [open,    setOpen]    = useState(false);
  const [step,    setStep]    = useState('editing'); // 'editing' | 'sent'
  const [email,   setEmail]   = useState('');
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  const reset = () => { setStep('editing'); setEmail(''); setError(''); };
  const close = () => { setOpen(false); reset(); };

  const submit = async e => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    if (!EMAIL_RE_CHANGE.test(trimmed)) { setError('That doesn\'t look like a valid email address.'); return; }
    if (trimmed.toLowerCase() === (currentEmail || '').toLowerCase()) { setError('That\'s already your current email.'); return; }
    setLoading(true); setError('');
    const { error: err } = await supabase.auth.updateUser({ email: trimmed });
    setLoading(false);
    if (err) { setError(friendlyAuthError(err)); return; }
    setStep('sent');
  };

  return h(React.Fragment, null,
    btn({
      onClick: () => { reset(); setOpen(true); },
      style: {
        background: 'none', border: `1px solid ${BDR}`, color: TEXT3,
        borderRadius: R, padding: '4px 10px', fontSize: 11, cursor: 'pointer',
        ...style,
      },
    }, 'Change email'),

    open && h(TimeOffOverlay, { themed: getLeanTimeOffStartup() }, div({
      style: {
        position: 'fixed', inset: 0, zIndex: 9999,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,.65)', padding: 20,
      },
      onClick: e => { if (e.target === e.currentTarget) close(); },
    },
      div({
        style: {
          width: '100%', maxWidth: 340, background: SURF,
          border: `1px solid ${BDR}`, borderRadius: 12,
          padding: '24px 22px', boxShadow: '0 24px 64px rgba(0,0,0,.6)',
        }
      },
        div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 } },
          div({ style: { fontSize: 13, fontWeight: 700, color: TEXT } }, 'Change Email'),
          btn({ onClick: close, style: { background: 'none', border: 'none', color: TEXT3, fontSize: 18, cursor: 'pointer', lineHeight: 1 } }, '✕')
        ),
        currentEmail && step === 'editing' && div({ style: { fontSize: 11, color: TEXT3, marginBottom: 12 } }, 'Current: ', currentEmail),
        step === 'sent'
          ? div({ style: { display: 'flex', flexDirection: 'column', gap: 14 } },
              h(OkBox, { msg: `✓ We emailed a link to ${email.trim()}${currentEmail ? ` and one to ${currentEmail}` : ''}. Open ${currentEmail ? 'both' : 'it'} to finish. Until then, keep signing in with your old email.` }),
              btn({
                onClick: close,
                style: { padding: '9px 0', background: BDR, color: TEXT, border: 'none', borderRadius: R, fontSize: 13, cursor: 'pointer' }
              }, 'Done')
            )
          : h('form', { onSubmit: submit, noValidate: true, style: { display: 'flex', flexDirection: 'column', gap: 12 } },
              h(TextInput, { label: 'New Email', type: 'email', value: email, onChange: setEmail,
                placeholder: 'new@email.com', autoFocus: true, autoComplete: 'email' }),
              h(ErrBox, { msg: error }),
              h(PrimaryBtn, { loading, disabled: !email.trim() }, 'Send Confirmation')
            )
      )
    ))
  );
}

// ── Sign-out button — drop anywhere in nav ──────────────────────────────────────
export function SignOutBtn({ style = {} }) {
  if (!supabase) return null;
  const signOut = async () => {
    await supabase.auth.signOut();
    try { localStorage.removeItem('mf_perf_reviews_v1'); } catch {}
  };
  return btn({
    onClick: signOut,
    style: {
      background: 'none', border: `1px solid ${BDR}`, color: TEXT3,
      borderRadius: R, padding: '4px 10px', fontSize: 11, cursor: 'pointer',
      ...style,
    }
  }, 'Sign out');
}
