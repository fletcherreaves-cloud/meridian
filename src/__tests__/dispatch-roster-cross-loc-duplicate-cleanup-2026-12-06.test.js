// @ts-nocheck
// Owner-reported 2026-12-06: Bobbie Marshall shows at store 35064 "now" but "was 6972" — he
// uploaded a LifeLenz Employee Roster workbook as evidence. Independently root-caused (PM
// session, live service-role queries) against production `lifelenz_employee_roster`: her
// person_key (0198671a-79d6-7979-9613-a72f2fcdb0b5) carried TWO rows, both status 'Active', both
// updated_at the same run (2026-12-06) — one at loc 0006972, one at 0035064.
//
// Root cause: scripts/lifelenz-pull.mjs's upsertEmployeeRoster() upserts with onConflict
// 'tenant_id,loc,person_key' — `loc` is part of the key, so a transferred person's OLD store
// never collides with their new one and the old row is never overwritten. Confirmed live against
// production `lifelenz_shift_assignments`: Bobbie's last real shift at 0006972 was 2026-11-02;
// her shifts at 0035064 run through 2026-11-30 (the pull's own 60-day lookback window), which is
// exactly why her old store kept re-requesting (and re-upserting) her roster row every run.
//
// This file tests resolveCurrentLocForDuplicates() — the pure decision logic
// reconcileRosterLocDuplicates() (scripts/lifelenz-pull.mjs) and the browser-side manual
// Employee Roster upload path BOTH call to pick which of a duplicated person's rows is current
// and which are stale (dispatch16's "test through the actual call site" bar: this IS the shared
// call site's decision, not a detached reimplementation — see src/engine/lifelenz-roster-
// dedup.js's own header comment for why it's a separate zero-import module). The IO wrapper
// itself (reconcileRosterLocDuplicates) was verified live, read-only (dryRun:true) against real
// production data via scripts/lifelenz-roster-duplicate-report.mjs — see that script and this
// dispatch's memory file for the exact measured output (48 real person_keys affected, Bobbie's
// own case resolving to current=0035064/stale=[0006972], matching the owner's report exactly).
import { describe, it, expect } from 'vitest';
import { resolveCurrentLocForDuplicates, resolveManualRosterRows } from '../engine/lifelenz-roster-dedup.js';

describe('resolveCurrentLocForDuplicates() — cross-loc roster duplicate cleanup decision', () => {
  it('the Bobbie Marshall case: most-recent-shift loc wins, the other is flagged stale', () => {
    const rows = [
      { loc: '0006972', status: 'Active' },
      { loc: '0035064', status: 'Active' },
    ];
    // Mirrors reconcileRosterLocDuplicates()'s real call shape: only the loc holding the single
    // most-recent shift across the person's duplicate locs is present in the map.
    const { currentLoc, staleLocs } = resolveCurrentLocForDuplicates(rows, { '0035064': '2026-11-30' });
    expect(currentLoc).toBe('0035064');
    expect(staleLocs).toEqual(['0006972']);
  });

  it('a single row (no duplicate at all) is a no-op — nothing stale', () => {
    const rows = [{ loc: '0003708', status: 'Active' }];
    const { currentLoc, staleLocs } = resolveCurrentLocForDuplicates(rows, {});
    expect(currentLoc).toBe('0003708');
    expect(staleLocs).toEqual([]);
  });

  it('no shift signal at any of the duplicate locs — never guesses, leaves both alone', () => {
    const rows = [
      { loc: '0018213', status: 'Active' },
      { loc: '0044689', status: 'Active' },
    ];
    const { currentLoc, staleLocs } = resolveCurrentLocForDuplicates(rows, {});
    expect(currentLoc).toBeNull();
    expect(staleLocs).toEqual([]);
  });

  it('three-plus duplicate locs: the one most-recent-shift loc wins, ALL others are stale', () => {
    const rows = [
      { loc: '0006838', status: 'Active' },
      { loc: '0037566', status: 'Active' },
      { loc: '0038609', status: 'Active' },
    ];
    const { currentLoc, staleLocs } = resolveCurrentLocForDuplicates(rows, { '0037566': '2026-12-01' });
    expect(currentLoc).toBe('0037566');
    expect(staleLocs.sort()).toEqual(['0006838', '0038609']);
  });

  it('same status at every duplicate loc (e.g. both Terminated) is still resolved the same way — a status match is not evidence of a legitimate dual record', () => {
    const rows = [
      { loc: '0005985', status: 'Terminated' },
      { loc: '0010422', status: 'Terminated' },
    ];
    const { currentLoc, staleLocs } = resolveCurrentLocForDuplicates(rows, { '0005985': '2026-11-20' });
    expect(currentLoc).toBe('0005985');
    expect(staleLocs).toEqual(['0010422']);
  });

  it('ignores a loc with no shift-date entry when another loc has one', () => {
    const rows = [
      { loc: '0024471', status: 'Active' },
      { loc: '0003708', status: 'Active' },
    ];
    // Only the winning loc's date is ever passed in practice, but the pure function tolerates
    // an explicit falsy entry for the other loc too.
    const { currentLoc, staleLocs } = resolveCurrentLocForDuplicates(rows, { '0024471': '2026-11-27', '0003708': null }); // eslint-disable-line
    expect(currentLoc).toBe('0024471');
    expect(staleLocs).toEqual(['0003708']);
  });
});

