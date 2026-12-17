// @ts-nocheck
// Scheduled report email (card req-1797366000009): the SENDER. Owner: "build it, but don't send any emails
// yet". Every case here runs the real runReportEmailSchedule against an in-memory Supabase fake and a
// SPY mailer; the first group also routes the real postResend with a global fetch spy, so "zero mail
// calls" is proven at the network edge, not just at an injected function.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runReportEmailSchedule, buildAttachment } from '../../scripts/lib/report-email.mjs';
import { postResend } from '../../scripts/lib/resend-notify.mjs';
import { DEFAULT_ROLES, buildBundleMigration } from '../engine/permissions.js';
import { isDueNow, ctParts, normalizeEmailSetting, clampToAccessible, scopeToLocs, recipientMayHaveReport } from '../engine/report-email.js';
import { PANEL_BY_ID } from '../app/panel-registry.js';

// 2026-12-21 is a Monday; 13:30Z is 07:30 in Central (CST), i.e. Monday hour 7.
const MON_7AM_CT = new Date('2026-12-21T13:30:00Z');
const ROLES = buildBundleMigration(DEFAULT_ROLES);
const loadAccess = async () => ({ roles: ROLES, globalList: [] });

// Minimal chainable PostgREST fake: select/eq/in/or/order/limit/maybeSingle/upsert, awaitable.
function fakeDb(tables, { failTables = [] } = {}) {
  const writes = [];
  const from = (name) => {
    let rows = tables[name] || [];
    const q = {
      select: () => q, order: () => q, limit: () => q, or: () => q,
      eq: (c, v) => { rows = rows.filter(r => r[c] === v); return q; },
      in: (c, vs) => { rows = rows.filter(r => vs.includes(r[c])); return q; },
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      upsert: (recs) => { writes.push({ table: name, recs }); return Promise.resolve({ error: null }); },
      then: (res, rej) => Promise.resolve(failTables.includes(name) ? { data: null, error: { message: 'boom' } } : { data: rows, error: null }).then(res, rej),
    };
    return q;
  };
  return { from, writes };
}

const U_ADMIN = 'u-admin', U_GM = 'u-gm', U_OM = 'u-om';
const baseTables = (over = {}) => ({
  report_email_settings: [],
  report_subscriptions: [
    { user_id: U_ADMIN, subs: [{ id: 'sub1', report: 'weekly-count-status', scope: 'all', label: 'Weekly Count Status', email: { enabled: true, dow: 1, hourCt: 7, format: 'csv' } }] },
    // an OM may open the Above-Store One-Pager (bundle model), scoped to their own store
    { user_id: U_OM, subs: [{ id: 'sub2', report: 'above-store', scope: 'all', label: 'Above-Store One-Pager', email: { enabled: true, dow: 1, hourCt: 7, format: 'csv' } }] },
  ],
  profiles: [
    { id: U_ADMIN, email: 'admin@example.test', role: 'admin', accessible_locs: null, tenant_id: 't1' },
    { id: U_OM, email: 'om@example.test', role: 'om', accessible_locs: ['0003708'], tenant_id: 't1' },
    { id: U_GM, email: 'gm@example.test', role: 'gm', accessible_locs: ['0003708'], tenant_id: 't1' },
  ],
  panel_access_overrides: [],
  report_email_runs: [],
  ...over,
});
const ACTIVE = ['3708', '5183', '5985'];
const table = (spy) => async (a) => { spy(a.locs); return { title: 'T', headers: ['Store', 'Status'], rows: a.locs.map(l => [l, 'ok']) }; };
const renderers = (spy = vi.fn()) => ({ 'weekly-count-status': table(spy), 'above-store': table(spy) });
const run = (db, extra = {}) => runReportEmailSchedule({
  supabase: db, now: MON_7AM_CT, renderers: renderers(), mailer: vi.fn(), activeLocs: ACTIVE, loadAccess, ...extra,
});

