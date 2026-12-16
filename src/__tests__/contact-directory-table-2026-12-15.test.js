// @ts-nocheck
// 2026-12-15 — the real GM/supervisor/operator/leadership addresses moved OUT of the public repo
// into the admin-only `org_contact_directory` table. These tests pin the three things that must not
// regress: (1) no real-domain address is re-embedded anywhere in the tree, (2) a populated directory
// yields the same recipients the literals used to, (3) an EMPTY / unreachable / role-restricted
// directory degrades VISIBLY (health + loud report + red exit code + warning in the owner's email)
// instead of silently becoming an empty recipient list. All addresses here are on the reserved
// .test TLD.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFakeDirectoryRows } from './fixtures/fake-contact-directory.js';

const ROOT = path.resolve(__dirname, '..', '..');

// A fake supabase client: from('org_contact_directory').select(...) resolves to {data,error}.
const fakeClient = (result) => {
  const select = vi.fn(async () => result);
  const from = vi.fn(() => ({ select }));
  return { from, select };
};

describe('no real addresses in the tree', () => {
  // Built from parts so this file never contains the very string it forbids.
  const REAL = new RegExp('@(mcdok|emeraldarches)' + '\\.com', 'i');
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.git', '.claude'].includes(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, out);
      else if (/\.(js|mjs|md|sql|yml|yaml|json|ts)$/.test(e.name) && e.name !== 'package-lock.json') out.push(full);
    }
    return out;
  };
  it('src/, scripts/, supabase/, memory/ and .github/ carry zero real work-domain addresses', () => {
    const hits = [];
    for (const d of ['src', 'scripts', 'supabase', 'memory', '.github']) {
      const dir = path.join(ROOT, d);
      if (!fs.existsSync(dir)) continue;
      for (const f of walk(dir)) if (REAL.test(fs.readFileSync(f, 'utf8'))) hits.push(path.relative(ROOT, f));
    }
    expect(hits).toEqual([]);
  });

  it('contact-directory.js ships every roster email EMPTY (names stay, addresses do not)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/engine/contact-directory.js'), 'utf8');
    expect(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(src)).toBe(false);
  });
});

describe('empty directory degrades visibly, never silently', () => {
  // Fresh module state per test: vitest isolates per FILE only, so reset by re-importing.
  let M;
  beforeEach(async () => { vi.resetModules(); M = await import('../engine/contact-directory.js'); });

  it('nothing loaded: recipients are [] (NOT [""]), and health says exactly why', () => {
    expect(M.getReportRecipients('all', [], {})).toEqual([]);
    expect(M.getReportRecipients('store', [{ gmEmail: '', supEmail: '' }], {})).toEqual([]);
    expect(M.resolveDigestRecipients('district', 'x', [])).toEqual([]);
    expect(M.resolveDigestRecipients('operator', 'Ryan Thorley', [])).toEqual([]);
    const h = M.contactDirectoryHealth();
    expect(h.ok).toBe(false);
    expect(h.state).toBe('unloaded');
    expect(h.message).toMatch(/UNAVAILABLE/);
    expect(h.message).toMatch(/EMPTY/);
  });

  it('table readable but unseeded -> state "empty" with the seed instruction in the message', async () => {
    const c = fakeClient({ data: [], error: null });
    const st = await M.loadContactDirectory(c);
    expect(c.from).toHaveBeenCalledWith('org_contact_directory');
    expect(st.state).toBe('empty');
    const h = M.contactDirectoryHealth();
    expect(h.ok).toBe(false);
    expect(h.message).toMatch(/seed-org-contact-directory/);
  });

  it('DB down / table missing / RLS error -> state "error" carrying the reason, never throws', async () => {
    const st = await M.loadContactDirectory(fakeClient({ data: null, error: { message: 'relation does not exist' } }));
    expect(st.state).toBe('error');
    expect(M.contactDirectoryHealth().message).toMatch(/relation does not exist/);
    const thrower = { from: () => { throw new Error('network down'); } };
    const st2 = await M.loadContactDirectory(thrower);
    expect(st2.state).toBe('error');
    expect(st2.error).toMatch(/network down/);
  });

  it('no client (no credentials) -> "no-client"; non-admin role -> "restricted" WITHOUT querying', async () => {
    expect((await M.loadContactDirectory(null)).state).toBe('no-client');
    const c = fakeClient({ data: [], error: null });
    const st = await M.loadContactDirectory(c, { role: 'gm' });
    expect(st.state).toBe('restricted');
    expect(c.from).not.toHaveBeenCalled();
    expect(M.contactDirectoryHealth().message).toMatch(/Admin\/Owner only/);
  });

  it('admin and owner roles DO query', async () => {
    for (const role of ['admin', 'owner']) {
      const c = fakeClient({ data: [], error: null });
      await M.loadContactDirectory(c, { role });
      expect(c.from).toHaveBeenCalledTimes(1);
    }
  });

  it('a partial directory is "ok" but NOT "complete", and names what is missing (roster names only)', () => {
    M.applyContactDirectoryRows([{ kind: 'above_store', key: 'Fletcher Reaves', name: 'Fletcher Reaves', emails: ['owner@meridian.test'] }]);
    const h = M.contactDirectoryHealth();
    expect(h.ok).toBe(true);
    expect(h.complete).toBe(false);
    expect(h.missing.length).toBe(h.expected - 1);
    expect(h.message).toMatch(/INCOMPLETE/);
    expect(h.message).not.toMatch(/@/);
  });

  it('ensureContactDirectory is a no-op when addresses are already in memory (no second query)', async () => {
    M.applyContactDirectoryRows(buildFakeDirectoryRowsFor(M));
    const c = fakeClient({ data: [], error: null });
    await M.ensureContactDirectory(c);
    expect(c.from).not.toHaveBeenCalled();
  });
});