describe('resolveManualRosterRows() — manual upload gap-fill gate (src/lib/supabase.js\'s saveLifelenzEmployeeRosterManual)', () => {
  it('a genuinely new person (no existing roster row, no name match) is saved with a synthetic name: key', () => {
    const { toSave, skipped } = resolveManualRosterRows(
      [{ fullName: 'Brand New Hire', loc: '0003708' }],
      [{ personKey: '0198671a-0000-0000-0000-000000000000', fullName: 'Someone Else' }],
    );
    expect(skipped).toBe(0);
    expect(toSave).toHaveLength(1);
    expect(toSave[0].personKey).toBe('name:brand new hire');
  });

  it('auto/emailed-first, freshest-wins: a person the automated pull already has anywhere is skipped, not overwritten', () => {
    const { toSave, skipped } = resolveManualRosterRows(
      [{ fullName: 'Bobbie Marshall', loc: '0035064', status: 'Active' }],
      [{ personKey: '0198671a-79d6-7979-9613-a72f2fcdb0b5', fullName: 'Bobbie Marshall' }],
    );
    expect(toSave).toHaveLength(0);
    expect(skipped).toBe(1);
  });

  it('a manual row matching an EXISTING roster name by exact normalized match resolves to that real person_key (not a fresh synthetic one) -- but is still gap-fill-skipped since that key already exists', () => {
    const { toSave, skipped } = resolveManualRosterRows(
      [{ fullName: '  bobbie   marshall ', loc: '0035064' }], // different casing/spacing -- still the same person
      [{ personKey: 'real-id-123', fullName: 'Bobbie Marshall' }],
    );
    expect(toSave).toHaveLength(0);
    expect(skipped).toBe(1);
  });

  it('an ambiguous name (2+ different real ids already share it) falls back to a synthetic key rather than guessing which one', () => {
    const { toSave } = resolveManualRosterRows(
      [{ fullName: 'John Smith', loc: '0003708' }],
      [
        { personKey: 'id-a', fullName: 'John Smith' },
        { personKey: 'id-b', fullName: 'John Smith' },
      ],
    );
    expect(toSave).toHaveLength(1);
    expect(toSave[0].personKey).toBe('name:john smith'); // not 'id-a' or 'id-b'
  });

  it('a row with no name at all is skipped, never guessed', () => {
    const { toSave, skipped } = resolveManualRosterRows([{ fullName: '', loc: '0003708' }], []);
    expect(toSave).toHaveLength(0);
    expect(skipped).toBe(1);
  });

  it('an empty current roster treats every manual row as a gap to fill', () => {
    const { toSave, skipped } = resolveManualRosterRows(
      [{ fullName: 'Someone New', loc: '0003708' }], [],
    );
    expect(toSave).toHaveLength(1);
    expect(skipped).toBe(0);
  });
});
