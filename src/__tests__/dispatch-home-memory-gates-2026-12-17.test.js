// @ts-nocheck
// White-screen incident 2026-12-17 (heap spike). Home's two biggest allocators no longer run while data is still arriving:
// the Scanner Pulse (scanAllPairsAsync since 6.244, ~600 MB of short-lived arrays) waits for allStreamsReady plus a 3 s settle, and weekProjections
// (189 forecastDay calls) waits for homeReady -- the tile that reads it is already gated on homeReady.
// Rendered through the real AtAGlance (a revert of the call-site gating is detected), not just a source scan.
// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { readFileSync } from 'fs';

vi.mock('../lib/supabase.js', async (importOriginal) => ({ ...(await importOriginal()), supabase: null }));
const scan = vi.hoisted(() => vi.fn(() => ({ results: [] })));
vi.mock('../engine/signal-registry.js', async (importOriginal) => ({ ...(await importOriginal()), scanAllPairsAsync: scan }));
const { AtAGlance } = await import('../views/at-a-glance.js');
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const NOOP = () => {};
const recent = n => new Date(Date.now() - n * 864e5);
const props = (extra) => ({ stores: [{ loc: '3708' }], settings: { weekStartDay: 3 }, userEvents: [], lockedProjections: {}, dateRange: { s: recent(10), e: recent(1) },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP, onOpenPVSA: NOOP, onOpenBrief: NOOP, onOpenModal: NOOP, onNav: NOOP, viewAsAltitude: 'district',
  ds: { loaded: true, qsrActSummaryRows: [{ loc: '3708', date: recent(1), sales: 1000 }], laborRows: [] }, ...extra });

describe('Scanner Pulse waits for Home to settle', () => {
  it('does not scan while streams are still arriving; scans (once) after allStreamsReady + the settle delay', async () => {
    scan.mockClear(); window.__MF_SCANNER_PULSE_DELAY_MS = 1500;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const c = document.createElement('div'); document.body.appendChild(c); const root = createRoot(c);
    await act(async () => { root.render(React.createElement(AtAGlance, props({ allStreamsReady: false }))); });
    await act(async () => { await wait(1500); });
    expect(scan).not.toHaveBeenCalled();
    await act(async () => { root.render(React.createElement(AtAGlance, props({ allStreamsReady: true }))); });
    await act(async () => { await wait(600); });
    expect(scan).not.toHaveBeenCalled();                      // the settle delay has not elapsed
    for (let i = 0; i < 40 && !scan.mock.calls.length; i++) await act(async () => { await wait(250); });
    expect(scan).toHaveBeenCalledTimes(1);
    act(() => root.unmount()); c.remove();
  }, 20000);
});

describe('weekProjections waits for homeReady (source guard -- the memo is internal)', () => {
  const SRC = readFileSync('src/views/at-a-glance.js', 'utf8');
  it('returns null before homeReady and recomputes when it flips', () => {
    expect(SRC).toMatch(/if\(!homeReady\|\|!ds\|\|!ds\.loaded\|\|!stores\|\|!stores\.length\)return null;/);
    expect(SRC).toMatch(/\}\),\[homeReady,ds\?\.laborRows\?\.length,ds\?\.qsrActSummaryRows\?\.length,ds\?\.forecastWeekCache\?\.length,stores,settings,userEvents\]\);/);
  });
});

// -- stream-freshness: the per-array max-date cache must answer exactly like the full scan --
describe('streamFreshness latest-date cache is exact', () => {
  it('same latestDate as a fresh scan, including future-dated rows, growth in place, and a replaced array', async () => {
    const { streamFreshness, STREAMS } = await import('../engine/stream-freshness.js');
    const field = STREAMS[0].dsField;
    const now = new Date('2026-12-17T12:00:00Z');
    const mk = (n, lastDay) => Array.from({ length: n }, (_, i) => ({ loc: '1', date: new Date(Date.UTC(2026, 10, 1 + (i % lastDay))) }));
    const rows = mk(500, 30);
    const get = r => streamFreshness({ [field]: r }, now).find(x => x.dsField === field || x.key === STREAMS[0].key);
    const a = get(rows), a2 = get(rows);
    expect(a2.latestDate).toEqual(a.latestDate);
    rows.push({ loc: '1', date: new Date(Date.UTC(2026, 11, 16)) });            // grown in place: not served stale
    expect(get(rows).latestDate.getTime()).toBe(Date.UTC(2026, 11, 16));
    rows.push({ loc: '1', date: new Date(Date.UTC(2027, 5, 1)) });              // a FUTURE row must still be ignored (asOf filter)
    expect(get(rows).latestDate.getTime()).toBe(Date.UTC(2026, 11, 16));
    expect(get(mk(500, 10)).latestDate.getTime()).toBe(Date.UTC(2026, 10, 10)); // a replaced array
  });
});
