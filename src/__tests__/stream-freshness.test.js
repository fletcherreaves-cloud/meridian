// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { streamFreshness, worstStream, STREAMS, WARN_GRACE_DAYS, CRIT_GRACE_DAYS, WARN_GRACE_HOURS, CRIT_GRACE_HOURS, severityColor, streamByKey } from '../engine/stream-freshness.js';

const day = n => new Date(2026, 7, n, 12); // Aug n 2026, noon local
const rowsAt = date => [{ loc: '1', date }];
const rowsAtField = (date, field) => [{ loc: '1', [field]: date }];

/** A ds with every stream fresh at `asOf`, so tests can override just the one under test.
 *  Respects each stream's own dateField (defaults to 'date') -- the 'month'-keyed streams
 *  need a row shaped { month: <date> }, not { date: <date> }, to read as fresh. */
function freshDs(asOf) {
  const ds = {};
  for (const s of STREAMS) ds[s.dsField] = rowsAtField(asOf, s.dateField || 'date');
  return ds;
}

describe('streamFreshness — per-stream, not pooled', () => {
  it('a field never loaded into ds is skipped, not reported as an incident', () => {
    const res = streamFreshness({}, day(16));
    expect(res).toEqual([]);
  });

  it('a stream fresh as of today is ok', () => {
    // lifelenz, not fob -- fob is one of the 18 streams the 2026-11-16 QSRSoft Operator
    // Security Notice compliance pause marks `paused:true` (see the dedicated describe block
    // below), so its severity is now always 'paused' regardless of staleness. lifelenz is
    // LifeLenz, not QSRSoft, and is unaffected -- it still exercises the plain ok/stale math.
    const ds = { schedRows: rowsAtField(day(16), 'updatedAt') };
    const res = streamFreshness(ds, day(16));
    expect(res.find(r => r.key === 'lifelenz').severity).toBe('ok');
    expect(res.find(r => r.key === 'lifelenz').staleDays).toBe(0);
  });

  it('clamps to asOf — a future-dated row cannot read as fresher than it is (generic streams, dateField:"date")', () => {
    const ds = { glimpseRows: [...rowsAt(day(10)), ...rowsAt(day(30))] }; // Aug 30 is "the future" relative to asOf=Aug16
    const res = streamFreshness(ds, day(16));
    const glimpse = res.find(r => r.key === 'glimpse');
    expect(glimpse.staleDays).toBe(6); // uses Aug 10, not the future Aug 30 row
  });

  // 🔴 2026-11-30 regression — the OLD version of this stream keyed on `date` (LifeLenz's own
  // forward-schedule field) and clamped it to asOf, which this same clamp test above proves
  // works for an HONEST date field. It did NOT work for `schedRows.date` specifically, because
  // every successful pull re-writes a `daysFwd=30`-day forward window, so a row dated exactly
  // `asOf` always exists regardless of how long ago the pull actually ran — clamping to
  // `<=asOf` lets that stale-but-today-dated row straight through. Reproduces the live
  // incident: a pull that hasn't run in 10 days, but whose LAST real run (10 days ago) wrote a
  // forward window that still includes a row dated "today" — the `date` field alone cannot
  // tell stale from fresh here, only `updatedAt` (the real write time) can.
  it('a stale LifeLenz pull is NOT masked by its own forward-schedule row dated "today" (2026-11-30 live incident)', () => {
    const ds = {
      schedRows: [
        { loc: '1', date: day(16), updatedAt: day(6) },   // forward-written row dated "today", but written 10 days ago
        { loc: '1', date: day(20), updatedAt: day(6) },   // and a few days further into its forward window, same stale write
      ],
    };
    const res = streamFreshness(ds, day(16));
    const lifelenz = res.find(r => r.key === 'lifelenz');
    expect(lifelenz.staleDays).toBe(10); // keyed on updatedAt, not the self-refilling date field
    expect(lifelenz.severity).toBe('crit');
  });

  it('a stream with rows but every date unusable (NaN) reports Infinity staleDays, not a false ok', () => {
    const ds = { schedRows: [{ loc: '1', updatedAt: 'not-a-date' }] };
    const res = streamFreshness(ds, day(16));
    expect(res.find(r => r.key === 'lifelenz').staleDays).toBe(Infinity);
    expect(res.find(r => r.key === 'lifelenz').severity).toBe('crit');
  });

  it('thresholds are per-stream cadence + grace, not the old hardcoded 14 days', () => {
    // Every daily stream is cadenceDays:1, so warn/crit land at 1+WARN_GRACE_DAYS and
    // 1+CRIT_GRACE_DAYS — nowhere near the old pooled 7/14-day thresholds. The 6 'month'-keyed
    // streams (added 2026-09-16) are genuinely monthly-grained and use cadenceDays:31 instead —
    // see stream-freshness.js's own comment on why a daily threshold would false-alarm them.
    // lifelenzDar (2026-12-02) is the one genuine exception: it declares cadenceHours instead
    // of cadenceDays (see its own dedicated describe block below) because its real pull
    // cadence is hourly, not daily -- a stream this file's own header comment admits was never
    // anticipated ("every current stream here is pulled daily") until this fix.
    for (const s of STREAMS) {
      if (s.cadenceHours != null) { expect(s.cadenceDays).toBeUndefined(); continue; }
      expect(s.cadenceDays).toBe(s.dateField === 'month' ? 31 : 1);
    }
    expect(WARN_GRACE_DAYS).toBeLessThan(7);
    expect(CRIT_GRACE_DAYS).toBeLessThan(14);
  });
});

