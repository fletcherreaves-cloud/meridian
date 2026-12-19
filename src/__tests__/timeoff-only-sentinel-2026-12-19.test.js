// @ts-nocheck
// B1 (Time Off readiness audit, 2026-12-19): "Time Off only" must be a persisted INTENT, not "every registry panel is denied".
// A per-panel deny snapshot stops covering the person the moment the registry gains a panel, and one uncovered panel hands them the
// full app.  Through the REAL consumers: canSeePanel + isRestrictedToTimeOffOnly (the exact pair AuthGate and App.js call), the real
// row builder, the real invite sender and the edge function's own gate helpers.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { canSeePanel, DEFAULT_ROLES, buildTimeOffOnlyOverrideRows, TIMEOFF_ONLY_SENTINEL } from '../engine/permissions.js';
import { PANELS, isRestrictedToTimeOffOnly } from '../app/panel-registry.js';
import { sendInviteLink } from '../lib/invite-send.js';
import * as gate from '../../supabase/functions/invite-ensure-user/gate.js';

const U = 'user-1';
const row = (panel_id, mode, scope_id = U, scope_type = 'user') => ({ scope_type, scope_id, panel_id, mode });
const sentinel = (id = U) => row(TIMEOFF_ONLY_SENTINEL, 'deny', id);
const sees = (overrides, roleId = 'sm_am_dm', userId = U) => (panel) => canSeePanel(panel, { roleId, userId, roles: DEFAULT_ROLES, overrides, globalList: [] });
// The eight panels the audit found missing from the one real locked account's row set (shipped after it was locked on Dec 6).
const UNCOVERED = ['bonus-scoreboard', 'account-setup', 'legal', 'live-ops', 'leader-one-pager', 'my-store-today', 'patch-front-door', 'user-settings'];
const dec6Rows = () => [
  ...PANELS.filter(p => p.id !== 'time-off' && !UNCOVERED.includes(p.id)).map(p => row(p.id, 'deny')),
  row('time-off', 'allow'),
];

