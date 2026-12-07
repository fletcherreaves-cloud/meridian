// @ts-nocheck
// Time Off > Admin > Sync Exceptions -- real day-over-day detection (2026-12-06).
// Pure-logic tests for src/engine/lifelenz-roster-status.js (shared with scripts/lifelenz-pull.mjs,
// which writes lifelenz_roster_status_changes) and src/engine/time-off.js's detectSyncExceptions()
// (which reads it back). Same engine-only style as time-off-engine.test.js, plus a few source-level
// wiring checks so a revert of the CALL SITES (the pull script's insert, the panel's use of the
// engine) fails this file too -- CLAUDE.md's "would this still pass if the change were reverted?".
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeLifelenzStatus, computeRosterStatusChanges, computeJobTitleChanges } from '../engine/lifelenz-roster-status.js';
import { buildEligibleRoster, detectSyncExceptions } from '../engine/time-off.js';

const TODAY = '2026-12-06';

describe('normalizeLifelenzStatus -- real LifeLenz values (measured live 2026-12-06)', () => {
  it("maps the real capitalized values: 'Active' / 'Terminated' / 'LOA'", () => {
    expect(normalizeLifelenzStatus('Active')).toBe('active');
    expect(normalizeLifelenzStatus('Terminated')).toBe('inactive');
    expect(normalizeLifelenzStatus('LOA')).toBe('leave');
  });
  it('is case/whitespace-insensitive and still accepts a lowercase inactive', () => {
    expect(normalizeLifelenzStatus('  terminated ')).toBe('inactive');
    expect(normalizeLifelenzStatus('inactive')).toBe('inactive');
  });
  it("never maps an unrecognized or missing status to 'inactive' (a deactivation must rest on a status we understand)", () => {
    expect(normalizeLifelenzStatus(null)).toBe('unknown');
    expect(normalizeLifelenzStatus('')).toBe('unknown');
    expect(normalizeLifelenzStatus('Pending Hire')).toBe('unknown');
  });
});