describe('#171 verification bar — case 1: one dead stream among four fresh ones', () => {
  it('names the one stale stream even though four others are current today', () => {
    const ds = freshDs(day(16));
    ds.schedRows = rowsAtField(day(-14), 'updatedAt'); // 30 days before Aug16 (Jul 17) — LifeLenz dark a month
    const w = worstStream(ds, day(16));
    expect(w).toBeTruthy();
    expect(w.key).toBe('lifelenz');
    expect(w.label).toBe('LifeLenz labor/schedule');
    expect(w.severity).toBe('crit');
    expect(w.staleDays).toBe(30);
  });

  // The regression guard: prove the OLD pooled Math.max logic (at-a-glance.js's original
  // _freshD/latestLab) stays SILENT on this exact scenario — that silence is #171's bug,
  // and it's what makes the assertion above worth having. Reimplemented verbatim from the
  // pre-fix at-a-glance.js (not imported — that file is a huge React module with no
  // pure-function seam), run against the SAME fixture as the test above.
  it('regression guard: the pre-#171 pooled Math.max check stays green on the same fixture — this is the silence being fixed', () => {
    const ds = freshDs(day(16));
    ds.schedRows = rowsAtField(day(-14), 'updatedAt');
    const tMs = day(16).getTime();
    const pick = arr => (arr || []).map(r => r.date).filter(Boolean)
      .map(d => d instanceof Date ? d.getTime() : new Date(d).getTime());
    // The old array: laborRows + qsrActSummaryRows + qsrFobRows + glimpseRows + cashRows.
    // schedRows (LifeLenz) was never even in the pooled array — that's half of why it
    // could go dark 6 days unnoticed; the other half is Math.max itself.
    const all = [...pick(ds.qsrActSummaryRows), ...pick(ds.qsrFobRows),
      ...pick(ds.glimpseRows), ...pick(ds.cashRows)].filter(ms => !isNaN(ms) && ms <= tMs);
    const latestLab = all.length ? new Date(Math.max(...all)) : null;
    const dataAge = latestLab ? Math.floor((tMs - latestLab.getTime()) / 864e5) : 999;
    expect(dataAge).toBe(0); // every OTHER stream is fresh today, so the pool reads "0 days old"
    expect(dataAge).toBeLessThanOrEqual(7); // stays under even the old WARN threshold — silent
  });
});

