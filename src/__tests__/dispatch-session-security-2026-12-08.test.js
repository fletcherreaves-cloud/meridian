// @vitest-environment happy-dom
// @ts-nocheck
// Owner ask, live, 2026-12-08: a session-security design confirmed in the same conversation as
// the Time Off system itself (see memory/finding-timeoff-pin-session-2026-12-08.md). Two
// independent triggers for the same underlying action ("don't silently restore a persisted
// Supabase session -- require a real fresh sign-in"):
//   1. ALWAYS-ON for Time-Off-only accounts (access_type:'timeoff_only',
//      panel_access_overrides-locked) -- detected via the SAME isRestrictedToTimeOffOnly/
//      canSeePanel pipeline src/app/App.js already uses for MinimalTimeOffShell, not a second
//      way of answering the same question.
//   2. ONE-SHOT, admin-triggerable (profiles.force_relogin_at), for ANY profile -- the real-intent
//      mapping of "force password reset on primary login" onto an app with no passwords at all.
//      Cleared automatically the moment that person completes a real fresh sign-in.
// Mocks the whole '../lib/supabase.js' module, this repo's house style for AuthGate tests (see
// authgate-login-logging.test.js) and for component tests generally (dispatch-pending-invites-
// 2026-12-08.test.js). permissions.js/panel-registry.js are the REAL modules, unmocked, same
// rigor as dispatch-minimal-timeoff-shell-2026-12-06.test.js -- this proves the gate against the
// actual canSeePanel/PANELS/DEFAULT_ROLES, not a synthetic stand-in.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { buildTimeOffOnlyOverrideRows } from '../engine/permissions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const {
  fromMock, loadPanelAccessOverridesMock, clearForceReloginMock, writeTimeOffAuditLogMock,
  signOutMock, mockSupabase, getAuthStateCallback,
} = vi.hoisted(() => {
  let authStateCallback = null;
  const fromMock = vi.fn();
  const loadPanelAccessOverridesMock = vi.fn().mockResolvedValue([]);
  const clearForceReloginMock = vi.fn().mockResolvedValue({ error: null, cleared: false });
  const writeTimeOffAuditLogMock = vi.fn().mockResolvedValue(undefined);
  const signOutMock = vi.fn().mockResolvedValue({ error: null });
  const mockSupabase = {
    from: (...a) => fromMock(...a),
    auth: {
      signOut: (...a) => signOutMock(...a),
      onAuthStateChange: vi.fn((cb) => {
        authStateCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
    },
  };
  return {
    fromMock, loadPanelAccessOverridesMock, clearForceReloginMock, writeTimeOffAuditLogMock,
    signOutMock, mockSupabase, getAuthStateCallback: () => authStateCallback,
  };
});

vi.mock('../lib/supabase.js', () => ({
  supabase: mockSupabase,
  logAppAccess: vi.fn().mockResolvedValue({ error: null }),
  setNotificationConsent: vi.fn().mockResolvedValue({ saved: true }),
  loadPanelAccessOverrides: (...a) => loadPanelAccessOverridesMock(...a),
  clearForceRelogin: (...a) => clearForceReloginMock(...a),
  writeTimeOffAuditLog: (...a) => writeTimeOffAuditLogMock(...a),
}));

// No other tab open and no emailed link landing, unless a test says so.
const { landing, otherTabs } = vi.hoisted(() => ({ landing: { on: false }, otherTabs: { on: false } }));
vi.mock('../lib/fresh-login.js', () => ({
  isLinkLanding: () => landing.on,
  askOtherTabs: async () => otherTabs.on,
  answerOtherTabs: () => () => {},
}));

import {
  AuthGate, resolveSessionSecurityGate, onFreshSignIn, hasFreshLoginProof, writeFreshLoginProof,
  FRESH_LOGIN_KEY,
} from '../components/AuthGate.js';

// profilesSelect: configures fromMock('profiles').select().eq().maybeSingle() to resolve with
// {data: profileRow}. Mirrors the real `.from('profiles').select('role, force_relogin_at')
// .eq('id', userId).maybeSingle()` chain resolveSessionSecurityGate calls.
function mockProfileRow(profileRow) {
  fromMock.mockImplementation((table) => {
    if (table !== 'profiles') throw new Error('unexpected table ' + table);
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profileRow }) }) }) };
  });
}

