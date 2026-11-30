// @vitest-environment happy-dom
// @ts-nocheck
// Owner mid-session message, with a screenshot of the Home panel's "Today's Movers" strip
// reading "sales & DT speed · as of Nov 17" (13 days stale on the day this was reported,
// 2026-11-30): "Need to update this as well. Old data source i am guessing."
//
// Measured live against qsr_daily_activity_rollup (service-role, 2026-11-30): max(dt) is
// genuinely 2026-11-17 -- the date the strip showed was real, not a computation bug. Root
// cause: DAR ('dar' in src/engine/stream-freshness.js's STREAMS) is one of the 32 QSRSoft
// credential-login pulls paused for compliance since 2026-11-16/17 (CLAUDE.md's QSRSoft
// Operator Security Notice; memory/finding-qsrsoft-security-notice-2026-11-16.md), with no
// live successor for this strip's specific per-store sales-vs-LY + DT-until-serve shape. The
// strip read the frozen snapshot as if it were a routine daily refresh -- same silent-
// staleness failure class as #171 and the EOM Scoreboard tile found earlier this same
// session, just dressed as a correct date instead of a wrong one.
//
// Deliberately does NOT mock stream-freshness.js -- this test exercises the REAL, current
// STREAMS array (dar: paused:true), so it reproduces the live bug and proves the fix against
// production's actual configuration, not a simulated one.
//
// Renders the real AtAGlance -> Today's Movers strip call site (this repo's "verification
// must touch the call site" rule), not just streamByKey/moversStrip in isolation.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/supabase.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadQsrRawItemDetail: () => Promise.resolve([]), loadQsrVarianceStat: () => Promise.resolve([]) };
});

const { AtAGlance } = await import('../views/at-a-glance.js');
const { streamByKey } = await import('../engine/stream-freshness.js');
const h = React.createElement;
const NOOP = () => {};

const baseProps = {
  stores: [{ loc: '3708' }, { loc: '6178' }],
  settings: { weekStartDay: 3 },
  userEvents: [], lockedProjections: {},
  dateRange: { s: new Date(2026, 10, 17), e: new Date(2026, 10, 17), label: 'Today' },
  onOpenStore: NOOP, onCoachingSaved: NOOP, onOpenProjections: NOOP,
  onOpenPVSA: NOOP, onOpenBrief: NOOP, onNav: NOOP, onOpenModal: NOOP,
};

// Same shape as the moverRow() helper in dispatch-movers-strip-refreshed-at-2026-11-01.test.js.
function moverRow(loc, { date, salesVsLYPct, refreshedAt }) {
  return {
    loc, date, salesVsLYPct, lySales: 10000, sales: 10000 * (1 + salesVsLYPct / 100),
    _dtCars: 0, _dtTotal: 0, refreshedAt: refreshedAt ?? null,
  };
}

function render(qsrActSummaryRows) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(h(AtAGlance, { ...baseProps, ds: { loaded: true, qsrActSummaryRows } }));
  });
  return { container, root };
}

describe('"Today\'s Movers" strip — live DAR compliance pause (2026-11-30)', () => {
  let container, root;
  afterEach(() => { if (root) act(() => { root.unmount(); }); container?.remove(); container = null; root = null; });

  it('sanity check: the real STREAMS entry for DAR is currently paused', () => {
    // If this ever flips (the pause is lifted and 'dar' loses paused:true), the strip's
    // paused branch below naturally stops firing -- this assertion just documents the
    // precondition the rest of the test relies on, so a future flip fails loudly here
    // instead of silently changing what the test below is actually proving.
    const entry = streamByKey({ qsrActSummaryRows: [] }, 'dar');
    expect(entry?.severity).toBe('paused');
  });

  it('flags the strip as frozen/paused instead of presenting stale data as a routine refresh', async () => {
    const refreshedAt = new Date('2026-11-17T10:12:00.000Z'); // the pause's own last real pull
    const rows = [
      moverRow('3708', { date: new Date(2026, 10, 17), salesVsLYPct: 28.29, refreshedAt }),
      moverRow('6178', { date: new Date(2026, 10, 17), salesVsLYPct: -18.65, refreshedAt }),
    ];
    ({ container, root } = render(rows));
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes('Movers'));
    expect(strip).toBeTruthy();
    // Was "📊 Today's Movers" (implying a live refresh); now flags frozen/paused.
    expect(strip.textContent).toContain('⏸ Movers (frozen)');
    expect(strip.textContent).not.toContain('Today’s Movers');
    expect(strip.textContent).toContain('frozen as of Nov 17');
    expect(strip.textContent).toContain('DAR pull paused for compliance');
    // The old "updated <time>" wording implied an active, ongoing refresh -- must not survive
    // into the paused presentation even though this fixture's rows still carry a refreshedAt.
    expect(strip.textContent).not.toMatch(/updated \d{1,2}:\d{2}/);
  });

  it('the data itself is still shown underneath the paused flag -- this is a label fix, not a hide', async () => {
    const rows = [
      moverRow('3708', { date: new Date(2026, 10, 17), salesVsLYPct: 28.29 }),
      moverRow('6178', { date: new Date(2026, 10, 17), salesVsLYPct: -18.65 }),
    ];
    ({ container, root } = render(rows));
    const strip = [...container.querySelectorAll('div')].find(d => d.textContent.includes('Movers'));
    // STORE_NAMES-mapped labels, not raw loc codes -- matches the component's own display.
    expect(strip.textContent).toContain('Ardmore-Broadway');
    expect(strip.textContent).toContain('Chipley-St Rd 77');
    expect(strip.textContent).toContain('28.29');
    expect(strip.textContent).toContain('18.65');
  });
});
