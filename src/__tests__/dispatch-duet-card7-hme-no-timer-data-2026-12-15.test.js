// @vitest-environment happy-dom
// @ts-nocheck
// Duet "third check" card 7 (2026-12-15, v6.150) — hme_dt_daily has no rows for 35242 Cottondale,
// 37566 Mossy Head or 44689 Lindsay. MEASURED (service role, Supabase REST, 2026-12-15): the table
// holds exactly 24 stores on every one of the 33 days 2026-11-13 → 2026-12-15, and those three
// stores have NEVER had a row; the latest hme-cloud-pull.yml run log reads "24 store row(s) in
// dashboard response ... 24/24 stores had at least one row upserted" — the script writes whatever
// HME's getDashboardData returns with no filter of its own, so this is not a pull bug. The panel
// consequence is what this file covers: the Speed of Service "HME Cloud — DT Timer" strip listed
// 24 stores and said nothing about the other three, so a reader could not tell "no timer data" from
// "the strip forgot this store" (or from a store quietly left out of an average).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

const dtRow = { loc: '10422', dt: '2026-11-10', hour_slot: '11:00', dt_untilserve: 150000, dt_untilstore: 150000, dt_heldtime: 0, dt_trans_cnt: 10 };
vi.mock('../lib/supabase.js', () => ({ loadCustomLocationGroups: async () => [], loadDtHistory: () => Promise.resolve([dtRow]) }));
const { DTSpeedOfServicePanel } = await import('../views/dt-speedofservice.js');
const { summarizeHmeCoverage, padLoc } = await import('../../scripts/hme-cloud-pull.mjs');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('HME strip labels a store HME returns nothing for as "no timer data"', () => {
  let container, root;
  afterEach(() => { act(() => { root.unmount(); }); container.remove(); });
  async function render(ds, stores) {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(React.createElement(DTSpeedOfServicePanel, { stores, ds, onClose: () => {} })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  }
  const row = (loc, rank) => ({ loc, date: new Date(2026, 11, 14), storeRank: rank, cars: 500 + rank, avgSeconds: 140 + rank, pct: 90 });

  it('lists each in-scope store with no HME row, by name, with "no timer data" — not silently absent', async () => {
    await render({ hmeDtRows: [row('10422', 1), row('3708', 2)] }, [{ loc: '10422' }, { loc: '3708' }, { loc: '35242' }, { loc: '37566' }, { loc: '44689' }]);
    const text = container.textContent;
    expect(text).toContain('HME Cloud — DT Timer');
    expect((text.match(/no timer data/g) || []).length).toBe(3);
    expect(text).toContain('Cottondale');
    expect(text).toContain('Mossy Head');
    expect(text).toMatch(/Lindsay/);
  });
  it('a store HME does return is NOT labelled, and its numbers are untouched', async () => {
    await render({ hmeDtRows: [row('10422', 1)] }, [{ loc: '10422' }]);
    expect(container.textContent).not.toContain('no timer data');
    expect(container.textContent).toContain('501');
  });
  it('the strip still renders nothing at all when HME has returned nothing for anyone (unchanged)', async () => {
    await render({ hmeDtRows: [] }, [{ loc: '35242' }]);
    expect(container.textContent).not.toContain('HME Cloud — DT Timer');
  });
});

describe('summarizeHmeCoverage — the pull script\'s own diagnosis of WHY a store is missing', () => {
  const expected = ['3708', '35242', '37566', '44689', '18213'];
  it('classifies a store missing from the dashboard as "in HME\'s directory (N timer devices)" vs "not in HME at all"', () => {
    const cov = summarizeHmeCoverage({
      dashboardRows: [{ storeNumber: '3708' }],
      directory: [
        { Store_Number: '3708', Store_Name: 'Ardmore', Device_Details: [{}] },
        { Store_Number: '35242', Store_Name: null, Device_Details: [] },
        { Store_Number: '37566', Store_Name: 'Mossy Head', Device_Details: [{}, {}] },
      ],
      expected,
    });
    expect(cov.inDashboard).toEqual(['3708']);
    expect(cov.inDirectoryNotDashboard).toEqual([
      { store: '35242', name: null, timerDevices: 0 },
      { store: '37566', name: 'Mossy Head', timerDevices: 2 },
    ]);
    expect(cov.notInHmeAtAll.sort()).toEqual(['18213', '44689']);
  });
  it('normalizes HME\'s bare numbers and Meridian\'s zero-padded locs to the same store', () => {
    expect(padLoc('35242')).toBe('0035242');
    const cov = summarizeHmeCoverage({ dashboardRows: [{ storeNumber: '0003708' }], directory: [], expected: ['3708'] });
    expect(cov.inDashboard).toEqual(['3708']);
  });
});

describe('review S1: the coverage diagnosis can never delay or block the pull', () => {
  const SRC = readFileSync(process.cwd() + '/scripts/hme-cloud-pull.mjs', 'utf8');
  it('runs AFTER the upsert, not before it', () => {
    expect(SRC.indexOf('await upsertRows(rows)')).toBeGreaterThan(0);
    expect(SRC.indexOf('Coverage diagnosis')).toBeGreaterThan(SRC.indexOf('await upsertRows(rows)'));
  });
  it('both diagnostic fetches (getAllStores and the hidePreconfiguredDevices=0 probe) carry their own timeout', () => {
    expect((SRC.match(/AbortSignal\.timeout\(HME_DIAG_TIMEOUT_MS\)/g) || []).length).toBe(2);
    const getAll = SRC.slice(SRC.indexOf('async function getAllStores'), SRC.indexOf('const _bareStore'));
    expect(getAll).toContain('AbortSignal.timeout(HME_DIAG_TIMEOUT_MS)');
    const probe = SRC.slice(SRC.indexOf('const probeUrl'), SRC.indexOf('coverage diagnosis skipped'));
    expect(probe).toContain('AbortSignal.timeout(HME_DIAG_TIMEOUT_MS)');
  });
});