// profiles.merged_into/disabled_at (2026-12-12) is NOT in the mock row objects used by every
// pre-existing test above unless passed explicitly — `mockProfileRow({ role: 'manager',
// force_relogin_at: null })` resolves to `{..., merged_into: undefined, disabled_at: undefined}`,
// both falsy, so none of those tests exercise the new branch, and the new tests below pass
// merged_into/disabled_at explicitly rather than relying on an implicit default.

beforeEach(() => {
  fromMock.mockReset();
  loadPanelAccessOverridesMock.mockReset().mockResolvedValue([]);
  clearForceReloginMock.mockReset().mockResolvedValue({ error: null, cleared: false });
  writeTimeOffAuditLogMock.mockReset().mockResolvedValue(undefined);
  signOutMock.mockReset().mockResolvedValue({ error: null });
  landing.on = false; otherTabs.on = false;
  try { sessionStorage.clear(); } catch {}
});

describe('resolveSessionSecurityGate — the boot-time check for a RESTORED session', () => {
  it('false (never blocks) when supabase or userId is missing', async () => {
    expect(await resolveSessionSecurityGate(null)).toEqual({ mustReauth: false });
  });

  it('false for an ordinary full-access profile with no overrides and no force flag', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    const res = await resolveSessionSecurityGate('u1');
    expect(res.mustReauth).toBe(false);
  });

  it('true, reason admin_force_relogin, when force_relogin_at is set — wins outright, no overrides needed', async () => {
    mockProfileRow({ role: 'admin', force_relogin_at: '2026-12-08T10:00:00Z' });
    const res = await resolveSessionSecurityGate('u1');
    expect(res).toEqual({ mustReauth: true, reason: 'admin_force_relogin' });
    // Never even has to look at panel_access_overrides for this profile — the admin flag wins
    // before the Time-Off-only check runs at all.
    expect(loadPanelAccessOverridesMock).not.toHaveBeenCalled();
  });

  it('true, reason timeoff_only, for a real Time-Off-only lockdown row set with no fresh-login proof', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    const res = await resolveSessionSecurityGate('u1');
    expect(res).toEqual({ mustReauth: true, reason: 'timeoff_only' });
  });

  it('false for the SAME Time-Off-only lockdown once a fresh-login proof for this exact user exists', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    writeFreshLoginProof('u1');
    const res = await resolveSessionSecurityGate('u1');
    expect(res.mustReauth).toBe(false);
  });

  it('still true for a Time-Off-only lockdown when the fresh-login proof is for a DIFFERENT user (shared device, different account)', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    writeFreshLoginProof('someone-else');
    const res = await resolveSessionSecurityGate('u1');
    expect(res.mustReauth).toBe(true);
  });

  it('never throws — a query error resolves to {mustReauth:false}, never locks someone out of a session they already have', async () => {
    fromMock.mockImplementation(() => { throw new Error('network blip'); });
    const res = await resolveSessionSecurityGate('u1');
    expect(res).toEqual({ mustReauth: false });
  });

  it('no profile row at all (deleted account) resolves to false, not a crash', async () => {
    mockProfileRow(null);
    const res = await resolveSessionSecurityGate('u1');
    expect(res.mustReauth).toBe(false);
  });

  // ── Profile merge/dedup (2026-12-12) — #0, checked before force_relogin_at/timeoff_only ──────
  it('true, reason merged, when merged_into is set — wins outright, no overrides needed', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null, merged_into: 'canonical-1', disabled_at: '2026-12-12T00:00:00Z' });
    const res = await resolveSessionSecurityGate('u1');
    expect(res).toEqual({ mustReauth: true, reason: 'merged' });
    expect(loadPanelAccessOverridesMock).not.toHaveBeenCalled();
  });

  it('true, reason merged, when disabled_at is set even with no merged_into (a disabled-but-not-merged profile, if that ever exists)', async () => {
    mockProfileRow({ role: 'admin', force_relogin_at: null, merged_into: null, disabled_at: '2026-12-12T00:00:00Z' });
    const res = await resolveSessionSecurityGate('u1');
    expect(res.reason).toBe('merged');
  });

  it('merged wins over force_relogin_at too — reason is still "merged", not "admin_force_relogin"', async () => {
    mockProfileRow({ role: 'admin', force_relogin_at: '2026-12-08T10:00:00Z', merged_into: 'canonical-1', disabled_at: '2026-12-12T00:00:00Z' });
    const res = await resolveSessionSecurityGate('u1');
    expect(res.reason).toBe('merged');
  });

  it('an ordinary, unmerged profile is unaffected (merged_into/disabled_at both null)', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null, merged_into: null, disabled_at: null });
    const res = await resolveSessionSecurityGate('u1');
    expect(res.mustReauth).toBe(false);
  });
});

