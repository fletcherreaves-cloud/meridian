// @vitest-environment happy-dom
// @ts-nocheck
// "Re-check pending" (owner-approved 2026-12-18): a yellow morning row whose flagged data has since
// been uploaded shows a muted badge instead of amber. Real-shaped row = the 2026-12-18 claude_data_health row.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const state = { rows: [], uploads: [] };
vi.mock('../lib/supabase.js', () => ({
  supabase: null,
  loadClaudeDataHealthRows: async () => state.rows,
  loadUploadArrivals: async () => state.uploads,
}));

const { computeBadge, uploadsAfterCheck, needsUploadCheck } = await import('../engine/data-health-badge.js');
const { DataHealthBadge } = await import('../components/DataHealthBadge.js');

const NOW = new Date('2026-12-18T20:30:00Z'); // 2:30 PM CT, business date 2026-12-18
const isoAgo = n => new Date(NOW.getTime() - n * 864e5).toISOString();
const GREEN_DS = { loaded: true, lifelenzAttendanceRows: [{ date: isoAgo(0) }] };
const STALE_DS = { loaded: true, lifelenzAttendanceRows: [{ date: isoAgo(8) }] };
const row = (over = {}) => ({
  business_date: '2026-12-18', status: 'yellow', headline: 'Dec 17 sales are only partly in',
  checked_at: '2026-12-18T16:51:47.263Z',
  checks: [
    { name: 'stores', result: 'warn', note: '26 of 27 have data; 1 store shows no sales or speed in MyQSRSoft' },
    { name: 'speed', result: 'pass', note: 'OEPE matches MyQSRSoft for all 26 stores with data' },
    { name: 'sales', result: 'warn', note: 'Dec 17 has only the mid-day upload so far' },
    { name: 'feeds', result: 'warn', note: 'speed through Dec 17; daily sales through Dec 16' },
  ], ...over,
});
const AFTER = [{ key: 'dar_rows', at: '2026-12-18T18:04:14.548Z' }, { key: 'ops_sales_daily', at: '2026-12-18T18:04:21.168Z' }];
const BEFORE = [{ key: 'dar_rows', at: '2026-12-18T15:00:00Z' }, { key: 'ops_sales_daily', at: '2026-12-18T15:00:00Z' }];

describe('computeBadge Re-check pending', () => {
  it('yellow row + green app + upload after checked_at -> muted "Re-check pending"', () => {
    const b = computeBadge({ ds: GREEN_DS, rows: [row()], now: NOW, uploads: AFTER });
    expect(b.label).toBe('Re-check pending'); expect(b.tone).toBe('muted'); expect(b.status).toBe('recheck');
    expect(b.checks).toHaveLength(4); expect(b.headline).toBe('Dec 17 sales are only partly in'); // morning findings kept
    expect(b.recheckLine).toContain('Daily Activity Report and Operations Report sales');
    expect(b.recheckLine).toContain('12:04 PM CT');
    expect(b.recheckLine).toContain('Claude re-checks at 3:30 PM CT, or ask it to re-run.');
  });
  it('upload BEFORE checked_at -> stays amber', () => {
    const b = computeBadge({ ds: GREEN_DS, rows: [row()], now: NOW, uploads: BEFORE });
    expect(b.label).toBe('Check data'); expect(b.tone).toBe('warn'); expect(b.recheck).toBe(null);
  });
  it('red row stays red even with a later upload', () => {
    const b = computeBadge({ ds: GREEN_DS, rows: [row({ status: 'red' })], now: NOW, uploads: AFTER });
    expect(b.label).toBe('Data issue'); expect(b.tone).toBe('crit');
  });
  it('only LifeLenz updated (not an upload stream) -> stays amber', () => {
    const b = computeBadge({ ds: GREEN_DS, rows: [row()], now: NOW, uploads: [{ key: 'lifelenz', at: '2026-12-18T20:00:00Z' }, { key: 'lifelenzDar', at: '2026-12-18T20:00:00Z' }] });
    expect(b.label).toBe('Check data');
  });
  it('a re-run row (checked_at after the upload) wins: no pending', () => {
    const b = computeBadge({ ds: GREEN_DS, rows: [row({ checked_at: '2026-12-18T20:31:00Z' })], now: NOW, uploads: AFTER });
    expect(b.label).toBe('Check data');
  });
  it('app freshness not green -> not muted', () => {
    const b = computeBadge({ ds: STALE_DS, rows: [row()], now: NOW, uploads: AFTER });
    expect(b.label).not.toBe('Re-check pending');
  });
  it('a yellow row that flagged nothing an upload can fix is not muted', () => {
    const r = row({ checks: [{ name: 'something-else', result: 'warn', note: 'x' }] });
    expect(uploadsAfterCheck(r, AFTER)).toEqual([]);
  });
  it('no row -> unchanged behavior', () => {
    const b = computeBadge({ ds: GREEN_DS, rows: [], now: NOW, uploads: AFTER });
    expect(b.label).toBe('Not checked yet'); expect(b.recheck).toBe(null);
  });
  it('green row unchanged', () => {
    expect(computeBadge({ ds: GREEN_DS, rows: [row({ status: 'green', checks: [] })], now: NOW, uploads: AFTER }).label).toBe('Data checked');
  });
  it('needsUploadCheck only for a yellow row today', () => {
    expect(needsUploadCheck([row()], NOW)).toBe(true);
    expect(needsUploadCheck([row({ status: 'green' })], NOW)).toBe(false);
    expect(needsUploadCheck([row({ business_date: '2026-12-17' })], NOW)).toBe(false);
  });
});

describe('DataHealthBadge component', () => {
  let container, root;
  afterEach(() => { act(() => root?.unmount()); container?.remove(); vi.useRealTimers(); });
  it('renders the muted pill and the popover line from the loader', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW);
    state.rows = [row()]; state.uploads = AFTER;
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(React.createElement(DataHealthBadge, { ds: GREEN_DS, role: 'admin' })); });
    for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); await new Promise(r => setTimeout(r, 0)); });
    expect(container.querySelector('[data-data-health]').getAttribute('data-data-health')).toBe('recheck');
    expect(container.textContent).toContain('Re-check pending');
    await act(async () => { container.querySelector('button').click(); });
    for (let i = 0; i < 40; i++) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
    expect(document.body.querySelector('[data-recheck-line]').textContent).toContain('3:30 PM CT');
  });
});
