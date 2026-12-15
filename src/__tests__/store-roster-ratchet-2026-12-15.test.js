// @ts-nocheck
// Ratchet (Duet card 5 review, 2026-12-15): `Object.keys(STORE_NAMES)` is the FULL registry -- it still carries
// closed 18213 on purpose (name lookups, history). A user-visible list/picker/denominator must read the ACTIVE
// roster instead: constants.js activeStoreLocs()/activeStoreCount() (or lazyRoster() for a module-level
// constant). This pins the remaining raw uses per file at today's count -- a NEW raw use anywhere fails here, so
// pick active vs full deliberately. Counts include comment mentions. Lowering a ceiling is always fine.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const CEILING = {
  'src/constants.js': 2,            // the registry itself
  'src/views/sage.js': 4,           // 60-day window builders + coverage block (history by design)
  'src/views/analytics.js': 4,      // data-audit / user-window reports + comments
  'src/views/labor-tools.js': 3,    // comments describing the old behavior
  'src/views/record-day.js': 1,     // comment / fallback inside activeStoreLocs()
  'src/app/App.js': 2,              // comments
  'src/engine/rbac-tier-preset.js': 1,
  'src/features/lifelenz.js': 1,
  'src/test-utils/time-off-fixtures.js': 1,
};

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name === '__tests__' || e.name === 'changelog') continue; walk(p, out); }
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

describe('raw Object.keys(STORE_NAMES) uses never grow (active roster for user-visible lists)', () => {
  const root = path.resolve(__dirname, '../..');
  const counts = {};
  for (const f of walk(path.join(root, 'src'))) {
    const n = (fs.readFileSync(f, 'utf8').match(/Object\.keys\(STORE_NAMES\)/g) || []).length;
    if (n) counts[path.relative(root, f)] = n;
  }
  it('no file exceeds its ceiling and no new file adds one', () => {
    const over = Object.entries(counts).filter(([f, n]) => n > (CEILING[f] || 0)).map(([f, n]) => `${f}: ${n} > ${CEILING[f] || 0}`);
    expect(over).toEqual([]);
  });
  it('every MODULE-LEVEL roster constant is lazy -- views, features, engine, app, components; const/let/var (a frozen ALL_LOCS bakes 28 on a first-ever visit)', () => {
    const frozen = [];
    for (const dir of ['src/views', 'src/features', 'src/engine', 'src/app', 'src/components']) {
      for (const f of walk(path.join(root, dir))) {
        const src = fs.readFileSync(f, 'utf8');
        // column-0 declarations only: an indented one is inside a function/component and is evaluated per render.
        for (const m of src.matchAll(/^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*[^;\n]*\bactiveStoreLocs\(/gm)) {
          if (!/lazyRoster\(/.test(m[0])) frozen.push(path.relative(root, f) + ': ' + m[0]);
        }
      }
    }
    expect(frozen).toEqual([]);
  });
  it('the detector itself catches a frozen constant (self-check)', () => {
    const re = /^(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*[^;\n]*\bactiveStoreLocs\(/gm;
    expect('const ALL_LOCS = activeStoreLocs();'.match(re)).toBeTruthy();
    expect('let X = activeStoreLocs().map(l => l);'.match(re)).toBeTruthy();
    expect('  const inside = activeStoreLocs();'.match(re)).toBeNull();      // indented = per-render, fine
  });
});
