// @ts-nocheck
// ── Time Off synthetic-data generator (stress-test dispatch, 2026-12-06) ─────────────────────────
// One seeded, sized, internally-consistent world for the whole Time Off domain, so tests (and
// later dispatches) stop hand-rolling 3-row fixtures per slice. NOT imported by any app code --
// test-only, never bundled (nothing under src/ outside __tests__ imports this file).
//
// Every shape here is the CAMELCASE shape src/lib/supabase.js's loaders hand to
// src/engine/time-off.js (loadTimeOffBalances / loadTimeOffRequests / loadTimeOffApprovalRouting /
// loadTimeOffBlackoutDates / loadStaffAssignments / loadLifelenzRosterStatusChanges ...), checked
// against those loaders' own .map() bodies, not guessed. `toDbTables()` below converts the same
// world to the snake_case rows Postgres would hold, for the in-memory Supabase fake
// (src/test-utils/fake-time-off-supabase.js) that lets the REAL loaders run end to end.
//
// Stores are the REAL STORE_NAMES/INV_ORG_COORDS locs (unpadded, exactly as the app stores them);
// patches are derived from INV_ORG_COORDS' own `sup` grouping, states from its `state`. People are
// synthetic -- names come from a fixed synthetic list, never from the real supervisor/operator
// names in constants.js, so a fixture dump never reads as a real employee record.
//
// Internal-consistency invariants (asserted by time-off-e2e-harness.test.js's fixture suite):
//   - every balance's usedDays == the sum of daysRequested over that person/bucket/year's
//     APPROVED, paid, non-awarded requests, with the year taken from startDate -- exactly the
//     booking rule enforce_time_off_balance() (supabase/schema-time-off.sql) applies;
//   - no balance is ever negative (the DB floor holds for every generated approval);
//   - every request's daysRequested == daysRequested(startDate, endDate) (calendar days, the same
//     count RequestTab submits);
//   - a district/patch-tier person (AS/OM/DO/VP) carries loc '' on balances/requests -- what
//     saveTimeOffBalance()/submitTimeOffRequest() actually write for a null loc
//     (`String(loc || '')...`), NOT null: time_off_balances.loc / time_off_requests.loc are NOT NULL.
import { STORE_NAMES, INV_ORG_COORDS, unpadLoc } from '../constants.js';
import { PANELS } from '../app/panel-registry.js';

// ── deterministic PRNG ────────────────────────────────────────────────────────────────────────
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Avery', 'Blake', 'Casey', 'Devon', 'Emery', 'Finley', 'Gray', 'Harper', 'Indy', 'Jules', 'Kai', 'Logan',
  'Morgan', 'Noel', 'Oakley', 'Parker', 'Quinn', 'Reese', 'Sage', 'Tatum', 'Umber', 'Vale', 'Wren', 'Xen', 'Yael', 'Zion'];
const LAST = ['Ashby', 'Brook', 'Crane', 'Dale', 'Ellis', 'Frost', 'Glenn', 'Hale', 'Irving', 'Jett', 'Keane', 'Lowe',
  'Marsh', 'North', 'Oren', 'Pike', 'Quill', 'Rowe', 'Stone', 'Thorn', 'Upton', 'Vance', 'West', 'York', 'Zell'];

