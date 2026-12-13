// @vitest-environment happy-dom
// @ts-nocheck
// #171/#366 — panel-level verification bar (dispatch15). Both existing stream-freshness.test.js
// cases call streamFreshness/worstStream directly and would pass even if the panel never called
// worstStream at all — this test renders the actual panel and asserts the checklist item text
// appears, which is the half the user actually sees.
//
// MEASURED, not assumed (CLAUDE.md's standing rule): the dispatch's specific diagnosis was that
// autoItems's old useMemo dep array (`[ds?.laborRows?.length, allLocs, settings,
// lockedProjections]`) tracked only laborRows, so the checklist "computes once... and never
// revisits" when an ops/email stream updates without laborRows changing. Tested that literally —
// stashed this fix, ran this exact test against the pre-fix code with laborRows held constant
// across both renders — and it PASSED. Root cause: `allLocs` (`(stores||[]).filter().map()`,
// same line the old dep array read from) is a brand-new array on every single render regardless
// of any dep's content, so `Object.is(prevAllLocs, allLocs)` is false on every render and the
// memo recomputes unconditionally — the laborRows-only tracking was never actually the
// bottleneck in a rendered component; it just looked like it reading the deps array in isolation.
// The fix is still correct and worth keeping (a single worstAuto memo instead of two independently
// -maintained dep lists — exactly what the dispatch asked for architecturally — and dropping
// `today` from worstAuto's own deps, matching the sibling latestLab memo, avoids walking all ten
// streams on unrelated renders), but the specific "silently never fires" failure mode does not
// reproduce here. This test therefore documents current (correct) behavior rather than standing
// in as a red-before/green-after regression guard — see the PR body for the full measurement.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { AtAGlance } from '../views/at-a-glance.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const day = n => new Date(2026, 7, n, 12); // Aug n 2026, noon local
const rowsAt = date => [{ loc: '10422', date }];
const TODAY = day(16);

const STREAM_FIELDS = ['qsrActSummaryRows','qsrFobRows','glimpseRows','cashRows',
  'salesLedgerRows','opsCashRows','opsLaborRows','opsServiceRows','opsSalesMixRows','schedRows'];

// schedRows (LifeLenz) is keyed on `updatedAt`, not `date`, since the 2026-11-30 fix below —
// its own forward-schedule `date` field always carries a row dated "today" regardless of
// when the pull actually last ran, so stream-freshness.js now reads `updatedAt` for it
// specifically. Every row built here carries both fields so the fixture stays realistic.
const schedRowAt = date => [{ loc: '10422', date, updatedAt: date }];

function freshDs() {
  const ds = { loaded: true };
  for (const f of STREAM_FIELDS) ds[f] = f === 'schedRows' ? schedRowAt(TODAY) : rowsAt(TODAY);
  return ds;
}

