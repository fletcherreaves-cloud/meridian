// @ts-nocheck
// ── Time Off demo/test data (owner ask, 2026-12-07 morning: "give it a test/demo mode of dummy
// data to see what reporting and admin and normal usage would look like" -- wanted ready same day
// for an owner meeting in Ada showing off 2027 initiatives). ───────────────────────────────────
//
// Pure, deterministic generator -- no Supabase calls, no randomness, no writes. TimeOffPanel's
// "Demo Mode" toggle (src/views/time-off.js) swaps its already-loaded state arrays for this
// bundle's contents via the SAME setters loadAll() uses, so every tab (Reports, Users & Balances,
// Approvals, My Time Off, Team Calendar) renders exactly as it would for real data -- no new
// render-path code needed anywhere else in the file. Turning demo mode back off just re-runs
// loadAll() and the real data returns untouched; nothing here is ever persisted.
//
// Every id below is a syntactically valid UUID (so a stray click on an action button that still
// calls the real decide/propose/etc. functions fails soft -- a real Postgres UPDATE matching zero
// rows, not a format-validation crash) but is drawn from a reserved, obviously-fake range
// (00000000-demo-...) that can never collide with a real profile/request/balance id. No real
// employee names, emails or stores-as-identifiers are used -- store NUMBERS are real (so
// sName()/storeLabelOf() resolve to real, recognizable names in the UI, which is the point of a
// demo), but every PERSON is invented.
import { dKey } from '../utils/date.js';

const _uuid = n => `00000000-dddd-4000-8000-${String(n).padStart(12, '0')}`;

// A spread of real store numbers across both states, reused from constants.js's STORE_NAMES --
// chosen for name recognizability in a demo, not for any operational reason.
const OK = { ardmore: '3708', chickasha: '5183', durant: '5985', ada: '6972' };
const FL = { chipley: '6178', defuniak: '6838', mossyHead: '37566', freeport: '38609' };

const CAST = [
  // [personId suffix, name, role, loc (null = district/patch tier), jobTitleCode]
  [1,  'Jordan Patel',    'gm',             OK.ardmore,  '00100'],
  [2,  'Casey Nguyen',    'sm_am_dm',       OK.ardmore,  '00200'],
  [3,  'Morgan Ellis',    'gm',             FL.freeport, '00100'],
  [4,  'Taylor Brooks',   'sm_am_dm',       FL.freeport, '00200'],
  [5,  'Avery Kim',       'gm',             OK.chickasha,'00100'],
  [6,  'Riley Santos',    'gm',             OK.durant,   '00100'],
  [7,  'Dana Whitfield',  'gm',             OK.ada,      '00100'],
  [8,  'Harper Lowe',     'gm',             FL.chipley,  '00100'],
  [9,  'Quinn Osei',      'gm',             FL.defuniak, '00100'],
  [10, 'Sam Reyes',       'gm',             FL.mossyHead,'00100'],
  [11, 'Logan Farrow',    'area_supervisor',null,        null],
  [12, 'Priya Chandra',   'area_supervisor',null,        null],
  [13, 'Blair Osgood',    'om',             null,        null],
  [14, 'Terry Vance',     'do',             null,        null],
];

function demoRoster() {
  return CAST.map(([n, name, role, loc, jobTitleCode]) => ({
    key: `demo-${n}`, personId: _uuid(n), personKey: `demo-person-${n}`, name,
    email: `demo.person${n}@example-demo.invalid`, phone: null, role, loc,
    provenance: 'both', source: 'demo', lifelenzStatus: 'Active',
    lifelenzPersonKey: `demo-lz-${n}`, jobTitleCode,
  }));
}

// Area Supervisors' direct store coverage + the OM/DO oversight chain -- same shape
// assignment-graph.js's resolveScope()/staff_assignments reads elsewhere in the real app, so View
// As Role's patch-tier scoping (viewAsAllowedLocs) resolves sensibly over this demo cast too.
function demoStaffAssignments() {
  const START = '2026-01-01';
  return [
    { person: 'Logan Farrow', role: 'area_supervisor', target_type: 'store', target: OK.ardmore, start: START, end: null, isPrimary: true },
    { person: 'Logan Farrow', role: 'area_supervisor', target_type: 'store', target: OK.chickasha, start: START, end: null, isPrimary: true },
    { person: 'Logan Farrow', role: 'area_supervisor', target_type: 'store', target: OK.durant, start: START, end: null, isPrimary: true },
    { person: 'Priya Chandra', role: 'area_supervisor', target_type: 'store', target: FL.freeport, start: START, end: null, isPrimary: true },
    { person: 'Priya Chandra', role: 'area_supervisor', target_type: 'store', target: FL.chipley, start: START, end: null, isPrimary: true },
    { person: 'Priya Chandra', role: 'area_supervisor', target_type: 'store', target: FL.defuniak, start: START, end: null, isPrimary: true },
    { person: 'Blair Osgood', role: 'om', target_type: 'person', target: 'Logan Farrow', start: START, end: null, isPrimary: true },
    { person: 'Blair Osgood', role: 'om', target_type: 'store', target: OK.ada, start: START, end: null, isPrimary: true },
    { person: 'Terry Vance', role: 'do', target_type: 'person', target: 'Priya Chandra', start: START, end: null, isPrimary: true },
    { person: 'Terry Vance', role: 'do', target_type: 'store', target: FL.mossyHead, start: START, end: null, isPrimary: true },
  ];
}

