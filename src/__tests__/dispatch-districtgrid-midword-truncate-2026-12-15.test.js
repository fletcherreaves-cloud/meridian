// @vitest-environment happy-dom
// @ts-nocheck
// Item 9, UI/UX review 2026-12-15: "District View alert text gets cut off mid-word." Root
// cause: store-dash.js's StoreCard truncated a finding's text with a bare `.slice(0, 35)` — a
// hard character cut with zero regard for word boundaries. New shared `truncateAtWord`
// (src/utils/fmt.js) cuts at the last space before the limit instead.
import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { StoreCard } from '../views/store-dash.js';
import { truncateAtWord } from '../utils/fmt.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('truncateAtWord — pure helper', () => {
  it('cuts at a word boundary, never mid-word, when a space is available before the limit', () => {
    // 35-char hard cut of this sentence used to land inside "averaging", producing "...aver...".
    const s = 'Cash Over/Short averaging 2.29% of sales. Exceeds 0.5% threshold.';
    const out = truncateAtWord(s, 35);
    expect(out.endsWith('...')).toBe(true);
    const beforeDots = out.slice(0, -3);
    expect(s.startsWith(beforeDots)).toBe(true);
    // The character right after the cut, in the ORIGINAL string, must be a word boundary
    // (a space) — i.e. the cut did not land inside a word.
    expect(s[beforeDots.length]).toBe(' ');
  });

  it('short strings pass through unchanged', () => {
    expect(truncateAtWord('short', 35)).toBe('short');
  });

  it('a single token longer than the whole limit still gets cut (no infinite-length fallback)', () => {
    const long = 'x'.repeat(50);
    const out = truncateAtWord(long, 35);
    expect(out.length).toBeLessThan(long.length);
    expect(out.endsWith('...')).toBe(true);
  });
});

let container, root;
afterEach(() => {
  if (root) act(() => root.unmount());
  container?.remove();
  container = root = null;
});
function render(el) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(el));
}

describe('StoreCard (District View) — alert text no longer ends mid-word', () => {
  const store = {
    loc: '10422', name: 'Atoka', p: {}, t: {}, opsScore: 60, ctrlScore: 55,
    vel: null, pSales: 50000, pLY: 48000, gm: null,
    findings: [{ t: 'crit', m: 'CRITICAL — CASH INTEGRITY: Cash Over/Short averaging 2.29% of sales. Exceeds threshold.' }],
  };

  it('renders the truncated finding text without a mid-word cut', () => {
    render(React.createElement(StoreCard, { store, onSelect: () => {} }));
    const text = container.textContent;
    expect(text).toContain('Critical');
    // The old bug: slice(0,35) on "Cash Over/Short averaging 2.29% of sales. Exceeds threshold."
    // (after stripping the "CRITICAL — " prefix) landed inside "averaging", rendering "aver...".
    expect(text).not.toMatch(/aver\.\.\./);
  });
});
