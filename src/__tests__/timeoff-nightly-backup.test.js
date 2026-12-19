// @ts-nocheck
// Time Off nightly backup + restore drill (2026-12-19). The pure rules that keep the backup safe:
// what is exported, that nothing leaves unencrypted, which copies retention deletes, and that the
// restore drill can only write into its own scratch schema. Plan:
// memory/plan-timeoff-nightly-backup-2026-12-19.md. The end-to-end path (export -> encrypt ->
// openssl CLI decrypt -> tar -> restore into a real Postgres -> checksum vs live) was run against
// a throwaway local Postgres when this was written; these tests pin the pieces.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import * as L from '../../scripts/lib/timeoff-backup.mjs';

const PASS = 'correct-horse-battery-staple-42';

describe('what the backup exports', () => {
  it('exports all 17 time_off_* tables measured live, including time_off_identity_links', () => {
    const names = L.TIME_OFF_TABLES.map(t => t.table);
    expect(names).toHaveLength(17);
    expect(new Set(names).size).toBe(17);
    expect(names).toContain('time_off_identity_links');
    expect(names.every(n => n.startsWith('time_off_'))).toBe(true);
  });

  it('adds panel_access_overrides, pending_invites and profiles, and nothing else', () => {
    const names = L.backupTables().map(t => t.table);
    expect(names.filter(n => !n.startsWith('time_off_')).sort()).toEqual(['panel_access_overrides', 'pending_invites', 'profiles']);
  });

  it('every table has an order key, so paging cannot skip or repeat rows', () => {
    for (const t of L.backupTables()) expect(t.order.length).toBeGreaterThan(0);
  });

  it('profiles is restricted to an explicit column list', () => {
    const p = L.backupTables().find(t => t.table === 'profiles');
    expect(p.columns).toEqual(L.PROFILE_COLUMNS);
    expect(L.selectQuery(p)).toBe(`select=${L.PROFILE_COLUMNS.join(',')}&order=id.asc`);
    for (const c of ['id', 'role', 'accessible_locs', 'tenant_id', 'name', 'email', 'is_test', 'hire_date', 'job_title_code', 'job_title_started_at', 'person']) {
      expect(L.PROFILE_COLUMNS).toContain(c);
    }
  });

  it('the profiles allow-list leaves out ssn, the PIN columns and everything Time Off does not need', () => {
    for (const c of ['ssn', 'timeoff_pin_hash', 'timeoff_pin_fail_count', 'timeoff_pin_locked_until',
      'phone', 'phone_source', 'phone_verified_at', 'notification_consent', 'notification_consent_at',
      'force_relogin_at', 'is_developer', 'org']) {
      expect(L.PROFILE_COLUMNS).not.toContain(c);
    }
  });

  it('the forbidden list matches the browser-side PIN column list', async () => {
    const { PROFILE_PIN_COLUMNS } = await import('../lib/profile-columns.js');
    for (const c of PROFILE_PIN_COLUMNS) expect(L.FORBIDDEN_COLUMNS).toContain(c);
    expect(L.FORBIDDEN_COLUMNS).toContain('ssn');
  });

  it('refuses a column list that names a forbidden column', () => {
    expect(() => L.assertColumnsAllowed('profiles', ['id', 'SSN'])).toThrow(/forbidden/);
    expect(() => L.selectQuery({ table: 'profiles', columns: ['id', 'timeoff_pin_hash'], order: ['id'] })).toThrow(/forbidden/);
    expect(() => L.buildBundle([{ table: 'profiles', columns: ['ssn'], rows: 0, json: '[]' }])).toThrow(/forbidden/);
  });

  const defs = names => Object.fromEntries(names.map(n => [n, { properties: { id: { description: 'Note:\nThis is a Primary Key.<pk/>' }, loc: {} } }]));
  const allLive = () => defs(L.backupTables().map(t => t.table));

  it('reports an expected table that is missing live', () => {
    const live = allLive();
    delete live.time_off_identity_links;
    expect(L.mergeDiscoveredTables(live).missing).toEqual(['time_off_identity_links']);
  });

  it('picks up a new time_off_* table, ordered by its primary key, and ignores other new tables', () => {
    const live = { ...allLive(), ...defs(['time_off_new_thing', 'some_other_table']) };
    const r = L.mergeDiscoveredTables(live);
    expect(r.added).toEqual(['time_off_new_thing']);
    expect(r.tables.find(t => t.table === 'time_off_new_thing').order).toEqual(['id']);
    expect(r.tables.some(t => t.table === 'some_other_table')).toBe(false);
  });

  it('a select-all table that grows a forbidden column has that column left out', () => {
    const live = allLive();
    live.time_off_requests = { properties: { id: {}, note: {}, ssn: {} } };
    const t = L.mergeDiscoveredTables(live).tables.find(x => x.table === 'time_off_requests');
    expect(t.columns).toEqual(['id', 'note']);
  });
});

