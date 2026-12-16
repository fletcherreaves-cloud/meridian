// @ts-nocheck
// Structural guard for the standing auto-first rule.
//
// The rule (CLAUDE.md, memory/data-sourcing-standard.md): every metric must be fed by an
// auto-pulled or emailed cloud stream. Manual uploads are LAST-RESORT FILL ONLY — they may
// fill a (loc, date) the cloud does not cover yet, but must NEVER override auto data.
//
// On 2026-08-08 the resolver violated this in 30 of its 35 multi-source chains, and the
// file header documented the inverted doctrine as if it were intended. The violation was
// invisible because it only shows up as wrongness when both tiers cover the same day —
// measured live: labor_rows stopped at 2026-07-23 while qsr_daily_activity_rollup ran
// through 2026-08-08, so 16 days resolved to nothing at all and the days before that
// silently preferred the manual value.
//
// A one-time reorder does not hold. This test makes the ordering structural: adding a chain
// with a manual source ahead of an auto one fails the build.

import { describe, it, expect } from 'vitest';
import { METRIC_SOURCES, MANUAL_FED_SOURCES } from '../engine/metric-source.js';

const isManual = s => MANUAL_FED_SOURCES.includes(s);

// EXACT, explicit exceptions to "manual never ahead of auto" — owner-approved 2026-12-15 ("Elgin is
// fine, go with Operations Report first"; CLAUDE.md documents it as a per-metric exception). For cash
// over/short ONLY, ctrlRows (the Operations Report Controls sheet — auto-fed daily by the ops_report
// email-parse handler since 2026-11-30, and the same file when uploaded) leads the chain, because the
// emailed Cash Sheet/Glimpse are early pre-deposit snapshots: measured against the owner's Operations
// Report exports, ctrl_rows matched on 1,183/1,183 store-days while the emails were >$100 off on 72/84,
// every miss equal to that day's bank deposit. The allowlist is exactly these keys; adding another
// must be a deliberate, reasoned edit HERE, and every other chain still fails this rule.
// Third key, owner-approved 2026-12-15 (same ruling, Performance Trends vs Operations Report): laborPct.
// Measured: ctrl_rows matches the report's Punched Labor % at 0.002 pt mean abs diff over 1,171 store-days
// (Nov 793 + Dec 378, none >0.5 pt off); the emailed Glimpse is 0.08 pt in Dec, 22/378 store-days >0.5 pt
// (Nov 62/810) -- an early snapshot, never corrected.
// tpphHrs added 2026-12-16 with laborPct's own reasoning: the settled Operations Report's crew hours lead the paused labor pull, whose Nov 17 row is a 0.75-hour partial-day stub
// (it inflated November TPPH 3%). Owner, same day: "it is paramount to me that these numbers match."
const SETTLED_FIRST_EXCEPTIONS = new Set(['cashOSPct', 'cashOSAmt', 'laborPct', 'tpphHrs']);

describe('METRIC_SOURCES — auto-first ordering', () => {
  it('no chain places a manual-fed stream ahead of an auto stream (except the owner-approved settled-first chains: cash over/short, laborPct, tpphHrs)', () => {
    const violations = [];

    for (const [metric, def] of Object.entries(METRIC_SOURCES)) {
      if (SETTLED_FIRST_EXCEPTIONS.has(metric)) continue;
      const chain = (def.srcs || []).map(([s]) => s);
      const firstAuto  = chain.findIndex(s => !isManual(s));
      const lastManual = chain.map(isManual).lastIndexOf(true);

      if (firstAuto >= 0 && lastManual >= 0 && lastManual < firstAuto) {
        violations.push(`${metric}: ${chain.map(s => isManual(s) ? `[${s}]` : s).join(' -> ')}`);
      }
    }

    expect(violations, `manual stream ordered ahead of auto ([brackets] = manual):\n  ${violations.join('\n  ')}`)
      .toEqual([]);
  });

  it('the settled-first exception is exactly cashOSPct + cashOSAmt + laborPct + tpphHrs, all still led by ctrlRows, and no other chain is exempt', () => {
    expect([...SETTLED_FIRST_EXCEPTIONS].sort()).toEqual(['cashOSAmt', 'cashOSPct', 'laborPct', 'tpphHrs']);
    for (const k of SETTLED_FIRST_EXCEPTIONS) expect(METRIC_SOURCES[k].srcs[0][0]).toBe('ctrlRows');
    // …and the exemption is not vacuous: every OTHER chain that starts with a manual stream followed by
    // an auto one would still be a violation, so the allowlist is the only thing keeping these two out.
    const manualFirst = Object.entries(METRIC_SOURCES).filter(([, d]) => (d.srcs || []).length && isManual(d.srcs[0][0]) && (d.srcs || []).some(([s]) => !isManual(s))).map(([m]) => m);
    expect(manualFirst.sort()).toEqual(['cashOSAmt', 'cashOSPct', 'laborPct', 'tpphHrs']);
  });

  it('every source named in a chain is classified — no unknown streams', () => {
    // If a new stream is added and nobody decides whether it is auto or manual, the test
    // above would silently treat it as auto and pass. Force the decision.
    const KNOWN_AUTO = [
      'qsrActSummaryRows', 'glimpseRows', 'cashRows', 'salesLedgerRows',
      'opsCashRows', 'opsLaborRows', 'opsServiceRows', 'opsSalesMixRows', 'schedRows',
      'qsrFobRows', 'lifelenzDarDailyRows', 'qsrMcpServiceTimeStatsRows',
    ];
    const classified = new Set([...KNOWN_AUTO, ...MANUAL_FED_SOURCES]);

    const unknown = new Set();
    for (const def of Object.values(METRIC_SOURCES))
      for (const [s] of (def.srcs || [])) if (!classified.has(s)) unknown.add(s);

    expect([...unknown], 'unclassified stream(s) — add to MANUAL_FED_SOURCES or KNOWN_AUTO here')
      .toEqual([]);
  });

  it('the manual-fed list itself is non-empty and frozen', () => {
    // A well-meaning "cleanup" that empties this list would make the ordering test vacuous:
    // with nothing classified as manual there can be no violation, and it would pass forever.
    expect(MANUAL_FED_SOURCES.length).toBeGreaterThan(0);
    expect(Object.isFrozen(MANUAL_FED_SOURCES)).toBe(true);
    expect(MANUAL_FED_SOURCES).toContain('laborRows');
    expect(MANUAL_FED_SOURCES).toContain('ctrlRows');
  });

  it('laborPct: settled-first ctrlRows leads (owner-approved 2026-12-15); among the rest, Glimpse stays ahead of LifeLenz and manual laborRows stays last', () => {
    // ctrlRows' Punched Labor % is the Operations Report's own number (0.002 pt mean abs diff over 1,171
    // store-days vs Glimpse 0.08 pt). Behind it the pre-existing order is untouched: Glimpse is confirmed
    // PUNCHED, and the one purely-manual upload (laborRows) is still last-resort.
    const chain = METRIC_SOURCES.laborPct.srcs.map(([s]) => s);
    expect(chain[0]).toBe('ctrlRows');
    expect(chain.filter(s => !isManual(s))[0]).toBe('glimpseRows');
    expect(chain.indexOf('glimpseRows')).toBeLessThan(chain.indexOf('lifelenzDarDailyRows'));
    expect(chain[chain.length - 1]).toBe('laborRows');
  });
});
