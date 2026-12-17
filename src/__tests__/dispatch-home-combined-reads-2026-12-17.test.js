// @ts-nocheck
// Card req-1797517740001 follow-up: combined startup reads.  (1) AuthGate's profile + panel_access_overrides are handed to
// App once instead of being read twice.  (2) org_config readers that ask in the same moment share one `.in('key', ...)` select.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { orgConfigRead, ORG_CONFIG_BATCH_WINDOW_MS } from '../lib/org-config-batch.js';
import { parkGateHandoff, takeGateHandoff, GATE_HANDOFF_MAX_AGE_MS } from '../lib/gate-handoff.js';

const SRC = f => readFileSync(join(process.cwd(), 'src', f), 'utf8');

function fakeSb(rows, { error = null } = {}) {
  const calls = [];
  return { calls, from(t) {
    const q = { t, mode: null, keys: null };
    const b = { select() { return b; }, eq(_c, v) { q.mode = 'eq'; q.keys = [v]; return b; }, in(_c, v) { q.mode = 'in'; q.keys = v; return b; },
      then(res, rej) { calls.push({ ...q }); return Promise.resolve({ data: error ? null : rows.filter(r => q.keys.includes(r.key)), error }).then(res, rej); } };
    return b; } };
}
const wait = () => new Promise(r => setTimeout(r, ORG_CONFIG_BATCH_WINDOW_MS + 30));

describe('org_config coalescer', () => {
  it('five startup readers in one moment -> ONE request, each gets its own maybeSingle-shaped result', async () => {
    const sb = fakeSb([{ key: 'org_roles', data: [1] }, { key: 'globally_disabled_panels', data: ['x'] }, { key: 'review_config', data: { a: 1 } }]);
    const keys = ['org_roles', 'globally_disabled_panels', 'review_templates', 'review_config', 'locked_projections'];
    const out = await Promise.all(keys.map(k => orgConfigRead(sb, k)));
    expect(sb.calls.length).toBe(1);
    expect(sb.calls[0].mode).toBe('in');
    expect(sb.calls[0].keys.sort()).toEqual([...keys].sort());
    expect(out[0]).toEqual({ data: { data: [1] }, error: null });
    expect(out[1].data.data).toEqual(['x']);
    expect(out[2]).toEqual({ data: null, error: null });  // no saved row -> null, like maybeSingle
    expect(out[3].data.data).toEqual({ a: 1 });
  });
  it('the same key asked twice shares a slot; a single key stays a plain eq read', async () => {
    const sb = fakeSb([{ key: 'k', data: 5 }]);
    const [a, b] = await Promise.all([orgConfigRead(sb, 'k'), orgConfigRead(sb, 'k')]);
    expect(sb.calls.length).toBe(1); expect(sb.calls[0].mode).toBe('eq');
    expect(a.data.data).toBe(5); expect(b.data.data).toBe(5);
  });
  it('a later read (after the window) is a separate request; an error reaches every waiter', async () => {
    const sb = fakeSb([], { error: { message: 'boom' } });
    const r = await Promise.all([orgConfigRead(sb, 'a'), orgConfigRead(sb, 'b')]);
    expect(r.every(x => x.error && x.error.message === 'boom' && x.data === null)).toBe(true);
    await wait(); await orgConfigRead(sb, 'c');
    expect(sb.calls.length).toBe(2);
  });
  it('the real call sites go through it (a revert would put the per-key reads back)', () => {
    expect(SRC('engine/permissions.js')).toMatch(/orgConfigRead\(sb, 'org_roles'\)/);
    expect(SRC('engine/permissions.js')).toMatch(/orgConfigRead\(sb, 'globally_disabled_panels'\)/);
    expect((SRC('engine/review-engine.js').match(/orgConfigRead\(sb, key\)/g) || []).length).toBe(2);
    expect(SRC('lib/supabase.js')).toMatch(/orgConfigRead\(supabase, key\)/);
  });
});

describe('AuthGate -> App handoff', () => {
  const t = 1_000_000;
  it('hands the profile and overrides to the same user once, for the same role-id set', () => {
    parkGateHandoff({ userId: 'u1', profile: { role: 'gm' }, overrides: { o: 1 }, roleIds: ['b', 'a'], now: t });
    const h = takeGateHandoff('u1', ['a', 'b'], t + 1000);
    expect(h.profile.role).toBe('gm'); expect(h.overrides).toEqual({ o: 1 });
    expect(takeGateHandoff('u1', ['a', 'b'], t + 1000)).toBeNull(); // one-shot
  });
  it('never to another user, never when stale, overrides withheld when the role list changed', () => {
    parkGateHandoff({ userId: 'u1', profile: { role: 'gm' }, overrides: { o: 1 }, roleIds: ['a'], now: t });
    expect(takeGateHandoff('u2', ['a'], t)).toBeNull();
    parkGateHandoff({ userId: 'u1', profile: { role: 'gm' }, overrides: { o: 1 }, roleIds: ['a'], now: t });
    expect(takeGateHandoff('u1', ['a'], t + GATE_HANDOFF_MAX_AGE_MS + 1)).toBeNull();
    parkGateHandoff({ userId: 'u1', profile: { role: 'gm' }, overrides: { o: 1 }, roleIds: ['a'], now: t });
    const h = takeGateHandoff('u1', ['a', 'custom'], t);
    expect(h.profile.role).toBe('gm'); expect(h.overrides).toBeUndefined();
  });
  it('wiring: the gate parks after its own two reads, App takes it and only falls back to its own reads without one', () => {
    const gate = SRC('components/AuthGate.js'), app = SRC('app/App.js');
    expect(gate).toMatch(/loadPanelAccessOverrides\(supabase, \{ userId, roleIds \}\);\s*\n\s*parkGateHandoff\(/);
    expect(gate).toMatch(/select\('role, force_relogin_at, merged_into, disabled_at, name, email, accessible_locs, is_developer'\)/);
    expect(app).toMatch(/takeGateHandoff\(user\.id, getOrgRoles\(\)\.map\(r => r\.id\)\)/);
    expect(app).toMatch(/_gateH\?\.profile \? Promise\.resolve\(\{ data: _gateH\.profile, error: null \}\) : supabase\.from\('profiles'\)/);
    expect(app).toMatch(/_gateH && _gateH\.overrides !== undefined \? Promise\.resolve\(_gateH\.overrides\) : loadPanelAccessOverrides/);
  });
});