describe('#171 verification bar — case 2: real sales_ledger_daily gap, Aug 12-16', () => {
  // Real production dates, not synthetic: sales_ledger_daily's max(date) was 2026-08-11 as
  // measured live against Supabase during this fix (the same gap #346 found while debugging
  // the Digital Sales tile) — DAR/FOB/LifeLenz/Ops Labor were all current at 2026-08-16 the
  // same moment. Real history, so this can't drift into a synthetic that passes for the
  // wrong reason.
  it('names the Sales Ledger specifically while its siblings are current', () => {
    const ds = {
      qsrActSummaryRows: rowsAt(day(16)),   // DAR — current
      qsrFobRows:        rowsAt(day(16)),   // FOB — current
      opsLaborRows:       rowsAt(day(16)),   // Ops Labor Summary — current
      schedRows:          rowsAtField(day(16), 'updatedAt'), // LifeLenz — current
      salesLedgerRows:    rowsAt(day(11)),   // real measured max(date): 2026-08-11
    };
    const w = worstStream(ds, day(16));
    expect(w).toBeTruthy();
    expect(w.key).toBe('salesLedger');
    expect(w.label).toBe('Sales Ledger (email)');
    expect(w.staleDays).toBe(5);
    expect(w.severity).toBe('crit'); // 5 > cadence(1)+CRIT_GRACE_DAYS(3)=4
  });

  it('all streams current reports no worst stream', () => {
    const ds = freshDs(day(16));
    expect(worstStream(ds, day(16))).toBeNull();
  });
});

describe('HME Cloud + Squadle freshness (task #105 Phase 2, 2026-11-13 -- was a deliberate placeholder, now live)', () => {
  it('both are present in STREAMS, checked the same as every other auto stream', () => {
    const hme = STREAMS.find(x => x.key === 'hmeDt');
    expect(hme).toBeTruthy();
    expect(hme.dsField).toBe('hmeDtRows');
    expect(hme.cadenceDays).toBe(1);

    const sq = STREAMS.find(x => x.key === 'squadle');
    expect(sq).toBeTruthy();
    expect(sq.dsField).toBe('squadleChecklistRows');
    expect(sq.cadenceDays).toBe(1);
  });

  it('names HME Cloud specifically when its stream goes stale while siblings are current', () => {
    const ds = freshDs(day(16));
    ds.hmeDtRows = rowsAt(day(13)); // 3 days stale
    const w = worstStream(ds, day(16));
    expect(w).toBeTruthy();
    expect(w.key).toBe('hmeDt');
    expect(w.label).toBe('HME Cloud (DT timer)');
    expect(w.staleDays).toBe(3);
  });
});

describe('Inventory Summary/Usage freshness (closed 2026-09-13 -- was a documented gap)', () => {
  it('is present in STREAMS, checked the same as every other auto stream', () => {
    const s = STREAMS.find(x => x.key === 'inventorySummary');
    expect(s).toBeTruthy();
    expect(s.dsField).toBe('qsrInventorySummaryRows');
    expect(s.cadenceDays).toBe(1);
  });

  // QSRSoft Operator Security Notice compliance pause (2026-11-16) -- inventorySummary is one
  // of the 18 streams STREAMS now marks `paused:true`. staleDays math is unaffected (still
  // computed from the real rows), but severity is now always 'paused', so a paused stream
  // correctly never gets promoted to worstStream() regardless of how stale it reads -- staleness
  // is meaningless for a stream whose schedule was deliberately silenced. See
  // memory/finding-qsrsoft-compliance-pause-watchdog-override-2026-11-17.md.
  it('inventorySummary staleDays is still computed correctly, but a paused stream never gets promoted to worstStream', () => {
    const ds = freshDs(day(16));
    ds.qsrInventorySummaryRows = rowsAt(day(10)); // the pull went silent 6 days -- irrelevant now, it's paused
    const direct = streamFreshness(ds, day(16)).find(r => r.key === 'inventorySummary');
    expect(direct.staleDays).toBe(6);
    expect(direct.severity).toBe('paused');
    const w = worstStream(ds, day(16)); // every OTHER stream in freshDs is fresh, so nothing should surface
    expect(w).toBeFalsy();
  });

  it('a probe field never populated in ds (App.js load failed/still pending) is skipped, not reported as an incident -- same "not loaded" contract as every other stream', () => {
    const res = streamFreshness({}, day(16));
    expect(res.find(r => r.key === 'inventorySummary')).toBeUndefined();
  });

  it('an empty-but-loaded probe (loadQsrInventorySummaryFreshness resolved to []) reads as paused (compliance pause), not silently skipped -- same as any other paused stream with an array present but no usable date', () => {
    const res = streamFreshness({ qsrInventorySummaryRows: [] }, day(16));
    const s = res.find(r => r.key === 'inventorySummary');
    expect(s.staleDays).toBe(Infinity);
    expect(s.severity).toBe('paused');
  });
});