describe('switch OFF (the shipped default): dry run only, zero mail calls', () => {
  let fetchSpy;
  beforeEach(() => { fetchSpy = vi.fn(async () => ({ ok: true })); vi.stubGlobal('fetch', fetchSpy); process.env.RESEND_API_KEY = 'test-key-not-real'; });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.RESEND_API_KEY; });

  for (const [label, tables, opts] of [
    ['no settings row', baseTables(), {}],
    ['row says false', baseTables({ report_email_settings: [{ tenant_id: 't1', sending_enabled: false }] }), {}],
    ['settings unreadable', baseTables({ report_email_settings: [{ tenant_id: 't1', sending_enabled: true }] }), { failTables: ['report_email_settings'] }],
  ]) {
    it(`${label}: records what WOULD be sent and never calls the mailer or the network`, async () => {
      const db = fakeDb(tables, opts);
      const mailer = vi.fn(postResend); // the REAL sender, wrapped in a spy: even it must not be reached
      const out = await run(db, { mailer });
      expect(mailer).toHaveBeenCalledTimes(0);
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      const admin = out.records.find(r => r.user_id === U_ADMIN);
      expect(admin).toMatchObject({ mode: 'dry_run', status: 'would_send', report_key: 'weekly-count-status', period: '2026-12-21', format: 'csv' });
      expect(admin.attachment_name).toBe('weekly-count-status-2026-12-21.csv');
      expect(admin.attachment_bytes).toBeGreaterThan(0);
      // what is persisted: ids and sizes only, no address, no name
      const written = db.writes.find(w => w.table === 'report_email_runs').recs;
      expect(JSON.stringify(written)).not.toMatch(/example\.test|@/);
      expect(written.every(r => r.mode === 'dry_run')).toBe(true);
    });
  }

  it('even with the switch ON, REPORT_EMAIL_DRY_RUN_ONLY (forceDryRun) keeps it a dry run', async () => {
    const db = fakeDb(baseTables({ report_email_settings: [{ tenant_id: 't1', sending_enabled: true }] }));
    const mailer = vi.fn();
    const out = await run(db, { mailer, forceDryRun: true });
    expect(mailer).toHaveBeenCalledTimes(0);
    expect(out.records.every(r => r.mode === 'dry_run')).toBe(true);
  });
});

describe('send-time RBAC and scope', () => {
  it('a recipient whose role cannot open the report gets nothing, even with the switch ON', async () => {
    const tables = baseTables({
      report_email_settings: [{ tenant_id: 't1', sending_enabled: true }],
      panel_access_overrides: [{ scope_type: 'user', scope_id: U_OM, panel_id: 'above-store', mode: 'deny' }],
    });
    const db = fakeDb(tables);
    const mailer = vi.fn(async () => true);
    const out = await run(db, { mailer });
    const om = out.records.find(r => r.user_id === U_OM);
    expect(om).toMatchObject({ status: 'blocked_role', attachment_name: null, attachment_bytes: null });
    expect(mailer).toHaveBeenCalledTimes(1);              // only the admin, who may open theirs
    expect(mailer.mock.calls[0][0].to).toBe('admin@example.test');
    expect(mailer.mock.calls[0][0].attachments[0].filename).toBe('weekly-count-status-2026-12-21.csv');
  });
  it('a role that lacks the report outright (GM, Above-Store One-Pager) is blocked and nothing is rendered', async () => {
    const t = baseTables();
    t.report_subscriptions = [{ user_id: U_GM, subs: [{ id: 's9', report: 'above-store', scope: 'all', email: { enabled: true, dow: 1, hourCt: 7, format: 'pdf' } }] }];
    const spy = vi.fn(); const mailer = vi.fn();
    const out = await run(fakeDb(t), { mailer, renderers: { 'above-store': async () => { spy(); return { headers: ['a'], rows: [] }; } } });
    expect(out.records[0].status).toBe('blocked_role');
    expect(spy).not.toHaveBeenCalled(); expect(mailer).not.toHaveBeenCalled();
  });
  it('fails closed when the access rules cannot be loaded', async () => {
    const mailer = vi.fn();
    const out = await run(fakeDb(baseTables({ report_email_settings: [{ tenant_id: 't1', sending_enabled: true }] })), { mailer, loadAccess: async () => null });
    expect(out.records.every(r => r.status === 'blocked_role')).toBe(true);
    expect(mailer).not.toHaveBeenCalled();
  });
  it('renders only the recipient\'s own stores, whatever scope the entry says', async () => {
    const spy = vi.fn();
    await run(fakeDb(baseTables()), { renderers: renderers(spy) });
    const byCall = spy.mock.calls.map(c => c[0]);
    expect(byCall).toContainEqual(['3708']);                 // OM: own store only
    expect(byCall).toContainEqual(['3708', '5183', '5985']);  // admin: every store
  });
  it('a non-admin with no accessible stores is sent nothing', async () => {
    const t = baseTables(); t.profiles.find(p => p.id === U_OM).accessible_locs = null;
    const out = await run(fakeDb(t));
    expect(out.records.find(r => r.user_id === U_OM).status).toBe('no_scope');
  });
});

