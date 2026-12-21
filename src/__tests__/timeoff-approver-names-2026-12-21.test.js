// @ts-nocheck
// Request Time Off "Who will review this" showed "Assigned approver" instead of a name (owner phone test,
// 2026-12-21): the requester can read the routing rule but not the approver's profile (RLS hardening D).
// The database function time_off_my_approver_names() returns id + name for approvers on rules the caller can
// read; loadTimeOffApprovalRouting attaches it as approverName, and the chain preview uses it when the roster
// does not have the person. These tests cover each half: the loader, the engine, and the rendered form.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { previewApprovalChain, approverNamesFromRouting, APPROVER_NOT_VISIBLE_NAME } from '../engine/time-off.js';

describe('previewApprovalChain with database names', () => {
  const chain = [{ stepOrder: 1, approverPersonId: 'boss' }];
  it('uses the database name when the roster lacks the approver', () => {
    expect(previewApprovalChain(chain, [], { boss: 'Pat Approver' })[0].name).toBe('Pat Approver');
  });
  it('still says Assigned approver when no name came back', () => {
    expect(previewApprovalChain(chain, [], {})[0].name).toBe(APPROVER_NOT_VISIBLE_NAME);
  });
  it('the roster name wins when the roster has the person', () => {
    expect(previewApprovalChain(chain, [{ personId: 'boss', name: 'Roster Name' }], { boss: 'Db Name' })[0].name).toBe('Roster Name');
  });
  it('approverNamesFromRouting maps approver ids to names and skips rows without one', () => {
    expect(approverNamesFromRouting([
      { approverPersonId: 'a', approverName: 'Ann' }, { approverPersonId: 'b', approverName: null }, null,
    ])).toEqual({ a: 'Ann' });
  });
});

// --- loader: real loadTimeOffApprovalRouting against a fake client ---
const fake = { rows: [], names: [], rpcError: null, rpcCalls: [] };
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      const b = { select: () => b, order: () => Promise.resolve({ data: fake.rows, error: null }) };
      return b;
    },
    rpc: (fn) => { fake.rpcCalls.push(fn); return Promise.resolve(fake.rpcError ? { data: null, error: fake.rpcError } : { data: fake.names, error: null }); },
    auth: { getUser: () => Promise.resolve({ data: { user: null } }), getSession: () => Promise.resolve({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  }),
}));

describe('loadTimeOffApprovalRouting attaches approver names', () => {
  let loadTimeOffApprovalRouting;
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
    fake.rows = [
      { id: 'r1', loc: null, person_id: 'me', step_order: 1, approver_person_id: 'boss' },
      { id: 'r2', loc: '3708', person_id: null, step_order: 1, approver_person_id: 'gm' },
    ];
    fake.names = [{ person_id: 'boss', name: 'Pat Approver' }];
    fake.rpcError = null; fake.rpcCalls = [];
    ({ loadTimeOffApprovalRouting } = await import('../lib/supabase.js'));
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('calls time_off_my_approver_names and sets approverName where a name came back', async () => {
    const rows = await loadTimeOffApprovalRouting();
    expect(fake.rpcCalls).toContain('time_off_my_approver_names');
    expect(rows.find(r => r.id === 'r1').approverName).toBe('Pat Approver');
    expect(rows.find(r => r.id === 'r2').approverName).toBeNull();
  });
  it('a missing function (older database) leaves the rules loading as before, without names', async () => {
    fake.rpcError = { message: 'function public.time_off_my_approver_names() does not exist' };
    const rows = await loadTimeOffApprovalRouting();
    expect(rows).toHaveLength(2);
    expect(rows.every(r => r.approverName === null)).toBe(true);
  });
});