// Build the fake rows against a SPECIFIC module instance (resetModules gives each test its own).
function buildFakeDirectoryRowsFor(M) {
  const rows = [];
  M.CONTACTS.aboveStore.forEach((c, i) => rows.push({ kind: 'above_store', key: c.name, name: c.name, emails: [`lead${i + 1}@meridian.test`] }));
  Object.entries(M.CONTACTS.operators).forEach(([n, o], i) => rows.push({ kind: 'operator', key: n, name: n, org: o.org, emails: [`op${i + 1}@meridian.test`] }));
  Object.keys(M.CONTACTS.supervisors).forEach((n, i) => rows.push({ kind: 'supervisor', key: n, name: n, emails: [`sup${i + 1}@meridian.test`] }));
  Object.entries(M.STORE_STAFF).forEach(([loc, st]) => rows.push({ kind: 'gm', key: loc, name: st.gm, emails: [`gm${loc}@meridian.test`] }));
  return rows;
}

describe('populated (fake) directory yields the same recipients the literals used to', () => {
  let M;
  beforeEach(async () => {
    vi.resetModules();
    M = await import('../engine/contact-directory.js');
    const F = await import('./fixtures/fake-contact-directory.js');
    F.applyFakeContactDirectory();
  });

  it('is complete, and loadContactDirectory applies table rows end to end', async () => {
    expect(M.contactDirectoryHealth()).toMatchObject({ ok: true, complete: true });
    vi.resetModules();
    const M2 = await import('../engine/contact-directory.js');
    const F2 = await import('./fixtures/fake-contact-directory.js');
    const heard = [];
    const off = M2.subscribeContactDirectory(() => heard.push(M2.contactDirectoryStatus().state));
    const st = await M2.loadContactDirectory(fakeClient({ data: F2.buildFakeDirectoryRows(), error: null }), { role: 'owner' });
    off();
    expect(st).toMatchObject({ state: 'loaded', rows: 41 });
    expect(heard).toEqual(['loaded']);
    expect(M2.contactDirectoryHealth().complete).toBe(true);
  });

  it('district/org/operator/patch/store routing matches the original semantics (explicit expectations)', () => {
    const ABOVE = ['lead1@meridian.test', 'lead2@meridian.test', 'owner@meridian.test'];
    // 'all' = leadership then every operator, deduped, in insertion order -- the original shape.
    expect(M.getReportRecipients('all', [], {})).toEqual([...ABOVE, 'op1a@meridian.test', 'op1b@ea.meridian.test', 'op2@meridian.test', 'op3a@meridian.test', 'op3b@meridian.test', 'op4@ea.meridian.test']);
    expect(M.getReportRecipients('MCDOK', [], {})).toEqual([...ABOVE, 'op2@meridian.test', 'op3a@meridian.test', 'op3b@meridian.test']);
    expect(M.getReportRecipients('Emerald Arches', [], {})).toEqual([...ABOVE, 'op4@ea.meridian.test']);
    expect(M.resolveDigestRecipients('operator', 'Ryan Thorley', [])).toEqual(['op1a@meridian.test', 'op1b@ea.meridian.test', ...ABOVE]);
    const stores = [{ loc: '0006178', operator: 'Jacob Thorley' }, { loc: '0006838', operator: 'Jacob Thorley' }];
    const patch = M.resolveDigestRecipients('patch', 'Brad Denley', stores);
    expect(patch).toEqual([...ABOVE, 'sup6@meridian.test', 'op4@ea.meridian.test', 'gm6178@meridian.test', 'gm6838@meridian.test']);
    const store = M.resolveDigestRecipients('store', '0006178', [{ loc: '0006178', patch: 'Brad Denley', operator: 'Jacob Thorley' }]);
    expect(store).toEqual([...ABOVE, 'sup6@meridian.test', 'op4@ea.meridian.test', 'gm6178@meridian.test']);
  });

  it('GM addresses are fill-only and SAME-PERSON only: a live timeline GM never inherits the previous GM address', () => {
    // Store 3708's flat-table GM has an address (applied above). A live timeline makes someone else GM.
    setLiveGmAssignmentsOn(M, [{ loc: '3708', gm: 'Someone New', gmEmail: '', start: '' }]);
    expect(M.STORE_STAFF['3708'].gm).toBe('Someone New');
    expect(M.STORE_STAFF['3708'].gmEmail).toBe('');
    // A later directory row for the OLD gm must not be applied onto the new person.
    M.applyContactDirectoryRows([{ kind: 'gm', key: '3708', name: 'Cinthya Armedariz', emails: ['gm3708@meridian.test'] }]);
    expect(M.STORE_STAFF['3708'].gmEmail).toBe('');
    // ...but the SAME GM keeps the address across a timeline row that never carried one.
    setLiveGmAssignmentsOn(M, [{ loc: '5183', gm: M.STORE_STAFF['5183'].gm, gmEmail: '', start: '' }]);
    expect(M.STORE_STAFF['5183'].gmEmail).toBe('gm5183@meridian.test');
  });
});
function setLiveGmAssignmentsOn(M, list) { M.setLiveGmAssignments(list); }