describe('computeRosterStatusChanges -- the pull script\'s read-before-overwrite diff', () => {
  const prior = [
    { loc: '0003708', person_key: 'emp-1', full_name: 'Pat Gm', status: 'Active' },
    { loc: '0003708', person_key: 'emp-2', full_name: 'Sam Swing', status: 'Active' },
    { loc: '0003708', person_key: 'name:jo trainee', full_name: 'Jo Trainee', status: 'Active' },
    { loc: '0003708', person_key: 'emp-4', full_name: 'Lee Old', status: 'Terminated' },
  ];

  it('records an Active -> Terminated flip as a status_change with both statuses', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', jobTitleCode: '00641', status: 'Terminated' }];
    expect(computeRosterStatusChanges(rows, prior, TODAY)).toEqual([{
      loc: '0003708', person_key: 'emp-1', employee_name: 'Pat Gm', job_title: '00641',
      change_type: 'status_change', prior_status: 'Active', new_status: 'Terminated', effective_date: TODAY,
      matched_by: null,
    }]);
  });

  it('records a rehire (Terminated -> Active) too', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-4', fullName: 'Lee Old', status: 'Active' }];
    const [c] = computeRosterStatusChanges(rows, prior, TODAY);
    expect(c).toMatchObject({ change_type: 'status_change', prior_status: 'Terminated', new_status: 'Active' });
  });

  it('an unchanged status (including a case-only difference) records nothing', () => {
    const rows = [
      { loc: '0003708', personKey: 'emp-2', fullName: 'Sam Swing', status: 'Active' },
      { loc: '0003708', personKey: 'emp-4', fullName: 'Lee Old', status: 'terminated' },
    ];
    expect(computeRosterStatusChanges(rows, prior, TODAY)).toEqual([]);
  });

  it('a person_key the store has never held is a first_seen event with prior_status null', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-9', fullName: 'New Person', jobTitleCode: '00647', status: 'Active' }];
    expect(computeRosterStatusChanges(rows, prior, TODAY)).toEqual([expect.objectContaining({
      person_key: 'emp-9', change_type: 'first_seen', prior_status: null, new_status: 'Active',
    })]);
  });

  it("flags a job-code-matched row's event with matched_by:'job_code', distinct from a clean name match", () => {
    const rows = [{ loc: '0003708', personKey: 'emp-9', fullName: 'Married Name', jobTitleCode: '00647', status: 'Active', matchedBy: 'job_code' }];
    const [c] = computeRosterStatusChanges(rows, prior, TODAY);
    expect(c).toMatchObject({ change_type: 'first_seen', matched_by: 'job_code' });
  });

  it('person_key churn (synthetic name: key -> real id, same name, same store) is NOT a new person', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-3', fullName: 'Jo Trainee', status: 'Active' }];
    expect(computeRosterStatusChanges(rows, prior, TODAY)).toEqual([]);
  });

  it('person_key churn still catches a real status flip, compared against the old-key row', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-3', fullName: 'Jo Trainee', status: 'Terminated' }];
    expect(computeRosterStatusChanges(rows, prior, TODAY)).toEqual([expect.objectContaining({
      person_key: 'emp-3', change_type: 'status_change', prior_status: 'Active', new_status: 'Terminated',
    })]);
  });

  it("a store's very first pull (no prior rows for that loc) is a baseline: no first_seen flood", () => {
    const rows = [
      { loc: '0005183', personKey: 'emp-a', fullName: 'A A', status: 'Active' },
      { loc: '0005183', personKey: 'emp-b', fullName: 'B B', status: 'Terminated' },
    ];
    expect(computeRosterStatusChanges(rows, prior, TODAY)).toEqual([]);
    expect(computeRosterStatusChanges(rows, [], TODAY)).toEqual([]);
  });

  it('a missing status on either side is not comparable and is skipped', () => {
    const priorNull = [{ loc: '0003708', person_key: 'emp-1', full_name: 'Pat Gm', status: null }];
    expect(computeRosterStatusChanges([{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', status: 'Terminated' }], priorNull, TODAY)).toEqual([]);
    expect(computeRosterStatusChanges([{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', status: null }], prior, TODAY)).toEqual([]);
  });

  it('a row repeated in one CSV records one event, not two', () => {
    const r = { loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', status: 'Terminated' };
    expect(computeRosterStatusChanges([r, r], prior, TODAY)).toHaveLength(1);
  });
});

describe('computeJobTitleChanges -- the promotion-date signal (owner ask, 2026-12-07)', () => {
  const prior = [
    { loc: '0003708', person_key: 'emp-1', full_name: 'Pat Gm', job_title_code: '00650' },
    { loc: '0003708', person_key: 'emp-2', full_name: 'Sam Swing', job_title_code: '00647' },
    { loc: '0003708', person_key: 'name:jo trainee', full_name: 'Jo Trainee', job_title_code: '00648' },
    { loc: '0003708', person_key: 'emp-4', full_name: 'Lee Null', job_title_code: null },
  ];

  it('a job-title change (e.g. a promotion) is recorded with both codes', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', jobTitleCode: '00647', status: 'Active' }];
    expect(computeJobTitleChanges(rows, prior, TODAY)).toEqual([{
      loc: '0003708', person_key: 'emp-1', employee_name: 'Pat Gm', job_title: '00647',
      prior_job_title: '00650', change_type: 'job_title_change', new_status: 'Active', prior_status: null,
      effective_date: TODAY, matched_by: null,
    }]);
  });

  it('an unchanged job title records nothing', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-2', fullName: 'Sam Swing', jobTitleCode: '00647', status: 'Active' }];
    expect(computeJobTitleChanges(rows, prior, TODAY)).toEqual([]);
  });

  it("a brand-new person (no prior row at all) is NOT logged here -- first_seen belongs to computeRosterStatusChanges", () => {
    const rows = [{ loc: '0003708', personKey: 'emp-9', fullName: 'New Person', jobTitleCode: '00647', status: 'Active' }];
    expect(computeJobTitleChanges(rows, prior, TODAY)).toEqual([]);
  });

  it('no prior job title on file is not comparable -- never a fabricated "change from null"', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-4', fullName: 'Lee Null', jobTitleCode: '00647', status: 'Active' }];
    expect(computeJobTitleChanges(rows, prior, TODAY)).toEqual([]);
  });

  it('person_key churn (synthetic name: key -> real id) is matched by name, not treated as a new hire', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-3', fullName: 'Jo Trainee', jobTitleCode: '00648', status: 'Active' }];
    expect(computeJobTitleChanges(rows, prior, TODAY)).toEqual([]);
    const promoted = [{ loc: '0003708', personKey: 'emp-3', fullName: 'Jo Trainee', jobTitleCode: '00647', status: 'Active' }];
    expect(computeJobTitleChanges(promoted, prior, TODAY)).toEqual([expect.objectContaining({
      person_key: 'emp-3', prior_job_title: '00648', job_title: '00647',
    })]);
  });

  it('a row with no job title code at all is never a candidate', () => {
    const rows = [{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', jobTitleCode: null, status: 'Active' }];
    expect(computeJobTitleChanges(rows, prior, TODAY)).toEqual([]);
  });

  it('a row repeated in one CSV records one event, not two', () => {
    const r = { loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', jobTitleCode: '00647', status: 'Active' };
    expect(computeJobTitleChanges([r, r], prior, TODAY)).toHaveLength(1);
  });
});

describe('buildEligibleRoster -- carries the matched LifeLenz key + job code for change-log lookup', () => {
  it('a profile matched to LifeLenz by NAME carries the roster row\'s own person_key as lifelenzPersonKey', () => {
    const profiles = [{ id: 'u1', name: 'Pat Gm', email: 'p@x.com', role: 'gm', accessible_locs: ['0003708'], person: null }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', jobTitleCode: '00641', status: 'Active' }];
    const [row] = buildEligibleRoster({ profiles, lifelenzRoster });
    expect(row).toMatchObject({ personId: 'u1', personKey: null, lifelenzPersonKey: 'emp-1', jobTitleCode: '00641' });
  });
});

// ── Task 2 (2026-12-07): buildEligibleRoster's identityLinks union source ──────────────────────
describe('buildEligibleRoster -- identityLinks ("match to existing user" / "move to user")', () => {
  it('merges a LifeLenz-only candidate into the linked EXISTING profile -- no separate "new" row', () => {
    const profiles = [{ id: 'u1', name: 'Jane Doe', email: 'jane@x.com', role: 'gm', accessible_locs: ['0003708'], person: null }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'name:jane smith', fullName: 'Jane Smith', jobTitleCode: '00641', status: 'Active' }];
    const identityLinks = [{ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u1', undoneAt: null }];
    const roster = buildEligibleRoster({ profiles, lifelenzRoster, identityLinks });
    expect(roster).toHaveLength(1); // not 2 -- no separate "Jane Smith" row
    expect(roster[0]).toMatchObject({ personId: 'u1', provenance: 'both', lifelenzPersonKey: 'name:jane smith', lifelenzStatus: 'Active' });
  });

  it('an undone link is inert -- the candidate shows up separately again, exactly as before Task 2', () => {
    const profiles = [{ id: 'u1', name: 'Jane Doe', role: 'gm', accessible_locs: ['0003708'], person: null }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'name:jane smith', fullName: 'Jane Smith', jobTitleCode: '00641', status: 'Active' }];
    const identityLinks = [{ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u1', undoneAt: '2026-12-07T00:00:00Z' }];
    const roster = buildEligibleRoster({ profiles, lifelenzRoster, identityLinks });
    expect(roster).toHaveLength(2);
  });

  it('a link scoped to a DIFFERENT loc never cross-links a same-named synthetic key at another store', () => {
    const profiles = [{ id: 'u1', name: 'Jane Doe', role: 'gm', accessible_locs: ['0003708'], person: null }];
    const lifelenzRoster = [{ loc: '0005183', personKey: 'name:jane smith', fullName: 'Jane Smith', jobTitleCode: '00641', status: 'Active' }];
    const identityLinks = [{ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'u1', undoneAt: null }];
    const roster = buildEligibleRoster({ profiles, lifelenzRoster, identityLinks });
    expect(roster).toHaveLength(2); // the 0005183 row is a DIFFERENT person -- not merged
  });

  it('a link whose target profile is missing/ineligible never silently drops the LifeLenz candidate', () => {
    const lifelenzRoster = [{ loc: '0003708', personKey: 'name:jane smith', fullName: 'Jane Smith', jobTitleCode: '00641', status: 'Active' }];
    const identityLinks = [{ loc: '0003708', lifelenzPersonKey: 'name:jane smith', linkedPersonId: 'ghost-profile', undoneAt: null }];
    const roster = buildEligibleRoster({ profiles: [], lifelenzRoster, identityLinks });
    expect(roster).toHaveLength(1); // still listed, not dropped
    expect(roster[0].personId).toBeNull();
  });

  it('propagates lifelenzMatchedBy from a job-code-resolved roster row through to the eligible roster row', () => {
    const profiles = [{ id: 'u1', name: 'Pat Gm', role: 'gm', accessible_locs: ['0003708'], person: 'emp-real-id-2' }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'emp-real-id-2', fullName: 'Pat Gm', jobTitleCode: '00641', status: 'Active', matchedBy: 'job_code' }];
    const [row] = buildEligibleRoster({ profiles, lifelenzRoster });
    expect(row.lifelenzMatchedBy).toBe('job_code');
  });

  it('a clean (non-job-code) match carries lifelenzMatchedBy: null', () => {
    const profiles = [{ id: 'u1', name: 'Pat Gm', role: 'gm', accessible_locs: ['0003708'], person: 'emp-1' }];
    const lifelenzRoster = [{ loc: '0003708', personKey: 'emp-1', fullName: 'Pat Gm', jobTitleCode: '00641', status: 'Active' }];
    const [row] = buildEligibleRoster({ profiles, lifelenzRoster });
    expect(row.lifelenzMatchedBy).toBeNull();
  });
});

describe('detectSyncExceptions', () => {
  const lz = (personKey, fullName, status, jobTitleCode = '00641', loc = '0003708') => ({ loc, personKey, fullName, status, jobTitleCode });
  const ev = (personKey, changeType, priorStatus, newStatus, effectiveDate, extra = {}) =>
    ({ loc: '0003708', personKey, changeType, priorStatus, newStatus, effectiveDate, detectedAt: `${effectiveDate}T10:00:00Z`, ...extra });

  it("regression: a real 'Terminated' account holder IS flagged (the old === 'inactive' check never fired on real data)", () => {
    const roster = buildEligibleRoster({
      profiles: [{ id: 'u1', name: 'Pat Gm', role: 'gm', accessible_locs: ['0003708'], person: 'emp-1' }],
      lifelenzRoster: [lz('emp-1', 'Pat Gm', 'Terminated')],
    });
    const out = detectSyncExceptions({ roster, statusChanges: null });
    expect(out.flaggedInactive.map(r => r.personId)).toEqual(['u1']);
    expect(out.flaggedInactive[0]).toMatchObject({ signal: 'snapshot', effectiveStatus: 'inactive' });
  });

  it('a flip observed in the change log is flagged with when and from-what', () => {
    const roster = buildEligibleRoster({
      profiles: [{ id: 'u1', name: 'Pat Gm', role: 'gm', accessible_locs: ['0003708'], person: 'emp-1' }],
      lifelenzRoster: [lz('emp-1', 'Pat Gm', 'Terminated')],
    });
    const out = detectSyncExceptions({ roster, statusChanges: [ev('emp-1', 'status_change', 'Active', 'Terminated', '2026-12-04')] });
    expect(out.mode).toBe('change_log');
    expect(out.flaggedInactive[0]).toMatchObject({ signal: 'change_log', changedAt: '2026-12-04', priorStatus: 'Active', newStatus: 'Terminated' });
  });

  it('with NO readable roster (GM-tier Time Off Admin -- wage-gated table returns 0 rows), the change log alone still flags the person', () => {
    const roster = buildEligibleRoster({
      profiles: [{ id: 'u1', name: 'Pat Gm', role: 'gm', accessible_locs: ['0003708'], person: 'emp-1' }],
      lifelenzRoster: [],
    });
    expect(detectSyncExceptions({ roster, statusChanges: null }).flaggedInactive).toEqual([]);
    const out = detectSyncExceptions({ roster, statusChanges: [ev('emp-1', 'status_change', 'Active', 'Terminated', '2026-12-04')] });
    expect(out.flaggedInactive).toHaveLength(1);
    expect(out.flaggedInactive[0]).toMatchObject({ personId: 'u1', signal: 'change_log' });
  });

  it('the latest event wins when a person flipped more than once (terminated, then rehired = not flagged)', () => {
    const roster = buildEligibleRoster({ profiles: [{ id: 'u1', name: 'Pat Gm', role: 'gm', accessible_locs: ['0003708'], person: 'emp-1' }] });
    const out = detectSyncExceptions({ roster, statusChanges: [
      ev('emp-1', 'status_change', 'Terminated', 'Active', '2026-12-05'),
      ev('emp-1', 'status_change', 'Active', 'Terminated', '2026-11-20'),
    ] });
    expect(out.flaggedInactive).toEqual([]);
  });

  it('LOA is never flagged inactive, and an already-deactivated account is not re-flagged', () => {
    const roster = buildEligibleRoster({
      profiles: [
        { id: 'u1', name: 'On Leave', role: 'gm', accessible_locs: ['0003708'], person: 'emp-1' },
        { id: 'u2', name: 'Done Already', role: 'gm', accessible_locs: ['0003708'], person: 'emp-2' },
      ],
      lifelenzRoster: [lz('emp-1', 'On Leave', 'LOA'), lz('emp-2', 'Done Already', 'Terminated')],
    });
    const out = detectSyncExceptions({ roster, statusChanges: [], accountStatus: [{ personId: 'u2', status: 'deactivated' }] });
    expect(out.flaggedInactive).toEqual([]);
  });

  it('change_log mode: LifeLenz-only people already on the roster before tracking are baseline, not "new"', () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [lz('emp-1', 'Long Timer', 'Active'), lz('emp-2', 'Fresh Hire', 'Active', '00647')] });
    const out = detectSyncExceptions({ roster, statusChanges: [ev('emp-2', 'first_seen', null, 'Active', '2026-12-05')] });
    expect(out.newOrEligible.map(r => r.personKey)).toEqual(['emp-2']);
    expect(out.newOrEligible[0]).toMatchObject({ reason: 'first_seen', changedAt: '2026-12-05' });
    expect(out.baselineCount).toBe(1);
  });

  it("change_log mode: a rehire (status_change back to Active) is listed as 'returned'", () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [lz('emp-1', 'Back Again', 'Active')] });
    const out = detectSyncExceptions({ roster, statusChanges: [ev('emp-1', 'status_change', 'Terminated', 'Active', '2026-12-03')] });
    expect(out.newOrEligible[0]).toMatchObject({ personKey: 'emp-1', reason: 'returned', priorStatus: 'Terminated' });
  });

  it('snapshot mode (log unavailable) keeps listing active LifeLenz-only people, as before -- but never terminated ones', () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [lz('emp-1', 'Active One', 'Active'), lz('emp-2', 'Gone One', 'Terminated')] });
    const out = detectSyncExceptions({ roster, statusChanges: null });
    expect(out.mode).toBe('snapshot');
    expect(out.newOrEligible.map(r => r.personKey)).toEqual(['emp-1']);
    expect(out.newOrEligible[0].reason).toBe('snapshot');
  });

  it('known non-manager job codes (Crew Person / Crew Trainer / Backup Maintenance) are never "possibly eligible"; unknown codes stay listed', () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [
      lz('emp-1', 'Crew Kid', 'Active', '00650'), lz('emp-2', 'Trainer', 'Active', '00648'),
      lz('emp-3', 'Maint', 'Active', '00670'), lz('emp-4', 'Mystery Code', 'Active', '00671'),
    ] });
    expect(detectSyncExceptions({ roster, statusChanges: null }).newOrEligible.map(r => r.personKey)).toEqual(['emp-4']);
    const log = ['emp-1', 'emp-2', 'emp-3', 'emp-4'].map(k => ev(k, 'first_seen', null, 'Active', '2026-12-05'));
    expect(detectSyncExceptions({ roster, statusChanges: log }).newOrEligible.map(r => r.personKey)).toEqual(['emp-4']);
  });

  it('an org-assigned seat with no account is always listed (assignment is the eligibility evidence), even in change_log mode with no event', () => {
    const roster = buildEligibleRoster({ staffAssignments: [{ person: 'geid-7', role: 'gm', target_type: 'store', target: '0006972', start: '2026-01-01' }], asOfDate: '2026-06-01' });
    const out = detectSyncExceptions({ roster, statusChanges: [] });
    expect(out.newOrEligible).toHaveLength(1);
    expect(out.newOrEligible[0]).toMatchObject({ personKey: 'geid-7', reason: 'assignment' });
  });

  it('a dismissed candidate stays hidden until the dismissal is undone', () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [lz('emp-2', 'Fresh Hire', 'Active')] });
    const statusChanges = [ev('emp-2', 'first_seen', null, 'Active', '2026-12-05')];
    expect(detectSyncExceptions({ roster, statusChanges, dismissals: [{ loc: '3708', candidateKey: 'emp-2', undoneAt: null }] }).newOrEligible).toEqual([]);
    expect(detectSyncExceptions({ roster, statusChanges, dismissals: [{ loc: '3708', candidateKey: 'emp-2', undoneAt: '2026-12-06' }] }).newOrEligible).toHaveLength(1);
  });

  it("Task 1's job-code match surfaces on the sync-exception row via the change-log event's own matched_by", () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [lz('emp-2', 'Fresh Hire', 'Active', '00647')] });
    const out = detectSyncExceptions({ roster, statusChanges: [ev('emp-2', 'first_seen', null, 'Active', '2026-12-05', { matchedBy: 'job_code' })] });
    expect(out.newOrEligible[0]).toMatchObject({ personKey: 'emp-2', lifelenzMatchedBy: 'job_code' });
  });

  it('lists the most recent events first', () => {
    const roster = buildEligibleRoster({ lifelenzRoster: [lz('emp-1', 'Aaron Older', 'Active'), lz('emp-2', 'Zed Newer', 'Active')] });
    const out = detectSyncExceptions({ roster, statusChanges: [
      ev('emp-1', 'first_seen', null, 'Active', '2026-11-20'), ev('emp-2', 'first_seen', null, 'Active', '2026-12-05'),
    ] });
    expect(out.newOrEligible.map(r => r.personKey)).toEqual(['emp-2', 'emp-1']);
  });
});

