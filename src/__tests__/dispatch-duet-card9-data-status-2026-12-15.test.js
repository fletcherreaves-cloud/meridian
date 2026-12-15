// @vitest-environment happy-dom
// @ts-nocheck
// Duet "third check" card 9 (2026-12-15, v6.150) — data status messages.
//   (a) District View "Data Status: Stale (Daily Glimpse (email))" with a tooltip saying the stream
//       "is an unknown amount of time (no usable date on record) old", and the named stale source
//       changing between loads (LifeLenz on load 1, Daily Glimpse on load 2) with nothing wrong.
//       Root cause: streamFreshness() treated an EMPTY array — "this stream's fetch has not landed
//       yet" while App.js is still filling ds — the same as "this stream has never delivered a date"
//       (staleDays=Infinity, crit), so whichever stream's array happened to still be empty at that
//       render got named, and the phrase came from dropping Infinity into "<label> is X old".
//   (b) the red banner "1 page(s) failed to load across 1 source(s): squadle_checklist_records.
//       Figures from this source are UNDERSTATED — reload before acting on them." on every load.
//       Root cause (measured, role authenticated, statement_timeout=8s): the loader asked for 1,000
//       rows per page of a table whose rows average ~88 KB compressed / ~400 KB as JSON, so every
//       page timed out (57014) identically on every retry.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { streamFreshness, worstStream, staleAgeText, staleSentence } from '../engine/stream-freshness.js';
import { plainSourceName, dataIncompleteMessage } from '../lib/data-source-names.js';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NOW = new Date('2026-12-15T18:00:00Z');
const fresh = d => [{ loc: '3708', date: new Date(d), updatedAt: new Date(d).toISOString() }];
const FRESH_DS = {
  qsrActSummaryRows: fresh('2026-12-14T12:00:00Z'), salesLedgerRows: fresh('2026-12-14T12:00:00Z'),
  glimpseRows: fresh('2026-12-14T12:00:00Z'), cashRows: fresh('2026-12-14T12:00:00Z'),
  schedRows: fresh('2026-12-14T12:00:00Z'),
};

describe('streamFreshness — an empty array is "not landed yet" while ds.streamsLoading, not "no date ever"', () => {
  it('a still-empty stream is skipped (no verdict) while the startup tiers are loading', () => {
    const ds = { ...FRESH_DS, glimpseRows: [], schedRows: [], streamsLoading: true };
    const keys = streamFreshness(ds, NOW).map(s => s.key);
    expect(keys).not.toContain('glimpse');
    expect(keys).not.toContain('lifelenz');
  });
  it('the SAME empty stream is reported once loading has settled — as "no date received yet", never "an unknown amount of time"', () => {
    const ds = { ...FRESH_DS, glimpseRows: [], streamsLoading: false };
    const g = streamFreshness(ds, NOW).find(s => s.key === 'glimpse');
    expect(g.staleDays).toBe(Infinity);
    expect(staleAgeText(g)).toBe('no date received yet');
    expect(staleSentence(g, 'old')).toBe('has no date received yet');
    expect(staleSentence(g, 'old')).not.toMatch(/unknown amount/i);
  });
  it('the named source does NOT change between two loads that differ only in which stream was still empty (the reported flip)', () => {
    // Load 1: LifeLenz still empty. Load 2: Daily Glimpse still empty. Nothing is actually wrong.
    const load1 = { ...FRESH_DS, schedRows: [], streamsLoading: true };
    const load2 = { ...FRESH_DS, glimpseRows: [], streamsLoading: true };
    expect(worstStream(load1, NOW)?.key ?? null).toBe(worstStream(load2, NOW)?.key ?? null);
    expect(worstStream(load1, NOW)).toBeNull();
  });
  it('a non-empty array whose dates are all unusable is still reported even while loading (that is real, not "not landed")', () => {
    const ds = { ...FRESH_DS, schedRows: [{ loc: '3708', updatedAt: null }], streamsLoading: true };
    expect(streamFreshness(ds, NOW).find(s => s.key === 'lifelenz').staleDays).toBe(Infinity);
  });
  it('the flag is opt-in: a ds without it keeps the old strict behaviour (every other caller/test unchanged)', () => {
    const ds = { ...FRESH_DS, glimpseRows: [] };
    expect(streamFreshness(ds, NOW).find(s => s.key === 'glimpse').staleDays).toBe(Infinity);
  });
});

