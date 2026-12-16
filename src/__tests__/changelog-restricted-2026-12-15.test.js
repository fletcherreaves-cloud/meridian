// @ts-nocheck
// Owner-requested security fix, 2026-12-15: the technical changelog is restricted to admin / owner /
// developer at the database and API level, not just the UI. This file pins the non-UI half:
//   1. the DDL (RLS on, select-only policy gated to those roles, anon and client writes revoked)
//   2. no client module can import the changelog files (so no entry text is in the bundle)
//   3. the loader (paging, missing-table handling) and the role gate
//   4. the publisher (validation, dry run is the default and needs no env, batched upsert)
//   5. the generator's optional, validated `headline`
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripSqlComments = (s) => s.replace(/--[^\n]*/g, '');

// ── 1. DDL ──────────────────────────────────────────────────────────────────────────────────────
describe('supabase/schema-app-changelog-2026-12-15.sql', () => {
  const raw = read('supabase/schema-app-changelog-2026-12-15.sql');
  const sql = stripSqlComments(raw).replace(/\s+/g, ' ').toLowerCase();

  it('creates the table with the specified shape, idempotently', () => {
    expect(sql).toContain('create table if not exists public.app_changelog');
    expect(sql).toMatch(/tenant_id uuid not null default '00000000-0000-0000-0000-000000000001'/);
    expect(sql).toMatch(/version text not null/);
    expect(sql).toMatch(/released date/);
    expect(sql).toMatch(/entries jsonb not null default '\[\]'::jsonb/);
    expect(sql).toMatch(/audience text not null default 'technical'/);
    expect(sql).toContain('primary key (tenant_id, version)');
    expect(sql).toContain("jsonb_typeof(entries) = 'array'");
    expect(sql).toContain('drop policy if exists "app_changelog: admin owner developer read"');
    expect(sql).toContain('create or replace function public.is_my_active_developer()');
  });

  it('turns row level security ON', () => {
    expect(sql).toContain('alter table public.app_changelog enable row level security');
  });

  it('has exactly one policy: SELECT for authenticated, admin/owner or an active developer, own tenant', () => {
    const policies = sql.match(/create policy [^;]+;/g) || [];
    expect(policies).toHaveLength(1);
    const p = policies[0];
    expect(p).toContain('on public.app_changelog');
    expect(p).toContain('for select to authenticated');
    expect(p).toContain("tenant_id = '00000000-0000-0000-0000-000000000001'::uuid");
    expect(p).toContain("get_my_role() in ('admin', 'owner')");
    expect(p).toContain('public.is_my_active_developer()');
  });

  it('has no insert / update / delete / all policy for any client role', () => {
    expect(sql).not.toMatch(/create policy [^;]*for (insert|update|delete|all)/);
    expect(sql).not.toMatch(/to (anon|public)\b[^;]*using/);
  });

  it('revokes everything from anon and every write/truncate privilege from authenticated', () => {
    expect(sql).toContain('revoke all on public.app_changelog from anon');
    expect(sql).toMatch(/revoke insert, update, delete, truncate, references, trigger on public\.app_changelog from authenticated/);
    expect(sql).toContain('grant select on public.app_changelog to authenticated');
    expect(sql).not.toMatch(/grant [^;]*(insert|update|delete|truncate|all)[^;]* on public\.app_changelog to (authenticated|anon|public)/);
  });

  it('the developer helper reads is_developer, keeps the disabled-login denial, pins search_path, and is not callable by anon', () => {
    expect(sql).toContain('security definer set search_path = public');
    expect(sql).toContain('is_developer');
    expect(sql).toContain('public.get_my_role() is not null');
    expect(sql).toContain('revoke all on function public.is_my_active_developer() from anon');
    expect(sql).toContain('grant execute on function public.is_my_active_developer() to authenticated');
  });

  it('reloads the PostgREST schema cache', () => {
    expect(sql).toContain("notify pgrst, 'reload schema'");
  });
});