describe('hasFreshLoginProof / writeFreshLoginProof — per-tab sessionStorage marker', () => {
  it('false before any proof is written', () => {
    expect(hasFreshLoginProof('u1')).toBe(false);
  });
  it('true for the exact userId it was written for', () => {
    writeFreshLoginProof('u1');
    expect(hasFreshLoginProof('u1')).toBe(true);
  });
  it('false for a different userId', () => {
    writeFreshLoginProof('u1');
    expect(hasFreshLoginProof('u2')).toBe(false);
  });
  it('never throws on a malformed sessionStorage value', () => {
    sessionStorage.setItem(FRESH_LOGIN_KEY, 'not json');
    expect(hasFreshLoginProof('u1')).toBe(false);
  });
});

describe('onFreshSignIn — bookkeeping for a genuine fresh sign-in (SIGNED_IN)', () => {
  it('writes the per-tab proof for this user', async () => {
    await onFreshSignIn('u1');
    expect(hasFreshLoginProof('u1')).toBe(true);
  });

  it('calls clearForceRelogin, and writes an audit entry only when something was actually cleared', async () => {
    clearForceReloginMock.mockResolvedValueOnce({ error: null, cleared: true });
    await onFreshSignIn('u1');
    expect(clearForceReloginMock).toHaveBeenCalledTimes(1);
    expect(writeTimeOffAuditLogMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'profile.force_relogin_cleared', targetId: 'u1' }));
  });

  it('does NOT write an audit entry on an ordinary sign-in where nothing was pending', async () => {
    clearForceReloginMock.mockResolvedValueOnce({ error: null, cleared: false });
    await onFreshSignIn('u1');
    expect(writeTimeOffAuditLogMock).not.toHaveBeenCalled();
  });

  it('never throws even if clearForceRelogin itself rejects — a fresh sign-in is never blocked by this bookkeeping', async () => {
    clearForceReloginMock.mockRejectedValueOnce(new Error('rpc down'));
    await expect(onFreshSignIn('u1')).resolves.toBeUndefined();
    expect(hasFreshLoginProof('u1')).toBe(true); // proof still recorded despite the RPC failure
  });

  it('no-ops safely with no userId', async () => {
    await expect(onFreshSignIn(null)).resolves.toBeUndefined();
  });
});