const NOOP = () => {};
const baseProps = {
  stores: [{ loc: '10422' }],
  settings: { weekStartDay: 3 },
  userEvents: [],
  lockedProjections: {},
  dateRange: { s: day(1), e: TODAY, label: 'MTD' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

describe('#366 panel-level: AtAGlance checklist sees every stream, not just laborRows', () => {
  let container, root;
  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    // Unmount before the test environment's window tears down, so the SAGE Scheduled Runs
    // tile's in-flight loadSagePromptRuns fetch is cancelled cleanly by React's own effect
    // cleanup instead of by the environment yanking the window out from under it (which
    // surfaced as a stray unhandled AbortError in CI, harmless but noisy).
    act(() => { root.unmount(); });
    container.remove();
  });

  it('names a stale ops/email stream in the Action Checklist once its data lands, without laborRows ever changing', async () => {
    // Mirrors how ds actually arrives in the app: an initial render with nothing loaded
    // yet, then a second render once the async ops/email streams have resolved — laborRows
    // (manual upload) is untouched across both renders. Passes on both the fixed and the
    // pre-fix code (see header comment) because allLocs's per-render instability forces
    // autoItems to recompute regardless — kept as a live assertion that the checklist
    // correctly surfaces a stale stream once its data is in ds.
    await act(async () => {
      root.render(React.createElement(AtAGlance, { ...baseProps, ds: { loaded: true } }));
    });
    expect(container.textContent).not.toMatch(/auto-sync may be down/);

    // The async streams land: everything fresh at today EXCEPT sales_ledger_daily, whose
    // real Aug 12-16 gap (#346/#171) is reproduced here as its rows stopping at day 11.
    const landedDs = freshDs();
    landedDs.salesLedgerRows = rowsAt(day(11));
    await act(async () => {
      root.render(React.createElement(AtAGlance, { ...baseProps, ds: landedDs }));
    });

    expect(container.textContent).toMatch(/Sales Ledger \(email\)/);
    expect(container.textContent).toMatch(/auto-sync may be down/);
  });

  // Dispatch #163 — the named incident itself, reproduced at the panel level rather than only
  // at the stream-freshness.js engine level (stream-freshness.test.js's "case 1" already covers
  // this via worstStream() directly, but per CLAUDE.md's "would this verification still pass if
  // the change were reverted?" rule, a render that never called worstAuto would pass that test
  // unchanged — so this asserts the actual rendered checklist item text for LifeLenz by name).
  it('names LifeLenz specifically when it alone goes dark, reproducing the real Aug 6-11 outage shape', async () => {
    const landedDs = freshDs();
    landedDs.schedRows = schedRowAt(day(-14)); // LifeLenz dark 30 days; every sibling stream current
    await act(async () => {
      root.render(React.createElement(AtAGlance, { ...baseProps, ds: landedDs }));
    });

    expect(container.textContent).toMatch(/LifeLenz labor\/schedule/);
    expect(container.textContent).toMatch(/auto-sync may be down/);
    // And it must NOT be masked by the (deliberately excluded) manual laborRows tile reading
    // fresh, nor by any of the nine other genuinely-fresh auto/email streams in landedDs.
    expect(container.textContent).not.toMatch(/Sales Ledger \(email\) is \d+ days old/);
  });

  // Found live 2026-11-30: owner reported "LifeLenz Attendance is 9 days old" persisting through
  // a hard refresh. worstAuto's own useMemo dep array hand-listed the 10 dsFields that existed
  // in STREAMS when #171 was fixed -- STREAMS has since grown to 29+ entries (lifelenzAttendance
  // among them), none of which were ever added to that list, so the memo never re-runs when one
  // of THOSE fields changes from "not loaded yet" to "loaded" -- the same #171 bug class,
  // reintroduced by every stream added since without this list being kept in sync. Fixed by
  // deriving the deps from STREAMS itself. This reproduces the bug class with a stream that was
  // genuinely absent from the old hardcoded list (lifelenzAttendanceRows), proves it would have
  // been invisible under the pre-fix dep array, and proves the fixed code catches it.
  it('names LifeLenz Attendance once its data lands, even though it was never in the old hardcoded dep list', async () => {
    const OLD_DEP_FIELDS = ['qsrActSummaryRows','qsrFobRows','glimpseRows','cashRows',
      'salesLedgerRows','opsCashRows','opsLaborRows','opsServiceRows','opsSalesMixRows','schedRows'];
    expect(OLD_DEP_FIELDS).not.toContain('lifelenzAttendanceRows'); // the gap this test closes

    // Pin the system clock to TODAY -- the other two tests in this file leave it uncontrolled
    // and rely on every freshDs() stream being equally stale against the real wall clock, which
    // only works because they compare RELATIVE staleness between streams. This test needs every
    // OLD_DEP_FIELDS stream to read genuinely fresh (not just "less stale than the one under
    // test"), so the real "now" has to match the fixture's TODAY.
    vi.setSystemTime(TODAY);
    try {
      await act(async () => {
        root.render(React.createElement(AtAGlance, { ...baseProps, ds: freshDs() }));
      });
      expect(container.textContent).not.toMatch(/auto-sync may be down/);

      // lifelenzAttendanceRows goes from "not loaded at all" to "loaded, but 9 days stale" --
      // every OLD_DEP_FIELDS stream is untouched between the two renders, so a dep array built
      // only from that list would never see this transition.
      const landedDs = { ...freshDs(), lifelenzAttendanceRows: rowsAt(day(7)) }; // 9 days before TODAY (day 16)
      await act(async () => {
        root.render(React.createElement(AtAGlance, { ...baseProps, ds: landedDs }));
      });

      expect(container.textContent).toMatch(/LifeLenz Attendance/);
      expect(container.textContent).toMatch(/9 days old|9 days stale/);
    } finally {
      vi.useRealTimers();
    }
  });

  // Found live 2026-12-13: owner reported "LifeLenz labor/schedule is 21 days old" while the
  // real pull had run successfully that same morning (confirmed via the GitHub Actions API).
  // Root cause: worstAuto's useMemo depended on `ds?.[s.dsField]?.length`, not the array
  // itself -- but _stLifelenz's watermark delta-sync (mergeLifelenzScheduleDelta) REPLACES a
  // row in place at its existing (loc,date) key rather than appending, and the sliding 180-
  // day-back/30-day-fwd window means the array's LENGTH is normally identical before and after
  // a perfectly healthy daily sync (one row ages out the back for every one added at the
  // front). So the length-based dep never changed, the memo never re-ran, and the banner froze
  // on a stale verdict from whenever the length last happened to differ. Reproduced here with
  // two same-length (1-row) schedRows arrays, one stale and one fresh -- the length-based dep
  // array would see identical deps across both renders and never update the banner.
  it('picks up a fresher LifeLenz sync even when schedRows stays the same length (delta-merge replace, not append)', async () => {
    vi.setSystemTime(TODAY);
    try {
      const staleDs = freshDs();
      staleDs.schedRows = schedRowAt(day(-9)); // 25 days before TODAY -- same 1-row length as freshDs()'s own schedRows
      await act(async () => {
        root.render(React.createElement(AtAGlance, { ...baseProps, ds: staleDs }));
      });
      expect(container.textContent).toMatch(/LifeLenz labor\/schedule/);
      expect(container.textContent).toMatch(/auto-sync may be down/);

      // A NEW array, same length (1), but fresher updatedAt -- exactly what a delta-merge
      // replace produces on a healthy sync day.
      const syncedDs = { ...staleDs, schedRows: schedRowAt(TODAY) };
      expect(syncedDs.schedRows.length).toBe(staleDs.schedRows.length); // the length-based dep would see no change here
      await act(async () => {
        root.render(React.createElement(AtAGlance, { ...baseProps, ds: syncedDs }));
      });

      expect(container.textContent).not.toMatch(/LifeLenz labor\/schedule is \d+ days? (old|stale)/);
      expect(container.textContent).not.toMatch(/auto-sync may be down/);
    } finally {
      vi.useRealTimers();
    }
  });
});
