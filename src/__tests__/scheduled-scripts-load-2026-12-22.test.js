// @vitest-environment node
// @ts-nocheck
// Every script a GitHub workflow runs must at least load. The Spot-Check digest imported a name its module does not
// export, so it crashed on every run and never sent once; its own tests passed because they never loaded the script whole.
// rolldown (Vite's bundler) links every import without running anything, so a missing export or file fails here.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { rolldown } from 'rolldown';

const dir = '.github/workflows';
const run = new Set();
for (const f of readdirSync(dir).filter(f => /\.ya?ml$/.test(f))) {
  for (const line of readFileSync(`${dir}/${f}`, 'utf8').split('\n')) {
    if (/^\s*#/.test(line)) continue;
    for (const m of line.matchAll(/node (?:--[\w=-]+ )*(scripts\/[\w./-]+\.mjs)/g)) run.add(m[1]);
  }
}

describe('every script a workflow runs loads', () => {
  it('finds the scripts', () => { expect(run.size).toBeGreaterThan(20); });
  it('has every file and every import it needs', async () => {
    const missing = [...run].filter(f => !existsSync(f));
    const broken = [];
    for (const f of [...run].filter(f => existsSync(f))) {
      try {
        const b = await rolldown({ input: f, platform: 'node', external: id => !id.startsWith('.') && !id.startsWith('/') && !id.includes('scripts/'), treeshake: false, logLevel: 'silent' });
        await b.generate({ format: 'esm' }); await b.close();
      } catch (e) { broken.push(`${f}: ${String(e.message).split('\n').slice(0, 3).join(' ')}`); }
    }
    expect([...missing.map(f => `${f}: file not found`), ...broken]).toEqual([]);
  }, 60000);
});

describe('weekly platform digest', () => {
  const wf = readFileSync(`${dir}/weekly-platform-digest.yml`, 'utf8');
  it('never pushes to protected main, and a failed save does not stop the email', () => {
    expect(wf).toContain('git push --force origin HEAD:refs/heads/bot/bundle-size-history');
    expect(wf).not.toMatch(/git push\s*$/m);
    expect(wf).toMatch(/Save bundle-size history\n\s+continue-on-error: true/);
  });
});