const _p2 = n => String(n).padStart(2, '0');
export const dateKey = d => `${d.getUTCFullYear()}-${_p2(d.getUTCMonth() + 1)}-${_p2(d.getUTCDate())}`;
export function addDays(dk, n) { const d = new Date(dk + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return dateKey(d); }
export const calendarDays = (s, e) => Math.round((new Date(e + 'T00:00:00Z') - new Date(s + 'T00:00:00Z')) / 86400000) + 1;
const hoursBefore = (nowIso, h) => new Date(new Date(nowIso).getTime() - h * 3600000).toISOString();

// Deterministic uuid-shaped ids, prefixed per kind so a failing assertion reads at a glance.
function idMaker() {
  const counters = {};
  return (kind) => {
    counters[kind] = (counters[kind] || 0) + 1;
    const pre = { profile: '1', request: '2', step: '3', routing: '4', blackout: '5' }[kind] || '9';
    return `${pre}0000000-0000-4000-8000-${String(counters[kind]).padStart(12, '0')}`;
  };
}

export const ESCALATION_WINDOW_HOURS = 48;
// 'owner' added 2026-12-12 -- the fixture `owner` profile below carries accessible_locs:null, same
// unrestricted-scope shape as area_supervisor/om/do/vp, now that 'owner' is Time-Off eligible too
// (Fletcher's own "separate employee login" ask) -- without it, locOf() below would try
// unpadLoc(null[0]) and crash. Test-only set, independent of the real engine's own private
// _DISTRICT_ROLES (src/engine/time-off.js), which has its own separate reasons not to include vp
// or owner -- do not conflate the two.
export const DISTRICT_ROLES = new Set(['area_supervisor', 'om', 'do', 'vp', 'owner']);

// Real org structure, derived -- never re-typed. { stores, patches, states }.
export function realOrgStructure(storeLocs = null) {
  const locs = (storeLocs || Object.keys(STORE_NAMES)).map(l => unpadLoc(l)).filter(l => INV_ORG_COORDS[l]);
  const supNames = [...new Set(locs.map(l => INV_ORG_COORDS[l].sup))].sort();
  const patchOf = sup => `patch-${supNames.indexOf(sup) + 1}`;
  const stores = locs.map(loc => ({ loc, name: STORE_NAMES[loc], state: INV_ORG_COORDS[loc].state, patch: patchOf(INV_ORG_COORDS[loc].sup) }));
  const patches = supNames.map(sup => {
    const ls = stores.filter(s => INV_ORG_COORDS[s.loc].sup === sup).map(s => s.loc);
    return { id: patchOf(sup), locs: ls, state: INV_ORG_COORDS[ls[0]].state };
  });
  const states = [...new Set(stores.map(s => s.state))].sort().map(st => ({ id: st, locs: stores.filter(s => s.state === st).map(s => s.loc) }));
  return { stores, patches, states };
}

// ── the generator ─────────────────────────────────────────────────────────────────────────────
// Options:
//   seed              -- PRNG seed (same seed => byte-identical world)
//   year              -- the balance year the world is "in"
//   now               -- ISO timestamp the world's clock reads (createdAt offsets are relative to it)
//   stores            -- loc subset (default: every real store)
//   staffPerStore     -- store-level people per store (cycles gm, sm_am_dm, manager, manager, ...)
//   requestsPerPerson -- [min, max] ordinary requests generated per eligible person
//   policies          -- overrides for the singleton time_off_policies row
export function buildTimeOffFixture(opts = {}) {
  const {
    seed = 20261206, year = 2026, now = '2026-12-06T15:00:00.000Z',
    stores: storeLocs = null, staffPerStore = 3, requestsPerPerson = [0, 3],
    policies: policyOverrides = {},
  } = opts;
  const rand = mulberry32(seed);
  const pick = arr => arr[Math.floor(rand() * arr.length)];
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const newId = idMaker();
  let nameN = 0;
  const nextName = () => { const n = nameN++; return `${FIRST[n % FIRST.length]} ${LAST[Math.floor(n / FIRST.length) % LAST.length]}${n >= FIRST.length * LAST.length ? ' ' + n : ''}`; };

  const org = realOrgStructure(storeLocs);
  const policies = {
    vacationDaysPerYear: 10, ptoDaysPerYear: 5, carryoverRule: 'capped_carryover', carryoverCapDays: 5,
    grantMonth: 1, grantDay: 1, prorationMethod: 'full_grant_day_one', ...policyOverrides,
  };

  const profiles = [];
  const mkProfile = (role, accessibleLocs, person, extra = {}) => {
    const name = nextName();
    const p = { id: newId('profile'), name, email: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@example.test`, role,
      accessible_locs: accessibleLocs, person: person ?? null, ...extra };
    profiles.push(p);
    return p;
  };

  // Top of the ladder.
  const owner = mkProfile('owner', null, null);
  const admin = mkProfile('admin', null, null);
  const vp = mkProfile('vp', null, 'VP Synthetic');
  const doByState = {};
  for (const st of org.states) doByState[st.id] = mkProfile('do', st.locs.slice(), `DO ${st.id} Synthetic`);
  const omByState = {};
  for (const st of org.states) omByState[st.id] = mkProfile('om', st.locs.slice(), `OM ${st.id} Synthetic`);
  const asByPatch = {};
  for (const pt of org.patches) asByPatch[pt.id] = mkProfile('area_supervisor', pt.locs.slice(), `AS ${pt.id} Synthetic`);

  // Store-level staff. geid-shaped `person` keys (G######), like the roster backfill writes.
  const STORE_ROLE_CYCLE = ['gm', 'sm_am_dm', 'manager'];
  const storeStaff = {};
  let geid = 100000;
  for (const s of org.stores) {
    storeStaff[s.loc] = [];
    for (let i = 0; i < staffPerStore; i++) {
      const role = i < STORE_ROLE_CYCLE.length ? STORE_ROLE_CYCLE[i] : 'manager';
      storeStaff[s.loc].push(mkProfile(role, [s.loc], `G${geid++}`));
    }
  }
  const gmOf = loc => storeStaff[loc][0];

  // A Time-Off-only restricted user: an ordinary manager login, plus one DENY override row per
  // registered panel except 'time-off'. That is the ONLY way the shipped panel_access_overrides
  // mechanism can express "Time Off only" -- there is no allow-list mode (see the harness test's
  // findings on what that implies for panels added later).
  const restrictedHome = org.stores[0].loc;
  const restrictedUser = mkProfile('manager', [restrictedHome], `G${geid++}`, { restricted: 'time-off-only' });
  storeStaff[restrictedHome].push(restrictedUser);
  const panelAccessOverrides = PANELS.filter(p => p.id !== 'time-off').map(p => ({
    scope_type: 'user', scope_id: restrictedUser.id, panel_id: p.id, mode: 'deny', note: 'fixture: Time Off only',
  }));
  // + the explicit ALLOW for time-off that buildTimeOffOnlyOverrideRows (permissions.js) ALWAYS writes
  // ("belt-and-suspenders"). Needed since the 2026-12-15 panel-bundle model: `manager` (B16 only) no
  // longer sees Time Off through its role, so the restricted user's one visible panel is this ALLOW.
  panelAccessOverrides.push({ scope_type: 'user', scope_id: restrictedUser.id, panel_id: 'time-off', mode: 'allow', note: 'fixture: Time Off only' });

  // office_staff (added 2026-12-06) -- a single ordinary store-scoped login, same shape as any
  // other store-level profile. Exists here solely so time-off-e2e-harness.test.js's "covers every
  // role in DEFAULT_ROLES" completeness check stays true as new roles are added -- not otherwise
  // wired into any district/staff_assignments structure, since office_staff is never a
  // staff_assignments target (same as admin/owner).
  const officeStaffHome = org.stores[0].loc;
  const officeStaffUser = mkProfile('office_staff', [officeStaffHome], `G${geid++}`);
  storeStaff[officeStaffHome].push(officeStaffUser);

  // maintenance/it_tech/people_training (added 2026-12-12) -- same shape/same reason as
  // office_staff immediately above: company-wide department teams, not store/district org-chart
  // tiers, so a single ordinary store-scoped login each is enough to keep the "covers every role
  // in DEFAULT_ROLES" completeness check true.
  const maintenanceHome = org.stores[0].loc;
  const maintenanceUser = mkProfile('maintenance', [maintenanceHome], `G${geid++}`);
  storeStaff[maintenanceHome].push(maintenanceUser);
  const itTechHome = org.stores[0].loc;
  const itTechUser = mkProfile('it_tech', [itTechHome], `G${geid++}`);
  storeStaff[itTechHome].push(itTechUser);
  const peopleTrainingHome = org.stores[0].loc;
  const peopleTrainingUser = mkProfile('people_training', [peopleTrainingHome], `G${geid++}`);
  storeStaff[peopleTrainingHome].push(peopleTrainingUser);

  // store_support (added 2026-12-12) -- same shape/same reason as the department roles above:
  // Mario Reeves' dedicated above-store RGR-prep role, not a store/district org-chart tier, so a
  // single ordinary store-scoped login is enough to keep the "covers every role in DEFAULT_ROLES"
  // completeness check true.
  const storeSupportHome = org.stores[0].loc;
  const storeSupportUser = mkProfile('store_support', [storeSupportHome], `G${geid++}`);
  storeStaff[storeSupportHome].push(storeSupportUser);

  // ── staff_assignments (engine shape: start/end, not start_date/end_date) ──
  // Store targets carry ONE holder each (the GM) -- assignment-graph.js's own one-holder-per-target
  // model. AS/OM/DO/VP are linked through person-type targets (the reports-to graph):
  // GM-geid is never a target; AS oversees nothing by store row here on purpose (see the harness
  // finding about the backfill writing BOTH GM and AS rows onto the same store target).
  const staffAssignments = [];
  for (const s of org.stores) staffAssignments.push({ person: gmOf(s.loc).person, role: 'gm', target_type: 'store', target: s.loc, start: '2025-01-01', end: null });
  // Reports-to chain: AS -> OM (of the patch's state) -> DO -> VP.
  for (const pt of org.patches) staffAssignments.push({ person: omByState[pt.state].person, role: 'om', target_type: 'person', target: asByPatch[pt.id].person, start: '2026-01-01', end: null });
  for (const st of org.states) staffAssignments.push({ person: doByState[st.id].person, role: 'do', target_type: 'person', target: omByState[st.id].person, start: '2026-01-01', end: null });
  for (const st of org.states) staffAssignments.push({ person: vp.person, role: 'vp', target_type: 'person', target: doByState[st.id].person, start: '2026-01-01', end: null });

  // ── routing: org default + a store override per OK store + one person override ──
  const routingRows = [];
  const route = (r) => routingRows.push({ id: newId('routing'), loc: null, personId: null, ...r });
  route({ stepOrder: 1, approverPersonId: vp.id, escalateAfterHours: ESCALATION_WINDOW_HOURS });
  route({ stepOrder: 2, approverPersonId: owner.id, escalateAfterHours: null });
  const routedStores = org.stores.filter(s => s.state === 'OK'); // FL stores deliberately fall to the org default
  for (const s of routedStores) {
    route({ loc: s.loc, stepOrder: 1, approverPersonId: asByPatch[s.patch].id, escalateAfterHours: ESCALATION_WINDOW_HOURS });
    route({ loc: s.loc, stepOrder: 2, approverPersonId: doByState[s.state].id, escalateAfterHours: 72 });
    route({ loc: s.loc, stepOrder: 3, approverPersonId: vp.id, escalateAfterHours: null });
  }
  const personOverrideGm = gmOf(org.stores[org.stores.length - 1].loc);
  route({ personId: personOverrideGm.id, stepOrder: 1, approverPersonId: owner.id, escalateAfterHours: 24 });

  // ── blackouts ──
  const blackouts = [
    { id: newId('blackout'), loc: null, startDate: `${year}-11-26`, endDate: `${year}-11-28`, reason: 'Thanksgiving week (org-wide)', requiresLevel: 2 },
    { id: newId('blackout'), loc: org.stores[0].loc, startDate: `${year}-07-01`, endDate: `${year}-07-05`, reason: 'Remodel', requiresLevel: 5 },
    { id: newId('blackout'), loc: null, startDate: `${year}-12-23`, endDate: `${year}-12-26`, reason: 'Holiday freeze', requiresLevel: null },
  ];

  // ── balances + requests (balances' usedDays DERIVED from approved requests, never typed) ──
  // 'owner' dropped from this exclusion 2026-12-12 -- it's real-eligible now (see ELIGIBLE_ROLES'
  // own comment, src/engine/time-off.js) so the fixture `owner` profile gets a balance too, same
  // as every other eligible role. 'admin' stays excluded -- still never eligible.
  const eligible = profiles.filter(p => p.role !== 'admin');
  const isDistrict = p => DISTRICT_ROLES.has(p.role);
  const locOf = p => (isDistrict(p) ? '' : unpadLoc(p.accessible_locs[0]));
  const balances = [];
  const balKey = (pid, bucket, y) => `${pid}|${bucket}|${y}`;
  const balByKey = new Map();
  const mkBalance = (p, bucket, y, patch = {}) => {
    const b = { personId: p.id, loc: locOf(p), bucket, year: y,
      grantedDays: bucket === 'vacation' ? policies.vacationDaysPerYear + (isDistrict(p) ? 5 : 0) : policies.ptoDaysPerYear,
      carriedInDays: 0, usedDays: 0, adjustedDays: 0, ...patch };
    balances.push(b); balByKey.set(balKey(p.id, bucket, y), b);
    return b;
  };
  for (const p of eligible) {
    mkBalance(p, 'vacation', year, { carriedInDays: rand() < 0.3 ? int(1, 3) : 0, adjustedDays: rand() < 0.1 ? 1 : 0 });
    mkBalance(p, 'pto', year);
  }
  const avail = b => b.grantedDays + b.carriedInDays + b.adjustedDays - b.usedDays;

  const requests = [];
  const approvalSteps = []; // filled by snapshotChains() -- needs the engine, so not done here
  const mkRequest = (p, r) => {
    const req = { id: newId('request'), personId: p.id, loc: locOf(p), bucket: 'vacation', note: null, status: 'pending',
      currentStep: 1, awardedBy: null, paid: true, createdAt: hoursBefore(now, 24 * 3), decidedAt: null, ...r };
    req.daysRequested = r.daysRequested ?? calendarDays(req.startDate, req.endDate);
    // Book exactly the way enforce_time_off_balance() does, and REFUSE to generate an approval the
    // DB floor would have rejected -- downgrade it to denied instead, so the world stays legal.
    if (req.status === 'approved' && !req.awardedBy && req.paid && req.bucket !== 'unpaid') {
      const b = balByKey.get(balKey(p.id, req.bucket, Number(req.startDate.slice(0, 4))));
      if (!b || avail(b) < req.daysRequested) req.status = 'denied';
      else b.usedDays += req.daysRequested;
    }
    if (req.status !== 'pending') req.decidedAt = req.decidedAt || hoursBefore(now, 24);
    requests.push(req);
    return req;
  };

  const STATUS_WEIGHTS = [['pending', 0.3], ['approved', 0.45], ['denied', 0.15], ['cancelled', 0.1]];
  const pickStatus = () => { let x = rand(); for (const [s, w] of STATUS_WEIGHTS) { if ((x -= w) < 0) return s; } return 'pending'; };
  for (const p of eligible) {
    const n = int(requestsPerPerson[0], requestsPerPerson[1]);
    for (let i = 0; i < n; i++) {
      const month = int(1, 11), day = int(1, 26), len = int(1, 4);
      const startDate = `${year}-${_p2(month)}-${_p2(day)}`;
      mkRequest(p, { startDate, endDate: addDays(startDate, len - 1), bucket: rand() < 0.7 ? 'vacation' : 'pto',
        status: pickStatus(), createdAt: hoursBefore(now, int(1, 24 * 40)) });
    }
    if (rand() < 0.05) {
      const startDate = `${year}-${_p2(int(1, 11))}-${_p2(int(1, 26))}`;
      mkRequest(p, { startDate, endDate: startDate, bucket: rand() < 0.5 ? 'unpaid' : 'vacation', paid: false, status: 'approved', awardedBy: admin.id });
    }
  }

  // ── named edge-case scenarios (each a real person in the world, so stress runs include them) ──
  const okStores = org.stores.filter(s => s.state === 'OK');
  const flStores = org.stores.filter(s => s.state === 'FL');
  const scenarios = {};
  const addStaff = (loc, role) => { const p = mkProfile(role, [loc], `G${geid++}`); storeStaff[loc].push(p); mkBalance(p, 'vacation', year); mkBalance(p, 'pto', year); return p; };

  // Zero balance -- every vacation day booked by real approved requests, plus a fresh pending ask.
  scenarios.zeroBalance = addStaff(okStores[1 % okStores.length].loc, 'manager');
  mkRequest(scenarios.zeroBalance, { startDate: `${year}-02-02`, endDate: `${year}-02-11`, status: 'approved' }); // 10 days
  scenarios.zeroBalanceRequest = mkRequest(scenarios.zeroBalance, { startDate: `${year}-12-14`, endDate: `${year}-12-15`, status: 'pending' });

  // Exactly at the cap (5): 3 vacation + 2 pto left.
  scenarios.atCap = addStaff(okStores[2 % okStores.length].loc, 'sm_am_dm');
  mkRequest(scenarios.atCap, { startDate: `${year}-03-02`, endDate: `${year}-03-08`, status: 'approved' }); // 7 of 10 vac
  mkRequest(scenarios.atCap, { startDate: `${year}-04-06`, endDate: `${year}-04-08`, bucket: 'pto', status: 'approved' }); // 3 of 5 pto
  // Over the cap: 9 vacation + 5 pto left = 14.
  scenarios.overCap = addStaff(okStores[3 % okStores.length].loc, 'manager');
  mkRequest(scenarios.overCap, { startDate: `${year}-05-04`, endDate: `${year}-05-04`, status: 'approved' });
  // Both buckets individually UNDER the cap, summed OVER it (the per-person vs per-bucket question).
  scenarios.splitUnderCap = addStaff(okStores[4 % okStores.length].loc, 'manager');
  mkRequest(scenarios.splitUnderCap, { startDate: `${year}-06-01`, endDate: `${year}-06-06`, status: 'approved' }); // 4 vac left
  mkRequest(scenarios.splitUnderCap, { startDate: `${year}-06-15`, endDate: `${year}-06-15`, bucket: 'pto', status: 'approved' }); // 4 pto left

  // District/patch-tier person: AS of the first patch, loc '' on every row.
  scenarios.districtPerson = asByPatch[org.patches[0].id];
  mkRequest(scenarios.districtPerson, { startDate: `${year}-08-10`, endDate: `${year}-08-12`, status: 'approved' });

  // Escalation window probes on an OK store (store routing step 1 = AS, 48h). Created relative to `now`.
  const escStore = okStores[5 % okStores.length].loc;
  scenarios.escalationStore = escStore;
  scenarios.escalationNotYetDue = mkRequest(addStaff(escStore, 'manager'), { startDate: `${year}-12-20`, endDate: `${year}-12-20`, createdAt: hoursBefore(now, ESCALATION_WINDOW_HOURS - 1) });
  scenarios.escalationExactlyDue = mkRequest(addStaff(escStore, 'manager'), { startDate: `${year}-12-21`, endDate: `${year}-12-21`, createdAt: hoursBefore(now, ESCALATION_WINDOW_HOURS) });
  scenarios.escalationOverdue = mkRequest(addStaff(escStore, 'manager'), { startDate: `${year}-12-22`, endDate: `${year}-12-22`, createdAt: hoursBefore(now, ESCALATION_WINDOW_HOURS + 30) });
  // FL store -> org-default chain (step 1 = VP, 48h; step 2 = owner, never).
  scenarios.orgDefaultRequester = addStaff(flStores[0] ? flStores[0].loc : okStores[0].loc, 'manager');

  // Year-boundary request (Dec 28 -> Jan 3, 7 calendar days).
  scenarios.yearBoundary = mkRequest(addStaff(okStores[6 % okStores.length].loc, 'manager'), { startDate: `${year}-12-28`, endDate: `${year + 1}-01-03` });

  // A transferred person: vacation granted at one store, pto at another.
  scenarios.transferred = addStaff(okStores[7 % okStores.length].loc, 'manager');
  balByKey.get(balKey(scenarios.transferred.id, 'pto', year)).loc = okStores[8 % okStores.length].loc;

  scenarios.personOverrideGm = personOverrideGm;
  scenarios.restrictedUser = restrictedUser;

  // ── LifeLenz roster/contact/status-change log + sync-exception guardrail rows ──
  const lifelenzRoster = [], lifelenzContact = [], statusChanges = [];
  for (const s of org.stores) for (const p of storeStaff[s.loc]) {
    lifelenzRoster.push({ personKey: p.person, fullName: p.name, status: 'Active', jobTitleCode: p.role === 'gm' ? '00045' : '00847', loc: s.loc });
    lifelenzContact.push({ personKey: p.person, email: p.email, cellPhone: '555-0100', loc: s.loc });
  }
  // Flagged inactive: a GM with an account whose LifeLenz flipped Active -> Terminated.
  scenarios.inactiveWithAccount = storeStaff[okStores[9 % okStores.length].loc][1];
  lifelenzRoster.find(r => r.personKey === scenarios.inactiveWithAccount.person).status = 'Terminated';
  statusChanges.push({ personKey: scenarios.inactiveWithAccount.person, employeeName: scenarios.inactiveWithAccount.name, loc: okStores[9 % okStores.length].loc,
    changeType: 'status_change', priorStatus: 'Active', newStatus: 'Terminated', effectiveDate: '2026-12-04', detectedAt: '2026-12-05T10:00:00Z' });
  // A brand-new manager-tier hire seen for the first time (should be listed) and a crew hire (never listed).
  const newLoc = okStores[10 % okStores.length].loc;
  scenarios.newManagerKey = 'G900001';
  scenarios.newCrewKey = 'G900002';
  lifelenzRoster.push({ personKey: scenarios.newManagerKey, fullName: 'Newly Hired Manager', status: 'Active', jobTitleCode: '00847', loc: newLoc });
  lifelenzRoster.push({ personKey: scenarios.newCrewKey, fullName: 'Newly Hired Crew', status: 'Active', jobTitleCode: '00650', loc: newLoc });
  for (const k of [scenarios.newManagerKey, scenarios.newCrewKey]) {
    statusChanges.push({ personKey: k, employeeName: k === scenarios.newManagerKey ? 'Newly Hired Manager' : 'Newly Hired Crew', loc: newLoc,
      changeType: 'first_seen', priorStatus: null, newStatus: 'Active', effectiveDate: '2026-12-05', detectedAt: '2026-12-05T10:00:00Z' });
  }
  // A pre-tracking LifeLenz-only manager (baseline, counted not listed) and one dismissed candidate.
  lifelenzRoster.push({ personKey: 'G900003', fullName: 'Baseline Veteran', status: 'Active', jobTitleCode: '00847', loc: newLoc });
  lifelenzRoster.push({ personKey: 'G900004', fullName: 'Dismissed Candidate', status: 'Active', jobTitleCode: '00847', loc: newLoc });
  statusChanges.push({ personKey: 'G900004', employeeName: 'Dismissed Candidate', loc: newLoc, changeType: 'first_seen', priorStatus: null, newStatus: 'Active', effectiveDate: '2026-12-01', detectedAt: '2026-12-01T10:00:00Z' });
  const dismissals = [{ loc: newLoc, candidateKey: 'G900004', reason: 'not eligible', undoneAt: null }];
  // Already-deactivated account: also Terminated in LifeLenz, but must NOT be re-flagged.
  scenarios.alreadyDeactivated = storeStaff[okStores[11 % okStores.length].loc][2];
  lifelenzRoster.find(r => r.personKey === scenarios.alreadyDeactivated.person).status = 'Terminated';
  const accountStatus = [{ personId: scenarios.alreadyDeactivated.id, status: 'deactivated' }];

  return {
    seed, year, now, org, policies, profiles, staffAssignments, routingRows, blackouts, balances, requests, approvalSteps,
    lifelenzRoster, lifelenzContact, statusChanges, accountStatus, dismissals, panelAccessOverrides, scenarios,
    roles: { owner, admin, vp, doByState, omByState, asByPatch, storeStaff },
  };
}

// ── camelCase world -> the snake_case rows Postgres holds (for fake-time-off-supabase.js) ──────
export function toDbTables(fx) {
  return {
    profiles: fx.profiles.map(p => ({ id: p.id, name: p.name, email: p.email, role: p.role, accessible_locs: p.accessible_locs, person: p.person })),
    time_off_policies: [{ id: 1, vacation_days_per_year: fx.policies.vacationDaysPerYear, pto_days_per_year: fx.policies.ptoDaysPerYear,
      carryover_rule: fx.policies.carryoverRule, carryover_cap_days: fx.policies.carryoverCapDays, grant_month: fx.policies.grantMonth,
      grant_day: fx.policies.grantDay, proration_method: fx.policies.prorationMethod }],
    time_off_balances: fx.balances.map(b => ({ person_id: b.personId, loc: b.loc, bucket: b.bucket, year: b.year, granted_days: b.grantedDays,
      carried_in_days: b.carriedInDays, used_days: b.usedDays, adjusted_days: b.adjustedDays })),
    time_off_requests: fx.requests.map(r => ({ id: r.id, person_id: r.personId, loc: r.loc, bucket: r.bucket, start_date: r.startDate, end_date: r.endDate,
      days_requested: r.daysRequested, note: r.note, status: r.status, current_step: r.currentStep, awarded_by: r.awardedBy, paid: r.paid,
      created_at: r.createdAt, decided_at: r.decidedAt })),
    time_off_approval_steps: fx.approvalSteps.map(s => ({ id: s.id, request_id: s.requestId, step_order: s.stepOrder, approver_role: s.approverRole || 'manager',
      approver_person_id: s.approverPersonId, escalate_after_hours: s.escalateAfterHours, decision: s.decision || 'pending',
      decided_at: s.decidedAt || null, escalated_at: s.escalatedAt || null, comment: null })),
    time_off_approval_routing: fx.routingRows.map(r => ({ id: r.id, loc: r.loc, person_id: r.personId, step_order: r.stepOrder,
      approver_person_id: r.approverPersonId, escalate_after_hours: r.escalateAfterHours })),
    time_off_blackout_dates: fx.blackouts.map(b => ({ id: b.id, loc: b.loc, start_date: b.startDate, end_date: b.endDate, reason: b.reason, requires_level: b.requiresLevel })),
    time_off_audit_log: [], time_off_admins: [], time_off_request_drafts: [],
    time_off_account_status: fx.accountStatus.map(s => ({ person_id: s.personId, status: s.status })),
    time_off_exception_dismissals: fx.dismissals.map(d => ({ loc: d.loc, candidate_key: d.candidateKey, reason: d.reason, undone_at: d.undoneAt })),
    panel_access_overrides: fx.panelAccessOverrides.map((o, i) => ({ id: `ov-${i + 1}`, ...o })),
  };
}
