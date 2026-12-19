// @ts-nocheck
// Time Off data safety guards (owner, 2026-12-19, before go-live: "Need to do any tests needed to
// make sure as we update in the future it does not affect data in time off").
//
// Three layers, each one a failure mode that has either happened or would be costly:
//   1. Migrations: no forward SQL file may drop, truncate or blanket-delete Time Off data. A new
//      exception has to be listed in DESTRUCTIVE_SQL_ALLOWED with the reason, so it is a decision,
//      not an accident.
//   2. App code: the app never deletes the record-of-truth tables (balances, requests, the audit
//      log, account status, balance-change requests, profiles) and never writes used_days, which
//      only the database maintains from approved requests.
//   3. Real save/load round trips through src/lib/supabase.js against the in-memory backend
//      (fake-time-off-supabase.js), pinning today's fixes: an Adjust save keeps the office store,
//      never touches used_days, comes back on the next load for the year it was saved to, and an
//      auto grant never overwrites a person's manual numbers.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { createFakeTimeOffBackend } from '../test-utils/fake-time-off-supabase.js';
import { timeOffCurrentYear, TIME_OFF_FIRST_YEAR } from '../engine/time-off.js';

const ROOT = process.cwd();

// ── 1. Migrations ─────────────────────────────────────────────────────────────────────────────
const PROTECTED_TABLE = /(time_off_[a-z_]+|pending_invites|profiles)/;
const DESTRUCTIVE = [
  { what: 'DROP TABLE', re: /drop\s+table\s+(if\s+exists\s+)?(public\.)?(time_off_[a-z_]+|pending_invites|profiles)\b/gi },
  { what: 'TRUNCATE', re: /truncate\s+(table\s+)?(public\.)?(time_off_[a-z_]+|pending_invites|profiles)\b/gi },
  { what: 'DROP COLUMN', re: /alter\s+table\s+(if\s+exists\s+)?(public\.)?(time_off_[a-z_]+|pending_invites|profiles)\s+drop\s+column/gi },
  { what: 'DELETE FROM', re: /delete\s+from\s+(public\.)?(time_off_[a-z_]+|pending_invites|profiles)\b/gi },
];
// file -> why its destructive statement is safe. Rollback files are excluded on purpose: they are
// run by hand, only to undo the matching forward migration.
const DESTRUCTIVE_SQL_ALLOWED = {
  'schema-profile-merge-2026-12-12.sql': 'merge_profiles() removes a duplicate profile\'s balance rows only after moving them onto the surviving profile, inside one function; undo_profile_merge() is the documented reversal.',
};

function sqlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sqlFiles(p));
    else if (name.endsWith('.sql')) out.push(p);
  }
  return out;
}

describe('migrations never destroy Time Off data', () => {
  const files = sqlFiles(resolve(ROOT, 'supabase')).filter(f => !/rollback/i.test(f));

  it('finds the migration files', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('no forward migration drops, truncates or deletes Time Off, invite or profile data unless allowed', () => {
    const offenders = [];
    for (const f of files) {
      const name = relative(resolve(ROOT, 'supabase'), f);
      const sql = readFileSync(f, 'utf8').replace(/--[^\n]*/g, '');
      for (const { what, re } of DESTRUCTIVE) {
        re.lastIndex = 0;
        if (re.test(sql) && !DESTRUCTIVE_SQL_ALLOWED[name.split('/').pop()]) offenders.push(`${name}: ${what}`);
      }
    }
    expect(offenders, 'A migration would remove Time Off data. If that is really intended, add the file to DESTRUCTIVE_SQL_ALLOWED with the reason.').toEqual([]);
  });

  it('every allowed exception still exists, so the list cannot quietly go stale', () => {
    for (const name of Object.keys(DESTRUCTIVE_SQL_ALLOWED)) {
      expect(statSync(resolve(ROOT, 'supabase', name)).isFile()).toBe(true);
    }
  });
});

// ── 2. App code ──────────────────────────────────────────────────────────────────────────────
const RECORD_TABLES = ['time_off_balances', 'time_off_requests', 'time_off_audit_log', 'time_off_account_status', 'time_off_balance_change_requests', 'profiles'];

function jsFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (!['__tests__', 'test-utils'].includes(name)) out.push(...jsFiles(p)); }
    else if (name.endsWith('.js')) out.push(p);
  }
  return out;
}