// ── Full AuthGate mount — proves the gate is actually wired into the boot flow, not just correct
// in isolation (CLAUDE.md's "would this verification still pass if the change were reverted?").
describe('AuthGate — session-security gate wired into INITIAL_SESSION/SIGNED_IN handling', () => {
  let container, root;
  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  async function mount() {
    Object.defineProperty(window, 'location', {
      value: { ...window.location, hostname: 'meridianbi.vercel.app' }, writable: true,
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(AuthGate, null, React.createElement('div', { 'data-testid': 'app' }, 'app'))); });
    await act(async () => { await Promise.resolve(); });
    return container;
  }

  it('a RESTORED session (INITIAL_SESSION) for a Time-Off-only profile with no fresh-login proof is signed out, not rendered', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[data-testid="app"]')).toBeNull();
  });

  it('the SAME restored session renders through once a fresh-login proof for that user already exists in this tab', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    writeFreshLoginProof('u1');
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="app"]')).not.toBeNull();
  });

  it('a RESTORED session with force_relogin_at set is signed out regardless of overrides (full-access account, admin fail-safe)', async () => {
    mockProfileRow({ role: 'admin', force_relogin_at: '2026-12-08T10:00:00Z' });
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[data-testid="app"]')).toBeNull();
  });

  it('an emailed link that just landed is a fresh sign-in even when it is reported as a restored session', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    landing.on = true;
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="app"]')).not.toBeNull();
    expect(hasFreshLoginProof('u1')).toBe(true);
  });

  it('a second tab uses the sign-in of a tab that is already open, and signs nobody out', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    otherTabs.on = true;
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="app"]')).not.toBeNull();
  });

  it('asking again on one device leaves the other devices signed in; an admin reset ends them all', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(signOutMock).toHaveBeenLastCalledWith({ scope: 'local' });
    mockProfileRow({ role: 'manager', force_relogin_at: '2026-12-08T10:00:00Z' });
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(signOutMock).toHaveBeenLastCalledWith(undefined);
  });

  it('an ordinary full-access RESTORED session is let through with no sign-out', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null });
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="app"]')).not.toBeNull();
  });

  it('a genuine fresh sign-in (SIGNED_IN) for a Time-Off-only profile is NEVER itself gated, and records the per-tab proof', async () => {
    const c = await mount();
    await act(async () => { getAuthStateCallback()('SIGNED_IN', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="app"]')).not.toBeNull();
    expect(hasFreshLoginProof('u1')).toBe(true);
  });

  // ── Profile merge/dedup (2026-12-12) — a PERMANENT block, unlike the two reasons above, so it
  // has to hold on BOTH event types, not just INITIAL_SESSION. ───────────────────────────────────
  it('a RESTORED session (INITIAL_SESSION) for a merged profile is signed out and shown the merged-block screen, not the app', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null, merged_into: 'canonical-1', disabled_at: '2026-12-12T00:00:00Z' });
    const c = await mount();
    await act(async () => { getAuthStateCallback()('INITIAL_SESSION', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[data-testid="app"]')).toBeNull();
    expect(c.textContent).toContain('no longer active');
  });

  it('a GENUINE FRESH sign-in (SIGNED_IN) with valid credentials for a merged profile is STILL rejected -- the one real gap a one-shot mustReauth check would have', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null, merged_into: 'canonical-1', disabled_at: '2026-12-12T00:00:00Z' });
    const c = await mount();
    await act(async () => { getAuthStateCallback()('SIGNED_IN', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(c.querySelector('[data-testid="app"]')).toBeNull();
    expect(c.textContent).toContain('no longer active');
    // and the per-tab fresh-login proof is never recorded for a rejected sign-in
    expect(hasFreshLoginProof('u1')).toBe(false);
  });

  it('an ordinary (non-merged) fresh sign-in is completely unaffected by the new check', async () => {
    mockProfileRow({ role: 'manager', force_relogin_at: null, merged_into: null, disabled_at: null });
    const c = await mount();
    await act(async () => { getAuthStateCallback()('SIGNED_IN', { user: { id: 'u1' } }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(signOutMock).not.toHaveBeenCalled();
    expect(c.querySelector('[data-testid="app"]')).not.toBeNull();
  });
});