describe('wiring -- the call sites actually use the new detection', () => {
  const read = p => readFileSync(resolve(__dirname, p), 'utf8');

  it('scripts/lifelenz-pull.mjs computes status changes from the same prior read and inserts them into lifelenz_roster_status_changes', () => {
    const src = read('../../scripts/lifelenz-pull.mjs');
    expect(src).toMatch(/import \{ computeRosterStatusChanges, computeJobTitleChanges \} from '\.\.\/src\/engine\/lifelenz-roster-status\.js'/);
    expect(src).toMatch(/computeRosterStatusChanges\(rows, current/);
    expect(src).toMatch(/from\('lifelenz_roster_status_changes'\)\.insert\(statusChanges\)/);
    // The prior read must be loc-scoped (an unscoped read is truncated at 1000 of 1924 rows), and
    // (2026-12-07) must also carry job_title_code so computeJobTitleChanges has a prior to diff.
    expect(src).toMatch(/select\('loc,person_key,pay_rate,status,full_name,job_title_code'\)\.in\('loc', locs\)/);
    // And the diff must run BEFORE the upsert that overwrites the prior status.
    const body = src.slice(src.indexOf('async function pullEmployeeRoster('));
    expect(body.indexOf('detectAndRecordLifelenzRosterChanges(rows)')).toBeLessThan(body.indexOf('upsertEmployeeRoster(rows)'));
  });

  it("src/views/time-off.js's Sync Exceptions uses detectSyncExceptions, not an inline status-string compare", () => {
    const src = read('../views/time-off.js');
    expect(src).toMatch(/detectSyncExceptions\(\{ roster, statusChanges, accountStatus, dismissals \}\)/);
    expect(src).not.toMatch(/lifelenzStatus\s*[!=]==\s*'inactive'/);
    expect(src).toMatch(/loadLifelenzRosterStatusChanges\(\)/);
  });

  it('the new schema file is committed and clearly marked with its live/draft status', () => {
    // Was 'DRAFT -- NOT YET RUN' until the owner's 2026-12-06 go-ahead; updated to '✅ LIVE'
    // once run and measured (table + RLS + policies + columns confirmed via the Management API).
    // This test only guards that the header states a status at all, not which one -- a future
    // migration or rollback is expected to change this line, not break this assertion.
    const sql = read('../../supabase/schema-lifelenz-roster-status-changes.sql');
    expect(sql.split('\n')[0]).toMatch(/DRAFT -- NOT YET RUN|✅ LIVE/);
    expect(sql).toMatch(/create table if not exists public\.lifelenz_roster_status_changes/);
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(/tenant_id/);
  });
});