describe('B1: a restriction survives registry growth', () => {
  it('the registry really has panels the Dec 6 row set does not cover', () => {
    for (const id of UNCOVERED) expect(PANELS.some(p => p.id === id), id).toBe(true);
  });

  it('stale per-panel rows alone leave a person unrestricted (the live gap) -- the sentinel closes it', () => {
    expect(isRestrictedToTimeOffOnly(sees(dec6Rows()))).toBe(false);                 // documents the snapshot weakness
    expect(isRestrictedToTimeOffOnly(sees([...dec6Rows(), sentinel()]))).toBe(true);
  });

  it('a registry with extra panels keeps a sentinel-restricted user in the restricted shell', () => {
    const extra = [{ id: 'brand-new-panel', title: 'New', kind: 'nav', perm: null }, { id: 'another-new-panel', title: 'N2', kind: 'optional', perm: null }];
    const only = [sentinel(), row('time-off', 'allow')];                              // sentinel only, no per-panel rows at all
    const s = sees(only);
    for (const p of extra) expect(s(p), p.id).toBe(false);
    expect(isRestrictedToTimeOffOnly(s)).toBe(true);
    // and the same holds when the predicate walks a registry that has grown by those panels
    PANELS.push(...extra);
    try { expect(isRestrictedToTimeOffOnly(sees(only))).toBe(true); } finally { PANELS.splice(PANELS.length - extra.length, extra.length); }
  });

  it('sees Time Off, nothing else -- including the perm:null panels every role normally gets', () => {
    const s = sees([sentinel()]);
    expect(s(PANELS.find(p => p.id === 'time-off'))).toBe(true);
    for (const p of PANELS) if (p.id !== 'time-off') expect(s(p), p.id).toBe(false);
  });

  it('an explicit deny on Time Off itself still wins (restricted to nothing is not Time Off only)', () => {
    const s = sees([sentinel(), row('time-off', 'deny')]);
    expect(s(PANELS.find(p => p.id === 'time-off'))).toBe(false);
    expect(isRestrictedToTimeOffOnly(s)).toBe(false);
  });

  it('the Dec 6 account\'s current row set plus the sentinel lands in the restricted shell', () => {
    const rows = [...dec6Rows(), sentinel()];
    expect(rows.filter(r => r.mode === 'deny' && r.panel_id !== TIMEOFF_ONLY_SENTINEL).length).toBe(PANELS.length - 1 - UNCOVERED.length);
    expect(isRestrictedToTimeOffOnly(sees(rows))).toBe(true);
  });

  it('the row builder writes the sentinel first, keeps every per-panel row, and the full set restricts', () => {
    const rows = buildTimeOffOnlyOverrideRows(U, { note: 't' });
    expect(rows[0]).toMatchObject({ scope_type: 'user', scope_id: U, panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny' });
    expect(rows.length).toBe(PANELS.length + 1);
    expect(rows.at(-1)).toMatchObject({ panel_id: 'time-off', mode: 'allow' });
    expect(isRestrictedToTimeOffOnly(sees(rows))).toBe(true);
  });
});

describe('B1: nobody else is affected', () => {
  it('a full user with no rows is not restricted and sees their role\'s panels', () => {
    const s = sees([]);
    expect(isRestrictedToTimeOffOnly(s)).toBe(false);
    expect(PANELS.filter(p => s(p)).length).toBeGreaterThan(1);
  });
  it('another person\'s sentinel does not touch this user; a role-scoped sentinel row is ignored', () => {
    const s = sees([sentinel('someone-else'), row(TIMEOFF_ONLY_SENTINEL, 'deny', 'sm_am_dm', 'role')]);
    expect(isRestrictedToTimeOffOnly(s)).toBe(false);
    expect(PANELS.filter(p => s(p)).length).toBe(PANELS.filter(p => sees([])(p)).length);
  });
  it('a sentinel ROW with mode allow does nothing', () => {
    expect(isRestrictedToTimeOffOnly(sees([row(TIMEOFF_ONLY_SENTINEL, 'allow')]))).toBe(false);
  });
  it('admin and owner stay unconditionally un-restrictable (level-1 bypass runs first)', () => {
    for (const roleId of ['admin', 'owner']) {
      const s = sees([sentinel()], roleId);
      expect(PANELS.every(p => s(p)), roleId).toBe(true);
      expect(isRestrictedToTimeOffOnly(s)).toBe(false);
    }
  });
});

describe('B2: restriction is written server-side at invite time', () => {
  it('the edge function\'s sentinel id matches the client\'s, and the row is the exact one canSeePanel honours', () => {
    expect(gate.TIMEOFF_ONLY_SENTINEL).toBe(TIMEOFF_ONLY_SENTINEL);
    const r = gate.timeOffOnlySentinelRow({ userId: U, callerId: 'admin-1', tenantId: 't-1' });
    expect(r).toMatchObject({ scope_type: 'user', scope_id: U, panel_id: TIMEOFF_ONLY_SENTINEL, mode: 'deny', created_by: 'admin-1', tenant_id: 't-1' });
    expect(isRestrictedToTimeOffOnly(sees([r, row('time-off', 'allow')]))).toBe(true);
    expect(gate.timeOffOnlySentinelRow({ userId: null })).toBeNull();
    expect(gate.wantsTimeOffOnly({ access_type: 'timeoff_only' })).toBe(true);
    expect(gate.wantsTimeOffOnly({ access_type: 'full' })).toBeFalsy();
    expect(gate.canRestrictRole('admin')).toBe(false);
    expect(gate.canRestrictRole('sm_am_dm')).toBe(true);
  });

  it('the invite sender tells the server only when the invite is Time Off only', async () => {
    const bodies = [];
    globalThis.fetch = vi.fn(async (_u, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; });
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    const sb = { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }), signInWithOtp: vi.fn(async () => ({ error: null })) } };
    await sendInviteLink(sb, 'a@b.co', { redirectTo: 'r', name: 'A', accessType: 'timeoff_only' });
    await sendInviteLink(sb, 'c@d.co', { redirectTo: 'r', name: 'C' });
    expect(bodies[0].access_type).toBe('timeoff_only');
    expect(bodies[1].access_type).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it('index.ts writes the sentinel (service role) on every path before returning ok, and fails closed if it cannot', () => {
    const src = readFileSync('supabase/functions/invite-ensure-user/index.ts', 'utf8');
    expect(src).toContain("onConflict: 'scope_type,scope_id,panel_id'");
    expect((src.match(/writeSentinel\(/g) || []).length).toBeGreaterThanOrEqual(3);
    const created = src.slice(src.indexOf('made?.user?.id'));
    expect(created.indexOf('writeSentinel')).toBeLessThan(created.indexOf("created: true, existed: false"));
    expect(src).toMatch(/restriction could not be saved -- nothing was sent/);
  });

  it('every client Time Off-only invite path passes accessType to the sender', () => {
    // Bulk Import and the Users panel's staged sends go through src/lib/staged-invite-send.js (2026-12-19).
    for (const f of ['src/views/time-off.js', 'src/views/admin.js', 'src/lib/staged-invite-send.js']) {
      const s = readFileSync(f, 'utf8');
      const calls = s.match(/sendInviteLink\(supabase[^\n]*\n?[^\n]*/g) || [];
      expect(calls.some(c => c.includes("accessType")), f).toBe(true);
    }
    for (const f of ['src/views/bulk-import.js', 'src/views/time-off.js']) {
      const s = readFileSync(f, 'utf8');
      const calls = s.match(/sendStagedInvites?\(supabase[^\n]*/g) || [];
      expect(calls.length > 0 && calls.every(c => c.includes('accessType')), f).toBe(true);
    }
  });
});