describe('page joining keeps the exact JSON text', () => {
  it('joins pages without re-encoding numbers', () => {
    const j = L.joinJsonArrayPages(['[{"a":1.50}, \n {"a":2}]', '[{"a":10.000}]', '[]']);
    expect(j).toBe('[{"a":1.50}, \n {"a":2},{"a":10.000}]');
    expect(JSON.parse(j)).toHaveLength(3);
    expect(L.joinJsonArrayPages(['[]'])).toBe('[]');
  });
  it('refuses a page that is not an array', () => {
    expect(() => L.joinJsonArrayPages(['{"message":"error"}'])).toThrow();
  });
});

describe('encryption: no passphrase, no backup', () => {
  it('refuses to run without a passphrase', () => {
    expect(() => L.requirePassphrase(undefined)).toThrow(/Refusing/);
    expect(() => L.requirePassphrase('')).toThrow(/Refusing/);
    expect(() => L.encryptBundle(Buffer.from('x'), undefined)).toThrow(/Refusing/);
    expect(() => L.encryptBundle(Buffer.from('x'), '')).toThrow(/Refusing/);
  });
  it('refuses a short passphrase', () => {
    expect(() => L.requirePassphrase('short')).toThrow(/shorter/);
  });
  it('round-trips, and the ciphertext does not contain the plaintext', () => {
    const plain = Buffer.from('{"email":"someone@example.com"}');
    const enc = L.encryptBundle(plain, PASS, { iter: 1000 });
    expect(enc.subarray(0, 8).toString('latin1')).toBe('Salted__');
    expect(enc.includes(Buffer.from('example.com'))).toBe(false);
    expect(L.decryptBundle(enc, PASS, { iter: 1000 }).equals(plain)).toBe(true);
  });
  // A fixed salt keeps this deterministic: AES-CBC (the openssl format) has no integrity check,
  // so for about 1 random salt in 256 a wrong key still yields valid padding and decryptBundle
  // returns garbage instead of throwing. That made this test flake. The next test proves the
  // property that matters: a wrong passphrase never opens as a backup.
  it('a wrong passphrase fails instead of returning garbage', () => {
    const enc = L.encryptBundle(Buffer.from('x'.repeat(100)), PASS, { iter: 1000, salt: Buffer.from('0123456789abcdef', 'hex') });
    expect(() => L.decryptBundle(enc, 'the-wrong-passphrase-123', { iter: 1000 })).toThrow();
  });
  it('a wrong passphrase never opens as a backup, whatever the salt', () => {
    const { tar } = L.buildBundle([{ table: 'time_off_policies', columns: [], rows: 0, json: '[]' }]);
    expect(L.openBundle(L.decryptBundle(L.encryptBundle(tar, PASS, { iter: 1 }), PASS, { iter: 1 })).manifest.tables).toHaveLength(1);
    for (let i = 0; i < 300; i++) {
      const enc = L.encryptBundle(tar, PASS, { iter: 1 });
      expect(() => L.openBundle(L.decryptBundle(enc, 'the-wrong-passphrase-123', { iter: 1 }))).toThrow();
    }
  });
  it('the export script exits before reading anything when the passphrase is missing', () => {
    const src = readFileSync('scripts/timeoff-backup-export.mjs', 'utf8');
    const main = src.slice(src.indexOf('async function main'));
    expect(main.indexOf('requirePassphrase')).toBeGreaterThan(-1);
    expect(main.indexOf('requirePassphrase')).toBeLessThan(main.indexOf('liveDefinitions()'));
  });
});

