// @vitest-environment happy-dom
// @ts-nocheck
// S1 (2026-12-19): AuthGate -- which already reads the profile + panel_access_overrides before App mounts -- records whether this sign-in is Time-Off-only
// (the SAME isRestrictedToTimeOffOnly pipeline App uses for MinimalTimeOffShell), so App can skip every operational data stage.  This pins the AuthGate half.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { buildTimeOffOnlyOverrideRows, TIMEOFF_ONLY_SENTINEL } from '../engine/permissions.js';
import { getLeanTimeOffStartup, _resetLeanStartupForTests } from '../lib/lean-startup.js';

const { fromMock, loadPanelAccessOverridesMock } = vi.hoisted(() => ({ fromMock: vi.fn(), loadPanelAccessOverridesMock: vi.fn().mockResolvedValue([]) }));
vi.mock('../lib/supabase.js', () => ({
  supabase: { from: (...a) => fromMock(...a), auth: { signOut: vi.fn(), onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) } },
  logAppAccess: vi.fn(), setNotificationConsent: vi.fn(),
  loadPanelAccessOverrides: (...a) => loadPanelAccessOverridesMock(...a),
  clearForceRelogin: vi.fn().mockResolvedValue({ cleared: false }), writeTimeOffAuditLog: vi.fn(),
}));
import { resolveSessionSecurityGate, writeFreshLoginProof } from '../components/AuthGate.js';

const profile = (row) => fromMock.mockImplementation(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }));
beforeEach(() => { fromMock.mockReset(); loadPanelAccessOverridesMock.mockReset().mockResolvedValue([]); _resetLeanStartupForTests(); try { sessionStorage.clear(); } catch {} });

describe('AuthGate records the Time-Off-only answer for App', () => {
  it('a Time-Off-only lockdown -> lean (with or without a fresh-login proof)', async () => {
    profile({ role: 'sm_am_dm', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    await resolveSessionSecurityGate('u1');
    expect(getLeanTimeOffStartup()).toBe(true);
    _resetLeanStartupForTests(); writeFreshLoginProof('u1');
    await resolveSessionSecurityGate('u1');
    expect(getLeanTimeOffStartup()).toBe(true);
  });
  it('a full-access user -> not lean', async () => {
    profile({ role: 'gm', force_relogin_at: null });
    await resolveSessionSecurityGate('u2');
    expect(getLeanTimeOffStartup()).toBe(false);
  });
  it('lockdown rows for ANOTHER user never leak (user-scoped), and a stale flag is cleared on the next evaluation', async () => {
    profile({ role: 'sm_am_dm', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    await resolveSessionSecurityGate('u1'); expect(getLeanTimeOffStartup()).toBe(true);
    loadPanelAccessOverridesMock.mockResolvedValue([]);
    await resolveSessionSecurityGate('u3'); expect(getLeanTimeOffStartup()).toBe(false);
  });
  it('a merged/forced-relogin profile is never marked lean', async () => {
    profile({ role: 'sm_am_dm', force_relogin_at: '2026-12-01T00:00:00Z' });
    loadPanelAccessOverridesMock.mockResolvedValue(buildTimeOffOnlyOverrideRows('u1'));
    await resolveSessionSecurityGate('u1');
    expect(getLeanTimeOffStartup()).toBe(false);
  });
  it('v6.257 sentinel: a SINGLE __timeoff_only__ deny row (no per-panel rows) is enough -- the flag follows isRestrictedToTimeOffOnly/canSeePanel', async () => {
    profile({ role: 'sm_am_dm', force_relogin_at: null });
    loadPanelAccessOverridesMock.mockResolvedValue([{ scope_type: 'user', scope_id: 'u1', panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny' }]);
    await resolveSessionSecurityGate('u1');
    expect(getLeanTimeOffStartup()).toBe(true);
    _resetLeanStartupForTests();
    loadPanelAccessOverridesMock.mockResolvedValue([{ scope_type: 'user', scope_id: 'someone-else', panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny' }]);
    await resolveSessionSecurityGate('u1');
    expect(getLeanTimeOffStartup()).toBe(false);   // another person's sentinel never restricts this user
  });
});
