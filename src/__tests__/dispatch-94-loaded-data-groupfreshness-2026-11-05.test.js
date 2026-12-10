// @ts-nocheck
// Task #94 (2026-11-05, owner-flagged): At-A-Glance's "Loaded Data" strip hand-unioned 5
// hardcoded ds arrays into 5 fixed buckets -- missing ~15 of the real ~24 automated streams
// entirely, and letting one fresh sibling mask a dead stream within the same bucket (the exact
// #171 pooling bug stream-freshness.js's own per-stream check already exists to prevent, just
// reintroduced one layer up). Added `group` tags to every STREAMS entry and a new
// groupFreshness(ds, asOf) that drives the strip off the SAME canonical registry Data Manager's
// own table and the Action Checklist's worstStream() banner already read.
import { describe, it, expect } from 'vitest';
import { STREAMS, GROUPS, groupFreshness } from '../engine/stream-freshness.js';

describe('stream-freshness.js STREAMS groups (task #94)', () => {
  it('every STREAMS entry declares a real group -- none left ungrouped (invisible to the strip)', () => {
    const groupIds = new Set(GROUPS.map(g => g.key));
    for (const s of STREAMS) {
      expect(s.group, `${s.key} has no group`).toBeTruthy();
      expect(groupIds.has(s.group), `${s.key}'s group '${s.group}' is not a real GROUPS id`).toBe(true);
    }
  });
});

describe('groupFreshness (task #94)', () => {
  // Fixed asOf, same convention stream-freshness.test.js's own freshDs()/rowsAt() already use
  // (see its "clamps to asOf" test) -- NEVER let a date-math test race the real wall clock.
  // D(0) used to feed groupFreshness() its IMPLICIT asOf=new Date() default, which is only ever
  // equal to "noon today" when the test happens to run after noon local/UTC time. A run between
  // midnight and noon (confirmed live: CI ran this file at 2026-11-06T00:01, right after the
  // Nov 5->6 UTC rollover) makes D(0) (forced to noon THAT calendar day) a few hours in the
  // FUTURE relative to the real asOf -- which _latestDateOf's own asOf clamp (stream-
  // freshness.js, added for LifeLenz's forward-schedule skew) then correctly treats as
  // unusable, collapsing the "fresh" row to staleDays:Infinity -> severity 'crit'. Not a
  // production bug -- the clamp is working exactly as designed; the test's own use of the
  // ambient clock for asOf was the bug. Passing a fixed ASOF explicitly removes the race.
  const ASOF = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; })();
  const D = (daysAgo) => { const d = new Date(ASOF); d.setDate(d.getDate() - daysAgo); return d; };

  it('omits a group with no loaded stream this session', () => {
    const out = groupFreshness({}, ASOF);
    expect(out).toEqual([]);
  });

  it('a stale stream\'s severity survives even when grouped with a fresh sibling (the #171 fix, one layer up)', () => {
    // 'sales' group members include dar (qsrActSummaryRows) and salesLedger (salesLedgerRows).
    // dar fresh (today), salesLedger dead (10 days old, past crit) -- the old hand-union would
    // have shown the fresh dar date and hidden the dead salesLedger entirely.
    const ds = {
      qsrActSummaryRows: [{ loc: '3708', date: D(0) }],
      salesLedgerRows: [{ loc: '3708', date: D(10) }],
    };
    const sales = groupFreshness(ds, ASOF).find(g => g.group === 'sales');
    expect(sales, 'sales group missing from output').toBeTruthy();
    expect(sales.worstSeverity).toBe('crit'); // salesLedger's own staleness, not masked by dar
    expect(sales.maxDate.getTime()).toBe(D(0).getTime()); // union date range still shows the real freshest date
  });

  it('aggregates rowCount and storeCount across every loaded stream in the group', () => {
    const ds = {
      qsrActSummaryRows: [{ loc: '3708', date: D(0) }, { loc: '3708', date: D(1) }],
      salesLedgerRows: [{ loc: '0005183', date: D(0) }], // zero-padded loc must not double-count 5183
    };
    const sales = groupFreshness(ds, ASOF).find(g => g.group === 'sales');
    expect(sales.rowCount).toBe(3);
    expect(sales.storeCount).toBe(2); // 3708 and 5183, zero-padding normalized
  });

  it('a genuinely new group ("people") is covered -- the old strip had no bucket for it at all', () => {
    // rosterStats is now one of the 18 QSRSoft Operator Security Notice compliance-paused
    // streams (STREAMS[].paused, added 2026-11-16/17 -- the day after this test was written),
    // so a freshly-dated row here now reports 'paused', not 'ok'. See
    // memory/finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md.
    const thisMonth = `${ASOF.getFullYear()}-${String(ASOF.getMonth() + 1).padStart(2, '0')}`;
    const ds = { rosterStatsRows: [{ loc: '3708', month: thisMonth }] };
    const people = groupFreshness(ds, ASOF).find(g => g.group === 'people');
    expect(people, 'people group missing -- these streams were invisible in the old 5-bucket strip').toBeTruthy();
    expect(people.worstSeverity).toBe('paused');
  });

  it('a group whose only loaded member is paused reports worstSeverity "paused", not "ok"', () => {
    // dar (qsrActSummaryRows) is also compliance-paused -- same reasoning as the 'people' test
    // just above. A paused member never masks a real sibling severity (the _SEV_RANK fix next
    // to this test's sibling above), but when it's the ONLY loaded member, its own severity is
    // the group's real verdict.
    const ds = { qsrActSummaryRows: [{ loc: '3708', date: D(0) }] };
    const sales = groupFreshness(ds, ASOF).find(g => g.group === 'sales');
    expect(sales.worstSeverity).toBe('paused');
  });

  it('an all-fresh group with no paused members reports worstSeverity "ok"', () => {
    // glimpse (Daily Glimpse, email-ingested) is unaffected by the QSRSoft compliance pause --
    // this is the real "all-ok" case the removed test above used to cover with dar, which is
    // no longer a valid fixture for it now that dar is paused.
    const ds = { glimpseRows: [{ loc: '3708', date: D(0) }] };
    const service = groupFreshness(ds, ASOF).find(g => g.group === 'service');
    expect(service, 'service group missing').toBeTruthy();
    expect(service.worstSeverity).toBe('ok');
  });

  it('a future-dated row never widens minDate/maxDate past asOf (2026-12-10 fix, owner report: "Sales: Dec 31, 25 – Dec 15, 26")', () => {
    // This loop used to have NO asOf clamp at all (unlike _latestDateOf()/streamFreshness()
    // above, which already skip ms > asOfMs) -- a single stale-cached or clock-skewed future row
    // in any one member stream could drag the whole group's displayed maxDate into the future,
    // which is never a real "data loaded" state. salesLedger carries one real row (today) and
    // one bad future row (5 days out, same shape as the live report); the future row must be
    // excluded from both the range AND the row/store counts it would otherwise inflate.
    const future = new Date(ASOF); future.setDate(future.getDate() + 5);
    const ds = {
      salesLedgerRows: [
        { loc: '3708', date: D(0) },
        { loc: '5183', date: future },
      ],
    };
    const sales = groupFreshness(ds, ASOF).find(g => g.group === 'sales');
    expect(sales.maxDate.getTime()).toBe(D(0).getTime());
    expect(sales.maxDate.getTime()).toBeLessThanOrEqual(ASOF.getTime());
  });
});