describe('On-Hand / Variance Stat freshness (task #137 -- previously a documented gap in this file\'s own header comment)', () => {
  it('both are present in STREAMS, checked via their own lightweight {date}-row probes', () => {
    const onHand = STREAMS.find(x => x.key === 'onHand');
    const variance = STREAMS.find(x => x.key === 'variance');
    expect(onHand).toMatchObject({ dsField: 'qsrOnHandFreshnessRows', cadenceDays: 1 });
    expect(variance).toMatchObject({ dsField: 'qsrVarianceFreshnessRows', cadenceDays: 1 });
  });

  // QSRSoft Operator Security Notice compliance pause (2026-11-16) -- onHand and variance are
  // both among the 18 streams STREAMS now marks `paused:true`. Same reasoning as the
  // inventorySummary block above: staleDays still computes correctly, but severity is always
  // 'paused', so neither can be promoted to worstStream() regardless of staleness.
  it('onHand staleDays is still computed correctly, but a paused stream never gets promoted to worstStream', () => {
    const ds = freshDs(day(16));
    ds.qsrOnHandFreshnessRows = rowsAt(day(10)); // the pull went silent 6 days -- irrelevant now, it's paused
    const direct = streamFreshness(ds, day(16)).find(r => r.key === 'onHand');
    expect(direct.staleDays).toBe(6);
    expect(direct.severity).toBe('paused');
    const w = worstStream(ds, day(16));
    expect(w).toBeFalsy();
  });

  it('variance staleDays is still computed correctly, but a paused stream never gets promoted to worstStream', () => {
    const ds = freshDs(day(16));
    ds.qsrVarianceFreshnessRows = rowsAt(day(10));
    const direct = streamFreshness(ds, day(16)).find(r => r.key === 'variance');
    expect(direct.staleDays).toBe(6);
    expect(direct.severity).toBe('paused');
    const w = worstStream(ds, day(16));
    expect(w).toBeFalsy();
  });

  it('a probe field never populated in ds (App.js load failed/still pending) is skipped, not reported as an incident', () => {
    const res = streamFreshness({}, day(16));
    expect(res.find(r => r.key === 'onHand')).toBeUndefined();
    expect(res.find(r => r.key === 'variance')).toBeUndefined();
  });

  it('an empty-but-loaded probe reads as paused (compliance pause), not silently skipped', () => {
    const res = streamFreshness({ qsrOnHandFreshnessRows: [], qsrVarianceFreshnessRows: [] }, day(16));
    expect(res.find(r => r.key === 'onHand')).toMatchObject({ staleDays: Infinity, severity: 'paused' });
    expect(res.find(r => r.key === 'variance')).toMatchObject({ staleDays: Infinity, severity: 'paused' });
  });
});

describe('severityColor() / streamByKey() -- shared primitives for per-panel freshness badges (task #137)', () => {
  it('maps every severity to the same three colors every existing stale-dot badge uses', () => {
    expect(severityColor('ok')).toBe('#10b981');
    expect(severityColor('warn')).toBe('#f59e0b');
    expect(severityColor('crit')).toBe('#ef4444');
  });

  it('streamByKey returns the one named entry, or null when not loaded this session', () => {
    // onHand is one of the 18 compliance-paused streams, so its severity is always 'paused'
    // regardless of freshness -- see the On-Hand / Variance Stat describe block above.
    const ds = { qsrOnHandFreshnessRows: rowsAt(day(16)) };
    expect(streamByKey(ds, 'onHand', day(16))).toMatchObject({ key: 'onHand', severity: 'paused' });
    expect(streamByKey(ds, 'variance', day(16))).toBeNull();
    expect(streamByKey({}, 'onHand', day(16))).toBeNull();
  });
});

