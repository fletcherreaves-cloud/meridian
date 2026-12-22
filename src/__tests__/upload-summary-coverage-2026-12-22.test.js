// @vitest-environment happy-dom
// @ts-nocheck
// The Upload summary shows the dates and store count a file loaded, so a one-store Daily Activity export (owner,
// 2026-12-22) is obvious. The helper is tested directly; the window is rendered; App.js's wiring is checked at its call site.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { addCoverage, describeCoverage } from '../lib/upload-coverage.js';
import { checkDarUploadShape } from '../engine/dar-upload-check.js';
import { UploadSummaryModal } from '../app/App.js';

const cov = (...pairs) => addCoverage(new Map(), pairs.map(([date, loc]) => ({ date, loc })));
const say = (m) => describeCoverage(m, { thisYear: 2026 });

describe('describeCoverage', () => {
  it('one day: names the date and counts stores once, padded or not', () => {
    expect(say(cov(['2026-12-22', '0003708'], ['2026-12-22', '3708']))).toBe('Dec 22 · 1 store');
    expect(say(cov(['2026-12-22', '3708'], [new Date('2026-12-22T00:00:00Z'), '5183']))).toBe('Dec 22 · 2 stores');
  });
  it('ranges, gaps, month and year changes', () => {
    expect(say(cov(['2026-12-20', '1'], ['2026-12-21', '1'], ['2026-12-22', '1']))).toBe('Dec 20-22 · 1 store');
    expect(say(cov(['2026-12-18', '1'], ['2026-12-22', '1']))).toBe('2 days, Dec 18-22 · 1 store');
    expect(say(cov(['2026-11-30', '1'], ['2026-12-01', '1']))).toBe('Nov 30-Dec 1 · 1 store');
    expect(say(cov(['2025-12-31', '1'], ['2026-01-01', '1']))).toBe('Dec 31, 2025-Jan 1, 2026 · 1 store');
    expect(say(cov(['2025-12-31', '1']))).toBe('Dec 31, 2025 · 1 store');
  });
  it('a short day among full ones is not averaged away', () => {
    expect(say(cov(['2026-12-21', '1'], ['2026-12-21', '2'], ['2026-12-22', '1']))).toBe('Dec 21-22 · 1-2 stores a day');
  });
  it('nothing dated gives nothing', () => {
    expect(say(cov([null, '1'], ['Dec 2026', '1'], ['2026-12-22', null]))).toBe('');
  });
  it('a held-back hourly store-day is not counted as loaded', () => {
    const p = (n) => String(n).padStart(2, '0');
    const full = Array.from({ length: 96 }, (_, i) => ({ loc: '3708', date: '2026-12-22', hour: `${p(4 + Math.floor((i + 1) / 4))}:${p(((i + 1) % 4) * 15)}` }));
    const hourly = Array.from({ length: 24 }, (_, i) => ({ loc: '5183', date: '2026-12-22', hour: `${p(5 + i)}:00` }));
    expect(say(addCoverage(new Map(), checkDarUploadShape([...full, ...hourly]).ok))).toBe('Dec 22 · 1 store');
  });
});

describe('the Upload summary window', () => {
  const text = async (lines) => {
    const c = document.createElement('div'); document.body.appendChild(c);
    await act(async () => { createRoot(c).render(React.createElement(UploadSummaryModal, { report: { received: 1, loaded: 1, lines }, onClose: () => {} })); });
    return c.textContent;
  };
  it('shows the date and store count; months still win; a dash only when there is neither', async () => {
    expect(await text([{ label: 'Daily Activity Report (Qtr Hourly)', files: 1, months: [], coverage: 'Dec 22 · 1 store' }])).toContain('Dec 22 · 1 store');
    expect(await text([{ label: 'Voice', files: 1, months: ['Nov 2026'], coverage: '' }])).toContain('Nov 2026');
    expect(await text([{ label: 'Other', files: 1, months: [], coverage: '' }])).toContain('—');
  });
  it('App.js builds the line from the rows that loaded', () => {
    const src = readFileSync(join(process.cwd(), 'src/app/App.js'), 'utf8');
    expect(src).toMatch(/for\(const _rows of \[_darChk\.ok,/);
    expect(src).toMatch(/loaded\.push\(\{name:file\.name,type,coverage:_coverage,/);
    expect(src).toMatch(/coverage:describeCoverage\(g\.coverage\)/);
  });
});