describe('bundle', () => {
  const exportsFor = () => [
    { table: 'time_off_policies', columns: null, order: ['id'], rows: 1, json: '[{"id":1,"hours_per_day":8.0}]' },
    { table: 'profiles', columns: ['id', 'name'], order: ['id'], rows: 2, json: '[{"id":"a","name":"A"},{"id":"b","name":null}]' },
  ];
  it('packs a manifest and one gzipped JSON per table, and opens with every checksum verified', () => {
    const { tar, manifest } = L.buildBundle(exportsFor(), new Date('2026-12-19T08:41:00Z'));
    expect([...L.tarUnpack(tar).keys()]).toEqual(['manifest.json', 'time_off_policies.json.gz', 'profiles.json.gz']);
    expect(manifest.tables.map(t => t.rows)).toEqual([1, 2]);
    const opened = L.openBundle(tar);
    expect(opened.tables.get('time_off_policies').json).toBe('[{"id":1,"hours_per_day":8.0}]');
  });
  it('detects a table file that does not match its manifest', () => {
    const { tar } = L.buildBundle(exportsFor());
    const files = L.tarUnpack(tar);
    const m = JSON.parse(files.get('manifest.json').toString());
    m.tables[0].sha256 = '0'.repeat(64);
    const bad = L.tarPack([...files].map(([name, data]) => ({ name, data: name === 'manifest.json' ? Buffer.from(JSON.stringify(m)) : data })));
    expect(() => L.openBundle(bad)).toThrow(/checksum/);
  });
});

describe('retention keeps the newest 30 of our own copies', () => {
  const day = d => L.backupObjectName(new Date(Date.UTC(2026, 11, 1) + d * 86400000));
  it('names sort by time', () => {
    expect(L.backupObjectName(new Date('2026-12-19T08:41:05.123Z'))).toBe('timeoff-backup-20261219T084105Z.tar.enc');
    expect(L.isBackupObjectName('timeoff-backup-20261219T084105Z.tar.enc')).toBe(true);
  });
  it('deletes only what is past the newest 30', () => {
    const names = Array.from({ length: 33 }, (_, i) => day(i));
    const expired = L.selectExpiredBackups(names, 30, day(32));
    expect(expired.sort()).toEqual([day(0), day(1), day(2)]);
  });
  it('deletes nothing when there are 30 or fewer', () => {
    const names = Array.from({ length: 30 }, (_, i) => day(i));
    expect(L.selectExpiredBackups(names, 30, day(29))).toEqual([]);
  });
  it('never touches a file that is not one of ours', () => {
    const names = [...Array.from({ length: 31 }, (_, i) => day(i)), 'README.txt', 'timeoff-backup-latest.tar.enc', 'other/timeoff-backup-20200101T000000Z.tar.enc'];
    const expired = L.selectExpiredBackups(names, 30, day(30));
    expect(expired).toEqual([day(0)]);
  });
  it('deletes nothing if the copy just uploaded is not in the listing', () => {
    const names = Array.from({ length: 40 }, (_, i) => day(i));
    expect(L.selectExpiredBackups(names, 30, 'timeoff-backup-20991231T000000Z.tar.enc')).toEqual([]);
  });
  it('rejects a nonsense keep count', () => {
    expect(() => L.selectExpiredBackups([], 0)).toThrow();
  });
});