describe('due check, fire-once, honest gaps', () => {
  it('only acts in the chosen weekday and hour (Central)', async () => {
    const mailer = vi.fn();
    const out = await runReportEmailSchedule({ supabase: fakeDb(baseTables()), now: new Date('2026-12-21T14:30:00Z'), renderers: renderers(), mailer, activeLocs: ACTIVE, loadAccess });
    expect(out).toMatchObject({ considered: 0, records: [] });
    expect(isDueNow({ enabled: true, dow: 1, hourCt: 7 }, MON_7AM_CT)).toBe(true);
    expect(isDueNow({ enabled: false, dow: 1, hourCt: 7 }, MON_7AM_CT)).toBe(false);
    // DST: 12:30Z in July is 07:30 CDT
    expect(ctParts(new Date('2026-07-06T12:30:00Z'))).toMatchObject({ dow: 1, hour: 7 });
  });
  it('does not record the same subscription twice on the same CT day', async () => {
    const t = baseTables({ report_email_runs: [{ user_id: U_ADMIN, run_key: 'sub1:2026-12-21' }, { user_id: U_OM, run_key: 'sub2:2026-12-21' }] });
    const out = await run(fakeDb(t));
    expect(out.records).toEqual([]);
  });
  it('a report with no server-side renderer is recorded as such, not faked', async () => {
    const t = baseTables(); t.report_subscriptions = [{ user_id: U_ADMIN, subs: [{ id: 's3', report: 'forecast-accuracy', scope: 'all', email: { enabled: true, dow: 1, hourCt: 7, format: 'pdf' } }] }];
    const out = await run(fakeDb(t));
    expect(out.records[0]).toMatchObject({ status: 'no_renderer', attachment_name: null });
  });
});

describe('pure rules', () => {
  it('normalizes junk to a disabled default', () => {
    expect(normalizeEmailSetting(null)).toEqual({ enabled: false, dow: 1, hourCt: 7, format: 'pdf' });
    expect(normalizeEmailSetting({ enabled: true, dow: 9, hourCt: -1, format: 'docx' })).toEqual({ enabled: true, dow: 1, hourCt: 7, format: 'pdf' });
  });
  it('clamps stores like my_locs(): null/empty means everything for admin/owner only', () => {
    expect(clampToAccessible(['1', '2'], { role: 'owner', accessibleLocs: null })).toEqual(['1', '2']);
    expect(clampToAccessible(['1', '2'], { role: 'gm', accessibleLocs: null })).toEqual([]);
    expect(clampToAccessible(['1', '2'], { role: 'gm', accessibleLocs: ['0000002'] })).toEqual(['2']);
    expect(scopeToLocs('ok', { activeLocs: ['1', '2'], stateOf: l => (l === '1' ? 'OK' : 'FL') })).toEqual(['1']);
  });
  it('an unknown report is never allowed', () => {
    expect(recipientMayHaveReport('not-a-report', () => true)).toBe(false);
    expect(recipientMayHaveReport('forecast-accuracy', (p) => p.id === 'forecast-reports')).toBe(true);
    expect(PANEL_BY_ID['forecast-reports']).toBeTruthy();
  });
});

describe('attachments are real files in every format', () => {
  const data = { title: 'T', subtitle: 'S', headers: ['A', 'B'], rows: [['x', 1], ['y', 2]] };
  for (const f of ['csv', 'xlsx', 'pdf']) {
    it(f, async () => {
      const a = await buildAttachment(f, data, 'r.' + f);
      expect(a.bytes).toBeGreaterThan(100 - (f === 'csv' ? 90 : 0));
      expect(a.content.length).toBe(a.bytes);
    });
  }
});
