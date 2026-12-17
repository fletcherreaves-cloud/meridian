// @ts-nocheck
// scripts/migrate-org-roles-bundles.mjs -- review items A and the Time-Off-only pre-check (2026-12-15).
// The Management API is replaced by an in-memory fake global fetch: NO network, and the script's real code
// (reads, backup, diff, writes, restore) runs end to end against it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ROLES } from '../engine/permissions.js';
import { KILL_SWITCH_IDS } from '../engine/panel-bundles.js';
import { runForTest, upsertSql, timeOffGaps, assertUuid, computeTargets, visibleGains, staleBundleRoles } from '../../scripts/migrate-org-roles-bundles.mjs';

const T1 = '00000000-0000-0000-0000-000000000001';
const T2 = '11111111-1111-1111-1111-111111111111';
const liveRoles = () => DEFAULT_ROLES.filter(r => ['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff'].includes(r.id))
  .map(r => ({ ...r, permissions: { ...r.permissions, ...(r.id === 'om' ? { 'payroll.view': true } : {}) }, disabledPanels: ['x-' + r.id] }));

function fakeDb({ tenants = [T1], pkDef = 'PRIMARY KEY (key, tenant_id)', timeOffRows = [], roles } = {}) {
  const db = { org_config: [], writes: [], queries: [] };
  for (const t of tenants) {
    db.org_config.push({ key: 'org_roles', tenant_id: t, data: roles ? JSON.parse(JSON.stringify(roles)) : liveRoles() });
    db.org_config.push({ key: 'globally_disabled_panels', tenant_id: t, data: ['already-off'] });
  }
  db.fetch = vi.fn(async (url, init) => {
    const q = JSON.parse(init.body).query; db.queries.push(q);
    let out = [];
    if (/pg_get_constraintdef/.test(q)) out = [{ def: pkDef }];
    else if (/from org_config where key in/.test(q)) out = db.org_config.map(r => ({ ...r }));
    else if (/from panel_access_overrides/.test(q)) out = timeOffRows;
    else if (/^with u as \(update org_config/.test(q)) {
      db.writes.push(q);
      // emulate: update where key+tenant, else insert -- and FAIL if someone sends `on conflict (key)` under a composite PK
      const m = q.match(/where key = '([^']+)' and tenant_id = '([^']+)'::uuid/); const v = q.match(/set data = '([\s\S]*?)'::jsonb, updated_at/);
      const row = db.org_config.find(r => r.key === m[1] && r.tenant_id === m[2]);
      const data = JSON.parse(v[1].replace(/''/g, "'"));
      if (row) row.data = data; else db.org_config.push({ key: m[1], tenant_id: m[2], data });
    } else if (/on conflict \(key\)/i.test(q)) return { ok: false, status: 400, text: async () => 'there is no unique or exclusion constraint matching the ON CONFLICT specification' };
    else if (/jsonb_array_length/.test(q)) out = db.org_config.map(r => ({ key: r.key, n: r.data.length }));
    return { ok: true, status: 200, text: async () => JSON.stringify(out) };
  });
  return db;
}

describe('migrate-org-roles-bundles.mjs', () => {
  let dir, logSpy;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
    process.env.MIGRATE_BACKUP_DIR = dir; process.env.SUPABASE_ACCESS_TOKEN = 't'; process.env.SUPABASE_PROJECT_REF = 'r';
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); logSpy.mockRestore(); delete process.env.MIGRATE_BACKUP_DIR; fs.rmSync(dir, { recursive: true, force: true }); });
  const logged = () => logSpy.mock.calls.map(c => c.join(' ')).join('\n');

  it('upsertSql never uses `on conflict (key)` and always carries the explicit tenant', () => {
    const q = upsertSql('org_roles', T1, [{ a: "it's" }]);
    expect(q).not.toMatch(/on conflict/i);
    expect(q).toContain(`tenant_id = '${T1}'::uuid`);
    expect(q).toContain("it''s"); // quote-escaped
  });

  it('dry run: reads, prints the PK + diff, performs NO database write, and writes NO file into the repo backup dir (temp dir only)', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    await runForTest([]);
    expect(db.writes).toEqual([]);
    expect(logged()).toContain('PRIMARY KEY (key, tenant_id)');
    expect(logged()).not.toMatch(/payroll\.view/); // owner decision 2026-12-16: OM keeps it, so the dry run reports no payroll.view change at all
    expect(logged()).toContain('DRY RUN');
    expect(fs.readdirSync(dir)).toEqual([]);                                   // nothing in memory/ (here: the injected backup dir)
    const m = logged().match(/backup written: (\S+)/);
    expect(m[1].startsWith(os.tmpdir())).toBe(true);
    const b = JSON.parse(fs.readFileSync(m[1], 'utf8'));
    expect(b.tenants.org_roles).toBe(T1);
    expect(b.values.org_roles.length).toBe(10);
    fs.rmSync(m[1]);
  });

  it('--apply writes org_roles (14 roles) + the unioned kill list under the composite PK, then --restore puts the originals back', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    const before = JSON.parse(JSON.stringify(db.org_config));
    await runForTest(['--apply']);
    const roles = db.org_config.find(r => r.key === 'org_roles').data;
    expect(roles.length).toBe(14);
    expect(roles.find(r => r.id === 'om').permissions['payroll.view']).toBe(true); // owner decision 2026-12-16: OM keeps the view
    for (const r of roles.filter(x => before.find(b => b.key === 'org_roles').data.some(l => l.id === x.id))) {
      expect(r.permissions, r.id).toEqual(before.find(b => b.key === 'org_roles').data.find(l => l.id === r.id).permissions); // permissions never rewritten
    }
    expect(roles.find(r => r.id === 'gm').disabledPanels).toEqual(['x-gm']); // never deleted
    const g = db.org_config.find(r => r.key === 'globally_disabled_panels').data;
    expect(g).toContain('already-off'); expect(KILL_SWITCH_IDS.every(id => g.includes(id))).toBe(true);
    expect(db.queries.some(q => /on conflict/i.test(q))).toBe(false);
    await runForTest(['--restore', path.join(dir, 'backup-org-roles-before-bundles.json')]);
    expect(db.org_config).toEqual(before);
  });

  it('a second --apply does NOT overwrite the first (clean) backup', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    await runForTest(['--apply']);
    const first = fs.readFileSync(path.join(dir, 'backup-org-roles-before-bundles.json'), 'utf8');
    await runForTest(['--apply']);
    expect(fs.readFileSync(path.join(dir, 'backup-org-roles-before-bundles.json'), 'utf8')).toBe(first);
    const files = fs.readdirSync(dir);
    expect(files.length).toBe(2);
    const second = JSON.parse(fs.readFileSync(path.join(dir, files.find(f => f !== 'backup-org-roles-before-bundles.json')), 'utf8'));
    expect(second.note).toMatch(/NOT a clean pre-migration state/);
  });

  it('two tenants hold the keys: refuses to guess, and --tenant reads/writes only that tenant', async () => {
    const db = fakeDb({ tenants: [T1, T2] }); vi.stubGlobal('fetch', db.fetch);
    await expect(runForTest(['--apply'])).rejects.toThrow(/--tenant/);
    expect(db.writes).toEqual([]);
    await runForTest(['--apply', '--tenant', T2]);
    expect(db.org_config.find(r => r.key === 'org_roles' && r.tenant_id === T2).data.length).toBe(14);
    expect(db.org_config.find(r => r.key === 'org_roles' && r.tenant_id === T1).data.length).toBe(10); // untouched
  });

  it('a Time-Off-only user with no time-off ALLOW row is printed in the dry run and blocks --apply', async () => {
    const rows = [{ scope_id: 'u-ok', denies: 135, has_allow: true }, { scope_id: 'u-gap', denies: 135, has_allow: false }, { scope_id: 'u-one-off', denies: 2, has_allow: false }];
    expect(timeOffGaps(rows)).toEqual(['u-gap']);
    const db = fakeDb({ timeOffRows: rows }); vi.stubGlobal('fetch', db.fetch);
    await runForTest([]);
    expect(logged()).toContain('WITHOUT a time-off ALLOW row: 1 -> u-gap');
    await expect(runForTest(['--apply'])).rejects.toThrow(/no time-off ALLOW row/);
    expect(db.writes).toEqual([]);
    await runForTest(['--apply', '--ignore-timeoff-gaps']);
    expect(db.writes.length).toBe(2);
  });

  it('--only=globals writes only the kill list; --only=roles writes only org_roles', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    await runForTest(['--apply', '--only=globals']);
    expect(db.writes.length).toBe(1); expect(db.writes[0]).toContain("'globally_disabled_panels'");
    await runForTest(['--apply', '--only=roles']);
    expect(db.writes.length).toBe(2); expect(db.writes[1]).toContain("'org_roles'");
  });

  it('a full --apply does NOT reset enabledBundles on roles that already carry them; --force does', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    const roles = db.org_config.find(r => r.key === 'org_roles').data;
    roles.find(r => r.id === 'gm').enabledBundles = ['B16', 'B3'];      // owner-edited / earlier-run value
    await runForTest(['--apply']);
    let after = db.org_config.find(r => r.key === 'org_roles').data;
    expect(after.find(r => r.id === 'gm').enabledBundles).toEqual(['B16', 'B3']);        // untouched
    expect(after.find(r => r.id === 'om').enabledBundles.length).toBeGreaterThan(5);     // the others still migrate
    await runForTest(['--apply', '--force']);
    after = db.org_config.find(r => r.key === 'org_roles').data;
    expect(after.find(r => r.id === 'gm').enabledBundles).toEqual(['B1', 'B2', 'B3', 'B4', 'B5a', 'B6a', 'B8a', 'B10', 'B11a', 'B16', 'B21', 'B22']);
    // the pure function agrees
    expect(computeTargets(roles, [], { force: false }).rolesNext.find(r => r.id === 'gm').enabledBundles).toEqual(['B16', 'B3']);
  });

  it('--tenant is validated as a UUID before it can reach SQL: an injection string is refused and nothing is written', async () => {
    const db = fakeDb({ tenants: [T1, T2] }); vi.stubGlobal('fetch', db.fetch);
    const evil = "x'; drop table org_config; --";
    await expect(runForTest(['--apply', '--tenant', evil])).rejects.toThrow(/must be a UUID/);
    expect(db.writes).toEqual([]);
    expect(db.queries.some(q => q.includes('drop table'))).toBe(false);
    expect(() => upsertSql('org_roles', evil, [])).toThrow(/must be a UUID/);
    expect(() => assertUuid('')).toThrow();
    expect(() => assertUuid(undefined)).toThrow();
    expect(assertUuid(T2.toUpperCase())).toBe(T2);
  });

  it('visibleGains: computed from the FETCHED live list, using each saved role\'s own disabledPanels (bundle mode ignores them)', () => {
    const live = liveRoles().map(r => r.id === 'gm' ? { ...r, disabledPanels: ['monthly-proj', 'yearly-proj'] } : r);   // live GM hides two panels today
    const { rolesNext } = computeTargets(live, []);
    const g = visibleGains(live, rolesNext);
    expect(g.gm).toEqual(expect.arrayContaining(['monthly-proj', 'yearly-proj']));    // B8a would show them: a GAIN
    expect(g.om).toBeUndefined();                                                      // untouched roles gain nothing
    expect(visibleGains(liveRoles(), computeTargets(liveRoles(), []).rolesNext)).toEqual({}); // the default-shaped live list: no gains
  });

  it('--apply REFUSES while any role would gain a panel; --allow-gains applies; the dry run lists the gains', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    db.org_config.find(r => r.key === 'org_roles').data.find(r => r.id === 'gm').disabledPanels = ['monthly-proj'];
    await runForTest([]);
    expect(logged()).toMatch(/PANELS GAINED[\s\S]*gm: monthly-proj/);
    await expect(runForTest(['--apply'])).rejects.toThrow(/would GAIN panels/);
    expect(db.writes).toEqual([]);
    expect(fs.readdirSync(dir).length).toBe(0);   // a refused apply leaves nothing behind, not even a backup file
    await runForTest(['--apply', '--allow-gains']);
    expect(db.writes.length).toBe(2);
    expect(db.org_config.find(r => r.key === 'org_roles').data.find(r => r.id === 'gm').disabledPanels).toEqual(['monthly-proj']);  // still never deleted
  });

  it('a role ALREADY migrated with older/broader bundles is called out loudly and kept unless --force', async () => {
    const db = fakeDb(); vi.stubGlobal('fetch', db.fetch);
    const gm = db.org_config.find(r => r.key === 'org_roles').data.find(r => r.id === 'gm');
    gm.enabledBundles = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B8', 'B16'];       // the first PR's broader GM
    expect(staleBundleRoles([gm])).toEqual([{ id: 'gm', added: ['B5', 'B6', 'B8'], removed: expect.any(Array) }]);
    await runForTest([]);
    expect(logged()).toMatch(/!! role gm ALREADY carries enabledBundles that differ.*KEPT AS IS.*--force/);
    expect(logged()).toMatch(/PANELS GAINED[\s\S]*gm: [^\n]*proj/);              // and the gain check sees what the kept bundles would expose
    logSpy.mockClear();
    await runForTest(['--force']);
    expect(logged()).not.toMatch(/!! role gm ALREADY/);
  });

  it('against the frozen live role shapes: the dry run prints ZERO gains for every role, and --apply is NOT refused (14 roles written)', async () => {
    // The frozen shapes predate the owner's 2026-12-17 SAGE grant; the baseline carries it for the four roles so every OTHER panel stays zero-gain.
    const live = JSON.parse(fs.readFileSync('src/__tests__/fixtures/live-role-shapes-2026-12-15.json', 'utf8'))
      .map(r => ['area_supervisor', 'om', 'do', 'vp'].includes(r.id) ? { ...r, permissions: { ...r.permissions, 'analytics.sageBeta': true } } : r);
    const db = fakeDb({ roles: live }); vi.stubGlobal('fetch', db.fetch);
    await runForTest([]);
    expect(logged()).toContain('No role gains a panel it cannot see today');
    expect(logged()).not.toMatch(/PANELS GAINED/);
    expect(logged()).toMatch(/area_supervisor\s+89 ->\s+47\s+gained: 0/);
    expect(logged()).toMatch(/vp\s+116 ->\s+47\s+gained: 0/);
    await runForTest(['--apply']);                       // no --allow-gains needed
    expect(db.org_config.find(r => r.key === 'org_roles').data.length).toBe(14);
  });
});