describe('the restore drill never writes to public', () => {
  it('only the drill schema is accepted', () => {
    expect(L.assertScratchSchema(L.DRILL_SCHEMA)).toBe('timeoff_restore_drill');
    for (const s of ['public', 'PUBLIC', 'auth', 'storage', 'pg_catalog', 'pg_temp', '', 'timeoff', 'restore_drill', 'timeoff_restore_drill;drop', 'timeoff_restore_drill"."x']) {
      expect(() => L.assertScratchSchema(s)).toThrow();
    }
  });
  it('every SQL builder that writes refuses public', () => {
    expect(() => L.sqlCreateScratchSchema('public')).toThrow();
    expect(() => L.sqlDropScratchSchema('public')).toThrow();
    expect(() => L.sqlCreateScratchTable('public', 'profiles', ['id'])).toThrow();
    expect(() => L.sqlStagePart('public', 0, '[]')).toThrow();
    expect(() => L.sqlLoadFromStage('public', 'profiles')).toThrow();
  });
  it('writes land in the drill schema; public appears only as a read source', () => {
    const s = L.DRILL_SCHEMA;
    const writes = [
      L.sqlCreateScratchSchema(s), L.sqlDropScratchSchema(s), L.sqlStagePart(s, 0, '[]'), L.sqlLoadFromStage(s, 'profiles'),
    ].join('\n');
    expect(writes).not.toMatch(/public/i);
    const create = L.sqlCreateScratchTable(s, 'profiles', ['id', 'name']);
    expect(create).toBe('create table "timeoff_restore_drill"."profiles" as select "id", "name" from public."profiles" with no data;');
    expect(L.sqlChecksum('public', 'profiles', ['id'])).toMatch(/^select /);
  });
  it('the drill script passes its schema through the guard and only the checksum reads public', () => {
    const src = readFileSync('scripts/timeoff-backup-restore-drill.mjs', 'utf8');
    expect(src).toMatch(/assertScratchSchema\(DRILL_SCHEMA\)/);
    expect(src.match(/'public'/g)).toHaveLength(1);
    expect(src).toMatch(/sqlChecksum\('public'/);
  });
  it('rejects unsafe identifiers and picks a dollar-quote tag absent from the data', () => {
    expect(() => L.ident('profiles"; drop table x; --')).toThrow();
    let n = 0;
    const q = L.dollarQuote('a $todaaaa$ b', () => (n++ === 0 ? 'aaaa' : 'bbbb'));
    expect(q).toBe('$todbbbb$a $todaaaa$ b$todbbbb$');
  });
  it('chunks re-join to the exact text', () => {
    const text = 'x'.repeat(450001) + '✓';
    expect(L.chunkText(text, 200000).join('')).toBe(text);
    expect(L.chunkText('')).toEqual(['']);
  });
  it('verdict passes only when restored = backup = live and checksums match', () => {
    const base = { table: 't', backupRows: 3, restoredRows: 3, liveRows: 3, restoredSum: 'a', liveSum: 'a' };
    expect(L.drillVerdict(base).pass).toBe(true);
    expect(L.drillVerdict({ ...base, restoredRows: 2 }).pass).toBe(false);
    expect(L.drillVerdict({ ...base, liveRows: 4 }).pass).toBe(false);
    expect(L.drillVerdict({ ...base, liveSum: 'b' })).toMatchObject({ pass: false, checksum: 'differs' });
  });
});

describe('workflows (public repo)', () => {
  const nightly = readFileSync('.github/workflows/timeoff-nightly-backup.yml', 'utf8');
  const drill = readFileSync('.github/workflows/timeoff-backup-restore-drill.yml', 'utf8');
  it('never uploads an Actions artifact', () => {
    expect(nightly).not.toMatch(/upload-artifact/);
    expect(drill).not.toMatch(/upload-artifact/);
  });
  it('the nightly run is scheduled outside 6-9 AM Pacific (14:00-17:00 UTC) on a jittered minute', () => {
    const [min, hour] = nightly.match(/cron:\s*'([^']+)'/)[1].split(/\s+/).map(Number);
    expect(min).not.toBe(0);
    expect(hour < 13 || hour >= 17).toBe(true);
  });
  it('the passphrase comes from the TIMEOFF_BACKUP_PASSPHRASE secret', () => {
    expect(nightly).toMatch(/TIMEOFF_BACKUP_PASSPHRASE:\s*\$\{\{ secrets\.TIMEOFF_BACKUP_PASSPHRASE \}\}/);
  });
  it('the restore drill is manual-only', () => {
    expect(drill).toMatch(/workflow_dispatch/);
    expect(drill).not.toMatch(/cron:/);
  });
});
