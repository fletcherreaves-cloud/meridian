// @ts-nocheck
// 2026-12-15 — the EOM digest scripts' behavior when the admin-only org_contact_directory table is
// EMPTY / UNREACHABLE vs POPULATED. Pins: (a) with the owner-only gate ON, the owner's copy still
// sends but carries a red "Recipient directory problem" block and the run reports ::error:: and goes
// red; (b) with the gate LIFTED and nobody resolved, sendDigestEmail returns FALSE (the old
// `[].every(Boolean)` would have reported success having sent nothing); (c) with a populated fake
// directory the same recipients are produced and one email goes to each; (d) recipientsFor() itself
// loads the table through the module's service-role client. Mocked fetch + mocked supabase client:
// zero network. All addresses are reserved-.test fakes.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildFakeDirectoryRows } from './fixtures/fake-contact-directory.js';

let GATE_ON = true;
let TABLE = { data: [], error: null };
const tableSelect = vi.fn(async () => TABLE);
const fakeSupabase = {
  from: vi.fn((t) => t === 'org_contact_directory'
    ? { select: tableSelect }
    : { select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
};
vi.mock('../../scripts/lib/safe-supabase-client.mjs', () => ({ safeCreateClient: () => fakeSupabase }));
vi.mock('../../scripts/lib/resend-notify.mjs', async (orig) => {
  const m = await orig();
  return { ...m, gateRecipients: (r) => (GATE_ON ? m.gateRecipients(r) : r) };
});
vi.stubEnv('VITE_SUPABASE_URL', 'http://stub.invalid');
vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'stub');

const GROUP = {
  key: 'Brad Denley', label: 'Brad Denley', storeCount: 1,
  completion: { food: { complete: 1, inProgress: 0, notStarted: 0, na: 0, total: 1 }, condiment: { complete: 1, inProgress: 0, notStarted: 0, na: 0, total: 1 }, paper: { complete: 1, inProgress: 0, notStarted: 0, na: 0, total: 1 }, nonproduct: { complete: 0, inProgress: 0, notStarted: 0, na: 1, total: 1 } },
  uncountedValue: 0, fob: { avgGapPP: null, overTargetCount: 0, underTargetCount: 0, nWithFobData: 0, worstStores: [] },
  openFoodCond: [], daysLeft: 2, headline: 'All good.',
  stores: [{ loc: '0006178', patch: 'Brad Denley', operator: 'Jacob Thorley', name: 'Chipley', fob: null, fobTarget: null, countComplete: true, recountItems: [] }],
};

async function fresh() {
  vi.resetModules();
  const notify = await import('../../scripts/lib/eom-digest-notify.mjs');
  const dir = await import('../engine/contact-directory.js');
  const resend = await import('../../scripts/lib/resend-notify.mjs');
  const send = await import('../../scripts/eom-digest-send.mjs');
  return { notify, dir, resend, send };
}

describe('EOM digest vs the contact directory', () => {
  let originalFetch, errSpy, warnSpy, logSpy;
  beforeEach(() => {
    originalFetch = global.fetch; process.env.RESEND_API_KEY = 'test-key';
    GATE_ON = true; TABLE = { data: [], error: null }; tableSelect.mockClear(); fakeSupabase.from.mockClear();
    errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => { global.fetch = originalFetch; delete process.env.RESEND_API_KEY; vi.restoreAllMocks(); });

  it('recipientsFor() loads org_contact_directory itself (service-role client) and resolves from it', async () => {
    TABLE = { data: buildFakeDirectoryRows(), error: null };
    const { notify } = await fresh();
    const got = await notify.recipientsFor('store', '0006178', GROUP.stores);
    expect(fakeSupabase.from).toHaveBeenCalledWith('org_contact_directory');
    expect(tableSelect).toHaveBeenCalledTimes(1);
    expect(got).toEqual(expect.arrayContaining(['gm6178@meridian.test', 'sup6@meridian.test', 'owner@meridian.test']));
    await notify.recipientsFor('store', '0006178', GROUP.stores); // second call: already in memory
    expect(tableSelect).toHaveBeenCalledTimes(1);
  });

  it('EMPTY table + owner-only gate ON: owner copy still sends, carries the red warning, run reports ::error:: and exits non-zero', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock;
    const { notify, resend, send } = await fresh();
    const ok = await notify.sendDigestEmail(GROUP, 'patch');
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.to).toEqual([resend.EMAIL_TO]);
    expect(body.html).toContain('Recipient directory problem');
    expect(body.html).toContain('could not be built');
    const health = notify.reportContactDirectoryHealth('test');
    expect(health.ok).toBe(false);
    expect(errSpy.mock.calls.flat().join('\n')).toMatch(/::error title=Contact directory unavailable::/);
    expect(send.digestExitCode({ sent: 1, failed: 0, dirHealth: health })).toBe(1);
  });

  it('UNREACHABLE table (DB down) is reported with the reason, same red outcome', async () => {
    TABLE = { data: null, error: { message: 'connection refused' } };
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const { notify } = await fresh();
    await notify.recipientsFor('district', 'ALL', []);
    const h = notify.reportContactDirectoryHealth('test');
    expect(h.state).toBe('error');
    expect(errSpy.mock.calls.flat().join('\n')).toMatch(/connection refused/);
  });

  it('gate LIFTED + nobody resolved: sendDigestEmail returns FALSE and sends nothing (never a silent "success")', async () => {
    GATE_ON = false;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock;
    const { notify } = await fresh();
    const ok = await notify.sendDigestEmail(GROUP, 'patch');
    expect(ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(errSpy.mock.calls.flat().join('\n')).toMatch(/::error title=EOM digest has no recipients::/);
  });

  it('POPULATED fake directory + gate lifted: one email per resolved recipient, no warning block', async () => {
    GATE_ON = false;
    TABLE = { data: buildFakeDirectoryRows(), error: null };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    global.fetch = fetchMock;
    const { notify, send } = await fresh();
    const ok = await notify.sendDigestEmail(GROUP, 'patch');
    expect(ok).toBe(true);
    const tos = fetchMock.mock.calls.map(c => JSON.parse(c[1].body).to).flat().sort();
    expect(tos).toEqual(['gm6178@meridian.test', 'lead1@meridian.test', 'lead2@meridian.test', 'op4@ea.meridian.test', 'owner@meridian.test', 'sup6@meridian.test']);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).html).not.toContain('Recipient directory problem');
    expect(send.digestExitCode({ sent: 1, failed: 0, dirHealth: notify.reportContactDirectoryHealth('t') })).toBe(0);
  });

  it('digestExitCode: nothing sent -> 1 (as before); dead directory -> 1; healthy -> 0; no directory check attempted -> as before', async () => {
    const { send } = await fresh();
    expect(send.digestExitCode({ sent: 0, failed: 2, dirHealth: { ok: true } })).toBe(1);
    expect(send.digestExitCode({ sent: 2, failed: 1, dirHealth: { ok: true } })).toBe(0);
    expect(send.digestExitCode({ sent: 2, failed: 0, dirHealth: { ok: false } })).toBe(1);
    expect(send.digestExitCode({ sent: 0, failed: 0, dirHealth: null })).toBe(0);
  });

  it('buildDigestEmailContent: a partial directory warns that the intended-recipients list is INCOMPLETE', async () => {
    const { notify } = await fresh();
    const { html } = notify.buildDigestEmailContent(GROUP, 'patch', ['a@meridian.test'], 'Contact directory INCOMPLETE: 3/41 ...');
    expect(html).toContain('Recipient directory problem');
    expect(html).toContain('is INCOMPLETE');
    expect(html).toContain('Intended recipients (1)');
    expect(notify.buildDigestEmailContent(GROUP, 'patch', ['a@meridian.test']).html).not.toContain('Recipient directory problem');
  });
});
