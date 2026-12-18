// @ts-nocheck
// v6.243: InfoIcon renders from engine/kb-index.js (key -> title) so the ~120 KB-gz article text in
// engine/knowledge-base.js can stay out of the startup payload. If someone adds/renames/removes a
// KB_ARTICLES entry without regenerating, an icon would silently vanish or show a stale tooltip.
import { describe, it, expect } from 'vitest';
import { KB_ARTICLES } from '../engine/knowledge-base.js';
import { KB_INDEX } from '../engine/kb-index.js';

describe('kb-index.js stays in sync with KB_ARTICLES', () => {
  it('has exactly the same keys and titles (fix: node scripts/gen-kb-index.mjs --write)', () => {
    const want = Object.fromEntries(Object.entries(KB_ARTICLES).map(([k, a]) => [k, a.title]));
    expect(KB_INDEX).toEqual(want);
  });
  it('forecast.js no longer carries the article text', async () => {
    const { readFileSync } = await import('fs');
    const src = readFileSync(new URL('../engine/forecast.js', import.meta.url), 'utf8');
    expect(src).not.toContain('KB_ARTICLES = {');
  });
});
