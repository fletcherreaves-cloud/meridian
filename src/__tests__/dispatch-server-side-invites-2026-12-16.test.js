// @ts-nocheck
// Owner ask 2026-12-16: "Build server-side invites so open sign-up can be switched off."
// Covers: the invite-ensure-user gate (plain JS the Edge Function imports), the browser helper sendInviteLink, and that
// every invite call site goes through it (a revert of any call site fails the source check below).
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { planInvite, isInviteCaller, hasStagedInvite, normEmail } from '../../supabase/functions/invite-ensure-user/gate.js';
import { sendInviteLink } from '../lib/invite-send.js';

const ADMIN = { id: 'a1', role: 'admin' };
const GM = { id: 'g1', role: 'gm' };
const STAGED = [{ email: 'New.Person@Example.com', consumed_at: null }];

describe('invite-ensure-user gate (fails closed)', () => {
  it('rejects a malformed email before anything else', () => {
    expect(planInvite({ email: 'nope', caller: ADMIN, stagedRows: STAGED }).action).toBe('reject_bad_email');
    expect(normEmail('  A@B.co ')).toBe('a@b.co');
  });
  it('only admin / owner / a Time Off admin may ask; a GM or an unknown caller gets forbidden', () => {
    expect(isInviteCaller({ id: 'o', role: 'owner' }, [])).toBe(true);
    expect(isInviteCaller(GM, [{ person_id: 'g1' }])).toBe(true);          // Time Off admin tier
    expect(isInviteCaller(GM, [{ person_id: 'someone-else' }])).toBe(false);
    expect(isInviteCaller(null, [])).toBe(false);
    expect(isInviteCaller({ id: 'x', role: null }, [])).toBe(false);       // a no-role sign-up can never invite
    expect(planInvite({ email: 'new.person@example.com', caller: GM, adminRows: [], stagedRows: STAGED }).action).toBe('forbidden');
  });
  it('creates the account only when an UN-CONSUMED staged invite exists for that exact email (case-insensitive)', () => {
    expect(planInvite({ email: 'new.person@example.com', caller: ADMIN, stagedRows: STAGED }).action).toBe('create');
    expect(planInvite({ email: 'other@example.com', caller: ADMIN, stagedRows: STAGED }).action).toBe('no_staged_invite');
    expect(planInvite({ email: 'new.person@example.com', caller: ADMIN, stagedRows: [{ email: 'new.person@example.com', consumed_at: '2026-12-01' }] }).action).toBe('no_staged_invite');
    expect(planInvite({ email: 'new.person@example.com', caller: ADMIN, stagedRows: [] }).action).toBe('no_staged_invite');
    expect(hasStagedInvite(null, 'a@b.co')).toBe(false);
  });
  it('an account that already exists needs no staged row and is not recreated', () => {
    expect(planInvite({ email: 'old@example.com', caller: ADMIN, existingUser: true, stagedRows: [] }).action).toBe('exists');
  });
});

describe('sendInviteLink', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; vi.unstubAllEnvs(); });
  const mkSupabase = (session = { access_token: 'jwt' }) => ({
    auth: { getSession: vi.fn().mockResolvedValue({ data: { session } }), signInWithOtp: vi.fn().mockResolvedValue({ error: null }) },
  });
  const respond = (status, body = {}) => vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body });

  it('creates the account server-side FIRST, then sends the link with shouldCreateUser:false', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    const sb = mkSupabase(); globalThis.fetch = respond(200, { ok: true, created: true });
    const r = await sendInviteLink(sb, ' New@Example.com ', { redirectTo: 'https://app/', name: 'New P' });
    expect(r.error).toBeNull();
    const [url, init] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('https://x.supabase.co/functions/v1/invite-ensure-user');
    expect(init.headers.Authorization).toBe('Bearer jwt');
    expect(JSON.parse(init.body)).toEqual({ email: 'New@Example.com', name: 'New P' });
    expect(sb.auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(sb.auth.signInWithOtp.mock.calls[0][0]).toEqual({ email: 'New@Example.com', options: { emailRedirectTo: 'https://app/', shouldCreateUser: false } });
  });
  it('a refusal (403 / 409 / 5xx) sends NOTHING and surfaces the reason -- it never falls through to the unguarded path', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    for (const [status, msg] of [[403, 'Forbidden'], [409, 'No staged invite for that email'], [502, 'Could not create the account']]) {
      const sb = mkSupabase(); globalThis.fetch = respond(status, { error: msg });
      const r = await sendInviteLink(sb, 'a@b.co', {});
      expect(r.error.message).toBe(msg);
      expect(sb.auth.signInWithOtp).not.toHaveBeenCalled();
    }
  });
  it('a network failure or a missing session sends nothing', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    const sb = mkSupabase(); globalThis.fetch = vi.fn().mockRejectedValue(new Error('offline'));
    expect((await sendInviteLink(sb, 'a@b.co', {})).error.message).toMatch(/nothing was sent/);
    const sb2 = mkSupabase(null);
    expect((await sendInviteLink(sb2, 'a@b.co', {})).error.message).toBe('Not signed in');
    expect(sb.auth.signInWithOtp).not.toHaveBeenCalled();
    expect(sb2.auth.signInWithOtp).not.toHaveBeenCalled();
  });
  it('function not deployed (404): the previous single call runs, so nothing regresses while sign-up is still open', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    const sb = mkSupabase(); globalThis.fetch = respond(404);
    await sendInviteLink(sb, 'a@b.co', { redirectTo: 'r', name: 'N' });
    expect(sb.auth.signInWithOtp.mock.calls[0][0]).toEqual({ email: 'a@b.co', options: { emailRedirectTo: 'r', data: { name: 'N' } } });
  });
});

describe('every invite call site goes through sendInviteLink', () => {
  const read = (p) => fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');
  // lib/staged-invite-send.js (2026-12-19) is the shared staged-invite sender; Bulk Import calls it instead of
  // sendInviteLink directly, so a call to either counts.
  for (const f of ['views/admin.js', 'views/bulk-import.js', 'views/time-off.js', 'lib/staged-invite-send.js']) {
    it(`${f}: no direct user-creating signInWithOtp call is left`, () => {
      const code = read(f).split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l)).join('\n');
      expect(code).not.toMatch(/auth\.signInWithOtp\(/);
      expect(code).toMatch(/sendInviteLink\(|sendStagedInvites?\(/);
    });
  }
  it('the Edge Function creates the account without sending mail and only after the gate', () => {
    const idx = read('../supabase/functions/invite-ensure-user/index.ts').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');
    expect(idx).toMatch(/planInvite\(/);
    expect(idx).toMatch(/email_confirm:\s*true/);
    expect(idx).not.toMatch(/signInWithOtp|inviteUserByEmail|generateLink/);
  });
});