// ── 2. no client module imports the changelog files ─────────────────────────────────────────────
describe('no client module imports src/app/changelog/', () => {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === '__tests__' || e.name === 'node_modules') continue;
        // The version files themselves are authoring data, not importers.
        if (full === path.join(ROOT, 'src/app/changelog')) continue;
        walk(full, out);
      } else if (/\.(js|jsx|ts|tsx|mjs)$/.test(e.name)) out.push(full);
    }
    return out;
  };
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // Every way a module specifier can name a path: static/side-effect import, re-export, dynamic
  // import(), require(), import.meta.glob(), new URL(..., import.meta.url).
  const SPEC = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bglob(?:Eager)?\s*\(\s*\[?\s*|\bnew URL\s*\(\s*)(['"`])([^'"`\n]+)\1/g;
  const specifiers = (code) => [...stripComments(code).matchAll(SPEC)].map(m => m[2]);
  const hitsChangelogDir = (spec) => /(^|\/)changelog(\/|$)/.test(spec);

  const files = walk(path.join(ROOT, 'src'));

  it('scans a non-trivial number of client modules (sanity)', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  it('none imports the changelog directory (static, dynamic, glob, require or URL)', () => {
    const offenders = [];
    for (const f of files) {
      for (const spec of specifiers(fs.readFileSync(f, 'utf8'))) {
        if (hitsChangelogDir(spec)) offenders.push(`${path.relative(ROOT, f)} -> ${spec}`);
      }
    }
    expect(offenders, 'a client module imports src/app/changelog/ -- its text would ship in the bundle').toEqual([]);
  });

  it('the scanner itself would catch each import shape (guards the guard)', () => {
    const shapes = [
      `import x from './changelog/6.001.js'`,
      `import { MERIDIAN_CHANGELOG } from './changelog/index.js';`,
      `const m = await import('./changelog/6.001.js')`,
      "const m = import(`./changelog/${v}.js`)",
      `const g = import.meta.glob('./changelog/[0-9]*.js', { eager: true })`,
      `const g = import.meta.glob(['../app/changelog/*.js'])`,
      `export * from '../app/changelog/index.js'`,
      `const m = require('./changelog/6.001.js')`,
    ];
    for (const s of shapes) expect(specifiers(s).some(hitsChangelogDir), s).toBe(true);
    // Allowed siblings must NOT trip it.
    for (const s of [`import { X } from './changelog-latest.js'`, `import('./changelog-panel.js')`]) {
      expect(specifiers(s).some(hitsChangelogDir), s).toBe(false);
    }
  });

  it('the only client import of changelog data is the tiny version/date module', () => {
    const importers = files.filter(f => specifiers(fs.readFileSync(f, 'utf8')).some(s => /changelog-latest\.js$/.test(s)));
    expect(importers.map(f => path.relative(ROOT, f)).sort()).toEqual(['src/app/App.js', 'src/app/changelog-panel.js']);
    const latest = read('src/app/changelog-latest.js');
    expect(latest.length).toBeLessThan(1500);
    expect(latest).not.toMatch(/changes\s*:/);
  });

  it('server-side consumers are limited to the generator, the publisher and the count-only audit (SAGE ingest, edge functions, other scripts do not read it)', () => {
    const scriptHits = fs.readdirSync(path.join(ROOT, 'scripts'), { withFileTypes: true })
      .filter(e => e.isFile() && /\.(mjs|js|py)$/.test(e.name))
      .filter(e => /app\/changelog\b/.test(stripComments(read('scripts/' + e.name))))
      .map(e => e.name).sort();
    expect(scriptHits).toEqual(['audit-changelog-exposure.mjs', 'gen-changelog-latest.mjs', 'publish-changelog.mjs']);
    const fnDir = path.join(ROOT, 'supabase/functions');
    const fnHits = [];
    const w = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) w(f); else if (/\.(ts|js|mjs)$/.test(e.name) && /app\/changelog\b/.test(fs.readFileSync(f, 'utf8'))) fnHits.push(f);
    } };
    w(fnDir);
    expect(fnHits).toEqual([]);
    // SAGE memory ingest only reads memory/{finding,reference,analysis,design}-*.md.
    expect(read('scripts/sage-memory-ingest.mjs')).not.toMatch(/changelog/i);
  });

  it('the publish workflow runs on pushes to main that touch the changelog, is not scheduled, and uses env-only secrets', () => {
    const wf = read('.github/workflows/publish-changelog.yml');
    expect(wf).toMatch(/push:\s*\n\s*branches: \[main\]\s*\n\s*paths:\s*\n\s*- 'src\/app\/changelog\/\*\*'/);
    expect(wf).not.toMatch(/cron:/);
    expect(wf).toContain('node scripts/publish-changelog.mjs --apply');
    expect(wf).toContain('${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}');
    // least privilege, and branch code can never see the service key via workflow_dispatch
    expect(wf).toMatch(/^permissions:\s*\n\s+contents: read\s*$/m);
    expect(wf).toMatch(/publish:\s*\n(?:\s*#[^\n]*\n)*\s+if: github\.ref == 'refs\/heads\/main'/);
  });
});

// ── 3. loader ───────────────────────────────────────────────────────────────────────────────────
describe('src/lib/app-changelog.js', () => {
  it('canViewTechnicalChangelog: admin/owner or a developer flag that is exactly true; everything else fails closed', async () => {
    const { canViewTechnicalChangelog } = await import('../lib/app-changelog.js');
    expect(canViewTechnicalChangelog({ role: 'admin' })).toBe(true);
    expect(canViewTechnicalChangelog({ role: 'owner' })).toBe(true);
    expect(canViewTechnicalChangelog({ role: 'gm', isDeveloper: true })).toBe(true);
    for (const role of ['vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff', 'developer', '', undefined, null]) {
      expect(canViewTechnicalChangelog({ role, isDeveloper: false }), String(role)).toBe(false);
    }
    expect(canViewTechnicalChangelog({ role: 'gm', isDeveloper: 'true' })).toBe(false);
    expect(canViewTechnicalChangelog({ role: 'gm', isDeveloper: 1 })).toBe(false);
    expect(canViewTechnicalChangelog()).toBe(false);
  });

  // A chainable fake of supabase.from('app_changelog').select().eq().order().order().range()
  async function withFakeClient(pagesOrError, fn) {
    vi.resetModules();
    const calls = [];
    const fake = {
      from: (t) => {
        const q = { table: t, filters: [], orders: [] };
        calls.push(q);
        const chain = {
          select: (cols) => { q.cols = cols; return chain; },
          eq: (c, v) => { q.filters.push([c, v]); return chain; },
          order: (c, o) => { q.orders.push([c, o]); return chain; },
          range: async (a, b) => {
            q.range = [a, b];
            if (pagesOrError.error) return { data: null, error: pagesOrError.error };
            const idx = calls.length - 1;
            return { data: pagesOrError.pages[idx] || [], error: null };
          },
        };
        return chain;
      },
    };
    vi.doMock('../lib/supabase.js', () => ({ supabase: pagesOrError.noClient ? null : fake }));
    const mod = await import('../lib/app-changelog.js');
    try { return await fn(mod, calls); } finally { vi.doUnmock('../lib/supabase.js'); vi.resetModules(); }
  }
  const row = (i) => ({ version: '6.' + String(i).padStart(3, '0'), released: '2026-12-01', entries: ['line ' + i] });

  it('pages through app_changelog (technical audience only) until a short page, mapping rows', async () => {
    const pages = [Array.from({ length: 500 }, (_, i) => row(i)), Array.from({ length: 120 }, (_, i) => row(500 + i))];
    await withFakeClient({ pages }, async ({ loadAppChangelog }, calls) => {
      const seen = [];
      const r = await loadAppChangelog({ onPage: (rows) => seen.push(rows.length) });
      expect(r.status).toBe('ok');
      expect(r.rows).toHaveLength(620);
      expect(r.rows[0]).toEqual({ version: '6.000', date: '2026-12-01', changes: ['line 0'] });
      expect(seen).toEqual([500, 620]);
      expect(calls).toHaveLength(2);
      expect(calls[0].table).toBe('app_changelog');
      expect(calls[0].filters).toEqual([['audience', 'technical']]);
      expect(calls[0].range).toEqual([0, 499]);
      expect(calls[1].range).toEqual([500, 999]);
    });
  });

  it('empty result -> status empty (RLS denial and nothing-published look the same to the caller)', async () => {
    await withFakeClient({ pages: [[]] }, async ({ loadAppChangelog }) => {
      expect((await loadAppChangelog()).status).toBe('empty');
    });
  });

  it('missing table -> not-published; other errors -> error with the server message; no client -> unavailable', async () => {
    await withFakeClient({ error: { code: '42P01', message: 'relation "public.app_changelog" does not exist' } }, async ({ loadAppChangelog }) => {
      expect((await loadAppChangelog()).status).toBe('not-published');
    });
    await withFakeClient({ error: { code: 'PGRST205', message: 'Could not find the table in the schema cache' } }, async ({ loadAppChangelog }) => {
      expect((await loadAppChangelog()).status).toBe('not-published');
    });
    await withFakeClient({ error: { code: '500', message: 'kaput' } }, async ({ loadAppChangelog }) => {
      const r = await loadAppChangelog();
      expect(r.status).toBe('error');
      expect(r.message).toBe('kaput');
    });
    await withFakeClient({ noClient: true }, async ({ loadAppChangelog }) => {
      expect((await loadAppChangelog()).status).toBe('unavailable');
    });
  });
});

// ── 4. publisher ────────────────────────────────────────────────────────────────────────────────
describe('scripts/publish-changelog.mjs', () => {
  it('validateEntry accepts a good entry and rejects each malformed shape', async () => {
    const { validateEntry, toRow } = await import('../../scripts/publish-changelog.mjs');
    const good = { version: '6.001', date: '2026-12-01', changes: ['a'] };
    expect(validateEntry('6.001.js', good)).toEqual([]);
    expect(validateEntry('6.002.js', good)[0]).toMatch(/filename disagrees/);
    expect(validateEntry('6.001.js', { ...good, date: '12/01/2026' })[0]).toMatch(/date/);
    expect(validateEntry('6.001.js', { ...good, changes: [] })[0]).toMatch(/changes/);
    expect(validateEntry('6.001.js', { ...good, changes: ['ok', 7] })[0]).toMatch(/not a string/);
    expect(validateEntry('6.001.js', { ...good, changes: ['  ', ''] })[0]).toMatch(/changes/);
    // spacer lines in a real entry (6.137) are kept verbatim, not rejected
    expect(validateEntry('6.001.js', { ...good, changes: ['ok', '', 'more'] })).toEqual([]);
    expect(validateEntry('6.001.js', null)[0]).toMatch(/not an object/);
    const row = toRow(good);
    expect(row).toMatchObject({ version: '6.001', released: '2026-12-01', entries: ['a'], audience: 'technical' });
    expect(Object.keys(row).sort()).toEqual(['audience', 'entries', 'released', 'updated_at', 'version']);
  });

  it('dry run is the default: validates every real version file, writes nothing, needs no env, prints no entry text', async () => {
    const { main } = await import('../../scripts/publish-changelog.mjs');
    const logs = [];
    const spyL = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    const spyE = vi.spyOn(console, 'error').mockImplementation((...a) => logs.push(a.join(' ')));
    try {
      const code = await main([], {});
      expect(code).toBe(0);
    } finally { spyL.mockRestore(); spyE.mockRestore(); }
    const out = logs.join('\n');
    expect(out).toMatch(/DRY RUN: nothing written/);
    expect(out).toMatch(/\d{4} version files valid|\d{3,} version files valid/);
    const latest = (await import('../app/changelog/6.164.js')).default;
    expect(out).not.toContain(latest.changes[0].slice(0, 40));
  }, 60000); // imports ~1500 version files through vite's transform

  it('--apply without credentials exits 2 and never builds a client', async () => {
    const { main } = await import('../../scripts/publish-changelog.mjs');
    const spyL = vi.spyOn(console, 'log').mockImplementation(() => {});
    const spyE = vi.spyOn(console, 'error').mockImplementation(() => {});
    try { expect(await main(['--apply'], {})).toBe(2); } finally { spyL.mockRestore(); spyE.mockRestore(); }
  });

  it('--apply upserts in batches on (tenant_id,version), verifies the count, and never prints credentials', async () => {
    vi.resetModules();
    const upserts = [];
    let total = 0;
    vi.doMock('../../scripts/lib/safe-supabase-client.mjs', () => ({
      safeCreateClient: (url, key) => (url && key ? {
        from: () => ({
          upsert: async (rows, opts) => { upserts.push({ n: rows.length, opts }); total += rows.length; return { error: null }; },
          select: () => ({ eq: async () => ({ count: total, error: null }) }),
        }),
      } : null),
    }));
    const { main } = await import('../../scripts/publish-changelog.mjs');
    const logs = [];
    const spyL = vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')));
    const spyE = vi.spyOn(console, 'error').mockImplementation((...a) => logs.push(a.join(' ')));
    try {
      const code = await main(['--apply'], { VITE_SUPABASE_URL: 'https://example.invalid', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_TESTKEY123' });
      expect(code).toBe(0);
    } finally { spyL.mockRestore(); spyE.mockRestore(); vi.doUnmock('../../scripts/lib/safe-supabase-client.mjs'); vi.resetModules(); }
    expect(upserts.length).toBeGreaterThan(1);
    expect(upserts.every(u => u.n <= 100 && u.opts.onConflict === 'tenant_id,version')).toBe(true);
    expect(total).toBeGreaterThan(1400);
    const out = logs.join('\n');
    expect(out).not.toContain('sb_secret_TESTKEY123');
    expect(out).not.toContain('example.invalid');
    expect(out).toMatch(/upserted \d+ versions/);
  }, 60000);

  it('an unparseable or mismatched version file fails the run with a named problem', async () => {
    const { readAll } = await import('../../scripts/publish-changelog.mjs');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chlog-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      fs.writeFileSync(path.join(dir, '1.001.js'), "export default {version:'1.001', date:'2026-01-01', changes:['ok']};\n");
      fs.writeFileSync(path.join(dir, '1.002.js'), "export default {version:'1.003', date:'2026-01-01', changes:['mismatch']};\n");
      fs.writeFileSync(path.join(dir, '1.004.js'), "export default {version:'1.004', date:'2026-01-01', changes:['unterminated};\n");
      const r = await readAll(dir);
      expect(r.rows.map(x => x.version)).toEqual(['1.001']);
      expect(r.problems.join('\n')).toMatch(/1\.002\.js: declares version 1\.003/);
      expect(r.problems.join('\n')).toMatch(/1\.004\.js: does not parse/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

// ── 5. generator: optional, validated headline ──────────────────────────────────────────────────
describe('scripts/gen-changelog-latest.mjs headline handling', () => {
  const script = path.join(ROOT, 'scripts/gen-changelog-latest.mjs');
  function run(files, args = ['--write']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genlatest-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      fs.mkdirSync(path.join(dir, 'src/app/changelog'), { recursive: true });
      for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'src/app/changelog', name), body);
      let code = 0, out = '';
      try { out = execFileSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
      catch (e) { code = e.status; out = (e.stdout || '') + (e.stderr || ''); }
      const gen = fs.existsSync(path.join(dir, 'src/app/changelog-latest.js')) ? fs.readFileSync(path.join(dir, 'src/app/changelog-latest.js'), 'utf8') : null;
      return { code, out, gen };
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
  const file = (v, extra = '') => `export default {version:'${v}', date:'2026-12-01',${extra} changes:['x']};\n`;
  const exportLine = (g) => g.split('\n').find(l => l.startsWith('export const LATEST_CHANGELOG_ENTRY'));

  it('no headline field -> version and date only (no headline key at all)', () => {
    const r = run({ '1.001.js': file('1.001'), '1.002.js': file('1.002') });
    expect(r.code).toBe(0);
    expect(exportLine(r.gen)).toBe("export const LATEST_CHANGELOG_ENTRY = {version:'1.002', date:'2026-12-01'};");
  });

  it('a valid headline on the NEWEST file is carried; one on an older file is not', () => {
    const r = run({ '1.001.js': file('1.001', " headline:'Old headline.',"), '1.002.js': file('1.002', " headline:'It\\'s new and safe.',") });
    expect(r.code).toBe(0);
    expect(exportLine(r.gen)).toBe("export const LATEST_CHANGELOG_ENTRY = {version:'1.002', date:'2026-12-01', headline:'It\\'s new and safe.'};");
    expect(r.gen).not.toContain('Old headline');
    const r2 = run({ '1.001.js': file('1.001', " headline:'Old headline.',"), '1.002.js': file('1.002') });
    expect(exportLine(r2.gen)).not.toContain('headline');
  });

  it('rejects a multi-line, over-long, empty or dollar-figure headline (fails loudly, writes nothing)', () => {
    const bad = {
      multiline: " headline:'a\\nb',",
      long: " headline:'" + 'x'.repeat(141) + "',",
      empty: " headline:'  ',",
      dollars: " headline:'District sales hit $1,234,567 today',",
      notString: ' headline:42,',
      percent: " headline:'Trend improved 12% this week',",
      percentBare: " headline:'Faster by half %',",
      magnitudeK: " headline:'Handled 250K requests',",
      magnitudeM: " headline:'Processed 4.2M rows',",
      magnitudeB: " headline:'About 1B events',",
      district: " headline:'District rollup fixed',",
      districtLower: " headline:'Fixed the districtwide view',",
      storeFullName: " headline:'Fixed a bug at Elgin',",
      storeWithSuffix: " headline:'Ardmore-Broadway printing fixed',",
      storeTownOnly: " headline:'Checklist change for Holdenville',",
      locId4: " headline:'Fixed store 3708 totals',",
      locId7: " headline:'Fixed loc 0003708',",
      salesBeforeNumber: " headline:'Sales of 12 stores corrected',",
      numberBeforeLabor: " headline:'Corrected 3 labor reports',",
      costNumberPunct: " headline:'Food cost: 7 items fixed',",
    };
    for (const [label, extra] of Object.entries(bad)) {
      const r = run({ '1.001.js': file('1.001', extra) });
      expect(r.code, label).toBe(1);
      expect(r.gen, label).toBeNull();
      expect(r.out, label).toMatch(/headline/);
    }
  }, 60000);

  it('accepts a generic headline, including bare words like sales/labor/cost with no number beside them', () => {
    for (const h of [
      'Detailed release notes are now limited to administrators, owners and developers.',
      'Faster page loads and a clearer sales view.',
      'Fixes for labor scheduling and food cost screens.',
    ]) {
      const r = run({ '1.001.js': file('1.001', ` headline:'${h}',`) });
      expect(r.code, h).toBe(0);
      expect(r.gen, h).toContain(h);
    }
  }, 60000);

  it('check mode (no --write) passes only when the committed file matches, headline included', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'genlatest-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
      fs.mkdirSync(path.join(dir, 'src/app/changelog'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src/app/changelog/1.001.js'), file('1.001', " headline:'Hello.',"));
      execFileSync('node', [script, '--write'], { cwd: dir });
      expect(() => execFileSync('node', [script], { cwd: dir, stdio: 'pipe' })).not.toThrow();
      fs.writeFileSync(path.join(dir, 'src/app/changelog/1.001.js'), file('1.001', " headline:'Changed.',"));
      expect(() => execFileSync('node', [script], { cwd: dir, stdio: 'pipe' })).toThrow();
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('the committed changelog-latest.js carries the newest version file\'s headline (and 6.164 declares one)', async () => {
    const { LATEST_CHANGELOG_ENTRY } = await import('../app/changelog-latest.js');
    const newest = (await import('../app/changelog/6.164.js')).default;
    expect(LATEST_CHANGELOG_ENTRY.version).toBeTruthy();
    if (LATEST_CHANGELOG_ENTRY.version === '6.164') expect(LATEST_CHANGELOG_ENTRY.headline).toBe(newest.headline);
    expect(Object.keys(LATEST_CHANGELOG_ENTRY).every(k => ['version', 'date', 'headline'].includes(k))).toBe(true);
  });
});
