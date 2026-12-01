// @ts-nocheck
// [sweep:duplication] (2026-12-01) — scheduling.js's weekWednesday() used to hand-roll the exact
// Wednesday-anchor formula weekStartOf() already implements, with the day hardcoded
// (`(d.getDay()-3+7)%7`) instead of reading the live `settings.weekStartDay`
// (src/utils/date.js's module-level `_weekStartDay`, set from App.js). This is the precise bug
// class weekStartOf() was built to eliminate — changelog 5.059's own header: "23 distinct
// week-boundary computations across 13 files, of which 12 hardcoded a day". Currently invisible
// (both compute the same result while the default stays Wednesday), but weekWednesday would
// silently stop matching every other weekly view in the app (Schedule Summary, Projections,
// Analytics, etc., which all read the live setting) the moment that default is ever changed.
//
// Proves the fix the direct way: set the live week-start-day setting to something other than
// Wednesday and confirm weekWednesday() follows it, rather than staying pinned to Wednesday.
import { describe, it, expect, afterEach } from 'vitest';
import { setWeekStartDay } from '../utils/date.js';
import { weekWednesday } from '../views/scheduling.js';

describe('scheduling.js weekWednesday() — follows the live week-start-day setting (sweep:duplication)', () => {
  afterEach(() => { setWeekStartDay(3); }); // restore the app default so no other test sees this

  it('anchors on Wednesday when the setting is left at its default', () => {
    setWeekStartDay(3);
    // 2026-08-19 is a real Wednesday; 2026-08-20 (Thursday) must anchor back to it.
    const w = weekWednesday(new Date('2026-08-20T12:00:00'));
    expect(w.toISOString().slice(0, 10)).toBe('2026-08-19');
  });

  it('anchors on Monday once the setting is changed to Monday — the old hardcoded version could not', () => {
    setWeekStartDay(1); // Monday
    // 2026-08-20 is a Thursday; the Monday of that week is 2026-08-17.
    const w = weekWednesday(new Date('2026-08-20T12:00:00'));
    expect(w.toISOString().slice(0, 10)).toBe('2026-08-17');
  });

  it('matches weekStartOf() exactly for an arbitrary setting, proving it is a pure delegation now', async () => {
    const { weekStartOf } = await import('../utils/date.js');
    setWeekStartDay(0); // Sunday
    const d = new Date('2026-08-20T12:00:00');
    expect(weekWednesday(d).toISOString()).toBe(weekStartOf(d).toISOString());
  });
});