describe('the app never deletes Time Off records or writes used_days', () => {
  const files = jsFiles(resolve(ROOT, 'src'));
  const src = files.map(f => [relative(ROOT, f), readFileSync(f, 'utf8')]);

  it('no .delete() on a record-of-truth table', () => {
    const hits = [];
    for (const [name, text] of src) {
      for (const t of RECORD_TABLES) {
        const re = new RegExp(`from\\(\\s*['"]${t}['"]\\s*\\)[\\s\\S]{0,200}?\\.delete\\(`, 'g');
        for (const m of text.matchAll(re)) {
          // A chain that reaches a different from(...) before .delete() is a different query.
          if (!/from\(\s*['"]/.test(m[0].slice(5))) hits.push(`${name}: ${t}`);
        }
      }
    }
    expect(hits, 'Deactivate or soft-delete instead; these tables are the record.').toEqual([]);
  });

  it('used_days is only ever read by the app, never written', () => {
    const lib = readFileSync(resolve(ROOT, 'src/lib/supabase.js'), 'utf8');
    for (const fn of ['saveTimeOffBalance', 'applyAutoGrant', 'decideBalanceChangeRequest']) {
      const start = lib.indexOf(`export async function ${fn}(`);
      expect(start, fn).toBeGreaterThan(-1);
      const body = lib.slice(start, lib.indexOf('\nexport ', start + 10));
      expect(body, `${fn} must not write used_days`).not.toMatch(/used_days/);
    }
  });
});

// ── 3. Real save/load round trips ─────────────────────────────────────────────────────────────
const H = vi.hoisted(() => ({ backend: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a) => H.backend.client.from(...a),
    rpc: (...a) => H.backend.client.rpc(...a),
    auth: {
      getUser: (...a) => H.backend.client.auth.getUser(...a),
      onAuthStateChange: (...a) => H.backend.client.auth.onAuthStateChange(...a),
    },
  }),
}));

let lib;
const Y = timeOffCurrentYear();
beforeAll(async () => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-anon-key');
  H.backend = createFakeTimeOffBackend({}, { now: () => '2026-12-19T15:00:00.000Z' });
  lib = await import('../lib/supabase.js');
});
afterAll(() => { vi.unstubAllEnvs(); });
beforeEach(() => {
  H.backend.reset({ time_off_balances: [], time_off_audit_log: [] });
  H.backend.setUid('admin-1');
});

async function balRow(personId, bucket, year) {
  const { data } = await H.backend.client.from('time_off_balances').select('*').eq('person_id', personId).eq('bucket', bucket).eq('year', year).maybeSingle();
  return data;
}

describe('balance save/load round trip', () => {
  it('Time Off never treats a year before 2027 as current', () => {
    expect(TIME_OFF_FIRST_YEAR).toBe(2027);
    expect(Y).toBeGreaterThanOrEqual(2027);
  });

  it('an Adjust save with no store files under the office, marks it manual, and leaves used days alone', async () => {
    H.backend.reset({ time_off_balances: [{ person_id: 'p-office', loc: '99999', bucket: 'vacation', year: Y, granted_days: 10, carried_in_days: 0, used_days: 2, adjusted_days: 0, grant_source: 'auto' }], time_off_audit_log: [] });
    const res = await lib.saveTimeOffBalance({ personId: 'p-office', loc: '', bucket: 'vacation', year: Y, grantedDays: 15 });
    expect(res.error).toBeNull();
    const r = await balRow('p-office', 'vacation', Y);
    expect(r.loc).toBe('99999');
    expect(Number(r.granted_days)).toBe(15);
    expect(r.grant_source).toBe('manual');
    expect(Number(r.used_days)).toBe(2);
  });

  it('a saved balance comes back on the next load for the year it was saved to', async () => {
    await lib.saveTimeOffBalance({ personId: 'p1', loc: '3708', bucket: 'pto', year: Y + 1, grantedDays: 5 });
    const thisYear = await lib.loadTimeOffBalances({ year: Y });
    const nextYear = await lib.loadTimeOffBalances({ year: Y + 1 });
    expect(thisYear.find(b => b.personId === 'p1')).toBeUndefined();
    expect(nextYear.find(b => b.personId === 'p1' && b.bucket === 'pto')).toMatchObject({ grantedDays: 5, year: Y + 1, grantSource: 'manual' });
  });

  it('an auto grant never overwrites numbers a person set by hand', async () => {
    await lib.saveTimeOffBalance({ personId: 'p2', loc: '3708', bucket: 'vacation', year: Y, grantedDays: 12 });
    const res = await lib.applyAutoGrant({ personId: 'p2', loc: '3708', bucket: 'vacation', year: Y, grantedDays: 5 });
    expect(res).toMatchObject({ applied: false, skipped: 'manual' });
    expect(Number((await balRow('p2', 'vacation', Y)).granted_days)).toBe(12);
  });

  it('every Adjust save leaves an audit entry', async () => {
    await lib.saveTimeOffBalance({ personId: 'p3', loc: '3708', bucket: 'vacation', year: Y, grantedDays: 7 });
    const { data } = await H.backend.client.from('time_off_audit_log').select('*');
    expect((data || []).some(a => a.action === 'balance.adjust' && String(a.target_id).startsWith('p3:vacation:'))).toBe(true);
  });
});