describe('staleSentence — names the source, how old, and the last good date', () => {
  it('finite staleness reads "is N days old (last good data Dec 12)"', () => {
    const ds = { ...FRESH_DS, salesLedgerRows: fresh('2026-12-02T12:00:00Z') };
    const f = streamFreshness(ds, NOW).find(s => s.key === 'salesLedger');
    const text = staleSentence(f, 'old');
    expect(text).toMatch(/^is \d+ days old \(last good data Dec 2\)$/);
  });
  it('no text any call site builds contains the phrase "unknown amount of time"', () => {
    for (const f of [{ staleDays: Infinity, latestDate: null }, { staleDays: 3, staleHours: 70, latestDate: new Date('2026-12-12T00:00:00Z') }]) {
      expect(staleAgeText(f)).not.toMatch(/unknown amount/i);
      expect(staleSentence(f)).not.toMatch(/unknown amount/i);
    }
  });
});

describe('At-A-Glance renders the same sentences (real component, not just the engine)', () => {
  let container, root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });
  const NOOP = () => {};
  async function render(ds) {
    const now = new Date();
    const props = { stores: [{ loc: '3708' }], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {},
      dateRange: { s: new Date(now.getTime() - 10 * 864e5), e: now }, onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
      onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP };
    act(() => { root.render(React.createElement(AtAGlance, { ...props, ds })); });
  }
  it('while loading, an empty stream is not named at all; after settling, it reads "has no date received yet" — never "unknown amount of time"', async () => {
    const now = new Date();
    const base = { loaded: true, qsrActSummaryRows: [{ loc: '3708', date: now, sales: 1000 }], lifelenzDarRows: [{ loc: '3708', updatedAt: now.toISOString() }], schedRows: [{ loc: '3708', date: now }] };
    await render({ ...base, glimpseRows: [], streamsLoading: true });
    expect(container.textContent).not.toContain('Daily Glimpse');
    act(() => { root.unmount(); }); root = createRoot(container);
    await render({ ...base, glimpseRows: [], streamsLoading: false });
    expect(container.textContent).toMatch(/Daily Glimpse[^.]*has no date received yet/);
    expect(container.textContent).not.toMatch(/unknown amount of time/i);
  }, 30000);
});

describe('the data-incomplete banner speaks plain words and never shows a table name', () => {
  it('plainSourceName: the squadle table reads "checklist"; no raw snake_case ever comes back', () => {
    expect(plainSourceName('squadle_checklist_records')).toBe('checklist');
    expect(plainSourceName('hme_dt_daily')).toBe('drive-thru timer');
    for (const label of ['qsr_forms_completion', 'lifelenz_employee_roster', 'eom_count_status', 'qsr act summary (rollup table)', 'salesLedger', 'some_unmapped_table_rows']) {
      expect(plainSourceName(label)).not.toMatch(/_/);
    }
  });
  it('one source: "Some checklist data didn\'t load, so checklist numbers may be low."', () => {
    const msg = dataIncompleteMessage([{ label: 'squadle_checklist_records' }]);
    expect(msg).toContain("Some checklist data didn't load, so checklist numbers may be low.");
    expect(msg).not.toMatch(/squadle_checklist_records|page\(s\)|source\(s\)|UNDERSTATED/);
    expect(msg).toContain('Retrying automatically');
  });
  it('a source nothing retries does not promise a retry', () => {
    expect(dataIncompleteMessage([{ label: 'dar_rows' }])).not.toContain('Retrying automatically');
  });
  it('several sources join in plain words', () => {
    expect(dataIncompleteMessage([{ label: 'squadle_checklist_records' }, { label: 'hme_dt_daily' }]))
      .toContain("Some checklist and drive-thru timer data didn't load, so those numbers may be low.");
  });

  it('the real banner component renders that sentence from a real mf:data-error event, and clears when the source recovers', async () => {
    const { DataErrorBanner } = await import('../app/shell.js');
    const container = document.createElement('div'); document.body.appendChild(container);
    const r = createRoot(container);
    act(() => { r.render(React.createElement(DataErrorBanner)); });
    act(() => { window.dispatchEvent(new CustomEvent('mf:data-error', { detail: { label: 'squadle_checklist_records', failed: 1, total: 1, detail: 'x' } })); });
    expect(container.textContent).toContain("Some checklist data didn't load, so checklist numbers may be low.");
    expect(container.textContent).not.toContain('squadle_checklist_records');
    act(() => { window.dispatchEvent(new CustomEvent('mf:data-error-clear', { detail: { label: 'squadle_checklist_records' } })); });
    expect(container.textContent).not.toContain("didn't load");
    act(() => { r.unmount(); }); container.remove();
  });
});