// Granted/used spread deliberately varied -- some comfortably used, some clearly at-risk-of-
// forfeiture (for the Utilization report's own banner + drill-down), covering both buckets this
// app tracks.
const BALANCE_PLAN = [
  [1, 'vacation', 15, 0, 6],   [1, 'pto', 5, 0, 1],
  [2, 'vacation', 10, 0, 9],   [2, 'pto', 5, 0, 4],
  [3, 'vacation', 15, 0, 3],   [3, 'pto', 5, 0, 0],
  [4, 'vacation', 10, 0, 10],
  [5, 'vacation', 12, 0, 0],   // fully at risk -- 0 used
  [6, 'vacation', 12, 0, 4],
  [7, 'vacation', 12, 0, 11],
  [8, 'vacation', 10, 0, 2],
  [9, 'vacation', 10, 0, 5],
  [10, 'vacation', 10, 0, 1],
  [11, 'vacation', 15, 2, 7],  [11, 'pto', 5, 0, 2],
  [12, 'vacation', 15, 0, 14], // AS-tier at risk
  [13, 'vacation', 18, 0, 6],
  [14, 'vacation', 20, 0, 0],  // DO-tier fully unused
];

function demoBalances(year) {
  const locByN = Object.fromEntries(CAST.map(([n, , , loc]) => [n, loc]));
  return BALANCE_PLAN.map(([n, bucket, granted, carried, used]) => ({
    personId: _uuid(n), loc: locByN[n], bucket, year,
    grantedDays: granted, carriedInDays: carried, usedDays: used, adjustedDays: 0,
    grantSource: 'manual', updatedAt: `${year}-01-01T00:00:00.000Z`,
  }));
}

// Requests spread across every status + every time horizon the UI actually surfaces:
//  - 'pending', mixed ages -> Approvals' queue + "oldest pending" landing card
//  - 'approved', inside this calendar week -> My Time Off's "Off this week" + its KPI tile
//  - 'approved', 3-10 days out -> Approvals' "Coming up" landing card
//  - 'denied' -> the Denied Requests report
function demoRequests(today = new Date()) {
  const addDays = n => dKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
  const rows = [
    // Pending, oldest first.
    { n: 10, id: 101, bucket: 'vacation', status: 'pending', start: 20, end: 22, createdDaysAgo: 9, note: 'Family trip' },
    { n: 8,  id: 102, bucket: 'vacation', status: 'pending', start: 25, end: 26, createdDaysAgo: 5, note: '' },
    { n: 4,  id: 103, bucket: 'pto',      status: 'pending', start: 3,  end: 3,  createdDaysAgo: 1, note: 'Doctor appointment' },
    // Approved, this week (relative to "today" so the demo always looks current on the day it's shown).
    { n: 2,  id: 104, bucket: 'vacation', status: 'approved', start: 0, end: 1, createdDaysAgo: 14, note: '' },
    { n: 6,  id: 105, bucket: 'vacation', status: 'approved', start: 1, end: 2, createdDaysAgo: 20, note: '' },
    // Approved, coming up within two weeks.
    { n: 3,  id: 106, bucket: 'vacation', status: 'approved', start: 8, end: 12, createdDaysAgo: 18, note: 'Anniversary trip' },
    { n: 9,  id: 107, bucket: 'vacation', status: 'approved', start: 13, end: 13, createdDaysAgo: 10, note: '' },
    // Denied.
    { n: 5,  id: 108, bucket: 'vacation', status: 'denied',  start: 30, end: 33, createdDaysAgo: 4, note: 'Wanted the week of the regional cook-off' },
    { n: 7,  id: 109, bucket: 'vacation', status: 'denied',  start: -5, end: -3, createdDaysAgo: 12, note: '' },
  ];
  return rows.map(r => ({
    id: _uuid(1000 + r.id), personId: _uuid(r.n), loc: CAST.find(c => c[0] === r.n)[3],
    bucket: r.bucket, startDate: addDays(r.start), endDate: addDays(r.end),
    daysRequested: r.end - r.start + 1, note: r.note, status: r.status, currentStep: 0,
    awardedBy: null, paid: true,
    createdAt: new Date(today.getTime() - r.createdDaysAgo * 86400000).toISOString(),
    decidedAt: r.status === 'pending' ? null : new Date(today.getTime() - Math.max(0, r.createdDaysAgo - 1) * 86400000).toISOString(),
  }));
}

// One pending direct-report-proposed balance-change request, to populate the OM/DO+ decision
// section (and to prove, when "View as GM" is active, that this section correctly disappears).
function demoBalanceChangeRequests() {
  return [{
    id: _uuid(2001), status: 'pending', targetPersonId: _uuid(6), proposerId: _uuid(11),
    bucket: 'vacation', year: new Date().getFullYear(), proposedGrantedDays: 14, proposedCarriedInDays: null,
    proposedAdjustedDays: null, reason: 'Make-good for a shift swap last quarter', createdAt: new Date().toISOString(),
  }];
}

function demoProfiles() {
  return demoRoster().map(r => ({ id: r.personId, name: r.name, email: r.email, role: r.role, accessible_locs: r.loc ? [r.loc] : null, person: r.personKey }));
}

// Everything TimeOffPanel's loadAll() normally fetches, in the SAME shapes -- see this file's own
// header comment for exactly how TimeOffPanel swaps these in/out.
export function buildDemoTimeOffData({ asOfDate = new Date(), year = asOfDate.getFullYear() } = {}) {
  return {
    roster: demoRoster(),
    balances: demoBalances(year),
    requests: demoRequests(asOfDate),
    staffAssignments: demoStaffAssignments(),
    balanceChangeRequests: demoBalanceChangeRequests(),
    profiles: demoProfiles(),
    admins: [],
    accountStatus: [],
    dismissals: [],
    identityLinks: [],
    hireDates: [],
    statusChanges: null,
  };
}