describe('coverage audit additions (2026-09-16) -- eBOS, Forecast Week Cache, and 6 month-keyed streams', () => {
  it('Forecast Week Cache uses the default date field; eBOS reads its pull date, checked like any daily stream', () => {
    const ebos = STREAMS.find(x => x.key === 'ebos');
    const fwc = STREAMS.find(x => x.key === 'forecastWeekCache');
    expect(ebos).toMatchObject({ dsField: 'ebosRows', cadenceDays: 1 });
    expect(fwc).toMatchObject({ dsField: 'forecastWeekCache', cadenceDays: 1 });
    // 2026-12-19: eBOS reads `ebosPullDate` (src/lib/ebos-ledger-fallback.js) so Purchase Ledger rows merged
    // into ds.ebosRows never move the retired pull's own last date.
    expect(ebos.dateField).toBe('ebosPullDate');
    expect(fwc.dateField).toBeUndefined();
  });

  it('the 6 month-keyed streams read their own `month` field (YYYY-MM), not `date`', () => {
    // rosterStats is also one of the 18 compliance-paused streams (all 6 month-keyed streams
    // are -- every one is a QSRSoft monthly pull), so severity is always 'paused' regardless of
    // the well-within-threshold staleDays. The staleDays math itself (the thing this test is
    // really about -- the `month` field override) is unaffected and still asserted below.
    const s = STREAMS.find(x => x.key === 'rosterStats');
    const ds = { rosterStatsRows: [{ loc: '1', month: '2026-08' }] };
    const res = streamFreshness(ds, day(16)); // Aug 16 2026
    const found = res.find(r => r.key === 'rosterStats');
    expect(found.staleDays).toBe(15); // Aug 16 - Aug 1 (month parses as the 1st)
    expect(found.severity).toBe('paused'); // compliance pause, not a staleness verdict
  });

  it('THE BUG THIS PREVENTS: a month-keyed row has no `date` field at all -- without the dateField override, every one of these 6 streams would read Infinity-stale permanently, even on a fully healthy daily pull', () => {
    const row = { loc: '1', month: '2026-08' };
    expect(row.date).toBeUndefined(); // confirms these rows genuinely have nothing under 'date'
    expect(STREAMS.find(x => x.key === 'rosterStats').dateField).toBe('month'); // the real entry overrides it
  });

  it('a real dead pull (month value frozen from over a month ago) still computes real staleDays, even though the compliance pause now reports it as paused rather than crit', () => {
    const ds = { rosterStatsRows: [{ loc: '1', month: '2026-06' }] }; // frozen at June, asOf is Aug 16
    const res = streamFreshness(ds, day(16));
    const found = res.find(r => r.key === 'rosterStats');
    expect(found.staleDays).toBeGreaterThan(34); // the underlying math this test exists to guard
    expect(found.severity).toBe('paused'); // rosterStats is compliance-paused -- see STREAMS[].paused
  });

  it('all 8 new streams are skipped (not an incident) when not yet loaded into ds this session', () => {
    const res = streamFreshness({}, day(16));
    for (const key of ['ebos', 'forecastWeekCache', 'rosterStats', 'rosterRoleCounts', 'turnover', 'digitalApp', 'mcdelivery', 'shiftManager']) {
      expect(res.find(r => r.key === key)).toBeUndefined();
    }
  });
});

