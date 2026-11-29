// @vitest-environment happy-dom
// @ts-nocheck
// Found during an EOM-routines review (2026-11-29, see memory/finding-eom-routines-tidy-
// 2026-11-29.md item 4): Data Manager's "↻ Sync" buttons for dar/ebos/fob/secevents dispatch
// qsrsoft-dar-pull.yml / qsrsoft-ebos-pull.yml / qsrsoft-pull.yml / qsrsoft-security-events-
// pull.yml — all four QSRSoft credential-login scrapers, schedule-paused since 2026-11-16 for
// compliance (CLAUDE.md's QSRSoft Operator Security Notice) but still workflow_dispatch-live
// (confirmed via the GitHub API). The row's own help text already said "schedule paused
// (compliance) — manual sync only" for each (PAUSED_DSFIELDS), but the button itself never
// honored that claim — clicking it would still run the real prohibited scrape.
//
// Fixed by disabling the dispatch for all four (not redirecting -- dar's own "proven" redirect,
// lifelenz_dar, turned out to need touching 3 different tables correctly in concert to avoid
// trading today's bug for a "polls a table that can never move, watches forever" one; ebos/
// secevents have no compliant alternative at all yet -- see the memory file for the full
// trace). lifelenz is untouched: not QSRSoft, never paused, still dispatches for real.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

function makeFakeSupabase() {
  const chain = {
    select: () => chain, order: () => chain, eq: () => chain, gte: () => chain, limit: () => chain,
    single: async () => ({ data: null, error: null }),
    then: (resolve) => resolve({ data: null, count: 0, error: null }),
  };
  return { from: () => chain };
}

let triggerSyncMock;
vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    get supabase() { return makeFakeSupabase(); },
    triggerSync: (...a) => triggerSyncMock(...a),
    loadQsrSecurityEventsCoverage: async () => ({ count: 0, coveredDays: 0, windowDays: 14, latestSync: null }),
    loadDataCompletenessIncidents: async () => [],
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { DataManagerPanel } = await import('../views/analytics.js');

let container, root;
beforeEach(() => {
  triggerSyncMock = vi.fn(async (wf) => ({ message: `${wf} sync started; data refreshes in ~10 min.` }));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

async function mount() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(DataManagerPanel, { ds: { loaded: true }, idbCoverage: {}, onClose: () => {} }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  });
}

function syncButtonFor(label) {
  const row = [...container.querySelectorAll('tr')].find(tr => tr.textContent.includes(label));
  expect(row, `row for "${label}" not found`).toBeTruthy();
  const btn = row.querySelector('button');
  expect(btn, `sync button for "${label}" not found`).toBeTruthy();
  return btn;
}

describe('DataManagerPanel — dar/ebos/fob/secevents Sync buttons are disabled, never dispatch the paused QSRSoft pulls', () => {
  it.each([
    ['QSRSoft Daily Activity', 'dar'],
    ['QSRSoft eBOS Purchases', 'ebos'],
    ['QSRSoft FOB Daily', 'fob'],
    ['QSRSoft Security Events', 'secevents'],
  ])('clicking %s\'s button never calls triggerSync(%s, ...)', async (label, wf) => {
    await mount();
    const btn = syncButtonFor(label);
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(triggerSyncMock).not.toHaveBeenCalledWith(wf, expect.anything());
    expect(triggerSyncMock).not.toHaveBeenCalled();
  });

  it('each disabled button shows a clear "paused for compliance" message, not a silent no-op', async () => {
    await mount();
    for (const label of ['QSRSoft Daily Activity', 'QSRSoft eBOS Purchases', 'QSRSoft FOB Daily', 'QSRSoft Security Events']) {
      await act(async () => { syncButtonFor(label).click(); await Promise.resolve(); });
      expect(container.textContent).toMatch(/Paused for QSRSoft compliance/);
    }
  });

  it('fob\'s message points to the manual-upload fallback; dar\'s names the automatic LifeLenz fallback; ebos/secevents are honest that neither exists', async () => {
    await mount();
    await act(async () => { syncButtonFor('QSRSoft FOB Daily').click(); await Promise.resolve(); });
    expect(container.textContent).toMatch(/upload the FOB Excel export manually/i);

    await act(async () => { syncButtonFor('QSRSoft Daily Activity').click(); await Promise.resolve(); });
    expect(container.textContent).toMatch(/fall back to LifeLenz DAR automatically/i);

    await act(async () => { syncButtonFor('QSRSoft eBOS Purchases').click(); await Promise.resolve(); });
    expect(container.textContent).toMatch(/no replacement source yet/i);

    await act(async () => { syncButtonFor('QSRSoft Security Events').click(); await Promise.resolve(); });
    expect(container.textContent).toMatch(/no replacement source yet/i);
  });

  it('regression guard: LifeLenz Schedule is untouched — its button still dispatches for real', async () => {
    await mount();
    const btn = syncButtonFor('LifeLenz Schedule');
    await act(async () => { btn.click(); await Promise.resolve(); });
    expect(triggerSyncMock).toHaveBeenCalledWith('lifelenz', {});
    expect(container.textContent).not.toMatch(/Paused for QSRSoft compliance/);
  });
});