describe('seed script (scripts/seed-org-contact-directory.mjs)', () => {
  it('validates rows, rejects malformed/duplicate/empty ones, and counts by kind', async () => {
    const { validateSeed, countsByKind } = await import('../../scripts/seed-org-contact-directory.mjs');
    const ok = validateSeed({ rows: [
      { kind: 'gm', key: '3708', name: 'A', emails: ['a@meridian.test'] },
      { kind: 'operator', key: 'B', org: 'MCDOK', emails: ['b1@meridian.test', 'b2@meridian.test'] },
    ] });
    expect(ok.problems).toEqual([]);
    expect(countsByKind(ok.rows)).toEqual({ gm: 1, operator: 1 });
    const bad = validateSeed([
      { kind: 'nope', key: 'x', emails: ['a@meridian.test'] },
      { kind: 'gm', key: '1', emails: [] },
      { kind: 'gm', key: '2', emails: ['not-an-email'] },
      { kind: 'gm', key: '3', emails: ['c@meridian.test'] },
      { kind: 'gm', key: '3', emails: ['d@meridian.test'] },
    ]);
    expect(bad.problems.length).toBe(4);
    expect(validateSeed({}).problems.length).toBe(1);
  });

  it('--dry-run reads a local file, writes nothing, and NEVER prints an address', async () => {
    const { main } = await import('../../scripts/seed-org-contact-directory.mjs');
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'contact-seed-')), 'seed.json');
    fs.writeFileSync(tmp, JSON.stringify({ rows: buildFakeDirectoryRows() }));
    const out = [];
    const log = vi.spyOn(console, 'log').mockImplementation((...a) => out.push(a.join(' ')));
    const err = vi.spyOn(console, 'error').mockImplementation((...a) => out.push(a.join(' ')));
    try {
      expect(await main([tmp, '--dry-run'], {})).toBe(0);
      expect(await main([tmp], {})).toBe(2); // no credentials -> refuses, no network
    } finally { log.mockRestore(); err.mockRestore(); fs.rmSync(tmp, { force: true }); }
    expect(out.join('\n')).toMatch(/41 rows valid/);
    expect(out.join('\n')).not.toMatch(/@/);
  });
});

describe('wiring: callers actually use the table (revert-sensitive source checks)', () => {
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  it('App.js loads the directory with the signed-in role', () => {
    expect(read('src/app/App.js')).toMatch(/loadContactDirectory\(supabase, \{ role: data\.role \}\)/);
  });
  it('the EOM digest modal subscribes to the directory and renders the unavailable banner', () => {
    const s = read('src/views/eom-dashboard.js');
    expect(s).toMatch(/subscribeContactDirectory/);
    expect(s).toMatch(/eom-digest-directory-banner/);
  });
  it('recipientsFor() loads the directory before resolving', () => {
    expect(read('scripts/lib/eom-digest-notify.mjs')).toMatch(/await ensureContactDirectory\(supabase\)/);
  });
});
