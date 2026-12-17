// @vitest-environment happy-dom
// @ts-nocheck
// Ratchet: panels that still pick their own green/yellow/red (card req-1797474900005, 2026-12-17).
// The scoring rulebook (src/engine/scoring-rulebook.js) is the one place that answers "what color is this
// number against its target". Every panel moved onto it takes lines off this count; the ceiling only goes
// DOWN. Lower it in the same change that moves a panel. Never raise it.
//
// What counts as "its own coloring" (heuristic, per source line, comments skipped, files under src/views,
// src/features, src/components):
//   A. a line with a comparison (< > <= >=), a ternary '?', a status color (#10b981 #34d399 #ef4444 #f59e0b
//      or a --good/--warn/--crit token, or a green/yellow/red dot emoji) AND a target-looking name
//      (tgt, target, tFOB*, tOepe, tLabor*, ...);
//   B. a call to tolStatus( (the tolerance-times-two bands) outside the engine;
//   C. a call to bandFromGap( (the retired Patch Heatmap gap scale).
// It will not see every way to color a number (a tile that picks a color from a score rather than a target is
// invisible to it), so a falling count proves progress, not completeness. Files moved so far: Patch Heatmap,
// and the At A Glance Labor, Service and FOB tiles with their drill-down.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const TARGET = /\b(tgt|tgts|target|laborTgt|tFOB\w*|tOepe|tLabor\w*|tPark|tKvst|tR2p|tTpph)\b/i;
const STATUS = /(#10b981|#34d399|#ef4444|#f59e0b|var\(--(good|warn|crit)(-fill)?\))/;
const DOT = /[\u{1F7E2}\u{1F7E1}\u{1F534}]/u;
const CMP = /[<>]=?/;
export function isOwnColoringLine(l) {
  if (/^\s*(\/\/|\*)/.test(l)) return false;
  if (CMP.test(l) && l.includes('?') && (STATUS.test(l) || DOT.test(l)) && TARGET.test(l)) return true;
  return /\btolStatus\(/.test(l) || /\bbandFromGap\(/.test(l);
}

const ROOT = path.resolve(__dirname, '..');
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}
export function countOwnColoring() {
  const per = {};
  let lines = 0;
  for (const sub of ['views', 'features', 'components']) {
    const d = path.join(ROOT, sub);
    if (!fs.existsSync(d)) continue;
    for (const f of walk(d)) {
      const n = fs.readFileSync(f, 'utf8').split('\n').filter(isOwnColoringLine).length;
      if (n) { per[path.relative(ROOT, f)] = n; lines += n; }
    }
  }
  return { lines, files: Object.keys(per).length, per };
}

// Before this change (origin/main at v6.197): 41 lines in 10 files. After the first moves: 25 lines in 8 files.
const CEILING_LINES = 25;
const CEILING_FILES = 8;

describe('ratchet: panels doing their own target coloring', () => {
  const c = countOwnColoring();
  it('line count does not exceed the ceiling (lower it when you move a panel)', () => {
    expect(c.lines, JSON.stringify(c.per)).toBeLessThanOrEqual(CEILING_LINES);
  });
  it('file count does not exceed the ceiling', () => {
    expect(c.files).toBeLessThanOrEqual(CEILING_FILES);
  });
  it('the moved files are clean', () => {
    expect(c.per['views/patch-heatmap.js']).toBeUndefined();
    expect(c.per['views/at-a-glance.js']).toBeUndefined();
  });
  it('the moved files really call the rulebook (not just stopped matching the detector)', () => {
    for (const f of ['views/patch-heatmap.js', 'views/at-a-glance.js']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
      expect(src, f).toMatch(/from '\.\.\/engine\/scoring-rulebook\.js'/);
      expect(src, f).toMatch(/scoreColor\(/);
    }
  });
  it('the detector still catches each pattern (a broken regex must not read as zero)', () => {
    expect(isOwnColoringLine("const c = v <= tgt ? '#10b981' : 'var(--crit)';")).toBe(true);
    expect(isOwnColoringLine("dot: x > target ? '🔴' : '🟢'")).toBe(true);
    expect(isOwnColoringLine('const s = tolStatus(cur, off, tol, dir);')).toBe(true);
    expect(isOwnColoringLine('band: bandFromGap(g, 27)')).toBe(true);
    expect(isOwnColoringLine("// v <= tgt ? '#10b981' : 'x'")).toBe(false);
    expect(isOwnColoringLine("const c = SCORE_CSS[scoreColor({ metric, actual, target })]")).toBe(false);
  });
});