// Dispatch 2026-12-02 -- lifelenzDar is the one genuinely hourly stream in this file; it used
// to carry cadenceDays:1 (the same default every actually-daily stream uses), which meant a
// real ~19h silent outage of its hourly pull never crossed even the WARN threshold (1 day + 1
// day grace = 48h). See memory/finding-lifelenz-dar-stale-threshold-2026-12-02.md for the live
// incident. These assert the hour-based severity math directly, at precision finer than a day.
describe('lifelenzDar — hour-cadence severity (2026-12-02)', () => {
  const asOf = new Date('2026-12-02T14:00:00Z');
  const hoursAgo = h => new Date(asOf.getTime() - h * 3.6e6);

  // Fixtures key on `updatedAt` (a real timestamptz, camelCased from `updated_at`), not `dt`
  // (a day-granularity business-date column) -- see this entry's 2026-12-13 dateField fix in
  // stream-freshness.js: `dt` cannot carry hour-level freshness, it only ever reads as that
  // day's midnight UTC, which made this stream read >4h "stale" for ~20 of every 24 hours even
  // when fully current. `updatedAt` is the field src/lib/supabase.js's loadLifeLenzDar()
  // actually populates on every row, and the one these tests must exercise to catch a revert.
  it('ok when fresher than cadenceHours + WARN_GRACE_HOURS', () => {
    const ds = { lifelenzDarRows: [{ loc: '1', updatedAt: hoursAgo(1) }] }; // 1h cadence + 1h grace = 2h threshold
    const found = streamFreshness(ds, asOf).find(r => r.key === 'lifelenzDar');
    expect(found.severity).toBe('ok');
    expect(found.staleHours).toBeCloseTo(1, 1);
  });

  it('warn once past cadenceHours + WARN_GRACE_HOURS but within + CRIT_GRACE_HOURS', () => {
    const ds = { lifelenzDarRows: [{ loc: '1', updatedAt: hoursAgo(2.5) }] }; // past the 2h warn line, under the 4h crit line
    const found = streamFreshness(ds, asOf).find(r => r.key === 'lifelenzDar');
    expect(found.severity).toBe('warn');
  });

  it('crit once past cadenceHours + CRIT_GRACE_HOURS -- this is the exact live incident (~19h silent)', () => {
    const ds = { lifelenzDarRows: [{ loc: '1', updatedAt: hoursAgo(19) }] };
    const found = streamFreshness(ds, asOf).find(r => r.key === 'lifelenzDar');
    expect(found.severity).toBe('crit');
    // Under the OLD cadenceDays:1 model this would have been staleDays=0 (19h < 24h), reading
    // as fully fresh -- the whole bug this fix closes. staleHours makes the real gap visible.
    expect(found.staleDays).toBe(0);
    expect(found.staleHours).toBeCloseTo(19, 1);
  });

  it('WARN_GRACE_HOURS/CRIT_GRACE_HOURS keep the same 1:3 ratio as their day-based siblings, just scaled down', () => {
    expect(WARN_GRACE_HOURS).toBe(1);
    expect(CRIT_GRACE_HOURS).toBe(3);
    expect(CRIT_GRACE_HOURS / WARN_GRACE_HOURS).toBe(CRIT_GRACE_DAYS / WARN_GRACE_DAYS);
  });

  // 🔴 2026-12-13 -- pins the dateField fix so a future edit can't silently revert to `dt`.
  // `dt` is a day-granularity business-date column; combined with this stream's 4h
  // (cadenceHours:1 + CRIT_GRACE_HOURS:3) threshold, a plain `dt` reading was a
  // false-positive machine that read >4h "stale" for ~20 of every 24 hours even on a pull
  // running exactly on schedule -- see this entry's own comment in stream-freshness.js and
  // memory/finding-lifelenz-dar-watchdog-datecol-2026-12-13.md for the live incident this
  // masked (a real ~8-day outage buried in 500+ false-positive escalation comments).
  it('reads updatedAt (a real timestamp), never the day-granularity dt business-date column', () => {
    const entry = STREAMS.find(s => s.key === 'lifelenzDar');
    expect(entry.dateField).toBe('updatedAt');
  });

  it('a lifelenzDar row with a fresh updatedAt but a stale-looking dt is NOT a false crit', () => {
    // The exact shape a real row has mid-business-day: dt is this morning's business date
    // (day granularity, same value for hours), updatedAt is the real write timestamp from
    // whichever hour's pull just ran. Under the old dateField:'dt' bug this would have read
    // staleHours computed off dt's midnight-UTC parse -- many hours stale -- regardless of
    // updatedAt. Confirms the fix actually changed the reading, not just the field name.
    const ds = { lifelenzDarRows: [{ loc: '1', dt: '2026-12-02', updatedAt: hoursAgo(0.5) }] };
    const found = streamFreshness(ds, asOf).find(r => r.key === 'lifelenzDar');
    expect(found.severity).toBe('ok');
    expect(found.staleHours).toBeCloseTo(0.5, 1);
  });
});
