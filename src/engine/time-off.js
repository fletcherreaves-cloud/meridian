// @ts-nocheck
// ── Time Off (Vacation + PTO) engine (owner request, 2026-12-05 -- real build, 2026-12-06) ──────
// Pure logic only -- no Supabase calls live here (those are in src/lib/supabase.js, same split
// as every other engine/ file). Three jobs:
//   1. buildEligibleRoster() -- the 2-source union (LifeLenz + staff_assignments) the owner asked
//      for, with per-person provenance, reusing assignment-graph.js rather than re-deriving its
//      "latest start wins" resolution (see supabase/schema-time-off.sql's header comment).
//   2. resolveApprovalChain() -- who a request actually routes to: person_id override > loc
//      override > the reports-to graph (district/patch-tier people) > the org-wide default.
//   3. Small balance/blackout helpers shared by the Request form and the Approvals queue so
//      both read the SAME "how many days are actually left" / "does this overlap a blackout"
//      logic rather than two copies that can drift (CLAUDE.md's standing "two files that
//      disagree" caution).
import { unpadLoc, OFFICE_LOC, supervisorOf, omGroups, doGroups } from '../constants.js';
import { DEFAULT_ROLES, UNASSIGNED_SIGNUP_ROLE } from './permissions.js';
import { singleRealLoc } from './accessible-locs.js';
import { currentHolderOfTarget, directTargetsOf, whoOversees, personOversees, personOverseesPerson, AssignmentCycleError } from './assignment-graph.js';
import { normalizeLifelenzStatus } from './lifelenz-roster-status.js';
import { tierForJobCode, JOB_TIER, resolveJobTitleByCode } from './lifelenz-shift-jobs.js';
import { altitudeForRole, viewAsAllowedLocs } from './curated-home.js';
import { HOLIDAY_MONTH_SET, holidayLabelForMonth, resolveJobTitleDisplay, GRANT_TABLE_BY_JOB_CODE, isBenefitEligibleJobCode, tierLabelForJobCode, isExemptOwner } from './time-off-grants.js';
import { classifyAndAverage } from './payroll-hours.js';
import { addD, dKey } from '../utils/date.js';

const _key = s => String(s == null ? '' : s).trim();
const _normName = s => _key(s).toLowerCase().replace(/\s+/g, ' ');

// LifeLenz's own placeholder domain for a person with no real email entered -- measured live
// against lifelenz_employee_contact (2026-12-09): 15 real rows carry this exact domain, distinct
// from any real provider in the same table (gmail.com/icloud.com/yahoo.com/outlook.com/etc., plus
// a handful of real mcdok.com/emeraldarches.com work addresses). Exported so buildEligibleRoster's
// own preferred-email precedence and any future caller share one definition of "not a real email."
export function isSyntheticLifelenzEmail(email) {
  const at = String(email || '').lastIndexOf('@');
  if (at < 0) return false;
  return email.slice(at + 1).trim().toLowerCase() === 'noop.lifelenz.net';
}

export function roleLevel(roleId) {
  const r = DEFAULT_ROLES.find(r => r.id === roleId);
  return r ? r.level : null;
}

// Approver-level viewers (owner, 2026-12-20: "gate its visibility to approver level roles"). The Approvals tab, and the
// approver guide on it, used to show for a non-admin only while a request was waiting for them, so a GM with nothing
// pending could not find the guide. Now it also shows for GM-level roles and above (roleLevel <= 6: GM, Area Supervisor,
// OM, DO, VP, Owner, Admin) and for anyone named as an approver in routing or temporary coverage (a shift manager given
// approver duty). Crew roles (level 7: SM/AM/DM, Manager, Office Staff) do not see it unless they are named approvers.
// Visibility only: what a viewer can decide is still the database's is_active_time_off_approver check.
export const APPROVER_ROLE_MAX_LEVEL = 6;
export function isApproverViewer({ role, personId, routingRows = [], tempCoverageRows = [] } = {}) {
  const lvl = roleLevel(role);
  if (lvl != null && lvl <= APPROVER_ROLE_MAX_LEVEL) return true;
  if (!personId) return false;
  return (routingRows || []).some(r => r && r.approverPersonId === personId)
    || (tempCoverageRows || []).some(t => t && t.coveringPersonId === personId);
}

// Whether the Approvals and Settings tabs show for this viewer (run-through, 2026-12-23). It used to be true whenever ANY coworker's request
// was waiting, because everyone at a store can see the store's requests, so a crew member got an empty Approvals tab. Now: approver-level or a named
// approver, or someone the database says can decide one of the waiting requests (`decidableKeys`, from loadDecidableTimeOffKeys).
export function showsApprovals({ role, personId, routingRows = [], tempCoverageRows = [], requests = [], decidableKeys = null } = {}) {
  return isApproverViewer({ role, personId, routingRows, tempCoverageRows })
    || (!!decidableKeys && (requests || []).some(r => r.personId !== personId && r.status === 'pending' && decidableKeys.has(`${r.loc}|${r.personId}`)));
}

// Whether to offer Approve / Deny on a request (owner, 2026-12-22: "anyone with admin, or rights over the individual").
// Mirrors the database's can_decide_time_off(): an admin, someone named as an approver, or, when the "Leaders outside the
// chain can approve" setting is on, a GM-or-above who outranks the requester. The store match needs no check here, because a leader only sees requests at their own stores. Display only.
const TIME_OFF_ROLE_RANK = { admin: 1, owner: 1, vp: 2, do: 3, om: 4, area_supervisor: 5, gm: 6, sm_am_dm: 7, manager: 7 };
export function outranksForTimeOff(viewerRole, requesterRole) {
  const v = TIME_OFF_ROLE_RANK[viewerRole], r = TIME_OFF_ROLE_RANK[requesterRole];
  return !!v && !!r && v <= APPROVER_ROLE_MAX_LEVEL && v < r;
}
export function mayOfferDecision({ isAdmin = false, leadersCanDecide = false, viewer, requesterRole, routingRows = [], tempCoverageRows = [] } = {}) {
  return !!isAdmin || (!!leadersCanDecide && outranksForTimeOff(viewer?.role, requesterRole))
    || (!!viewer?.id && isApproverViewer({ role: null, personId: viewer.id, routingRows, tempCoverageRows }));
}

// Team view for crew (owner, 2026-12-23): below GM, a coworker shows as a name and approved days off. GM and above and Time Off admins
// see full details; a named approver sees full details for the people they approve. The database enforces the same rule
// (supabase/schema-timeoff-team-view-2026-12-23.sql); this is what the screens use, and what "View as" a crew role previews.
export function usesTeamView({ role, isAdmin = false } = {}) {
  return !isAdmin && !(TIME_OFF_ROLE_RANK[role] <= APPROVER_ROLE_MAX_LEVEL);
}
// What a team-view person may see of a coworker's request: approved dates only. `limited` marks the row for the screens.
const _teamDay = r => ({ id: r.id, personId: r.personId, loc: r.loc, startDate: r.startDate, endDate: r.endDate, status: 'approved', bucket: null, daysRequested: null, note: null, limited: true });
export function teamViewRequests(requests = [], { personId, routingRows = [], tempCoverageRows = [] } = {}) {
  const l = x => unpadLoc(x || ''), has = (locs, loc) => (locs || []).some(x => l(x) === l(loc));
  const approves = r => (routingRows || []).some(a => a.approverPersonId === personId && (a.personId === r.personId || (a.loc && l(a.loc) === l(r.loc)) || (a.patch && has(a.patchLocs, r.loc))))
    || (tempCoverageRows || []).some(c => c.coveringPersonId === personId && ((c.personId && c.personId === r.personId) || (c.loc && l(c.loc) === l(r.loc)) || has(c.patchLocs, r.loc)));
  return requests.flatMap(r => (r.personId === personId || approves(r)) ? [r] : r.status === 'approved' ? [_teamDay(r)] : []);
}
// The database's own answers joined up: the rows this person may read in full, plus the team's approved days and names.
export function mergeTeamDays(requests = [], teamDays = []) {
  const have = new Set(requests.map(r => r.id));
  return [...requests, ...teamDays.filter(d => !have.has(d.id)).map(_teamDay)];
}
export function mergeTeamNames(profiles = [], teamNames = []) {
  const have = new Set(profiles.map(p => p.id));
  return [...profiles, ...teamNames.filter(n => !have.has(n.id)).map(n => ({
    id: n.id, name: n.name, email: null, role: n.role || null, person: n.person || null, accessible_locs: n.locs || [], disabled_at: n.inactive ? 'inactive' : null,
  }))];
}

// ============================================================================
// View As Role scoping for Time Off (owner ask, 2026-12-07: "fix the me mimicking as role to
// work in this time off section... simulate approving time off and other factors"). Pure
// derivation, extracted here (rather than left inline in TimeOffPanel) so it's independently
// testable, same reasoning reportsTierScope()/viewerOwnLocationScope() below are their own
// functions rather than inline component logic. See views/time-off.js's TimeOffPanel header
// comment for the full why -- this only ever simulates what a holder of `viewAsRole` would SEE;
// it never changes who is actually signed in.
//
// `simulating` is true only for a real Time Off admin (isAdmin) previewing a role strictly below
// their own (level 1) -- "View as Owner" from an Admin account, or no simulation at all, yields
// `simulating: false` and every other field null, so every caller's existing, un-simulated
// behavior is exactly preserved. `simAllowedLocs` reuses `viewAsAllowedLocs()` (curated-home.js),
// the SAME helper every other View As Role consumer in the app already uses (At A Glance,
// SwingAlarm, Security, Curated Home) -- null means "no restriction yet" (a district-tier role,
// or a patch/store-tier role with no specific scope picked), exactly as it does for them.
export function viewAsSimState({ isAdmin, viewAsRole, viewAsScope, staffAssignments = [] } = {}) {
  const simLevel = viewAsRole ? roleLevel(viewAsRole) : null;
  const simulating = !!isAdmin && !!viewAsRole && simLevel != null && simLevel > 1;
  const simAltitude = simulating ? altitudeForRole(viewAsRole) : null;
  const simAllowedLocs = simulating ? viewAsAllowedLocs(simAltitude, viewAsScope, staffAssignments) : null;
  return { simulating, simLevel, simAltitude, simAllowedLocs };
}

// A row is in scope when no simulation is active, the simulated altitude carries no restriction
// yet (district tier, or a patch/store role with no scope picked -- `simAllowedLocs == null`), or
// the row's own loc is a member of the resolved set. A null/undefined `loc` (a district/patch-
// tier person or request) is OUT of scope the moment a specific scope narrows things down -- a
// simulated GM/AS/OM/DO at a real store or patch never oversees another district/patch-tier
// person, same as a real one wouldn't.
export function inSimScope(loc, simState) {
  if (!simState?.simulating || simState.simAllowedLocs == null) return true;
  return loc != null && simState.simAllowedLocs.has(unpadLoc(loc));
}

// ============================================================================
// Eligible roster union -- "source from lifelenz and our org roster [and] in app assignments,
// denoting with an info hover over where the data came from" (owner decision, 2026-12-05).
//
// Three input populations, all keyed differently, unioned by the best identity each row has:
//   - `profiles` -- anyone with an actual Meridian login (id, name, email, role, person).
//     `person` (when set) links a profile onto the SAME geid/name identity space
//     staff_assignments.person/target use (src/engine/permissions.js's own dispatch #151).
//   - `staffAssignments` -- the app's own org-assignment system of record. A row's CURRENT
//     holder (assignment-graph.js's currentHolderOfTarget, latest start wins) for every target
//     names someone who may or may not have logged in yet.
//   - `lifelenzRoster` -- LifeLenz's own roster snapshot (name/job title/status). NOT manager-tier
//     only, despite what this line used to say: measured live 2026-12-06, 978 of its 1415 Active
//     rows are job code 00650 (Crew Person) -- the pull fetches everyone who worked a shift.
//     RLS-gated to Owner/Admin/DO (schema-lifelenz-employee-roster.sql) -- for any OTHER caller
//     this array will legitimately be empty; that is not a bug in this function, it is the
//     wage-data gate working as designed. Enrichment only, never required for a person to appear.
//   - `lifelenzContact` -- email/cell phone, loc-scoped and broadly readable (NOT role-gated).
//
// Dedup key: a profile's own `person` field when set (the authoritative link), else its `id`,
// else (for staff_assignments/lifelenz rows with no matching profile) the normalized name. This
// means a person who has BOTH logged in (profile) and has staff_assignments rows keyed by the
// same `person` collapses into ONE row with provenance 'both' -- exactly the mockup's badge.
//
// Returns [{ key, personId, personKey, name, email, phone, role, loc, provenance, source,
//            lifelenzStatus, lifelenzPersonKey, jobTitleCode }], one row per distinct person,
// (lifelenzPersonKey = the matched LifeLenz roster row's own person_key -- which can differ from
// personKey for a profile matched to LifeLenz by NAME -- so detectSyncExceptions() below can find
// that person's events in lifelenz_roster_status_changes.) loc = their current store (for a
// store-level role) or null (for AS/OM/DO, whose scope is a set of stores, not one store).
export function buildEligibleRoster({
  profiles = [], staffAssignments = [], lifelenzRoster = [], lifelenzContact = [], orgEmails = [], identityLinks = [], asOfDate = new Date(),
} = {}) {
  const byKey = new Map(); // dedup key -> row

  const contactByPersonKey = new Map();
  for (const c of lifelenzContact) contactByPersonKey.set(_key(c.personKey), c);
  const rosterByPersonKey = new Map();
  for (const r of lifelenzRoster) rosterByPersonKey.set(_key(r.personKey), r);
  const rosterByName = new Map(); // normalized full_name -> roster row, for profiles with no person_key match
  for (const r of lifelenzRoster) if (r.fullName) rosterByName.set(_normName(r.fullName), r);

  // Admin-confirmed identity links (Task 2, 2026-12-07, Sync Exceptions "Match to existing user" /
  // "Link LifeLenz identity") -- schema-time-off-identity-links.sql's time_off_identity_links,
  // {loc, lifelenzPersonKey, linkedPersonId, undoneAt}[]. Only active (never-undone) links apply;
  // keyed by (loc, lifelenzPersonKey) together, same reasoning rosterByPersonKey/rosterByName
  // DON'T loc-scope today (an acknowledged, pre-existing limitation for synthetic 'name:<x>' keys,
  // not new here) -- but THIS table's own unique constraint IS (loc, lifelenz_person_key), so
  // honoring that scoping here costs nothing and avoids a synthetic key collision across two
  // different stores silently cross-linking the wrong person.
  const linkByLocKey = new Map(); // "loc|lifelenzPersonKey" -> link row
  const linkByProfileId = new Map(); // profiles.id -> link row (last one wins if more than one)
  for (const l of identityLinks) {
    if (!l || l.undoneAt || !l.lifelenzPersonKey || !l.linkedPersonId) continue;
    linkByLocKey.set(`${unpadLoc(l.loc)}|${_key(l.lifelenzPersonKey)}`, l);
    linkByProfileId.set(l.linkedPersonId, l);
  }
  const profileRowKeyByPersonId = new Map(); // filled as branch 1 below assigns each profile its dedup key
  // Work-domain email directory (owner ask, 2026-12-06), name-keyed -- same reasoning as
  // rosterByName above, since the org-structure-file source (src/parsers/index.js's
  // parseOrgStructureEmails) carries only a name, not a geid. Matched by normalized full name
  // against whatever name this function ultimately resolves for each row (set below).
  const domainEmailByName = new Map();
  for (const e of orgEmails) if (e.name) domainEmailByName.set(_normName(e.name), e.email);

  function upsert(key, patch) {
    const existing = byKey.get(key) || { key, provenance: new Set() };
    byKey.set(key, { ...existing, ...patch, provenance: existing.provenance });
    if (patch.__source) byKey.get(key).provenance.add(patch.__source);
  }

  // 1) Profiles -- anyone who can already log in. Eligible roles only (store/district/patch
  // manager tiers); 'admin' stays excluded on purpose -- it bypasses Time Off Admin entirely
  // per the owner's own "my primary role should simply remain able to access everything" and
  // doesn't need a balance row of its own to use the app. 'office_staff' added 2026-12-06 (owner
  // ask) -- outside the operational ladder entirely, but still an ordinary employee who should be
  // able to request/track their own Time Off like any manager-tier person. 'maintenance'/
  // 'it_tech'/'people_training' added 2026-12-12 (owner ask, live, same shape as office_staff --
  // company-wide department teams, still ordinary employees who need Time Off). 'store_support'
  // added 2026-12-12 (owner ask) -- Mario Reeves' dedicated, full-time above-store RGR-prep role;
  // same "still a real employee who needs Time Off" reasoning as the department roles.
  //
  // 'owner' added 2026-12-12 (owner ask: "Let's keep me as admin/developer separate from me as
  // employee, even if it means i need 2 logins") -- 'owner' is the real business-owner/operator
  // tier per the RBAC table (Ryan, Gary, etc. hold it), distinct from 'admin' which this app's own
  // RBAC doc now treats as the engineering/developer-flavored top tier (see `is_developer`'s own
  // separation, CLAUDE.md). A real owner/operator wanting their OWN vacation tracked -- a second,
  // separate login from their 'admin' identity -- is exactly the scenario 'owner' being Time-Off
  // eligible unlocks, with no change to how 'admin' behaves. 'admin' remains excluded; this is a
  // one-role widening, not a reversal of the admin/owner bypass design.
  // 'admin' added 2026-12-19 (owner decision: admins still get Time Off grants, and the owner's own admin account should show in Users).
  // Owners stay exempt from grants (TIME_OFF_EXEMPT_ROLES); an admin is listed and granted like any other employee.
  const ELIGIBLE_ROLES = new Set(['vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support', 'owner', 'admin']);
  for (const p of profiles) {
    // A NULL role is an uninvited new sign-up nobody has assigned yet (RLS hardening D, 2026-12-16: profiles.role lost its 'manager'
    // default). It was listed here as 'manager' until then, and an admin assigns their role from this very roster, so it keeps being
    // listed -- as the sign-up role, with `role` left NULL on the row so nothing mistakes it for an assigned manager.
    if (!ELIGIBLE_ROLES.has(p.role ?? UNASSIGNED_SIGNUP_ROLE)) continue;
    // Merged/disabled (profile-merge dedup, 2026-12-12): a duplicate profile that's been merged
    // into another stops appearing in the roster at all -- its real data (balances, requests,
    // etc.) now lives under the canonical profile's row, surfaced there instead; leaving the
    // duplicate's row visible too would show the same person twice again, the exact problem
    // the merge exists to fix.
    if (p.merged_into || p.disabled_at) continue;
    const key = p.person ? `person:${_key(p.person)}` : `profile:${p.id}`;
    profileRowKeyByPersonId.set(p.id, key);
    // Third fallback (Task 2): an admin-confirmed identity link for THIS profile, tried only
    // after the normal person_key/name matches -- an explicit confirmation never loses to an
    // automatic one, but it's also never required when one of those already resolves cleanly.
    const link = linkByProfileId.get(p.id);
    const matchedRoster = (p.person && rosterByPersonKey.get(_key(p.person)))
      || (p.name && rosterByName.get(_normName(p.name)))
      || (link && rosterByPersonKey.get(_key(link.lifelenzPersonKey)));
    const matchedContact = p.person ? contactByPersonKey.get(_key(p.person)) : null;
    upsert(key, {
      personId: p.id, personKey: p.person || null, name: p.name || p.email || '(unnamed)',
      accountEmail: p.email || null, // what they sign in with and what Time Off emails go to (2026-12-28)
      email: matchedContact?.email || p.email || null, phone: matchedContact?.cellPhone || null,
      positionTag: p.position_tag || null,
      role: p.role, // singleRealLoc: the ['__none__'] zero-store marker is not a store (unpadLoc('__none__') rendered "NaN").
      loc: singleRealLoc(p.accessible_locs) ? unpadLoc(singleRealLoc(p.accessible_locs)) : null,
      // Real stores only: the '__none__' zero-store marker and blanks are dropped, so a profile with
      // no stores reads as [] (no stores), never as a store called '__none__'.
      accessibleLocs: Array.isArray(p.accessible_locs)
        ? p.accessible_locs.map(l => String(l || '').trim()).filter(l => l && l !== '__none__').map(l => unpadLoc(l))
        : null,
      lifelenzStatus: matchedRoster?.status || null, lifelenzPersonKey: matchedRoster?.personKey || null,
      jobTitleCode: matchedRoster?.jobTitleCode || null, lifelenzMatchedBy: matchedRoster?.matchedBy || null,
      __source: 'profile',
    });
    if (matchedRoster) upsert(key, { __source: 'lifelenz' });
  }

  // 2) staff_assignments -- current holder of every target as-of asOfDate. Store-level holders
  // (GM/AM/DM/SM) get `loc` set directly; AS/OM/DO holders get `loc` left null (their scope is
  // the resolved set of stores, not one) but are still listed -- a district/patch person is
  // eligible for Time Off too, just not store-scoped.
  const targets = [];
  const seenTarget = new Set();
  for (const row of staffAssignments) {
    const tk = `${row.target_type}:${row.target_type === 'store' ? unpadLoc(row.target) : _key(row.target)}`;
    if (seenTarget.has(tk)) continue;
    seenTarget.add(tk);
    targets.push({ target_type: row.target_type, target: row.target });
  }
  for (const t of targets) {
    let holder;
    try { holder = currentHolderOfTarget(t.target_type, t.target, asOfDate, staffAssignments); }
    catch (e) { if (e instanceof AssignmentCycleError) continue; throw e; }
    if (!holder) continue;
    const personStr = _key(holder.person);
    // A geid-shaped person (roster-sourced GM/AM/DM/SM) links through the SAME key a profile's
    // `person` field would use; a plain name string (AS/OM/DO, per assignment-graph.js's header)
    // has no profile linkage today, so it dedups by normalized name instead.
    const key = `person:${personStr}`;
    const existing = byKey.get(key);
    const matchedRoster = rosterByPersonKey.get(personStr) || rosterByName.get(_normName(personStr));
    const matchedContact = contactByPersonKey.get(personStr);
    upsert(key, {
      personId: existing?.personId || null, personKey: personStr,
      name: existing?.name || matchedRoster?.fullName || holder.person,
      email: existing?.email || matchedContact?.email || null,
      phone: existing?.phone || matchedContact?.cellPhone || null,
      role: existing?.role || holder.role,
      loc: t.target_type === 'store' ? unpadLoc(t.target) : (existing?.loc ?? null),
      lifelenzStatus: existing?.lifelenzStatus || matchedRoster?.status || null,
      lifelenzPersonKey: existing?.lifelenzPersonKey || matchedRoster?.personKey || null,
      jobTitleCode: existing?.jobTitleCode || matchedRoster?.jobTitleCode || null,
      lifelenzMatchedBy: existing?.lifelenzMatchedBy || matchedRoster?.matchedBy || null,
      __source: 'staff_assignment',
    });
    if (matchedRoster) upsert(key, { __source: 'lifelenz' });
  }

  // 3) LifeLenz roster rows that matched nobody above yet -- a manager-tier person active in
  // LifeLenz who hasn't logged into Meridian and has no staff_assignments row (brand-new hire,
  // or an assignment nobody has entered yet). Listed as lifelenz-only; the Sync Exceptions
  // "new or possibly eligible" flow is exactly what surfaces these for an invite.
  //
  // Crew-leak fix (owner report 2026-12-06): this loop had no job-code filter at all, so every
  // active LifeLenz row that didn't already match a profile/staff_assignment -- the ~1400-person
  // roster is mostly crew, per detectSyncExceptions' own header comment below -- landed in
  // Users & Balances. detectSyncExceptions already excludes NON_MANAGER_JOB_CODES (Crew Person/
  // Crew Trainer/Backup Maintenance) from ITS "new or possibly eligible" list; this is the base
  // roster the Users & Balances table itself reads, and it never had the same filter. An unknown/
  // unmapped job code still gets listed (same "possibly eligible, never silently dropped" policy
  // NON_MANAGER_JOB_CODES' own call site already documents), it just isn't excluded here either.
  //
  // Terminated-leak fix (owner ask, 2026-12-12): a LifeLenz-only row (branch 1/2 never added
  // this person, i.e. no profile and no staff_assignments entry) whose LifeLenz status is
  // Terminated/separated has NO OTHER reason to appear in the base Time Off roster -- there is
  // no live account or org-chart assignment keeping them real. Excluded via normalizeLifelenzStatus
  // (lifelenz-roster-status.js) so this stays consistent with Sync Exceptions' own "what counts
  // as inactive" definition, rather than a second hand-rolled status comparison. A row whose
  // status is 'leave' (LOA, still employed) or 'unknown' (an unrecognized/missing status string)
  // is deliberately NOT excluded here -- same "never silently assume inactive" discipline as
  // normalizeLifelenzStatus's own header comment. This does NOT touch branch 1/2 above: a person
  // who already has a live profile or a current staff_assignments entry is never hidden just
  // because their LifeLenz record happens to be stale or wrong -- the app's own assignment graph
  // is the more authoritative signal for "do they still hold this position" there.
  for (const r of lifelenzRoster) {
    if (r.jobTitleCode && NON_MANAGER_JOB_CODES.has(String(r.jobTitleCode).trim())) continue;
    if (normalizeLifelenzStatus(r.status) === 'inactive') continue;
    const key = `person:${_key(r.personKey)}`;
    if (byKey.has(key)) continue;
    // Task 2: this LifeLenz identity has been admin-linked to an existing person -- if that
    // person's own row actually exists in byKey (the common case: branch 1 above merged it),
    // skip adding a SECOND, separate entry for the same human. If the link points at a profile
    // that isn't in byKey for some reason (deleted/ineligible-role profile -- a stale link), fall
    // through and list this row normally rather than silently dropping a real person because of
    // a link that no longer resolves to anything.
    const link = linkByLocKey.get(`${unpadLoc(r.loc)}|${_key(r.personKey)}`);
    if (link && byKey.has(profileRowKeyByPersonId.get(link.linkedPersonId))) continue;
    const matchedContact = contactByPersonKey.get(_key(r.personKey));
    upsert(key, {
      personId: null, personKey: r.personKey, name: r.fullName || r.personKey,
      email: matchedContact?.email || null, phone: matchedContact?.cellPhone || null,
      role: null, loc: unpadLoc(r.loc), lifelenzStatus: r.status, lifelenzPersonKey: r.personKey,
      jobTitleCode: r.jobTitleCode || null, lifelenzMatchedBy: r.matchedBy || null, __source: 'lifelenz',
    });
  }

  return [...byKey.values()].map(row => {
    const provenance = [...row.provenance].sort(); // ['lifelenz'] | ['staff_assignment'] | ['lifelenz','profile'] | ...
    const hasLifelenz = provenance.includes('lifelenz');
    const hasAssignment = provenance.includes('staff_assignment') || provenance.includes('profile');
    // Preferred-email resolution -- FLIPPED (owner ask, 2026-12-09): the owner told every GM and
    // Supervisor at the 2027 planning meeting that invites would go to their LifeLenz email on
    // file, so that now wins. The 2026-12-06 version of this comment had it backwards (work-domain
    // email always won) -- kept here as a correction record, not restated as if it were always
    // this way.
    // The one exception: a LifeLenz email that is itself a placeholder LifeLenz auto-generates to
    // satisfy its own required-field validation when a person never entered a real address --
    // measured live against lifelenz_employee_contact, 2026-12-09: 15 real rows carry
    // `@noop.lifelenz.net` (vs. 1354 @gmail.com, 138 @icloud.com, etc. -- an unmistakable,
    // deliberately-named placeholder domain, not a real provider). Treating that as "no real
    // LifeLenz email" and falling through to the work-domain email (mcdok.com/emeraldarches.com,
    // from the org structure file, OR a real work address that happens to already be the one
    // LifeLenz has on file for this person -- isSyntheticLifelenzEmail only matches the
    // placeholder domain, so a real mcdok.com/emeraldarches.com row already in lifelenz_contact
    // is correctly treated as a real LifeLenz email and still wins here, nothing special-cased).
    // The OTHER email is kept too (`email` below, unchanged), not discarded, so a UI can show both
    // ("list both in user profile").`preferredEmail` is what an invite send should actually use.
    const domainEmail = domainEmailByName.get(_normName(row.name)) || null;
    const realLifelenzEmail = (row.email && !isSyntheticLifelenzEmail(row.email)) ? row.email : null;
    return {
      key: row.key, personId: row.personId || null, personKey: row.personKey || null,
      name: row.name, email: row.email || null, domainEmail, accountEmail: row.accountEmail || null,
      // Someone with an account is reached at the address they sign in with, even if LifeLenz has another one.
      preferredEmail: row.accountEmail || realLifelenzEmail || domainEmail || null,
      phone: row.phone || null, role: row.role || null, positionTag: row.positionTag || null,
      loc: row.loc ?? null, accessibleLocs: row.accessibleLocs ?? null, lifelenzStatus: row.lifelenzStatus || null,
      lifelenzPersonKey: row.lifelenzPersonKey || null, jobTitleCode: row.jobTitleCode || null,
      // Task 1 (2026-12-07): 'job_code' when this person's LifeLenz identity was resolved by job
      // title + store, not by name (see resolveRosterPersonKeys() in scripts/lifelenz-pull.mjs) --
      // surfaced by Sync Exceptions as a confirm-me suggestion, never treated as a settled match.
      lifelenzMatchedBy: row.lifelenzMatchedBy || null,
      provenance: (hasLifelenz && hasAssignment) ? 'both' : hasLifelenz ? 'lifelenz' : 'staff_assignment',
      sources: provenance,
    };
  }).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

// ============================================================================
// Sync Exceptions detection (2026-12-06) -- Admin > Sync Exceptions' two lists, from the REAL
// LifeLenz roster change log (lifelenz_roster_status_changes, written by scripts/lifelenz-pull.mjs
// at its read-before-overwrite moment -- see src/engine/lifelenz-roster-status.js's header for why
// lifelenz_employee_roster.updated_at could not do this job), with the current roster snapshot as
// the fallback where the log has nothing to say.
//
// Inputs:
//   roster        -- buildEligibleRoster()'s output.
//   statusChanges -- loadLifelenzRosterStatusChanges()'s output. `null` means the change log is
//                    UNAVAILABLE (draft migration not run yet, or the read failed) -> 'snapshot'
//                    mode, which reproduces the old snapshot-only detection (with the status
//                    normalization fixed). An array -- even an empty one -- means the log is real
//                    -> 'change_log' mode.
//   accountStatus -- time_off_account_status rows ({ personId, status }).
//   dismissals    -- time_off_exception_dismissals rows ({ loc, candidateKey, undoneAt }).
//
// Rules:
//   Flagged inactive -- has a Time Off account (personId) AND LifeLenz's effective status is
//     inactive (normalizeLifelenzStatus) AND not already deactivated. Effective status = the
//     roster snapshot when the caller can read it, else the person's latest change-log event
//     (the log is readable by GM-tier Time Off Admins; the wage-gated roster is not -- so for
//     them this is the ONLY LifeLenz signal that exists). A person inactive since before
//     tracking began is still flagged (signal 'snapshot'); one whose flip was observed carries
//     signal 'change_log' + changedAt/priorStatus. LOA ('leave') is never flagged.
//   New or possibly eligible -- no Time Off account, not inactive, not dismissed, and one of:
//     * the org already assigned them a seat (staff_assignments/profile provenance) -- always
//       listed, the assignment itself is the eligibility evidence;
//     * LifeLenz-only, change_log mode: a real 'first_seen' event, or a rehire ('status_change'
//       back to active). People who were simply already on the roster before tracking began are
//       baseline, NOT "new" -- counted in `baselineCount`, not listed. This is the fix for the
//       old list showing every active LifeLenz employee (~1400, mostly crew) as "new";
//     * LifeLenz-only, snapshot mode: listed (nothing better to go on), as before.
//     LifeLenz-only rows whose job code is a known NON-manager title (Crew Person / Crew Trainer /
//     Backup Maintenance, per lifelenz-shift-jobs.js's confirmed JOB_TITLE_CODE_NAMES) are never
//     listed in either mode -- Time Off is for the manager tiers (ELIGIBLE_ROLES above). Unknown/
//     unmapped codes stay listed ("possibly"), never silently dropped.
//
// Returns { mode, newOrEligible, flaggedInactive, baselineCount }; each listed row is the roster
// row plus { reason, signal, effectiveStatus, changedAt, priorStatus, newStatus }.
export const NON_MANAGER_JOB_CODES = new Set(['00650', '00648', '00670']);

// ============================================================================
// Manager-and-above candidate filter (2026-12-06, owner ask: the "Invite from LifeLenz Roster"
// picker must show management-tier people only -- "exclude hourly crew entirely from that
// candidate list for now"). Deliberately NOT a copy/extension of NON_MANAGER_JOB_CODES above --
// that's an exclusion list tuned for Sync Exceptions' lenient "possibly eligible, unknown codes
// stay listed" design; this is a POSITIVE allow-list for a stricter feature (an actual invite-
// send action), so an unconfirmed/unknown job code is excluded here, not included.
//
// Measured, not guessed: `jobTitleCode` on an eligibleRoster row is `lifelenz_employee_roster.
// job_title_code` (see buildEligibleRoster above). The confirmed code->title map is
// src/engine/lifelenz-shift-jobs.js's `JOB_TITLE_CODE_NAMES` (confirmed against real roster data,
// 2026-11-11 service-role read) -- of its 7 confirmed codes, these 4 are real management titles:
// '00641' General Manager, '00647' Cert. Swing Mgr., '00739' Shift Manager Trainee, '10001' Dept
// Mgr I. The other 3 confirmed codes are exactly NON_MANAGER_JOB_CODES above (Crew Person/Crew
// Trainer/Backup Maintenance). Two more codes ('00671', '10002') are confirmed to be REAL and
// LIVE in production data but have NO confirmed title at all (lifelenz-shift-jobs.js's own
// comment: "deliberately left OUT rather than guessed") -- they are excluded here along with
// every other unmapped code, since this is an allow-list, not a guess.
export const MANAGER_JOB_CODES = new Set(['00641', '00647', '00739', '10001']);

// A roster row (buildEligibleRoster's output) qualifies for the manager-and-above invite picker
// when either: (a) it carries org-assignment provenance -- `staff_assignments`' targets are
// themselves store/district/patch MANAGEMENT positions (GM/AM/DM/SM/AS/OM/DO/VP), so a row
// sourced from it is never hourly crew, regardless of whether a LifeLenz job code is on file for
// them too; or (b) its LifeLenz job code is a CONFIRMED management title (MANAGER_JOB_CODES). A
// LifeLenz-only row with no job code, or an unconfirmed/unmapped one, is excluded -- never
// guessed in.
export function isManagerCandidate(row) {
  if (!row) return false;
  if (row.provenance === 'staff_assignment' || row.provenance === 'both') return true;
  if (!row.jobTitleCode) return false;
  return MANAGER_JOB_CODES.has(String(row.jobTitleCode).trim());
}

// ============================================================================
// Roster tier classification (owner ask, 2026-12-06 -- Users & Balances sort/group control).
// One tier per eligibleRoster row, from the two identity sources that row can carry:
//   1. Meridian `role` for the district/patch tiers -- area_supervisor -> 'Supervisor', om -> 'OM',
//      do -> 'DO', vp -> 'VP'. These are never LifeLenz job titles at all (assignment-graph.js's
//      own header: "no roster job-title code exists for those roles"), so role is authoritative and
//      is checked FIRST -- a stray LifeLenz code on an OM's matched roster row never demotes them.
//      'VP' is not in the owner's 7-group list but is in buildEligibleRoster's ELIGIBLE_ROLES; it
//      gets its own group after DO rather than being filed as "Unclassified" when its tier is known.
//   2. The LifeLenz job code (lifelenz-shift-jobs.js's tierForJobCode) for store-level people --
//      the more specific signal when it maps to a named tier (a profile saying role 'gm' while
//      LifeLenz says Cert. Swing Mgr. is shown as a Shift Manager: LifeLenz is the HR system of
//      record for the actual title).
//   3. Fallback to Meridian role when the code is missing OR unmapped (00671/10002/unknown):
//      'gm' -> 'General Manager'. A real role value is information, not a guess, so a profile-only
//      or staff_assignment-only GM (never synced from LifeLenz) still lands in the right group.
//      'sm_am_dm' and 'manager' deliberately fall to 'Unclassified': sm_am_dm collapses Shift/
//      Assistant/Department Manager onto ONE ladder rung (backfill-staff-assignments-2026.mjs's own
//      header), so picking Shift or Department would be a guess; 'manager' is the signup default.
//   4. Everything else -> 'Unclassified' (never hidden, never guessed).
export const ROSTER_TIER_ORDER = ['General Manager', 'Shift Manager', 'Department Manager', 'Supervisor', 'OM', 'DO', 'VP', 'Unclassified'];
const _ROLE_TIER_AUTHORITATIVE = { area_supervisor: 'Supervisor', om: 'OM', do: 'DO', vp: 'VP' };
const _ROLE_TIER_FALLBACK = { gm: JOB_TIER.GM };

export function rosterTierOf(row) {
  if (!row) return JOB_TIER.UNCLASSIFIED;
  if (row.role && _ROLE_TIER_AUTHORITATIVE[row.role]) return _ROLE_TIER_AUTHORITATIVE[row.role];
  const byCode = tierForJobCode(row.jobTitleCode);
  if (byCode !== JOB_TIER.UNCLASSIFIED) return byCode;
  return (row.role && _ROLE_TIER_FALLBACK[row.role]) || JOB_TIER.UNCLASSIFIED;
}

// Groups (already-filtered) roster rows by tier in ROSTER_TIER_ORDER, name-sorted within each
// group. Empty groups are omitted. Returns [{ tier, rows }].
export function groupRosterByTier(rows = []) {
  const m = new Map(ROSTER_TIER_ORDER.map(t => [t, []]));
  for (const r of rows) m.get(rosterTierOf(r)).push(r);
  return [...m.entries()]
    .filter(([, rs]) => rs.length)
    .map(([tier, rs]) => ({ tier, rows: rs.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '')) }));
}

// ============================================================================
// Direct reports (owner ask, 2026-12-06 -- "above and beyond": show who reports to each GM+).
// Two DIFFERENT mechanisms on purpose -- see memory/finding-timeoff-tiers-direct-reports-2026-12-06.md:
//   - Store level (General-Manager tier): SAME-STORE GROUPING, not a graph walk. assignment-graph.js
//     resolves exactly ONE winning holder per store target (currentHolderOfTarget, latest start wins)
//     and treats GM/AM/DM/SM as leaf assignees -- so it cannot express "a GM and four shift managers
//     all at 3708 right now". A GM's direct reports are the other non-GM-tier roster rows sharing
//     their `loc`.
//   - District/patch level (area_supervisor/om/do): the EXISTING reports-to graph, unchanged --
//     assignment-graph.js's directTargetsOf(). A 'person' target is a direct report by identity; a
//     'store' target contributes that store's General-Manager-tier lead(s) from the roster.
// Returns Map<row.key, rows[]> covering every GM-tier row with a loc and every AS/OM/DO row with a
// personKey (empty array when nobody resolves -- the UI says so rather than hiding the section).
const _DISTRICT_ROLES = new Set(['area_supervisor', 'om', 'do']);

export function buildDirectReports(roster = [], { staffAssignments = [], asOfDate = new Date() } = {}) {
  const out = new Map();
  const byLoc = new Map();
  for (const r of roster) {
    if (!r.loc) continue;
    const l = unpadLoc(r.loc);
    if (!byLoc.has(l)) byLoc.set(l, []);
    byLoc.get(l).push(r);
  }
  const gmLeadsAt = loc => (byLoc.get(unpadLoc(loc)) || []).filter(r => rosterTierOf(r) === JOB_TIER.GM);
  const byPersonKey = new Map();
  for (const r of roster) {
    if (r.personKey) byPersonKey.set(_key(r.personKey), r);
    if (r.name) byPersonKey.set(`name:${_normName(r.name)}`, byPersonKey.get(`name:${_normName(r.name)}`) || r);
  }
  const byName = s => byPersonKey.get(_key(s)) || byPersonKey.get(`name:${_normName(s)}`) || null;
  const sortByName = rs => rs.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

  for (const r of roster) {
    if (_DISTRICT_ROLES.has(r.role) && r.personKey) {
      const seen = new Set([r.key]);
      const reps = [];
      for (const t of directTargetsOf(r.personKey, asOfDate, staffAssignments)) {
        const cands = t.target_type === 'store' ? gmLeadsAt(t.target) : [byName(t.target)].filter(Boolean);
        for (const c of cands) if (!seen.has(c.key)) { seen.add(c.key); reps.push(c); }
      }
      out.set(r.key, sortByName(reps));
    } else if (r.loc && rosterTierOf(r) === JOB_TIER.GM) {
      out.set(r.key, sortByName((byLoc.get(unpadLoc(r.loc)) || [])
        .filter(o => o.key !== r.key && rosterTierOf(o) !== JOB_TIER.GM && !_DISTRICT_ROLES.has(o.role))));
    }
  }
  return out;
}

// ============================================================================
// Approval-routing SUGGESTION (owner ask, 2026-12-06). Proposes -- never writes -- an individual
// routing override derived from the same org structure as buildDirectReports() above, for a person
// who has NO explicit person-level time_off_approval_routing row yet. Same "propose the diff, never
// silently write it" pattern as admin.js's applyPreset: the caller shows current -> suggested and
// only the admin's own "Add step" click saves anything, through the unchanged
// saveTimeOffApprovalRoutingRow path.
//
// Who is suggested:
//   - store-level non-GM (Shift/Department/Unclassified with a loc): their store's GM-tier lead.
//   - GM-tier: the first AS/OM/DO/VP rung in whoOversees(loc) (existing graph, unchanged).
//   - AS/OM/DO: nextOverseerOf() (the same graph fallback resolveApprovalChain already uses).
// The approver must be a real login (personId) to be saveable -- otherwise null (nothing to
// prefill). Also null when the suggestion equals the person themselves or equals what their
// current resolved chain's first step already is (no diff to propose).
//
// Returns null | { personId, approverPersonId, approverName, basis, currentApproverPersonId,
//                  currentSource } -- basis 'same_store_gm' | 'reports_to_graph'; currentSource
// 'store_override' | 'org_default' | 'reports_to_graph' | 'none'.
export function suggestApprovalRouting(row, { roster = [], routingRows = [], staffAssignments = [], asOfDate = new Date() } = {}) {
  if (!row || !row.personId) return null;
  if (routingRows.some(r => r.personId && r.personId === row.personId)) return null; // explicit override wins, always

  const byPersonKey = new Map();
  for (const r of roster) if (r.personKey) byPersonKey.set(_key(r.personKey), r);
  const byKeyOrName = s => byPersonKey.get(_key(s)) || roster.find(r => r.name && _normName(r.name) === _normName(s)) || null;

  let approver = null, basis = null;
  const tier = rosterTierOf(row);
  try {
    if (_DISTRICT_ROLES.has(row.role)) {
      const k = nextOverseerOf({ personKey: row.personKey, asOfDate, staffAssignments });
      approver = k ? byKeyOrName(k) : null; basis = 'reports_to_graph';
    } else if (row.loc && tier === JOB_TIER.GM) {
      const up = whoOversees(row.loc, asOfDate, staffAssignments)
        .find(h => (_DISTRICT_ROLES.has(h.role) || h.role === 'vp') && _key(h.person) !== _key(row.personKey));
      approver = up ? byKeyOrName(up.person) : null; basis = 'reports_to_graph';
    } else if (row.loc) {
      const leads = roster.filter(o => o.key !== row.key && o.loc && unpadLoc(o.loc) === unpadLoc(row.loc) && rosterTierOf(o) === JOB_TIER.GM && o.personId);
      approver = leads.sort((a, b) => (a.name || '').localeCompare(b.name || ''))[0] || null; basis = 'same_store_gm';
    }
  } catch (e) {
    if (e instanceof AssignmentCycleError) return null;
    throw e;
  }
  if (!approver || !approver.personId || approver.personId === row.personId) return null;

  const current = resolveApprovalChain({ personId: row.personId, loc: row.loc, routingRows, personKey: row.personKey, staffAssignments, asOfDate });
  const hasLocRows = row.loc && routingRows.some(r => !r.personId && r.loc && unpadLoc(r.loc) === unpadLoc(row.loc));
  const currentSource = !current.length ? 'none' : hasLocRows ? 'store_override' : current[0].approverPersonKey ? 'reports_to_graph' : 'org_default';
  const currentFirst = current[0] || null;
  const currentApproverPersonId = currentFirst ? (currentFirst.approverPersonId || byKeyOrName(currentFirst.approverPersonKey || '')?.personId || null) : null;
  if (currentApproverPersonId && currentApproverPersonId === approver.personId) return null; // already routes there -- no diff

  return { personId: row.personId, approverPersonId: approver.personId, approverName: approver.name, basis, currentApproverPersonId, currentSource };
}

// Where a person's original invite went, and when (owner, 2026-12-28: "know where original invite was sent in app").
// { email, invitedAt } or null when no invite was ever emailed to them.
export function originalInviteFor(person, pendingInvites = []) {
  if (!person) return null;
  const sent = (pendingInvites || []).filter(i => i && i.email && i.invitedAt);
  const low = v => String(v || '').trim().toLowerCase();
  const inv = (person.personId && sent.find(i => i.profileId === person.personId))
    || sent.find(i => low(i.email) === low(person.accountEmail || person.email)) || null;
  return inv ? { email: inv.email, invitedAt: inv.invitedAt } : null;
}

// Staged invites as Users-panel rows (owner, 2026-12-19: "see them on one page with their vacation/pto/holiday
// allotments"). A staged invite has no account yet, so its allotments live on the invite (staged_*) and become
// real balances at first sign-in. Only invites still waiting (not consumed) and not already matching an account's
// email are listed, so a person never shows twice. Pure: the caller passes the loaded invites and profiles.
export function buildStagedInviteRows(pendingInvites = [], { profiles = [] } = {}) {
  const accountEmails = new Set((profiles || []).map(p => String(p?.email || '').trim().toLowerCase()).filter(Boolean));
  const out = [];
  for (const inv of pendingInvites || []) {
    if (!inv || inv.consumedAt) continue;
    const email = String(inv.email || '').trim().toLowerCase();
    if (!email || accountEmails.has(email)) continue;
    out.push({
      key: `invite:${email}`, personId: null, staged: true, provenance: 'invite',
      name: inv.stagedName || email, email, preferredEmail: email,
      role: inv.role || null, positionTag: inv.positionTag || null, accessibleLocs: inv.accessibleLocs ?? null,
      loc: inv.stagedLoc || null, invitedAt: inv.invitedAt || null, jobTitleCode: inv.stagedJobCode || null, accessType: inv.accessType || null,
      grantAdmin: !!inv.grantAdmin, superAdmin: !!inv.superAdmin,
      stagedGrant: { year: inv.stagedGrantYear ?? null, vacation: inv.stagedVacationDays ?? null, pto: inv.stagedPtoDays ?? null, holiday: inv.stagedHolidayDays ?? null },
    });
  }
  return out.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

// "Office / Above Store" filter on the Users panel (owner, 2026-12-19): anyone whose home store is Office (99999)
// or whose role sits above a single store -- owners, DO/OM, supervisors, office, maintenance, IT, people/training.
export const ABOVE_STORE_ROLES = new Set(['admin', 'owner', 'vp', 'do', 'om', 'area_supervisor', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support']);
// OM rows (owner ask 2026-12-19: "add filter button for om too"): nobody's account role is 'om'
// today -- the OMs hold area_supervisor/do roles -- so a row also counts as OM when its name is an
// OM in the org map (omGroups). Moved here from views/time-off.js (2026-12-21) so the Users tab and
// the announcement Group picker share one definition.
const _omNameKey = n => String(n || '').toLowerCase().replace(/[^a-z]/g, '');
export function isOmRow(row) {
  if (!row) return false;
  if (row.role === 'om') return true;
  const k = _omNameKey(row.name);
  return !!k && Object.keys(omGroups() || {}).some(n => _omNameKey(n) === k);
}

// Role filter pills, in the order and with the labels the Users tab shows (owner, 2026-12-21:
// "add the same sort options as elsewhere for the group options too"). Shared by the Users tab and
// the announcement Group picker so the two can't drift.
//   'office'      -- Office / Above Store (isAboveStoreRow)
//   '__om__'      -- OM, by role or by name in the org map (isOmRow)
//   '__tier_dm__' -- Dept. Mgr / Asst. Mgr, by LifeLenz job title tier (rosterTierOf)
//   '__tier_sm__' -- Shift Mgr (Cert. Swing Mgr), same
//   'owner'       -- business owners, by role or by the Position Tag "Owner"/"Operator" (isExemptOwner). An owner set up as Time
//                    Off only holds the VP role, so they count here and not under VP (owner, 2026-12-29: the Owner filter "went away").
//   anything else -- a plain profiles.role id
export const ROLE_TIER_PILLS = [
  { id: '__tier_dm__', tier: JOB_TIER.DM, label: 'Dept. Mgr / Asst. Mgr' },
  { id: '__tier_sm__', tier: JOB_TIER.SM, label: 'Shift Mgr (Cert. Swing Mgr)' },
];
const _ROLE_PILL_HEAD = ['gm', 'area_supervisor'];
const _ROLE_PILL_TAIL = ['sm_am_dm', 'manager', 'office_staff', 'maintenance', 'it_tech', 'people_training', 'store_support', 'do', 'vp', 'owner'];
const _pillRoleOf = r => (isExemptOwner(r) ? 'owner' : r.role);
// Role ids (plus '__om__') present in `rows`, in Users-tab order. Does not include 'office' or tiers.
export function presentRolePillIds(rows) {
  const s = new Set();
  for (const r of rows || []) if (r?.role) s.add(_pillRoleOf(r));
  const om = (rows || []).some(isOmRow) ? ['__om__'] : [];
  return [..._ROLE_PILL_HEAD.filter(id => s.has(id)), ...om, ..._ROLE_PILL_TAIL.filter(id => s.has(id))];
}
export function presentTierPillIds(rows) {
  const present = new Set((rows || []).map(rosterTierOf));
  return ROLE_TIER_PILLS.filter(tp => present.has(tp.tier)).map(tp => tp.id);
}
// Every pill that would match someone in `rows`, Users-tab order (without the 'all' pill).
export function rolePillIds(rows) {
  return [...((rows || []).some(isAboveStoreRow) ? ['office'] : []), ...presentRolePillIds(rows), ...presentTierPillIds(rows)];
}
export function rolePillLabel(id) {
  if (id === 'office') return 'Office / Above Store';
  if (id === '__om__') return 'OM (Ops Manager)';
  const tp = ROLE_TIER_PILLS.find(t => t.id === id);
  if (tp) return tp.label;
  return DEFAULT_ROLES.find(r => r.id === id)?.label || id;
}
export function rowMatchesRolePill(row, id) {
  if (!row) return false;
  if (id === 'office') return isAboveStoreRow(row);
  if (id === '__om__') return isOmRow(row);
  const tp = ROLE_TIER_PILLS.find(t => t.id === id);
  if (tp) return rosterTierOf(row) === tp.tier;
  return !!row.role && _pillRoleOf(row) === id;
}

export function isAboveStoreRow(row) {
  if (!row) return false;
  if (row.loc != null && String(row.loc).replace(/^0+/, '') === '99999') return true;
  return ABOVE_STORE_ROLES.has(String(row.role || ''));
}

// The wave the Users panel's "Send invites" button sends to: every staged row the current filters show (role pill,
// Office / Above Store, store/patch/group selection, search) that has not been emailed yet. Already-sent rows are
// re-sent one at a time from their own row instead, so a wave never emails anyone twice.
// An invite email nobody can receive (owner 2026-12-19: "unless the email is a junk email, then use one i
// have or make it clear we need a good email"). LifeLenz writes <uuid>@noop.lifelenz.net when an employee has no
// email; a store-numbered inbox (mcdonalds12345@...) reaches the store, not the person. Returns a short reason or null.
export function inviteEmailProblem(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return 'No email';
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e)) return 'Not a valid email';
  const [local, domain] = e.split('@');
  if (/(^|\.)noop\.lifelenz\.net$/.test(domain) || /(^|\.)example\.(com|org|net)$/.test(domain)) return 'Placeholder email';
  if (/^(mcd|mcdonalds?|store|restaurant)[._-]?\d{3,}$/.test(local)) return 'Store inbox, not a personal email';
  return null;
}
// Job title on a staged invite (owner 2026-12-19: "lets make sure job title is editable as well in time off").
// GM codes make the person a GM; another store-management code makes a GM or SM/AM/DM an SM/AM/DM. Any other
// role (office, above-store) keeps its role, since the job code alone does not say what that should become.
export const GM_JOB_CODES = new Set(['00045', '00541', '00641']);
export function roleForStagedJobCode(jobCode, currentRole) {
  const code = String(jobCode || '').trim();
  if (!code) return currentRole || null;
  if (GM_JOB_CODES.has(code)) return (currentRole === 'gm' || currentRole === 'sm_am_dm' || !currentRole) ? 'gm' : currentRole;
  if (currentRole === 'gm' || currentRole === 'sm_am_dm' || !currentRole) return 'sm_am_dm';
  return currentRole;
}
// Which stores a Users-list row counts toward when the list is narrowed by state, patch or store (owner
// 2026-12-19: supervisors and office people vanished under "OK"; "everyone from the uploads was OK only").
// Home store first; an Office or blank home store falls back to the stores the person covers; someone
// with neither counts toward every Oklahoma store (okLocs), so they show under OK and never under FL.
export function rowScopeLocs(row, okLocs = []) {
  const home = row && row.loc != null && String(row.loc).trim() !== '' ? unpadLoc(row.loc) : null;
  if (home && home !== OFFICE_LOC && home !== 'NaN') return [home];
  const covered = (row?.accessibleLocs || [])
    .map(l => String(l || '').trim()).filter(l => l && l !== '__none__')
    .map(l => unpadLoc(l)).filter(l => l && l !== OFFICE_LOC && l !== 'NaN');
  if (covered.length) return covered;
  return (okLocs || []).map(l => unpadLoc(l));
}
export function rowInLocationScope(row, scopeLocs, okLocs = []) {
  if (!scopeLocs) return true;
  const want = new Set(scopeLocs.map(l => unpadLoc(l)));
  return rowScopeLocs(row, okLocs).some(l => want.has(l));
}
export function stagedInviteWave(rows = []) {
  return (rows || []).filter(r => r && r.staged && r.email && !r.invitedAt && !inviteEmailProblem(r.email));
}

// The Users panel lists people who have an account plus staged invites (owner, 2026-12-19: remove anyone without
// an active account, then show everyone staged). LifeLenz-only people with neither stay out of this list; they
// still feed Sync Exceptions, duplicate detection and identity linking, which read the full roster.
export function usersPanelRows(roster = [], stagedRows = []) {
  return [...(roster || []).filter(r => r && r.personId), ...(stagedRows || [])];
}

// One key for a Sync Exceptions dismissal, used on both the save side (dismissTimeOffException) and the
// match side (detectSyncExceptions below). A store number with leading zeros and one without are the
// same store, and a person with no single store (a DO or supervisor held by name, loc null) is saved
// with an empty loc -- so null, undefined and '' all collapse to ''. Before 2026-12-19 the match side
// compared the raw `${row.loc}` (giving 'null:Name') against the saved '' loc, so a no-store person's
// dismissal saved but never cleared the row.
// (Not unpadLoc: it is parseInt-based and turns '' into 'NaN'.)
export function exceptionDismissLoc(loc) {
  const raw = loc == null ? '' : String(loc).trim();
  return raw.replace(/^0+/, '') || raw;
}
export function exceptionDismissKey(loc, candidateKey) {
  return `${exceptionDismissLoc(loc)}:${candidateKey == null ? '' : String(candidateKey)}`;
}

// True when a no-login roster row is a person who already has a login (2026-12-31). buildEligibleRoster keeps a
// login matched to LifeLenz by NAME and that LifeLenz record as two rows, so the same person was offered here as
// "new" and listed twice under role changes. A shared name is never enough on its own: it takes the same name plus
// either the same real email, or the same LifeLenz id at the same store.
export function indexRosterLogins(roster = []) {
  const byName = new Map();
  for (const r of roster || []) {
    if (!r || !r.personId) continue;
    const n = _matchName(r.name);
    if (!n) continue;
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(r);
  }
  return byName;
}
const _rowEmails = r => [r.accountEmail, r.email, r.preferredEmail, r.domainEmail].map(_matchEmail).filter(Boolean);
export function loginRowFor(row, loginsByName) {
  if (!row || row.personId) return null;
  const emails = new Set(_rowEmails(row));
  const id = _matchLifelenzKey(row.lifelenzPersonKey) || _matchLifelenzKey(row.personKey);
  const loc = _matchStore(row.loc);
  return (loginsByName.get(_matchName(row.name)) || []).find(l =>
    _rowEmails(l).some(e => emails.has(e))
    || (id && loc && _matchLifelenzKey(l.lifelenzPersonKey) === id && _matchStore(l.loc) === loc)) || null;
}

export function detectSyncExceptions({ roster = [], statusChanges = null, accountStatus = [], dismissals = [] } = {}) {
  const mode = Array.isArray(statusChanges) ? 'change_log' : 'snapshot';
  const evTime = e => `${e.detectedAt || ''}|${e.effectiveDate || ''}`;
  const latestByKey = new Map();
  const latestByLocName = new Map();
  for (const e of (statusChanges || [])) {
    if (!e || !e.personKey) continue;
    const k = _key(e.personKey);
    const prevK = latestByKey.get(k);
    if (!prevK || evTime(e) >= evTime(prevK)) latestByKey.set(k, e);
    if (e.employeeName && e.loc) {
      const nk = `${unpadLoc(e.loc)}|${_normName(e.employeeName)}`;
      const prevN = latestByLocName.get(nk);
      if (!prevN || evTime(e) >= evTime(prevN)) latestByLocName.set(nk, e);
    }
  }
  const deactivated = new Set(accountStatus.filter(s => s.status === 'deactivated').map(s => s.personId));
  const dismissed = new Set(dismissals.filter(d => !d.undoneAt).map(d => exceptionDismissKey(d.loc, d.candidateKey)));

  const newOrEligible = [], flaggedInactive = [];
  let baselineCount = 0, hasLoginCount = 0;
  const logins = indexRosterLogins(roster);
  for (const row of roster) {
    const ev = (row.lifelenzPersonKey && latestByKey.get(_key(row.lifelenzPersonKey)))
      || (row.personKey && latestByKey.get(_key(row.personKey)))
      || (row.loc && row.name && latestByLocName.get(`${unpadLoc(row.loc)}|${_normName(row.name)}`))
      || null;
    const snapshot = normalizeLifelenzStatus(row.lifelenzStatus);
    const fromLog = ev ? normalizeLifelenzStatus(ev.newStatus) : 'unknown';
    const effectiveStatus = snapshot !== 'unknown' ? snapshot : fromLog;
    const signal = ev && fromLog === effectiveStatus ? 'change_log' : snapshot !== 'unknown' ? 'snapshot' : 'none';
    const out = {
      ...row, effectiveStatus, signal,
      changedAt: signal === 'change_log' ? (ev.effectiveDate || null) : null,
      priorStatus: signal === 'change_log' ? (ev.priorStatus ?? null) : null,
      newStatus: signal === 'change_log' ? ev.newStatus : (row.lifelenzStatus || null),
      // Task 1 (2026-12-07): prefer the roster snapshot's own live matched_by (admin/owner/do --
      // always current) over the change log's event-scoped one (every other Time Off Admin --
      // only set the day it was first detected; see schema-lifelenz-roster-status-changes-
      // matched-by.sql's header for that known gap).
      lifelenzMatchedBy: row.lifelenzMatchedBy || (ev && ev.matchedBy) || null,
    };

    if (row.personId) {
      if (effectiveStatus === 'inactive' && !deactivated.has(row.personId)) flaggedInactive.push({ ...out, reason: 'inactive' });
      continue;
    }
    if (effectiveStatus === 'inactive') continue;
    if (dismissed.has(exceptionDismissKey(row.loc, row.personKey))) continue;

    if (row.provenance !== 'lifelenz') { newOrEligible.push({ ...out, reason: 'assignment' }); continue; }
    if (row.jobTitleCode && NON_MANAGER_JOB_CODES.has(String(row.jobTitleCode).trim())) continue;
    if (loginRowFor(row, logins)) { hasLoginCount++; continue; }
    if (mode === 'snapshot') { newOrEligible.push({ ...out, reason: 'snapshot' }); continue; }
    if (signal === 'change_log' && ev.changeType === 'first_seen') { newOrEligible.push({ ...out, reason: 'first_seen' }); continue; }
    if (signal === 'change_log' && ev.changeType === 'status_change' && normalizeLifelenzStatus(ev.priorStatus) === 'inactive') {
      newOrEligible.push({ ...out, reason: 'returned' }); continue;
    }
    baselineCount++;
  }

  // Most recent real events first (what changed lately is what needs a look), then by name.
  const byRecency = (a, b) => (b.changedAt || '').localeCompare(a.changedAt || '') || (a.name || '').localeCompare(b.name || '');
  return { mode, newOrEligible: newOrEligible.sort(byRecency), flaggedInactive: flaggedInactive.sort(byRecency), baselineCount, hasLoginCount };
}

// ============================================================================
// Suggested match for one Sync Exceptions entry (owner ask, queued 2026-12-19: "Each Sync
// Exceptions entry should show a suggested match and why (same email, same name at the same
// store, matching LifeLenz id), or say 'No likely match'."). Read-only: this only names the most
// likely counterpart and the reason. It never merges, dismisses or links anything.
//
// Where it looks (all already loaded by the Time Off panel, no new query):
//   * profiles        -- existing logins (merged/disabled ones skipped; the entry's own login skipped).
//                        Each is enriched with its eligible-roster row, so a login matched to LifeLenz
//                        by name still carries that LifeLenz id and LifeLenz email.
//   * pendingInvites  -- staged invites not yet consumed (a consumed one already has a login above).
//   * lifelenzRoster  -- raw LifeLenz rows, ACTIVE ones only, for every entry, never the entry's own
//                        row (same LifeLenz key, raw or synthetic, at the same store). For a flagged-
//                        inactive entry (has a login) the question is "is this person still active in
//                        LifeLenz somewhere else?" (a transfer). For a new entry (no login) it is "is
//                        this newly listed person already in LifeLenz under another row?" (a second
//                        store, or a re-entry under a new key). v6.291 only searched it for flagged-
//                        inactive entries, on the reasoning that a new entry IS a LifeLenz row; the
//                        owner asked (2026-12-21) for new entries to be checked too, and another row
//                        than the entry's own can still resolve one. Inactive rows are never offered.
//
// Signals, strongest first (the first that hits decides; nothing beyond these is ever guessed):
//   lifelenz_id      -- the same real LifeLenz/employee id (synthetic 'name:<x>' keys don't count).
//   email            -- the same email, case-insensitive. Placeholder LifeLenz emails, store inboxes
//                       and invalid addresses don't count (inviteEmailProblem), since several people
//                       can share them.
//   name_same_store  -- the same name, accent/case/spacing-blind (foldName), at the same store
//                       (unpadded, so 0003708 and 3708 are one store).
//   name_other_store -- the same name at a different store, or where either side has no store.
//                       Reported as weaker.
// Ties at the same signal: an existing login beats a staged invite beats a LifeLenz record, then
// by name. If more than one candidate shares the top signal, the reason says how many more, so an
// admin is never handed a single pick as if it were certain.
//
// Returns { match, reason, signal, alsoMatches } -- match is { source, personId, email, name, loc,
// signal } or null with reason 'No likely match'. `storeLabelOf(loc)` formats a store in the
// reason (default "store 3708").
// ============================================================================
export const SYNC_MATCH_SIGNAL_STRENGTH = { lifelenz_id: 4, email: 3, name_same_store: 2, name_other_store: 1 };
const _SYNC_MATCH_SOURCE_RANK = { profile: 0, invite: 1, lifelenz: 2 };
const _SYNC_MATCH_SOURCE_LABEL = { profile: 'an existing login', invite: 'a staged invite', lifelenz: 'an active LifeLenz record' };
const _matchName = s => foldName(s).trim().replace(/\s+/g, ' ');
function _matchStore(l) {
  if (l == null) return null;
  const raw = String(l).trim();
  if (!raw || raw === '__none__') return null;
  const u = unpadLoc(raw); // parseInt-based: '' and non-numbers come back 'NaN'
  return u === 'NaN' ? null : u;
}
function _matchLifelenzKey(k) {
  const s = _key(k);
  return s && !s.startsWith('name:') ? s : null;
}
function _matchEmail(e) {
  const s = String(e || '').trim().toLowerCase();
  return s && !inviteEmailProblem(s) ? s : null;
}

export function suggestSyncMatch(entry, { roster = [], profiles = [], pendingInvites = [], lifelenzRoster = [], storeLabelOf = l => `store ${l}` } = {}) {
  const none = { match: null, reason: 'No likely match', signal: null, alsoMatches: 0 };
  if (!entry) return none;
  const eKeys = new Set([entry.lifelenzPersonKey, entry.personKey].map(_matchLifelenzKey).filter(Boolean));
  const eEmails = new Set([entry.email, entry.preferredEmail, entry.domainEmail].map(_matchEmail).filter(Boolean));
  const eName = _matchName(entry.name);
  const eLoc = _matchStore(entry.loc);
  // Raw keys, synthetic 'name:<x>' ones included: only used to recognise the entry's OWN LifeLenz row,
  // never as identity evidence against anyone else.
  const eRawKeys = new Set([entry.lifelenzPersonKey, entry.personKey].map(_key).filter(Boolean));

  const cands = [];
  const rosterByPid = new Map();
  for (const r of roster || []) if (r && r.personId) rosterByPid.set(r.personId, r);
  for (const p of profiles || []) {
    if (!p || !p.id || p.merged_into || p.disabled_at) continue;
    if (entry.personId && p.id === entry.personId) continue;
    const r = rosterByPid.get(p.id);
    cands.push({
      source: 'profile', personId: p.id, email: p.email || null,
      name: p.name || r?.name || p.email || '', matchName: _matchName(p.name || r?.name || ''),
      loc: _matchStore(singleRealLoc(p.accessible_locs)) ?? _matchStore(r?.loc),
      keys: [p.person, r?.lifelenzPersonKey, r?.personKey], emails: [p.email, r?.email, r?.preferredEmail, r?.domainEmail],
    });
  }
  for (const inv of pendingInvites || []) {
    if (!inv || inv.consumedAt) continue;
    const em = String(inv.email || '').trim().toLowerCase();
    if (!em) continue;
    cands.push({
      source: 'invite', personId: null, email: em, name: inv.stagedName || em, matchName: _matchName(inv.stagedName || ''),
      loc: _matchStore(inv.stagedLoc) ?? _matchStore(singleRealLoc(inv.accessibleLocs)), keys: [], emails: [em],
    });
  }
  for (const r of lifelenzRoster || []) {
    if (!r || normalizeLifelenzStatus(r.status) === 'inactive') continue;
    const rLoc = _matchStore(r.loc);
    const rRawKey = _key(r.personKey);
    if (rRawKey && eRawKeys.has(rRawKey) && rLoc === eLoc) continue; // the entry's own LifeLenz row
    cands.push({
      source: 'lifelenz', personId: null, email: null, name: r.fullName || r.personKey || '', matchName: _matchName(r.fullName || ''),
      loc: rLoc, keys: [r.personKey], emails: [],
    });
  }

  const signalOf = c => {
    if (eKeys.size && c.keys.some(k => { const m = _matchLifelenzKey(k); return m && eKeys.has(m); })) return 'lifelenz_id';
    if (eEmails.size && c.emails.some(e => { const m = _matchEmail(e); return m && eEmails.has(m); })) return 'email';
    if (eName && c.matchName && c.matchName === eName) return (eLoc && c.loc && eLoc === c.loc) ? 'name_same_store' : 'name_other_store';
    return null;
  };
  let best = null, bestStrength = 0;
  const hits = [];
  for (const c of cands) {
    const signal = signalOf(c);
    if (!signal) continue;
    const s = SYNC_MATCH_SIGNAL_STRENGTH[signal];
    hits.push({ c, signal, s });
    if (s > bestStrength) bestStrength = s;
  }
  const top = hits.filter(h => h.s === bestStrength).sort((a, b) =>
    (_SYNC_MATCH_SOURCE_RANK[a.c.source] - _SYNC_MATCH_SOURCE_RANK[b.c.source])
    || String(a.c.name).localeCompare(String(b.c.name)) || String(a.c.loc || '').localeCompare(String(b.c.loc || '')));
  best = top[0];
  if (!best) return none;

  const { c, signal } = best;
  const src = _SYNC_MATCH_SOURCE_LABEL[c.source];
  const where = c.loc ? ` for ${storeLabelOf(c.loc)}` : '';
  let reason;
  if (signal === 'lifelenz_id') {
    reason = `Same LifeLenz id as ${src}${where}`;
    if (c.source === 'lifelenz' && c.loc && c.loc !== eLoc) reason += ' -- may be a transfer';
  } else if (signal === 'email') {
    reason = `Same email as ${src}${where}`;
  } else if (signal === 'name_same_store') {
    reason = `Same name at the same store (${storeLabelOf(c.loc)}) as ${src}`;
  } else {
    reason = (c.loc && eLoc)
      ? `Same name as ${src} at ${storeLabelOf(c.loc)}, a different store -- weaker match, check before acting`
      : `Same name as ${src}, no store to compare -- weaker match, check before acting`;
  }
  const alsoMatches = top.length - 1;
  if (alsoMatches > 0) reason += ` (${alsoMatches} more ${alsoMatches === 1 ? 'match' : 'matches'} the same way -- check before acting)`;
  return {
    match: { source: c.source, personId: c.personId, email: c.email, name: c.name, loc: c.loc, signal },
    reason, signal, alsoMatches,
  };
}

// ============================================================================
// Benefit-eligibility events for Sync Exceptions (owner ask, 2026-12-21: "List them and make it
// clear when they were added to a benefit eligible role. Could do the same for when someone is
// already in a benefit eligible role being promoted to another benefit eligible role."). Read-only:
// nothing here grants, invites or writes anything.
//
// "Benefit-eligible role" is the Eligibility Worksheet's own definition, not a new one:
// isBenefitEligibleJobCode() in time-off-grants.js (the job code is in the benefit guide table the
// caller is on -- jobCodeTableFromTiers(benefitTiers) when live, else GRANT_TABLE_BY_JOB_CODE).
//
// Source: the LifeLenz roster change log the Time Off panel already loads
// (loadLifelenzRosterStatusChanges), which the daily pull writes at its read-before-overwrite
// moment (computeRosterStatusChanges / computeJobTitleChanges in lifelenz-roster-status.js):
//   job_title_change  -- job_title = new code, priorJobTitle = old code.
//       not eligible -> eligible        kind 'became_eligible'
//       eligible -> different eligible  kind 'eligible_to_eligible' (not called a promotion: the log
//                                       has no rank, and GM -> Salaried AM moves exist in real data)
//       old code not loaded, new code eligible -> 'eligible_unknown_from' (never guessed either way)
//       anything else (crew -> crew, eligible -> not eligible) is ignored.
//   first_seen        -- a person new to LifeLenz at that store whose first title is eligible:
//                        'became_eligible', from = new to LifeLenz.
// `date` is the event's effectiveDate: the day the daily pull first saw the change, not a date
// LifeLenz itself reports. Missing -> null, shown as "date unknown". Job-title tracking began
// 2026-12-07, so nobody's earlier moves are in the log.
// ============================================================================
export function benefitEligibilityEvents(statusChanges, { jobCodeTable = GRANT_TABLE_BY_JOB_CODE } = {}) {
  const out = [];
  for (const e of statusChanges || []) {
    if (!e || !e.personKey) continue;
    const toCode = _key(e.jobTitle) || null;
    if (!toCode || !isBenefitEligibleJobCode(toCode, jobCodeTable)) continue;
    const date = /^\d{4}-\d{2}-\d{2}/.test(String(e.effectiveDate || '')) ? String(e.effectiveDate).slice(0, 10) : null;
    const base = { id: e.id ?? null, loc: _matchStore(e.loc), personKey: _key(e.personKey), name: e.employeeName || null, date, toCode, detectedAt: e.detectedAt || null };
    if (e.changeType === 'first_seen') {
      out.push({ ...base, kind: 'became_eligible', source: 'first_seen', fromCode: null });
    } else if (e.changeType === 'job_title_change') {
      const fromCode = _key(e.priorJobTitle) || null;
      if (!fromCode) { out.push({ ...base, kind: 'eligible_unknown_from', source: 'job_title_change', fromCode: null }); continue; }
      if (fromCode === toCode) continue;
      out.push({ ...base, kind: isBenefitEligibleJobCode(fromCode, jobCodeTable) ? 'eligible_to_eligible' : 'became_eligible', source: 'job_title_change', fromCode });
    }
  }
  return out;
}

// Events for one roster row, newest first (unknown dates last). Matched the same way
// detectSyncExceptions() matches the change log to a row: by LifeLenz key, else same store + name.
const _eligEvSort = (a, b) => (b.date || '').localeCompare(a.date || '') || String(b.detectedAt || '').localeCompare(String(a.detectedAt || ''));
export function indexEligibilityEvents(events = []) {
  const byKey = new Map(), byLocName = new Map();
  for (const ev of events || []) {
    if (ev.personKey) { if (!byKey.has(ev.personKey)) byKey.set(ev.personKey, []); byKey.get(ev.personKey).push(ev); }
    if (ev.loc && ev.name) {
      const nk = `${ev.loc}|${_normName(ev.name)}`;
      if (!byLocName.has(nk)) byLocName.set(nk, []); byLocName.get(nk).push(ev);
    }
  }
  return { byKey, byLocName };
}
export function eligibilityEventsForRow(row, index) {
  if (!row || !index) return [];
  const seen = new Set(), hits = [];
  const add = evs => { for (const ev of evs || []) { if (seen.has(ev)) continue; seen.add(ev); hits.push(ev); } };
  for (const k of [row.lifelenzPersonKey, row.personKey].map(_key).filter(Boolean)) add(index.byKey.get(k));
  if (!hits.length && row.loc && row.name) add(index.byLocName.get(`${_matchStore(row.loc)}|${_normName(row.name)}`));
  return _uniqueEligibilityEvents(hits);
}
// One line per title a person moved into (2026-12-31). The change log can hold the same move several times: once per
// store number (Lindsay has an old and a new one), once per day until the 2026-12-30 sync fix, or when a title was
// switched back and forth. The latest real title change wins; "new to LifeLenz" shows only when it is the one thing
// known about that title, with the first date it was seen.
function _uniqueEligibilityEvents(events) {
  const byTitle = new Map();
  for (const e of [...events].sort(_eligEvSort)) if (e.source !== 'first_seen' && !byTitle.has(e.toCode)) byTitle.set(e.toCode, e);
  const firstSeen = events.filter(e => e.source === 'first_seen').sort(_eligEvSort);
  const dated = firstSeen.filter(e => e.date);
  const first = (dated.length ? dated : firstSeen).at(-1);
  if (first && !byTitle.has(first.toCode)) byTitle.set(first.toCode, first);
  return [...byTitle.values()].sort(_eligEvSort);
}

// Everyone on the (already scoped) Time Off roster with at least one event, newest event first.
// LifeLenz-terminated rows are left out. Accounts are included: an eligible -> eligible move is most
// often someone who already has a login, and the owner asked for those too.
export function benefitEligibilityChangeRows({ roster = [], statusChanges = null, jobCodeTable = GRANT_TABLE_BY_JOB_CODE } = {}) {
  const index = indexEligibilityEvents(benefitEligibilityEvents(statusChanges, { jobCodeTable }));
  const logins = indexRosterLogins(roster);
  const byRow = new Map(); // one entry per person: a LifeLenz record folds into that person's login row
  const byId = new Map(); // same LifeLenz id = same person (an org-structure row and a LifeLenz row for one supervisor)
  for (const r of roster || []) {
    const id = r && _matchLifelenzKey(r.lifelenzPersonKey);
    if (!id) continue;
    const cur = byId.get(id);
    if (!cur || (!cur.personId && (r.personId || (!cur.loc && r.loc)))) byId.set(id, r);
  }
  for (const row of roster || []) {
    if (!row || normalizeLifelenzStatus(row.lifelenzStatus) === 'inactive') continue;
    const events = eligibilityEventsForRow(row, index);
    if (!events.length) continue;
    const twin = byId.get(_matchLifelenzKey(row.lifelenzPersonKey));
    const owner = loginRowFor(row, logins) || (!row.personId && twin && _matchName(twin.name) === _matchName(row.name) ? twin : row);
    byRow.set(owner, _uniqueEligibilityEvents([...(byRow.get(owner) || []), ...events.filter(e => !(byRow.get(owner) || []).includes(e))]));
  }
  const out = [...byRow].map(([row, events]) => ({ row, events }));
  return out.sort((a, b) => _eligEvSort(a.events[0], b.events[0]) || String(a.row.name || '').localeCompare(String(b.row.name || '')));
}

// Pill wording. 'eligible_unknown_date' is the row-level note for a listed person who is in an
// eligible role with no event in the log (no change history, or they predate tracking).
const _MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtEligibilityDate(date, currentYear = new Date().getFullYear()) {
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const s = `${_MONTHS[Number(m[2]) - 1]} ${Number(m[3])}`;
  return Number(m[1]) === Number(currentYear) ? s : `${s}, ${m[1]}`;
}
export function describeEligibilityEvent(ev, { jobCodeTable = GRANT_TABLE_BY_JOB_CODE, currentYear = new Date().getFullYear() } = {}) {
  const titleOf = code => (code ? (resolveJobTitleByCode(code) || tierLabelForJobCode(code, jobCodeTable) || `Job ${code}`) : null);
  const d = fmtEligibilityDate(ev && ev.date, currentYear);
  const when = d ? ` ${d}` : ', date unknown';
  const kind = ev && ev.kind;
  const pill = kind === 'became_eligible' ? `Became eligible${when}`
    : kind === 'eligible_to_eligible' ? `Moved between eligible roles${when}`
    : kind === 'eligible_unknown_from' ? `Eligible title change${when}`
    : 'Eligible role, date unknown';
  const from = ev?.source === 'first_seen' ? 'New to LifeLenz'
    : ev?.fromCode ? titleOf(ev.fromCode)
    : kind === 'eligible_unknown_date' ? null : 'Previous title unknown';
  const to = titleOf(ev?.toCode);
  return { pill, from, to, fromTo: from ? `${from} → ${to || 'unknown title'}` : (to || null), tone: kind === 'became_eligible' ? 'good' : kind === 'eligible_to_eligible' ? 'warn' : 'muted' };
}

// What a listed Sync Exceptions row shows: its events, or -- when it has none and its current job
// title is eligible -- one 'eligible_unknown_date' note, so a missing date is said, not hidden.
export function eligibilityNotesForRow(row, index, { jobCodeTable = GRANT_TABLE_BY_JOB_CODE } = {}) {
  const events = eligibilityEventsForRow(row, index);
  if (events.length) return events;
  const code = _key(row && row.jobTitleCode);
  return code && isBenefitEligibleJobCode(code, jobCodeTable)
    ? [{ kind: 'eligible_unknown_date', source: null, date: null, fromCode: null, toCode: code }] : [];
}

// ============================================================================
// Approval chain resolution (owner decision, 2026-12-05, extended 2026-12-07 for Teams):
// active temp coverage (person > store > patch) > person_id override > loc override > patch
// override > the reports-to graph (for district/patch-tier requesters, per schema-time-off.sql's
// header) > the org-wide default (loc=null, person_id=null, patch=null rows in routingRows).
//
// The reports-to-graph step only fires for a requester with NO single store (loc falsy) AND a
// resolvable identity (personKey set) -- a store-level requester (GM/SM/AM/DM) always has a
// loc, so this branch never applies to them, matching schema-time-off.sql's own documented
// design: "A district/patch-tier person therefore resolves through that existing hierarchy
// unless an explicit person_id override row exists for them." `staffAssignments`/`asOfDate` are
// optional and default to producing no graph fallback (an empty array resolves to no overseer,
// same as passing nothing) -- existing callers that don't know about this branch keep their old
// person > loc > org-default behavior unchanged.
//
// `patchByLoc` (owner ask, 2026-12-07 "Teams" build -- see schema-time-off-teams-2026-12-07.sql)
// maps an unpadded loc -> patch id, built by the caller from the SAME buildLocationHierarchy()
// tree every LocationSelector consumer already uses (buildPatchByLoc() below does this). A patch
// override is a THIRD scope tier on time_off_approval_routing, checked only when the requester
// has a loc (so it can be resolved to a patch) and no loc-level override already matched --
// optional/defaulted, so an existing caller that never passes it just never matches a patch row
// (none exist for it anyway) and keeps its old behavior byte-for-byte.
//
// `tempCoverageRows` (same build) are time_off_temp_coverage rows -- a time-boxed override that
// wins over EVERY permanent row below, at whichever scope (person, then store, then patch) is
// active for `asOfDate`. A temp-coverage match returns a single-step chain (the covering person
// is the whole chain for that window, not stacked onto the permanent one) -- "don't over-engineer
// the semantics," per the dispatch. Optional/defaulted the same way, so again a no-op for any
// caller that doesn't pass it.
//
// A graph-resolved step carries `approverPersonKey` (a geid/name, not a profile id) instead of
// `approverPersonId` -- this function stays pure and makes no Supabase/profile-shape assumption;
// the caller (which already has the eligible-roster union with its personKey->personId mapping)
// resolves that to a real profile id before snapshotting time_off_approval_steps.
//
// Returns an ordered array of { stepOrder, approverPersonId, approverPersonKey,
// escalateAfterHours }, ready to snapshot into time_off_approval_steps at submit time. Never
// throws on a missing routing row -- a store/person with no explicit routing at all falls back
// to the single org-wide default chain, or [] if even that doesn't exist yet (the app must show
// "no approver configured yet" rather than crash).
//
// ⚠️ Deliberately informational, same as the table it reads (owner-confirmed, 2026-12-05,
// restated in this dispatch's own prompt): this function decides who a request SNAPSHOTS onto
// as "responsible," never who is DB-authorized to decide it. The real Decide-button gate
// (src/views/time-off.js's `canDecide`) and the RLS UPDATE policies on time_off_requests /
// time_off_approval_steps (supabase/schema-rls-my-locs.sql, keyed off profiles.accessible_locs
// via public.my_locs()) are untouched by this function and by the Teams feature built around it
// -- see memory/plan-time-off-teams-2026-12-07.md for why a mid-build message proposing to make
// this the real authorization boundary was not acted on without the owner's own direct say.
// Routing rules whose approver account is disabled or merged away are dropped before any chain is
// resolved (owner ask 2026-12-19, removing test logins): a request must never be shown as going to,
// or notify, an account that can no longer sign in. Profiles carry merged_into/disabled_at as loaded.
// Prewired rules (owner ask 2026-12-19: "prewire it") are stored before the people in them have an
// account: approverEmail / personEmail hold the address, and the profile id is filled in by the
// database the moment that person first signs in. Until then a rule is WAITING and is dropped here,
// so it can never shadow a live rule (e.g. the org-wide catch-all) or look like an org-wide row.
export function isWaitingRoutingRow(r) {
  if (!r) return true;
  if (!r.approverPersonId) return true;
  if (r.personEmail && !r.personId) return true;
  return false;
}
export function activeRoutingRows(routingRows = [], profiles = []) {
  const gone = new Set((profiles || []).filter(p => p && (p.merged_into || p.disabled_at || p.mergedInto || p.disabledAt)).map(p => p.id));
  return (routingRows || []).filter(r => !isWaitingRoutingRow(r) && !(r.approverPersonId && gone.has(r.approverPersonId)));
}

export function resolveApprovalChain({
  personId, loc, routingRows = [], personKey = null, staffAssignments = [], asOfDate = new Date(),
  patchByLoc = {}, tempCoverageRows = [],
}) {
  const patch = loc ? (patchByLoc[unpadLoc(loc)] || null) : null;

  const temp = activeTempCoverage({ personId, loc, patch, tempCoverageRows, asOfDate });
  if (temp) return [{ stepOrder: 1, approverPersonId: temp.coveringPersonId, approverPersonKey: null, escalateAfterHours: null }];

  // Nobody approves their own request: a store or patch chain that names the requester (a GM at
  // their own store) skips that step and starts at the next approver.
  routingRows = personId ? routingRows.filter(r => r.approverPersonId !== personId) : routingRows;
  const personRows = routingRows.filter(r => r.personId && r.personId === personId);
  if (personRows.length) return sortChainRows(personRows);

  if (loc) {
    const locRows = routingRows.filter(r => !r.personId && !r.patch && r.loc && unpadLoc(r.loc) === unpadLoc(loc));
    if (locRows.length) return sortChainRows(locRows);
    if (patch) {
      const patchRows = routingRows.filter(r => !r.personId && !r.loc && r.patch && r.patch === patch);
      if (patchRows.length) return sortChainRows(patchRows);
    }
  } else if (personKey) {
    const overseerKey = nextOverseerOf({ personKey, asOfDate, staffAssignments });
    if (overseerKey) return [{ stepOrder: 1, approverPersonId: null, approverPersonKey: overseerKey, escalateAfterHours: null }];
  }

  const orgRows = routingRows.filter(r => !r.personId && !r.loc && !r.patch);
  return sortChainRows(orgRows);
}

// Pure: [{id, locs}] (buildLocationHierarchy()'s `tree.patches`) -> { [unpaddedLoc]: patchId }.
// Built once by the caller (time-off.js) from the SAME location hierarchy every LocationSelector
// consumer reads, so Teams' patch tier can never silently disagree with the Patch tier shown
// anywhere else in the app (same single-source-of-truth reasoning dispatch #139 established for
// buildLocationHierarchy's patches in the first place).
export function buildPatchByLoc(patches = []) {
  const m = {};
  for (const p of patches) for (const l of (p.locs || [])) m[unpadLoc(l)] = p.id;
  return m;
}

// YYYY-MM-DD for either a Date or an already-ISO string -- same string-ownership rule
// utils/date.js's dKey documents ("a date-only string already names a calendar day; round-
// tripping it through a timezone can only corrupt it"), reimplemented locally rather than
// imported since this engine file makes no utils/ dependency today and the need is one line.
function _dateKey(d) {
  if (typeof d === 'string') { const m = /^(\d{4}-\d{2}-\d{2})/.exec(d); if (m) return m[1]; }
  const dt = d instanceof Date ? d : new Date(d);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}

// A temp-coverage row is active exactly when asOfDate falls inside its own [startDate,endDate]
// window, inclusive on both ends -- same inclusive-range convention blackoutConflicts() uses
// just below. Exported standalone (not just folded into activeTempCoverage) so the date-window
// edge (before / during / after) is directly testable without also exercising scope precedence.
export function isTempCoverageActive(row, asOfDate = new Date()) {
  if (!row || !row.startDate || !row.endDate) return false;
  const k = _dateKey(asOfDate);
  return row.startDate <= k && row.endDate >= k;
}

// The single active temp-coverage row (if any) for this request's scope, person > store > patch
// -- same precedence order as the permanent chain above, so "temp coverage wins at whichever
// scope would otherwise have resolved it" never surprises an admin who already understands that
// ordering. Returns the raw row (camelCase, per loadTimeOffTempCoverage's own mapping) or null.
export function activeTempCoverage({ personId, loc, patch, tempCoverageRows = [], asOfDate = new Date() }) {
  const active = (tempCoverageRows || []).filter(r => isTempCoverageActive(r, asOfDate));
  if (!active.length) return null;
  const byPerson = personId && active.find(r => r.scopeType === 'person' && r.personId === personId);
  if (byPerson) return byPerson;
  const byStore = loc && active.find(r => r.scopeType === 'store' && r.loc && unpadLoc(r.loc) === unpadLoc(loc));
  if (byStore) return byStore;
  const byPatch = patch && active.find(r => r.scopeType === 'patch' && r.patch === patch);
  if (byPatch) return byPatch;
  return null;
}

// UI label for a routing row's step_order, inside ONE scope's chain -- "Rank: primary or
// secondary per scope assignment" (the dispatch's own wording) is deliberately NOT a new DB
// column: step 1 = Primary, step 2 = Secondary reuses the exact ordering/escalation machinery
// time_off_approval_routing already had (see schema-time-off-teams-2026-12-07.sql's header), so
// a pre-existing 3+ step escalation chain (built via the old "Add a routing step" form) keeps
// resolving exactly as it always did -- it just also gets a readable label for steps beyond 2.
// Hours a step waits before the request also goes to the next approver (owner, 2026-12-22: "turn on 48-hour escalation").
export const DEFAULT_ESCALATE_HOURS = 48;
export function rankLabelForStep(stepOrder) {
  if (stepOrder === 1) return 'Primary';
  if (stepOrder === 2) return 'Secondary';
  return `Escalation step ${stepOrder}`;
}

// Non-blocking "this approver may not have access yet" check (owner ask, 2026-12-07) -- compares
// an approver/covering person's profiles.accessible_locs against the stores a Teams scope
// actually covers. `accessibleLocs == null` is Meridian's existing "unrestricted" convention
// (district/VP/admin-tier profiles; see CLAUDE.md's RLS section) so it never flags a gap. Returns
// null (no gap -- nothing to show) or { missing: [loc,...] } (the stores that scope covers which
// this person's accessible_locs does NOT) -- purely informational, per the dispatch: it decides
// what warning badge to show, never whether a save is allowed.
// The requester's read-only "who will see this" preview of a resolved approval chain: [{ name, role }] per step.
// RLS hardening D (2026-12-16): a non-admin can now read only their OWN profile plus profiles at stores they oversee, so an approver
// who has a real login but sits outside that set (a VP/owner with no store list) is NOT in the viewer's roster. That used to render
// as 'Unassigned' -- wrong and alarming for a request that does have an approver. A step that names a person we cannot read now says
// so; 'Unassigned' is kept only for a step with genuinely nobody wired up.
export const APPROVER_NOT_VISIBLE_NAME = 'Assigned approver';
// `approverNames` ({ personId: name }) is the fallback for an approver outside the viewer's roster:
// names the database hands back for approvers on rules this viewer can already read
// (approverNamesFromRouting, below). Roster wins when it has the person.
export function previewApprovalChain(rawChain, roster = [], approverNames = {}) {
  return (rawChain || []).map(step => {
    const row = step.approverPersonId ? roster.find(r => r.personId === step.approverPersonId)
      : step.approverPersonKey ? roster.find(r => r.personKey === step.approverPersonKey) : null;
    const known = step.approverPersonId ? (approverNames || {})[step.approverPersonId] : null;
    const name = row?.name || known || step.approverPersonKey || (step.approverPersonId ? APPROVER_NOT_VISIBLE_NAME : 'Unassigned');
    return { name, role: row?.role || null };
  });
}

// { approverPersonId: approverName } from loaded routing rows (loadTimeOffApprovalRouting attaches
// approverName when the database returns one).
export function approverNamesFromRouting(routingRows = []) {
  const out = {};
  for (const r of routingRows || []) if (r && r.approverPersonId && r.approverName) out[r.approverPersonId] = r.approverName;
  return out;
}

export function approverAccessGap({ approverPersonId, storesInScope = [], accessibleLocsById = {} }) {
  if (!approverPersonId || !storesInScope.length) return null;
  const accessible = accessibleLocsById[approverPersonId];
  if (accessible === undefined) return null; // unknown person -- nothing to compare against
  if (accessible == null) return null; // null = unrestricted, always covers
  const set = new Set((accessible || []).map(unpadLoc));
  const missing = storesInScope.map(unpadLoc).filter(l => !set.has(l));
  return missing.length ? { missing } : null;
}

// ============================================================================
// Coverage Gaps (owner ask, 2026-12-07 -- "Teams" + "Teams enforcement" were both just built,
// both tables are essentially empty while the owner populates real assignments by hand, and he
// wants a quick way to see which stores/patches still have NO active Primary approver so he can
// fill the gaps systematically). Pure, store-by-store: does an ACTIVE step_order===1 row (either
// permanent routing or temp coverage) resolve for this store today?
//
// Deliberately NOT a call to resolveApprovalChain() per store -- that function resolves for a
// REQUEST (a specific person + their loc), and its person-level tier (`routingRows.filter(r =>
// r.personId === personId)`) answers "who approves for Fletcher" rather than "does this STORE
// have anyone," which is a different question with no single personId to test against. A
// person-level override intentionally does NOT count toward covering a store here, matching the
// dispatch's own listed scope: "store-level loc match, OR patch-level patch/patch_locs match, OR
// an org-wide default row ... OR an active time_off_temp_coverage row" -- person is not in that
// list. Everything it DOES check (loc match, patch match via patchByLoc, the org-default triple-
// null row, the temp-coverage date window) reuses the exact same fields/semantics
// resolveApprovalChain/activeTempCoverage/isTempCoverageActive already define, just evaluated
// per-store instead of per-request, so there is no second definition of "what counts as a match"
// to drift out of sync -- only a second definition of "whose coverage counts," which is the
// actual owner ask.
//
// A patch-scoped row matches a store two ways, OR'd (dispatch's own wording, "patch/patch_locs
// match"): the LIVE lookup via `patchByLoc` (the same buildLocationHierarchy()-derived map every
// other patch resolution in this file uses, so a patch whose membership changed since the row
// was saved still resolves correctly), OR the row's own stored `patchLocs` snapshot (the
// resolved list written at save time -- schema-time-off-teams-enforcement-2026-12-07.sql's own
// tradeoff note: it's what Postgres's `is_active_time_off_approver()` has to go on, since it has
// no live copy of patch membership). Checking both means a store the row covers by EITHER
// definition shows as covered, rather than silently gapping a store whose patch membership moved
// after the row was saved but whose `patchLocs` snapshot (or vice versa, the live tree) still
// names it.
//
// Returns 'specific' (a store/patch-scoped permanent row, or any active temp coverage, names
// this store), 'default' (nothing store/patch-specific, but an org-wide default row exists), or
// 'none' (nothing resolves -- a real gap).
export function storeCoverageStatus(loc, { routingRows = [], tempCoverageRows = [], patchByLoc = {}, asOfDate = new Date() } = {}) {
  const l = unpadLoc(loc);
  const patch = patchByLoc[l] || null;
  const matchesPatchRow = r => r.patch && (r.patch === patch || (r.patchLocs || []).map(unpadLoc).includes(l));

  const activeTemp = (tempCoverageRows || []).filter(r => isTempCoverageActive(r, asOfDate));
  const tempHit = activeTemp.some(r =>
    (r.scopeType === 'store' && r.loc && unpadLoc(r.loc) === l) ||
    (r.scopeType === 'patch' && matchesPatchRow(r)));
  if (tempHit) return 'specific';

  const primaryRows = (routingRows || []).filter(r => r.stepOrder === 1);
  const storeHit = primaryRows.some(r => !r.personId && !r.patch && r.loc && unpadLoc(r.loc) === l);
  if (storeHit) return 'specific';

  const patchHit = primaryRows.some(r => !r.personId && !r.loc && matchesPatchRow(r));
  if (patchHit) return 'specific';

  const defaultHit = primaryRows.some(r => !r.personId && !r.loc && !r.patch);
  if (defaultHit) return 'default';

  return 'none';
}

// Convenience wrapper over storeCoverageStatus() for a whole store list (ALL_LOCS/STORE_NAMES,
// per the dispatch) -- one pass, grouped by status, for the Coverage Gaps UI. `patchByLoc` is
// still the caller's responsibility to build (buildPatchByLoc(_locTree.patches)), same as every
// other caller in this file -- this never builds its own second copy of the location tree.
export function computeCoverageGaps(locs = [], { routingRows = [], tempCoverageRows = [], patchByLoc = {}, asOfDate = new Date() } = {}) {
  const rows = locs.map(loc => ({ loc, status: storeCoverageStatus(loc, { routingRows, tempCoverageRows, patchByLoc, asOfDate }) }));
  return {
    rows,
    noCoverage: rows.filter(r => r.status === 'none').map(r => r.loc),
    defaultOnly: rows.filter(r => r.status === 'default').map(r => r.loc),
    specific: rows.filter(r => r.status === 'specific').map(r => r.loc),
  };
}

// Steps are numbered 1..n by position, not by the rule's own step_order (2026-12-22). A request always starts at
// current_step 1, but a chain can lose its first rule (the requester IS the Primary, or the Primary has not signed in
// yet) and one-person chains can hold two rules on the same step: the first case never escalated because no step
// matched current_step, the second lost every step row to the unique (request_id, step_order) constraint.
function sortChainRows(rows) {
  return rows
    .slice()
    .sort((a, b) => a.stepOrder - b.stepOrder)
    .map((r, i) => ({ stepOrder: i + 1, approverPersonId: r.approverPersonId, approverPersonKey: null, escalateAfterHours: r.escalateAfterHours }));
}

// For a district/patch-tier requester (AS/OM/DO) with no explicit routing row at all: their
// approver is whoever oversees THEM in the reports-to graph, per schema-time-off.sql's own
// documented fallback ("resolves through that existing hierarchy unless an explicit person_id
// override row exists"). Returns the single next-level-up person, or null if nobody oversees
// them in staffAssignments (e.g. omGroups seeded empty today -- a real, pre-existing gap, not
// something this function can paper over).
export function nextOverseerOf({ personKey, asOfDate, staffAssignments = [] }) {
  if (!personKey) return null;
  // whoOversees() walks UP from a STORE target; a district/patch person is themselves a TARGET
  // of type 'person', so we walk the graph directly rather than reusing whoOversees() (which
  // starts from a store).
  const holder = currentHolderOfTarget('person', personKey, asOfDate, staffAssignments);
  return holder ? holder.person : null;
}

// ── Force-relogin hierarchy check (owner ask, live, 2026-12-08/09) — pure, exported so it is
// directly testable without rendering AdminUsersTab. "Any approver... whether they are primary
// approver or not. If the team is under their hierarchy, then they should be able to reset." --
// deliberately NOT the routing table's primary/secondary step_order (a different concept, see
// this function's call site in src/views/time-off.js for the full rationale); this is the SAME
// staff_assignments reports-to graph whoOversees()/PersonDrilldownModal's "Reports to:" line
// already walk. `callerPerson` is the CALLER's own profiles.person (the identity space
// staff_assignments/`roster[].personKey` share), never a profiles.id. `targetRow` is one row from
// buildEligibleRoster()'s output -- only `.loc` (store-scoped target) and `.personKey`
// (district/patch-scoped target, or any target with a resolvable identity) are read. Mirrored
// server-side by admin_force_relogin()/person_oversees_target()
// (schema-force-relogin-hierarchy-2026-12-09.sql) -- that RPC's own check is the real security
// boundary; this is only what decides whether the button renders at all.
export function callerOverseesForTarget({ callerPerson, targetRow, staffAssignments = [], asOfDate = new Date() }) {
  if (!callerPerson || !targetRow) return false;
  if (targetRow.loc && personOversees(callerPerson, targetRow.loc, asOfDate, staffAssignments)) return true;
  if (targetRow.personKey && personOverseesPerson(callerPerson, targetRow.personKey, asOfDate, staffAssignments)) return true;
  return false;
}

// ── "My People" (owner ask, live, 2026-12-09 follow-up) — every roster row this caller's own
// hierarchy reaches, for a dedicated view+reset-login-only surface (src/views/time-off.js's
// MyPeopleTab) given to a non-admin approver. Owner's exact words: "Approvers will need to be
// able to manage and see their team... I just want them to see their people and be able to reset
// login if needed. No add or remove abilities for them." Reuses callerOverseesForTarget() above
// -- the SAME predicate the force-relogin button's own gate uses -- so "who shows up in this
// list" and "who the button actually works on" are structurally the same population, never two
// definitions that could drift apart.
//
// Self-excluded by personKey: a store-scoped self-check would otherwise trivially include the
// caller's OWN row too (whoOversees(loc) includes that store's own direct holder -- e.g. a GM
// checked against their own store -- as its first rung, by design, for the button's own use case
// of "does this OTHER row's store fall under me"). "My People" showing the viewer their own row
// isn't what "see your team" means, so it's dropped here -- the same explicit self-exclusion
// buildDirectReports() already applies for its own "My Team" population, just expressed against
// the full-hierarchy predicate instead of the one-level one.
export function rosterUnderHierarchy({ callerPerson, roster = [], staffAssignments = [], asOfDate = new Date() }) {
  if (!callerPerson) return [];
  const self = _key(callerPerson);
  return roster.filter(row => _key(row.personKey) !== self
    && callerOverseesForTarget({ callerPerson, targetRow: row, staffAssignments, asOfDate }));
}

// ============================================================================
// Balance + blackout helpers -- shared by the Request form (preview) and Approvals queue
// (decision-time check), so both agree with the SAME math the enforce_time_off_balance() DB
// trigger ultimately enforces. This is a PREVIEW only -- the trigger is the real enforcement
// (CLAUDE.md: "The balance is the balance", owner decision 2026-12-05); a client-side mismatch
// here just means a worse error message, never a bypassed floor.
export function availableDays(balanceRow) {
  if (!balanceRow) return null;
  const { grantedDays = 0, carriedInDays = 0, adjustedDays = 0, usedDays = 0 } = balanceRow;
  return grantedDays + carriedInDays + adjustedDays - usedDays;
}

// Taken vs Scheduled (owner, 2026-12-21: preloaded vacation should read as planned until it is actually taken).
// Approving or recording time off still deducts at approval (enforce_time_off_balance), so Remaining keeps meaning
// "free to book" and nothing can be double-booked. This only splits the balance's used days for display:
//   scheduled = approved entries for this person/bucket/year whose first day is still in the future (asOf),
//   taken     = used - scheduled (so taken + scheduled always equals the balance's own usedDays; adjustments or
//               history recorded outside requests land in taken).
// An entry counts as taken from its first day on. Pending requests are neither; they show as pending elsewhere.
export function takenScheduledSplit({ balance, requests = [], personId, bucket, year, asOf = new Date() } = {}) {
  const used = Math.max(0, Number(balance?.usedDays) || 0);
  const today = typeof asOf === 'string' ? asOf.slice(0, 10)
    : `${asOf.getFullYear()}-${String(asOf.getMonth() + 1).padStart(2, '0')}-${String(asOf.getDate()).padStart(2, '0')}`;
  const pid = personId ?? balance?.personId;
  const b = bucket ?? balance?.bucket;
  const y = String(year ?? balance?.year ?? '');
  const entries = (requests || [])
    .filter(r => r && r.personId === pid && r.bucket === b && r.status === 'approved'
      && String(r.startDate || '').slice(0, 4) === y && String(r.startDate || '') > today)
    .map(r => ({ id: r.id, startDate: r.startDate, endDate: r.endDate || r.startDate, days: Number(r.daysRequested) || 0 }))
    .sort((a, c) => a.startDate.localeCompare(c.startDate));
  const scheduledRaw = entries.reduce((s, e) => s + e.days, 0);
  const scheduled = Math.min(scheduledRaw, used);
  return { used, taken: Math.max(0, used - scheduled), scheduled, entries };
}

// The balance row the DB will actually check for a request: enforce_time_off_balance() keys on
// extract(year from start_date), not on "today's" year. A Dec-2026 request for Jan-2027 dates
// therefore needs a 2027 row, and until one exists approval fails with "No <bucket> balance on
// file" -- after the request has already been accepted as pending. Pure, so the request form and
// its test share one definition. `fallbackYear` is used only before a start date is picked.
// Returns { year, row, exempt, missing }: `exempt` = unpaid (never balance-backed); `missing` =
// a balance-backed bucket with a chosen start date and no row for that year.
export function balanceForRequest({ balances = [], personId, bucket, startDate, fallbackYear } = {}) {
  const m = /^(\d{4})-/.exec(String(startDate || ''));
  const year = m ? Number(m[1]) : (fallbackYear ?? null);
  if (!bucket || bucket === 'unpaid') return { year, row: null, exempt: true, missing: false };
  const row = (balances || []).find(b => b.personId === personId && b.bucket === bucket && b.year === year) || null;
  return { year, row, exempt: false, missing: !row && !!m };
}

export function blackoutConflicts({ startDate, endDate, loc, blackoutRows = [] }) {
  if (!startDate || !endDate) return [];
  return blackoutRows.filter(b => {
    // A store's blackout is for that store only: someone with no home store matches company-wide dates, not every store's.
    if (b.loc && (!loc || unpadLoc(b.loc) !== unpadLoc(loc))) return false;
    return b.startDate <= endDate && b.endDate >= startDate;
  });
}

// Blackout dates do not apply to people above store (owner, 2026-12-30: "create a rule for them as well to not be affected
// by blackouts"); their approver still decides. By role when it is known, else by a request with no store on it. The
// database applies the same rule from the person's own role (time_off_is_above_store).
export function blackoutExempt({ role, loc } = {}) {
  if (role) return ABOVE_STORE_ROLES.has(String(role));
  return !loc || unpadLoc(loc) === OFFICE_LOC;
}

export function daysRequested(startDate, endDate) {
  if (!startDate || !endDate) return 0;
  const s = new Date(startDate + 'T00:00:00Z'), e = new Date(endDate + 'T00:00:00Z');
  if (isNaN(+s) || isNaN(+e) || e < s) return 0;
  return Math.round((e - s) / 86400000) + 1;
}

// Name search that ignores accents and case (owner, 2026-12-20): typing "Zukarr" finds "Zükarr",
// "jose" finds "José". Every Time Off name search box goes through this so they all behave the same.
export function foldName(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
// Every word of the query must appear somewhere in the name, in any order (owner, 2026-12-21: "make it where they
// have to know the exact spelling?"). "smith jo" finds "Joann Smith"; one word behaves exactly as before (a plain
// accent/case-blind substring, so "Zuk" still finds "Zükarr"). Sync Exceptions does NOT use this -- suggestSyncMatch
// keeps its exact folded-name rule.
function _queryWords(query) { return foldName(query).trim().split(/\s+/).filter(Boolean); }
export function nameMatches(name, query) {
  const words = _queryWords(query);
  if (!words.length) return true;
  const n = foldName(name).replace(/\s+/g, ' ');
  return words.every(w => n.includes(w));
}

// True when a and b differ by at most one inserted, deleted or changed letter.
function _withinOneEdit(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (la > lb) i++; else if (lb > la) j++; else { i++; j++; }
  }
  return edits + (la - i) + (lb - j) <= 1;
}
// The typo-tolerant fallback: every query word either appears in the name (as nameMatches), or is 4+ letters and
// is one letter away from a whole word of the name ("Zukar" -> "Zükarr", "obrien" -> "O'Brien"). Two swapped
// letters ("Jhon") count as two edits, so they are not caught. Only used when the plain match finds nobody -- see searchPeopleByName.
export function nameMatchesApprox(name, query) {
  const words = _queryWords(query);
  if (!words.length) return true;
  const folded = foldName(name).replace(/\s+/g, ' ');
  const nameWords = folded.split(/[\s-]+/).filter(Boolean);
  return words.every(w => folded.includes(w) || (w.length >= 4 && nameWords.some(nw => _withinOneEdit(w, nw))));
}
// One search over a list of people. Plain matches (nameMatches) when there are any; otherwise the close spellings
// (nameMatchesApprox), flagged `approximate` so the screen can say so. Input order is kept.
export function searchPeopleByName(rows = [], query, getName = r => r && r.name) {
  const list = rows || [];
  if (!_queryWords(query).length) return { rows: list.slice(), approximate: false };
  const exact = list.filter(r => nameMatches(getName(r), query));
  if (exact.length) return { rows: exact, approximate: false };
  return { rows: list.filter(r => nameMatchesApprox(getName(r), query)), approximate: true };
}
// The Browse list beside a person search (owner, 2026-12-21): everyone in `rows` (the caller passes only the people
// that screen already shows) inside the chosen store scope and role/tier, narrowed by an optional name, A to Z.
// scopeLocs null = every store; scope membership is the Users list's own rowInLocationScope rule.
export function browsePeople(rows = [], { scopeLocs = null, okLocs = [], tier = 'all', query = '' } = {}) {
  const inScope = (rows || []).filter(r => r && (tier === 'all' || rosterTierOf(r) === tier) && rowInLocationScope(r, scopeLocs, okLocs));
  const { rows: hits, approximate } = searchPeopleByName(inScope, query);
  return { rows: hits.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))), approximate };
}
// The role/tier choices the Browse list offers: only tiers somebody in `rows` actually has, in roster order.
export function browseTierOptions(rows = []) {
  const present = new Set((rows || []).map(rosterTierOf));
  return ROSTER_TIER_ORDER.filter(t => present.has(t));
}

// Default vacation days for an admin-recorded date range on the Record Vacation screen (owner,
// 2026-12-20): crew work 5 days a week, so a full week off is 5 vacation days. Counted by length,
// not by weekday (crew often work weekends, so a Sat-Sun absence must not come out as 0):
// 5 per full 7-day week + min(leftover days, 5). Both dates inclusive; 0 for a missing/backwards
// range. Only that screen's default -- daysRequested() above and the employee form are unchanged.
export function vacationDaysForRange(startDate, endDate) {
  const n = daysRequested(startDate, endDate);
  if (n <= 0) return 0;
  return 5 * Math.floor(n / 7) + Math.min(n % 7, 5);
}
// Record Time Off's default amount for a date range, per type (office-staff ask via the owner, 2026-12-21:
// the Record Vacation screen became Record Time Off with a Vacation / PTO / Holiday choice).
//   vacation -> vacationDaysForRange (5 per full week, unchanged);
//   pto      -> daysRequested (every calendar day), the same count an employee's own PTO request in the
//               app deducts, so a PTO entry recorded for someone who missed the app matches what the app
//               would have taken had they entered it themselves;
//   holiday  -> always 1 (time_off_requests_holiday_one_day_check: one day, days_requested = 1).
// Returns days (storage unit); 0 for a missing/backwards range. The admin can still type over it.
export function recordDefaultDays(bucket, startDate, endDate) {
  if (bucket === 'holiday') return startDate ? 1 : 0;
  if (bucket === 'pto') return daysRequested(startDate, endDate);
  return vacationDaysForRange(startDate, endDate);
}

// Who may record time off with a First day before today on Record Time Off (office-staff ask via the owner,
// 2026-12-21, to cover big misses and mess-ups). Owner decision the same day: "Let all admins backdate" -- any
// Time Off admin: a time_off_admins grant (super or not) or app role admin/owner, the same people who can open
// Record Time Off at all. `isTimeOffAdmin` lets a caller that has already resolved that (TimeOffPanel's
// effectiveAdmin) say so directly. Change the rule here and nowhere else.
// CLIENT-SIDE ONLY: the database's time_off_requests_authority() date window (start >= today - 366) applies to
// non-admins only, so it neither adds nor removes anything for this screen.
export const BACKDATE_TIME_OFF_RULE = 'any_time_off_admin';
export function canBackdateTimeOff({ me, admins = [], isTimeOffAdmin = false } = {}) {
  if (isTimeOffAdmin) return true;
  if (!me) return false;
  if (me.role === 'admin' || me.role === 'owner') return true;
  return (admins || []).some(a => a && a.personId === me.id);
}

// ── Admin-entered partial (fractional) day amounts (owner ask, 2026-12-08) ───────────────────────
// Self-service RequestTab stays whole-day-only (daysRequested() above, unchanged) -- this is the
// one path an admin can use to log a real, already-approved time_off_requests row for a
// fractional amount (e.g. 0.5, 1.25), via the Users tab's "Log Partial Day" action. Quarter-day
// increments only (owner-confirmed, 2026-12-08: "I am good with .25 increments") -- never an
// arbitrary float like 0.33, which would silently misreport in every day-count display across
// the app. `time_off_requests.days_requested` is `numeric` with no integer CHECK (confirmed
// against the live schema before this was built), so no DB change was needed -- this is the one
// new validation gate on the admin-entry path, not a schema change.
export function isValidPartialDays(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return false;
  // Multiply by 4 and compare to the nearest integer, with a small epsilon for float rounding
  // (0.1 + 0.2-style binary floating-point error, not a real quarter-day violation).
  const quarters = v * 4;
  return Math.abs(quarters - Math.round(quarters)) < 1e-9;
}

// ── Holiday bucket (owner ask, 2026-12-08, against the real 2027 MCDOK Manager Benefit Guide's
// Holiday policy page -- see HOLIDAY_MONTHS' own header in time-off-grants.js for the full
// citation). Three guidelines enforced here, pure/testable; the request-submission UI (RequestTab)
// and a DB-layer backstop (supabase/schema-time-off-holiday-2026-12-08.sql) both call into these
// same functions/constants so the rule is stated once. ────────────────────────────────────────────

// Guideline 3+5: "an extra day off within the month of the holiday... must be used in the month in
// which they occur and may not be carried over." A holiday request's start_date month must be one
// of the 3 fixed holiday months (May/Memorial Day, Nov/Thanksgiving, Dec/Christmas) -- the actual
// calendar holiday date is never checked, only the month. Returns the holiday name for a valid
// month, or null for an invalid one (no further distinction needed -- a single reason to reject).
export function holidayMonthInfo(startDate) {
  if (!startDate) return { valid: false, label: null, month: null };
  const d = new Date(startDate + 'T00:00:00Z');
  if (isNaN(+d)) return { valid: false, label: null, month: null };
  const month = d.getUTCMonth() + 1;
  const label = holidayLabelForMonth(month);
  return { valid: HOLIDAY_MONTH_SET.has(month), label, month };
}

// Guideline 5 (one allowance per named holiday per year -- not a fungible 3-day pool usable
// however/whenever): a person may have at most one pending-or-approved holiday request per
// (year, month). Returns the conflicting request, or null if this slot is still open.
export function holidayMonthAlreadyUsed({ personId, startDate, otherRequests = [] }) {
  const info = holidayMonthInfo(startDate);
  if (!info.valid || !personId) return null;
  const year = Number(String(startDate).slice(0, 4));
  return otherRequests.find(r => r.personId === personId && r.bucket === 'holiday'
    && (r.status === 'pending' || r.status === 'approved')
    && Number(String(r.startDate).slice(0, 4)) === year
    && holidayMonthInfo(r.startDate).month === info.month) || null;
}

// Guideline 7 (verbatim): "Holidays cannot be used in adjacent to Vacation or PTO days." Checks the
// single day immediately before AND immediately after the holiday request's one day against this
// same person's OTHER pending-or-approved vacation/pto requests. Returns the conflicting request,
// or null if there's no adjacency conflict.
export function holidayAdjacencyConflict({ personId, startDate, otherRequests = [] }) {
  if (!personId || !startDate) return null;
  const dayBefore = dKey(addD(startDate, -1));
  const dayAfter = dKey(addD(startDate, 1));
  return otherRequests.find(r => r.personId === personId && (r.bucket === 'vacation' || r.bucket === 'pto')
    && (r.status === 'pending' || r.status === 'approved')
    && r.startDate <= dayAfter && r.endDate >= dayBefore) || null;
}

// Holiday-month reminders (owner ask, 2026-12-08: "ability to send reminders to users tho use
// them in holiday month") -- pure candidate selection, no I/O. Called by
// scripts/time-off-holiday-reminders.mjs (same "engine computes, script only does I/O" split as
// planEscalations()/time-off-escalate.mjs). Gates on `today`'s own month being a real holiday
// month (HOLIDAY_MONTH_SET) -- outside May/November/December this always returns [], so the
// script is a safe no-op the other 9 months of the year rather than needing its own calendar
// logic. A candidate is anyone with: a holiday balance for the CURRENT year, days still
// available (not already used/exhausted), and no pending/approved holiday request already on
// file for this exact month -- the same "don't nag someone who's already handled it" check
// holidayMonthAlreadyUsed() makes at submit time, just evaluated against "this month" rather
// than a specific candidate startDate. One row per person (first qualifying balance wins --
// there should only ever be one holiday balance per person per year, `person_id,bucket,year`
// is a real unique constraint).
export function holidayReminderCandidates({ balances = [], requests = [], today = new Date() } = {}) {
  const d = today instanceof Date ? today : new Date(today);
  if (isNaN(+d)) return [];
  const month = d.getUTCMonth() + 1;
  const year = d.getUTCFullYear();
  const label = holidayLabelForMonth(month);
  if (!label) return [];
  const seen = new Set();
  const out = [];
  for (const b of balances) {
    if (b.bucket !== 'holiday' || b.year !== year || !b.personId || seen.has(b.personId)) continue;
    if (availableDays(b) <= 0) continue;
    const alreadyThisMonth = requests.some(r => r.personId === b.personId && r.bucket === 'holiday'
      && (r.status === 'pending' || r.status === 'approved')
      && Number(String(r.startDate).slice(0, 4)) === year
      && holidayMonthInfo(r.startDate).month === month);
    if (alreadyThisMonth) continue;
    seen.add(b.personId);
    out.push({ personId: b.personId, loc: b.loc, year, month, label });
  }
  return out;
}

// ── Display-unit formatting (owner ask, 2026-12-07: admin-settable hours-vs-days toggle;
// widened per-bucket 2026-12-09: "make it for each time off type (vacation, PTO and holiday)
// I will probably change PTO to hourly. But want flexibility to do so on any.") ─────────────────
// Storage is ALWAYS days -- time_off_requests.days_requested, time_off_balances' granted/carried/
// adjusted/used columns, and every admin grant/policy-editing input in src/views/time-off.js all
// stay exactly as they were. This is a READ-side formatter only: it takes a day count that's
// already been computed from storage and renders it the way the relevant bucket's display-unit
// setting says a human should see it.
//
// Data shape: `policies.unitsByBucket` is an OPTIONAL map, `{ [bucket]: { displayUnit,
// hoursPerDay } }`, holding only the buckets an admin has actually given their own override --
// a bucket missing from the map (including every bucket, for an org that has never touched this)
// falls back to the pre-existing FLAT `policies.displayUnit`/`policies.hoursPerDay` fields (the
// one-global-setting era, 2026-12-07). This is deliberate, not an oversight: those two flat
// fields are the only thing that existed before this dispatch, every existing `time_off_policies`
// row already has them set, and preserving them as the fallback means an org that hasn't visited
// the new per-bucket Settings UI yet sees EXACTLY what it saw before -- nothing resets to 'days'
// silently. `policies` itself may also be null/fully missing (a stale cached copy, or a caller
// that never loaded it) -- that degrades the same way, to the hardcoded days/8-per-day default.
//
// `bucket` is the new, OPTIONAL third parameter on all four formatters below. Passing it looks
// up that bucket's own override (falling back to the flat setting as above); omitting it skips
// straight to the flat setting, unchanged from this function's pre-2026-12-09 signature -- so an
// existing call site that is never updated to pass a bucket keeps its exact old behavior rather
// than silently losing bucket awareness. The one place in the view layer that deliberately omits
// it going forward is a combined/aggregate figure spanning more than one bucket (there is no
// single bucket to look up, and mixing units in one combined total wouldn't make sense anyway);
// every other call site threads through whichever bucket id is already in scope there.
//
// Two shapes, matching the two ways a day count already appears throughout the UI:
//   - fmtDaysAmount: a decimal balance/available figure ("10.0 days" / "80.0 hrs") -- always
//     one decimal, no singular/plural grammar.
//   - fmtDaysCount: a whole request's length, English singular/plural in days mode ("1 day" /
//     "2 days"); hours mode has no singular/plural concept so it's just the number + "hrs".
// Never used for anything an admin TYPES INTO a form (grant amounts, carryover caps) -- those
// write directly to the days-denominated schema and stay in days on purpose, per this dispatch's
// own scoping note (memory/finding-timeoff-hours-days-setting-2026-12-07.md).
function _hpd(policies) { const n = Number(policies?.hoursPerDay); return (n > 0) ? n : 8; }
// Resolve the effective {displayUnit, hoursPerDay} for one optional bucket -- the one place both
// the per-bucket override and the flat-setting fallback are decided, so the four exported
// formatters below can't drift from each other on this logic.
function _unitsFor(policies, bucket) {
  const ov = bucket ? policies?.unitsByBucket?.[bucket] : null;
  const displayUnit = (ov && ov.displayUnit === 'hours') ? 'hours'
    : (ov && ov.displayUnit === 'days') ? 'days'
    : (policies?.displayUnit === 'hours' ? 'hours' : 'days');
  const ovHpd = ov && Number(ov.hoursPerDay);
  return { displayUnit, hoursPerDay: (ovHpd > 0) ? ovHpd : _hpd(policies) };
}
// The two split-out pieces, for a layout that styles the number and the unit word differently
// (e.g. a big number + a small "days left"/"hrs left" label) -- fmtDaysAmount/fmtDaysCount below
// are just these two joined, for the (more common) plain-string call sites.
export function displayUnitLabel(policies, bucket) { return _unitsFor(policies, bucket).displayUnit === 'hours' ? 'hrs' : 'days'; }
export function toDisplayAmount(days, policies, bucket) {
  const n = Number(days) || 0;
  const u = _unitsFor(policies, bucket);
  return u.displayUnit === 'hours' ? n * u.hoursPerDay : n;
}
export function fmtDaysAmount(days, policies, bucket) {
  return `${toDisplayAmount(days, policies, bucket).toFixed(1)} ${displayUnitLabel(policies, bucket)}`;
}
// The reverse of toDisplayAmount: an amount typed in the bucket's display unit (hours when that bucket shows
// hours) back to stored days. Used where an admin types an amount in the unit the screen shows it in.
export function fromDisplayAmount(amount, policies, bucket) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return NaN;
  const u = _unitsFor(policies, bucket);
  return u.displayUnit === 'hours' ? n / u.hoursPerDay : n;
}
export function fmtDaysCount(days, policies, bucket) {
  const n = Number(days) || 0;
  if (_unitsFor(policies, bucket).displayUnit === 'hours') return `${toDisplayAmount(n, policies, bucket).toFixed(1)} hrs`;
  return `${n} day${n === 1 ? '' : 's'}`;
}

// ============================================================================
// Team Calendar (2026-12-06, dispatch "add a Team Calendar tab") -- a pure month-grid derivation
// over the SAME `requests`/`blackouts` state TimeOffPanel already loads for every tab (no new
// query, no new table). `requests` is already RLS-scoped per viewer (schema-time-off.sql's own
// "self or overseer read" policy on time_off_requests -- see that file's header comment on
// time_off_overlap_count for why a raw select already returns full rows, names included, to
// anyone RLS treats as an overseer), so this never widens who sees what; it only reshapes rows
// the panel already has into a per-day grid.
//
// Returns { year, month, firstDOW, daysInMonth, cells }, cells = one entry per day-of-month:
//   { day, dk, people: [request rows covering this date, status pending|approved],
//     blackouts: [blackout rows covering this date] }.
// `people` includes 'pending' alongside 'approved' (a requester's pending days still read as
// "will likely be off" on a planning calendar) but never 'denied'/'cancelled'. Multiple rows for
// the same person on the same day (shouldn't normally happen, but a stale draft/manual award
// could overlap) are left as separate entries -- dedup-by-person is a presentation choice for the
// caller (e.g. "show one avatar per person, not one per request"), not this function's job.
// ============================================================================
export function teamCalendarMonth({ year, month, requests = [], blackouts = [] } = {}) {
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDOW = new Date(year, month - 1, 1).getDay();
  const cells = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dk = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const people = requests.filter(r => (r.status === 'approved' || r.status === 'pending') && r.startDate <= dk && r.endDate >= dk);
    const dayBlackouts = blackouts.filter(b => b.startDate <= dk && b.endDate >= dk);
    cells.push({ day: d, dk, people, blackouts: dayBlackouts });
  }
  return { year, month, firstDOW, daysInMonth, cells };
}

// ============================================================================
// Escalation timers (2026-12-06) -- the decision logic behind scripts/time-off-escalate.mjs's
// hourly run. Pure: takes already-loaded requests + their snapshotted time_off_approval_steps and
// a `now`, returns what SHOULD happen; the script does every read/write. Same engine/lib split
// as the rest of this file, so the step-walking is unit-testable without a database.
//
// "Active step" = the step whose step_order equals the request's current_step. Only that step's
// clock runs -- every later step in the chain is also 'pending' (that's its default), but it
// isn't live yet and must never be escalated in parallel. A step's clock starts when it BECAME
// the active step: for the first step in the chain that's the request's created_at; for any later
// step it's when the step before it was resolved (its escalated_at, or decided_at if a future
// per-step approval UI advances the chain on an approve). Nothing else in the app writes
// current_step today -- the escalation job is its first writer.
//
// Exhausted chains: a step whose window has elapsed but which has NO later step is deliberately
// NOT marked 'escalated' -- the schema defines 'escalated' as "this step's clock ran out with no
// decision and it moved on to the next step", and there is nothing to move on to. Escalating it
// would leave the request with no live step at all. It's reported as kind:'exhausted' (no write)
// so the run log surfaces it rather than hiding it.
// ============================================================================

const _ms = t => { if (t == null || t === '') return NaN; return +(t instanceof Date ? t : new Date(t)); };

// When step `stepOrder` of this request became its active step, as epoch ms (NaN if unknown).
export function stepActiveSince(request, steps, stepOrder) {
  const prior = (steps || [])
    .filter(s => s.stepOrder < stepOrder)
    .sort((a, b) => b.stepOrder - a.stepOrder)[0];
  if (prior) {
    const t = _ms(prior.escalatedAt ?? prior.decidedAt);
    if (!isNaN(t)) return t;
  }
  return _ms(request?.createdAt);
}

// Input shapes (camelCase, same as src/lib/supabase.js's loaders):
//   requests: [{ id, status, currentStep, createdAt }]
//   steps:    [{ id, requestId, stepOrder, escalateAfterHours, decision, decidedAt, escalatedAt }]
// Returns [{ kind, requestId, stepId, fromStep, toStep, activeSince, dueAt }], kind one of:
//   'escalate'  -- mark stepId 'escalated' and advance current_step fromStep -> toStep
//   'advance'   -- repair only: the active step is ALREADY 'escalated' (a previous run's step
//                  write landed but its current_step write didn't), so only advance current_step;
//                  never re-escalate or re-log the step
//   'exhausted' -- window elapsed but no later step exists; no write (see note above)
// At most one action per request per call: a newly-active step's clock starts at the escalation
// that activated it, so a chain never cascades through several steps in a single run.
export function planEscalations({ requests = [], steps = [], now = new Date() } = {}) {
  const nowMs = _ms(now);
  const byReq = new Map();
  for (const s of steps) {
    if (!byReq.has(s.requestId)) byReq.set(s.requestId, []);
    byReq.get(s.requestId).push(s);
  }
  const out = [];
  for (const r of requests) {
    if (r.status !== 'pending') continue;
    const chain = (byReq.get(r.id) || []).slice().sort((a, b) => a.stepOrder - b.stepOrder);
    const cur = Number(r.currentStep ?? 1);
    const active = chain.find(s => s.stepOrder === cur);
    if (!active) continue;
    const next = chain.find(s => s.stepOrder > cur) || null;

    if (active.decision === 'escalated') {
      if (next) out.push({ kind: 'advance', requestId: r.id, stepId: active.id, fromStep: cur, toStep: next.stepOrder, activeSince: null, dueAt: null });
      continue;
    }
    if (active.decision !== 'pending') continue; // approved/denied -- a human acted; not ours

    const hours = active.escalateAfterHours == null ? NaN : Number(active.escalateAfterHours);
    if (!(hours > 0)) continue; // null = never escalates; 0/negative/garbage treated the same
    const since = stepActiveSince(r, chain, cur);
    if (isNaN(since) || isNaN(nowMs)) continue;
    const dueAt = since + hours * 3600000;
    if (nowMs < dueAt) continue;

    out.push({
      kind: next ? 'escalate' : 'exhausted', requestId: r.id, stepId: active.id,
      fromStep: cur, toStep: next ? next.stepOrder : null,
      activeSince: new Date(since).toISOString(), dueAt: new Date(dueAt).toISOString(),
    });
  }
  return out;
}

// ============================================================================
// Reports (2026-12-06) -- utilization & balance reporting, built from data TimeOffPanel already
// loads for every other tab (`balances`, `eligibleRoster`) -- no new query, no new table. Mirrors
// AdminReports.dc.html's structure (eyebrow+title, scope selector, KPI row, utilization-by-store
// breakdown, at-risk-of-forfeiture banner), translated onto this app's real schema rather than
// copied verbatim: "Days granted"/"Days used"/"Utilization %" come straight off
// time_off_balances' own grantedDays/carriedInDays/adjustedDays/usedDays (availableDays()'s own
// math, summed); "At risk of forfeiture" is driven by the REAL carryover policy already live in
// AdminPoliciesTab (time_off_policies.carryoverRule/carryoverCapDays), not a guessed threshold.
//
// `scopeLocs`/`scopePersonId` are resolved at the UI layer (the LocationSelector's {level,id}
// value -> a plain loc list via locationSelectorLocs(), same boundary every other LocationSelector
// consumer in this app already uses -- composite-indices.js, above-store-onepager.js) and passed
// in here as plain values, so this function stays pure and makes no UI-shape assumption.
// scopeLocs===null means "everyone" (Organization level); scopePersonId sets the Individual leaf
// (overrides scopeLocs when set, since one person can be scoped to even without knowing their
// store up front).
//
// `unpaid`-bucket balances are excluded -- schema-time-off.sql's own documented design is that the
// unpaid bucket is never balance-backed (admin-award-only, no grant/accrual of its own), so it has
// no "utilization" to report.
//
// A district/patch-tier person (AS/OM/DO) has balances.loc === null (schema-time-off.sql: a
// request/balance row's own loc, which is null for someone whose scope is a set of stores, not
// one). They are included at Organization scope (scopeLocs===null) but excluded from any
// State/Patch/Location scope (there's no single loc to test against) and from the "Utilization by
// store" breakdown's per-store rows -- grouped instead under a `loc:null` ("District/patch") row
// so they're never silently dropped from the total, just not attributable to one store's bar.
// Forfeiture warnings only make sense close to the year's end (owner, 2026-12-20: Fletcher, Molly
// and Zükarr showed as "at risk" on the FY2027 report in December 2026, before that year had even
// started). Days only count as at risk while their year is the current one AND it is on or after
// this month (1-12). A future year, a past year, or earlier in the current year shows no risk.
export const FORFEIT_WARNING_FROM_MONTH = 10;
export function forfeitWarningOpen(year, asOf = new Date()) {
  const d = asOf instanceof Date ? asOf : new Date(asOf);
  if (isNaN(+d)) return false;
  return Number(year) === d.getFullYear() && d.getMonth() + 1 >= FORFEIT_WARNING_FROM_MONTH;
}

export function timeOffUtilizationReport({ balances = [], policies = null, scopeLocs = null, scopePersonId = null, year = new Date().getFullYear(), asOf = new Date() } = {}) {
  const rows = balances.filter(b => {
    if (b.year !== year || b.bucket === 'unpaid') return false;
    if (scopePersonId) return b.personId === scopePersonId;
    if (scopeLocs) return !!b.loc && scopeLocs.includes(unpadLoc(b.loc));
    return true;
  });

  // Per-bucket breakdown (owner ask, 2026-12-07: "make sure it distinguishes vacation from
  // pto") -- additive alongside the existing combined granted/used (every prior field keeps its
  // exact prior meaning and value; nothing here changes `granted`/`used`/`available` for any
  // existing caller). `vacationGranted`/`ptoGranted` etc. are the SAME per-row math
  // (grantedDays+carriedInDays+adjustedDays), just accumulated into the bucket-specific running
  // total instead of (as well as) the combined one.
  const byPerson = new Map();
  for (const b of rows) {
    const cur = byPerson.get(b.personId) || {
      personId: b.personId, loc: b.loc ? unpadLoc(b.loc) : null, granted: 0, used: 0,
      vacationGranted: 0, vacationUsed: 0, ptoGranted: 0, ptoUsed: 0,
      // Balances Report polish (owner ask, 2026-12-07: "granted / carried-in / used / adjusted /
      // available days, both Vacation and PTO") -- additive, raw-component breakdown alongside
      // the combined vacationGranted/ptoGranted above. `vacationGranted` keeps its EXACT existing
      // meaning (grantedDays+carriedInDays+adjustedDays) for every caller that already reads it;
      // these three new fields are just that same sum's own components, tracked separately so a
      // report can show "Granted 10 · Carried-in 2 · Adjusted 0" instead of one blended number.
      // vacationGrantedRaw + vacationCarriedIn + vacationAdjusted - vacationUsed === vacationAvailable,
      // same identity availableDays() already uses per-row.
      vacationGrantedRaw: 0, vacationCarriedIn: 0, vacationAdjusted: 0,
      ptoGrantedRaw: 0, ptoCarriedIn: 0, ptoAdjusted: 0,
      // Holiday bucket (owner ask, 2026-12-19: "add holidays to the balances report") -- same shape as PTO.
      holidayGranted: 0, holidayUsed: 0, holidayGrantedRaw: 0, holidayCarriedIn: 0, holidayAdjusted: 0,
    };
    const granted = (b.grantedDays || 0) + (b.carriedInDays || 0) + (b.adjustedDays || 0);
    const used = b.usedDays || 0;
    cur.granted += granted;
    cur.used += used;
    if (b.bucket === 'vacation') {
      cur.vacationGranted += granted; cur.vacationUsed += used;
      cur.vacationGrantedRaw += (b.grantedDays || 0); cur.vacationCarriedIn += (b.carriedInDays || 0); cur.vacationAdjusted += (b.adjustedDays || 0);
    } else if (b.bucket === 'pto') {
      cur.ptoGranted += granted; cur.ptoUsed += used;
      cur.ptoGrantedRaw += (b.grantedDays || 0); cur.ptoCarriedIn += (b.carriedInDays || 0); cur.ptoAdjusted += (b.adjustedDays || 0);
    } else if (b.bucket === 'holiday') {
      cur.holidayGranted += granted; cur.holidayUsed += used;
      cur.holidayGrantedRaw += (b.grantedDays || 0); cur.holidayCarriedIn += (b.carriedInDays || 0); cur.holidayAdjusted += (b.adjustedDays || 0);
    }
    byPerson.set(b.personId, cur);
  }
  const people = [...byPerson.values()].map(p => ({
    ...p, available: p.granted - p.used,
    vacationAvailable: p.vacationGranted - p.vacationUsed, ptoAvailable: p.ptoGranted - p.ptoUsed,
    holidayAvailable: p.holidayGranted - p.holidayUsed,
  }));

  const totalGrantedDays = people.reduce((s, p) => s + p.granted, 0);
  const totalUsedDays = people.reduce((s, p) => s + p.used, 0);
  const utilizationPct = totalGrantedDays > 0 ? totalUsedDays / totalGrantedDays : null;
  const vacationGrantedDays = people.reduce((s, p) => s + p.vacationGranted, 0);
  const vacationUsedDays = people.reduce((s, p) => s + p.vacationUsed, 0);
  const vacationUtilizationPct = vacationGrantedDays > 0 ? vacationUsedDays / vacationGrantedDays : null;
  const ptoGrantedDays = people.reduce((s, p) => s + p.ptoGranted, 0);
  const ptoUsedDays = people.reduce((s, p) => s + p.ptoUsed, 0);
  const ptoUtilizationPct = ptoGrantedDays > 0 ? ptoUsedDays / ptoGrantedDays : null;
  const holidayGrantedDays = people.reduce((s, p) => s + p.holidayGranted, 0);
  const holidayUsedDays = people.reduce((s, p) => s + p.holidayUsed, 0);
  const holidayUtilizationPct = holidayGrantedDays > 0 ? holidayUsedDays / holidayGrantedDays : null;

  // At-risk-of-forfeiture -- driven by the real, already-editable carryover policy, not a
  // standalone guess: use_it_or_lose_it forfeits every unused day at year-end; capped_carryover
  // forfeits only the amount OVER the cap; unlimited_carryover never forfeits anything.
  const rule = policies?.carryoverRule || 'use_it_or_lose_it';
  const cap = policies?.carryoverCapDays;
  const windowOpen = forfeitWarningOpen(year, asOf);
  const atRiskDaysOf = (p) => {
    if (!windowOpen) return 0;
    if (rule === 'unlimited_carryover') return 0;
    if (rule === 'capped_carryover') return cap == null ? 0 : Math.max(0, p.available - cap);
    return Math.max(0, p.available); // use_it_or_lose_it (and any unrecognized value -- the safer default)
  };
  const atRisk = people
    .map(p => ({ ...p, atRiskDays: atRiskDaysOf(p) }))
    .filter(p => p.atRiskDays > 0.0001)
    .sort((a, b) => b.atRiskDays - a.atRiskDays);

  const byLocMap = new Map();
  for (const p of people) {
    const lk = p.loc || '__district';
    const cur = byLocMap.get(lk) || {
      loc: p.loc, granted: 0, used: 0, peopleCount: 0,
      vacationGranted: 0, vacationUsed: 0, ptoGranted: 0, ptoUsed: 0,
      // Same additive raw-component sums as byPerson above, rolled up per store -- this is what
      // lets the Balances Report print a per-store SUBTOTAL line (Granted/Carried-in/Used/
      // Adjusted/Available) instead of just the existing granted/used/utilizationPct bar.
      vacationGrantedRaw: 0, vacationCarriedIn: 0, vacationAdjusted: 0,
      ptoGrantedRaw: 0, ptoCarriedIn: 0, ptoAdjusted: 0,
      holidayGranted: 0, holidayUsed: 0, holidayGrantedRaw: 0, holidayCarriedIn: 0, holidayAdjusted: 0,
    };
    cur.granted += p.granted; cur.used += p.used; cur.peopleCount += 1;
    cur.vacationGranted += p.vacationGranted; cur.vacationUsed += p.vacationUsed;
    cur.ptoGranted += p.ptoGranted; cur.ptoUsed += p.ptoUsed;
    cur.vacationGrantedRaw += p.vacationGrantedRaw; cur.vacationCarriedIn += p.vacationCarriedIn; cur.vacationAdjusted += p.vacationAdjusted;
    cur.ptoGrantedRaw += p.ptoGrantedRaw; cur.ptoCarriedIn += p.ptoCarriedIn; cur.ptoAdjusted += p.ptoAdjusted;
    cur.holidayGranted += p.holidayGranted; cur.holidayUsed += p.holidayUsed;
    cur.holidayGrantedRaw += p.holidayGrantedRaw; cur.holidayCarriedIn += p.holidayCarriedIn; cur.holidayAdjusted += p.holidayAdjusted;
    byLocMap.set(lk, cur);
  }
  const byStore = [...byLocMap.values()]
    .map(g => ({ ...g, utilizationPct: g.granted > 0 ? g.used / g.granted : null }))
    .sort((a, b) => (b.utilizationPct ?? -1) - (a.utilizationPct ?? -1));

  // Full per-person list (owner ask, 2026-12-07: "need to see list of all associated employees
  // and grants and balances", not just the at-risk subset above) -- `people` was already computed
  // for atRisk/byStore but never returned itself. Sorted by available-desc so the view's default
  // ordering is meaningful without the caller having to re-sort.
  const peopleSorted = people.slice().sort((a, b) => b.available - a.available);

  return {
    year, peopleCount: people.length, carryoverRule: rule, carryoverCapDays: cap ?? null,
    totalGrantedDays, totalUsedDays, utilizationPct,
    // Vacation/PTO breakdown of the same totals above (owner ask, 2026-12-07) -- additive, the
    // combined fields above keep their exact prior meaning for every existing caller.
    vacationGrantedDays, vacationUsedDays, vacationUtilizationPct,
    ptoGrantedDays, ptoUsedDays, ptoUtilizationPct,
    holidayGrantedDays, holidayUsedDays, holidayUtilizationPct,
    atRiskCount: atRisk.length, atRisk, byStore, byPerson: peopleSorted,
  };
}

// Pure: a timeOffUtilizationReport() result -> {headers, rows}, the exact flat shape
// src/utils/report-export.js's exportReportCSV() already consumes -- reused rather than a new
// CSV-via-Blob (the ~20-copy pattern that file's own header comment says to stop growing).
// `nameOf`/`storeLabelOf` are caller-supplied lookups (the view already has roster/STORE_NAMES in
// hand) so this stays a pure data transform with no identity-resolution of its own.
export function timeOffReportCsvRows(report, { nameOf = (id) => id, storeLabelOf = (loc) => loc, includeAllEmployees = false, generatedAt = null } = {}) {
  const headers = ['Location', 'People', 'Days granted', 'Days used', 'Utilization %'];
  const rows = (report?.byStore || []).map(g => [
    g.loc ? storeLabelOf(g.loc) : 'District/patch', g.peopleCount,
    Number(g.granted.toFixed(1)), Number(g.used.toFixed(1)),
    g.utilizationPct == null ? '' : Number((g.utilizationPct * 100).toFixed(1)),
  ]);
  rows.push(['TOTAL', report?.peopleCount ?? 0, Number((report?.totalGrantedDays ?? 0).toFixed(1)),
    Number((report?.totalUsedDays ?? 0).toFixed(1)), report?.utilizationPct == null ? '' : Number((report.utilizationPct * 100).toFixed(1))]);
  if (report?.atRisk?.length) {
    rows.push(['', '', '', '', '']);
    rows.push(['At risk of forfeiture', 'Store', '', 'Days at risk', '']);
    for (const p of report.atRisk) rows.push([nameOf(p.personId), p.loc ? storeLabelOf(p.loc) : 'District/patch', '', Number(p.atRiskDays.toFixed(1)), '']);
  }
  // All associated employees + their grants/balances (owner ask, 2026-12-07) -- opt-in via
  // includeAllEmployees since the default export stays the existing by-store/at-risk shape;
  // callers that want the full roster-level detail pass this explicitly.
  if (includeAllEmployees && report?.byPerson?.length) {
    rows.push(['', '', '', '', '']);
    rows.push(['All employees', 'Store', 'Days granted', 'Days used/available', '']);
    // One row per BUCKET per person (owner ask, 2026-12-07: "make sure it distinguishes vacation
    // from pto") -- the name/store only print on the Vacation row, the PTO row's own first two
    // cells stay blank so the pair visually reads as one person's two numbers, not two people.
    for (const p of report.byPerson) {
      const loc = p.loc ? storeLabelOf(p.loc) : 'District/patch';
      rows.push([nameOf(p.personId), loc, `Vacation: ${Number(p.vacationGranted.toFixed(1))}`,
        `${Number(p.vacationUsed.toFixed(1))} used / ${Number(p.vacationAvailable.toFixed(1))} avail`, '']);
      rows.push(['', '', `PTO: ${Number(p.ptoGranted.toFixed(1))}`,
        `${Number(p.ptoUsed.toFixed(1))} used / ${Number(p.ptoAvailable.toFixed(1))} avail`, '']);
    }
  }
  // "For records" timestamp (owner ask, 2026-12-07: "Add current date and time to report pull as
  // well for records") -- trailing row, same convention as the other sub-sections above, so it
  // survives into CSV/XLSX/PDF without any exporter-specific plumbing.
  if (generatedAt) {
    rows.push(['', '', '', '', '']);
    rows.push([`Generated: ${generatedAt}`, '', '', '', '']);
  }
  return { headers, rows };
}

// ============================================================================
// Balances Report -- polished, pullable per-person detail (owner ask, 2026-12-07: "super
// professional looking" balances report for any scope). A SEPARATE {headers, rows} shape from
// timeOffReportCsvRows above (which stays completely unchanged, and still backs the existing
// Summary CSV/PDF export) -- this one is person-level only, with its own 8 real columns
// (Granted/Carried-in/Used/Adjusted/Available, both buckets) rather than text mashed into the
// summary export's 5-column shape. No new engine computation: `report.byPerson`'s
// vacation/ptoGrantedRaw+CarriedIn+Adjusted (additive fields on timeOffUtilizationReport() above)
// already carry every number this needs -- this is purely a column-per-component view of data
// that function already tracks (vacationGrantedRaw + vacationCarriedIn + vacationAdjusted -
// vacationUsed === vacationAvailable, same identity availableDays() uses per balance row).
//
// One row per person per bucket (Vacation then PTO), same name/store-blank-on-second-row pairing
// convention timeOffReportCsvRows' own All-employees section already uses, grouped and sorted by
// store for a clean read. A per-store SUBTOTAL row pair follows each store's people, but only
// when the scope actually spans more than one store (report.byStore.length > 1) -- a single-
// store or Individual scope has nothing to subtotal.
// `jobTitleCodeByPersonId`/`jobCodeTable`/`roleByPersonId` (owner ask, 2026-12-14/15) -- all
// optional; omitted, every call site before this dispatch behaves byte-identical (the two new
// trailing columns are simply blank for every row, never breaking the existing 8-column shape's
// own data). JTC/Job Title print only on each person's first (Vacation) row, blank on their
// second (PTO) row and on a Subtotal's second (PTO) row -- same blank-on-second-row pairing
// convention this function already uses for Name/Store, since the pair reads as one person's two
// numbers, not two people/two titles. A Subtotal row's own JTC/Job Title is left blank too -- a
// subtotal describes a STORE, not a person, so there is no single job title to show for it.
export function timeOffBalanceDetailRows(report, {
  nameOf = (id) => id, storeLabelOf = (loc) => loc, generatedAt = null,
  jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null,
  // Taken / Scheduled (owner, 2026-12-21): pass the requests and the report year to add two columns at the end that
  // split Used into days already taken and approved days still ahead. Left out, the export is unchanged.
  requests = null, year = null, asOf = new Date(),
} = {}) {
  const withSplit = Array.isArray(requests) && year != null;
  const headers = ['Name', 'Store', 'Bucket', 'Granted', 'Carried-in', 'Used', 'Adjusted', 'Available', 'JTC', 'Job Title', ...(withSplit ? ['Taken', 'Scheduled'] : [])];
  const n1 = (x) => Number((x || 0).toFixed(1));
  const splitOf = (personId, bucket, used) => {
    if (!withSplit || !personId) return [];
    const ts = takenScheduledSplit({ balance: { personId, bucket, year, usedDays: used || 0 }, requests, asOf });
    return [n1(ts.taken), n1(ts.scheduled)];
  };
  const bucketRow = (name, store, bucket, granted, carriedIn, used, adjusted, available, jtc = '', jobTitle = '', split = null) =>
    [name, store, bucket, n1(granted), n1(carriedIn), n1(used), n1(adjusted), n1(available), jtc, jobTitle,
      ...(withSplit ? (split && split.length ? split : ['', '']) : [])];

  const groups = new Map();
  for (const p of (report?.byPerson || [])) {
    const key = p.loc || '__district';
    if (!groups.has(key)) groups.set(key, { loc: p.loc, people: [] });
    groups.get(key).people.push(p);
  }
  // District/patch (loc===null) sorts last -- '￿' is higher than any real store label.
  const ordered = [...groups.values()].sort((a, b) =>
    (a.loc ? storeLabelOf(a.loc) : '￿').localeCompare(b.loc ? storeLabelOf(b.loc) : '￿'));
  for (const g of ordered) g.people.sort((a, b) => nameOf(a.personId).localeCompare(nameOf(b.personId)));

  const showSubtotals = (report?.byStore?.length || 0) > 1;
  const storeAgg = new Map((report?.byStore || []).map(g => [g.loc || '__district', g]));

  const rows = [];
  for (const g of ordered) {
    const storeLabel = g.loc ? storeLabelOf(g.loc) : 'District/patch';
    for (const p of g.people) {
      const { jtc, jobTitle } = resolveJobTitleDisplay({
        jobTitleCode: jobTitleCodeByPersonId?.get(p.personId), jobCodeTable, role: roleByPersonId?.get(p.personId),
      });
      rows.push(bucketRow(nameOf(p.personId), storeLabel, 'Vacation', p.vacationGrantedRaw, p.vacationCarriedIn, p.vacationUsed, p.vacationAdjusted, p.vacationAvailable, jtc || '', jobTitle || '', splitOf(p.personId, 'vacation', p.vacationUsed)));
      rows.push(bucketRow('', '', 'PTO', p.ptoGrantedRaw, p.ptoCarriedIn, p.ptoUsed, p.ptoAdjusted, p.ptoAvailable, '', '', splitOf(p.personId, 'pto', p.ptoUsed)));
      rows.push(bucketRow('', '', 'Holiday', p.holidayGrantedRaw || 0, p.holidayCarriedIn || 0, p.holidayUsed || 0, p.holidayAdjusted || 0, p.holidayAvailable || 0, '', '', splitOf(p.personId, 'holiday', p.holidayUsed || 0)));
    }
    if (showSubtotals) {
      const agg = storeAgg.get(g.loc || '__district');
      if (agg) {
        rows.push(bucketRow('Subtotal', storeLabel, 'Vacation', agg.vacationGrantedRaw, agg.vacationCarriedIn, agg.vacationUsed, agg.vacationAdjusted, agg.vacationGranted - agg.vacationUsed));
        rows.push(bucketRow('', '', 'PTO', agg.ptoGrantedRaw, agg.ptoCarriedIn, agg.ptoUsed, agg.ptoAdjusted, agg.ptoGranted - agg.ptoUsed));
        rows.push(bucketRow('', '', 'Holiday', agg.holidayGrantedRaw || 0, agg.holidayCarriedIn || 0, agg.holidayUsed || 0, agg.holidayAdjusted || 0, (agg.holidayGranted || 0) - (agg.holidayUsed || 0)));
      }
    }
  }
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// Which audit-log action produced the CURRENT decision for each status -- 'request.deny' for
// denied, 'request.approve' OR 'request.override_approve' for approved (ApprovalsTab's two
// distinct approve paths, see overrideApprove() in views/time-off.js), 'request.cancel' for
// cancelled. Pending/escalated rows have no decision yet, so no action to look up.
// Is a request inside a report's store list? People who work above the stores have no store on their requests, so they
// count as the office; the list carries OFFICE_LOC when the scope covers it (2027-01-01: they were missing from every report).
export function inReportScope(loc, scopeLocs) {
  return !scopeLocs || scopeLocs.includes(loc ? unpadLoc(loc) : OFFICE_LOC);
}
const _DECISION_ACTIONS = { denied: ['request.deny'], approved: ['request.approve', 'request.approve_bucket_override', 'request.override_approve'], cancelled: ['request.cancel'] };

// Time Off Detail report (owner ask, 2026-12-07: "create a report that goes into detail by scope
// of days off by individual with date as well... columns for requested date, approved date...
// select pending, denied (with reason), approved and canceled (noting who canceled it, user or
// someone else)"). Pure: joins `requests` to `auditLog` the SAME way AdminDenialsTab's own
// denyLogById already does (most-recent matching action per request id, auditLog assumed
// newest-first per loadTimeOffAuditLog()'s own order) -- generalized here to approve/cancel too,
// rather than a second bespoke join. `statusFilter`, when given, is an array of statuses to
// include (e.g. ['pending','denied']); omitted/empty means every status.
export function timeOffDetailReport({ requests = [], auditLog = [], scopeLocs = null, scopePersonId = null, statusFilter = null } = {}) {
  const scoped = requests.filter(r => {
    if (scopePersonId) return r.personId === scopePersonId;
    if (scopeLocs) return inReportScope(r.loc, scopeLocs);
    return true;
  });
  const filtered = (statusFilter && statusFilter.length) ? scoped.filter(r => statusFilter.includes(r.status)) : scoped;

  const logByKey = new Map();
  for (const e of auditLog) {
    const key = `${e.targetId}:${e.action}`;
    if (!logByKey.has(key)) logByKey.set(key, e);
  }
  const decisionLogFor = (requestId, status) => {
    for (const action of (_DECISION_ACTIONS[status] || [])) {
      const e = logByKey.get(`${requestId}:${action}`);
      if (e) return e;
    }
    return null;
  };

  const rows = filtered
    .map(r => {
      const log = decisionLogFor(r.id, r.status);
      // "who canceled it, user or someone else" -- the one status where WHO decided is itself the
      // point, not just a byline. null (not false) when there's no cancel yet to compare, so the
      // CSV builder can render "" rather than a misleading "Self".
      const cancelledBySelf = r.status === 'cancelled' ? (log ? log.actorId === r.personId : null) : null;
      return {
        id: r.id, personId: r.personId, loc: r.loc ? unpadLoc(r.loc) : null, bucket: r.bucket,
        startDate: r.startDate, endDate: r.endDate, daysRequested: r.daysRequested ?? null, status: r.status,
        requestedAt: r.createdAt || null, decidedAt: r.decidedAt || null,
        decidedByActorId: log?.actorId || null, denyReason: r.status === 'denied' ? (log?.after?.comment || null) : null,
        cancelledBySelf,
      };
    })
    .sort((a, b) => String(b.requestedAt || '').localeCompare(String(a.requestedAt || '')));

  return { count: rows.length, statusFilter: (statusFilter && statusFilter.length) ? statusFilter.slice() : null, rows };
}

// Pure: a timeOffDetailReport() result -> {headers, rows}, same flat shape report-export.js's
// exporters consume. `bucketLabelOf` mirrors nameOf/storeLabelOf -- the engine stays
// identifier-only (BUCKET_LABEL is a view-layer display map) so this function needs no import
// from views/time-off.js and stays independently testable with raw bucket ids.
// `jobTitleCodeByPersonId`/`jobCodeTable`/`roleByPersonId` (owner ask, 2026-12-14/15) -- all
// optional; omitted, behaves byte-identical to every pre-existing call site (JTC/Job Title are
// simply blank). Resolved per the REQUEST's own personId -- every row here is already one full
// request record, so (unlike timeOffBalanceDetailRows' paired Vacation/PTO rows) there is no
// second row to leave blank.
export function timeOffDetailReportCsvRows(report, {
  nameOf = (id) => id, storeLabelOf = (loc) => loc, bucketLabelOf = (b) => b, generatedAt = null,
  jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null,
} = {}) {
  const headers = ['Name', 'Location', 'Type', 'Status', 'Start', 'End', 'Days', 'Requested', 'Decided', 'Decided by', 'Note', 'JTC', 'Job Title'];
  const rows = (report?.rows || []).map(r => {
    const decidedBy = r.status === 'cancelled'
      ? (r.cancelledBySelf == null ? '' : r.cancelledBySelf ? 'Self (employee)' : (r.decidedByActorId ? nameOf(r.decidedByActorId) : 'Someone else'))
      : (r.decidedByActorId ? nameOf(r.decidedByActorId) : '');
    const { jtc, jobTitle } = resolveJobTitleDisplay({
      jobTitleCode: jobTitleCodeByPersonId?.get(r.personId), jobCodeTable, role: roleByPersonId?.get(r.personId),
    });
    return [
      nameOf(r.personId), r.loc ? storeLabelOf(r.loc) : 'District/patch', bucketLabelOf(r.bucket),
      r.status.charAt(0).toUpperCase() + r.status.slice(1), r.startDate, r.endDate, r.daysRequested ?? '',
      r.requestedAt ? String(r.requestedAt).slice(0, 10) : '', r.decidedAt ? String(r.decidedAt).slice(0, 10) : '',
      decidedBy, r.denyReason || '', jtc || '', jobTitle || '',
    ];
  });
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// ============================================================================
// Invite-acceptance / account-creation report (owner ask, 2026-12-07, fell through a context
// boundary -- built 2026-12-12). Per invited person: when invited, whether/when they accepted
// (created their real account), and their last login -- so an admin can see who hasn't onboarded
// yet. Pure: joins loadPendingInvites()'s rows (already loaded by the panel) to the profiles list
// (by lower(email)) and to the lastLogins map (keyed by profile id, from the time-off-last-logins
// Edge Function) -- no new query of its own.
//
// Real gap this has to handle, not paper over: `pending_invites` only exists for invites sent
// through the staged-invite flow (schema-pending-invites-2026-12-08.sql, live 2026-12-08).
// Anyone invited earlier, or through a path that bypassed staging, has a real `profiles` row
// (they clearly finished signing up) but NO matching `pending_invites` row at all -- those are
// folded in as their own `status:'no_record'` rows (every existing profile email not claimed by
// a pending_invites row), rather than silently left off the report or misreported as "never
// invited." A merged-away duplicate profile (`merged_into` set -- see profile-dedup.js) is
// excluded; it is not a distinct person.
//
// `status` per row: 'accepted' (consumed_at set -- a real first sign-in happened), 'stale'
// (invited_at set, not yet consumed, more than `staleDays` ago -- the one state that actually
// needs a follow-up nudge), 'pending' (invited_at set, not yet consumed, still within the window),
// 'not_sent' (staged in pending_invites but invited_at never set -- nobody clicked Send yet), or
// 'no_record' (a real account with no pending_invites row to join at all -- see above).
export function inviteAcceptanceReport({ pendingInvites = [], profiles = [], lastLogins = {}, now = null, staleDays = 7 } = {}) {
  const today = now ? new Date(now) : new Date();
  const profileByEmail = new Map(), profileById = new Map();
  const mergedAwayEmails = new Set();
  for (const p of profiles) {
    if (!p?.email) continue;
    const email = String(p.email).trim().toLowerCase();
    if (p.mergedInto || p.merged_into) { mergedAwayEmails.add(email); continue; }
    profileByEmail.set(email, p);
    if (p.id) profileById.set(p.id, p);
  }
  const claimedEmails = new Set();
  const daysSince = (iso) => {
    if (!iso) return null;
    const d = new Date(iso);
    if (isNaN(+d)) return null;
    return Math.floor((+today - +d) / 86400000);
  };

  const rows = [];
  for (const inv of pendingInvites) {
    if (!inv?.email) continue;
    const email = String(inv.email).trim().toLowerCase();
    // A pending_invites row left pointing at a now-merged-away duplicate (an orphan reference,
    // not a real distinct person) -- skip it the same way the profiles loop below skips the
    // duplicate profile itself.
    if (mergedAwayEmails.has(email)) continue;
    claimedEmails.add(email);
    // By address first, then by the account the invite became (inv.profileId): they changed their email since.
    const profile = profileByEmail.get(email) || profileById.get(inv.profileId) || null;
    if (profile?.email) claimedEmails.add(String(profile.email).trim().toLowerCase());
    // "Accepted" means the person has actually SIGNED IN (owner, 2026-12-22: "who still hasn't
    // signed in"). consumed_at is NOT that: sending an invite creates the account right away
    // (invite-ensure-user -> handle_new_user stamps consumed_at at send time), so consumed_at would
    // mark every sent invite "Accepted" before anyone clicked. A real sign-in shows up as a last
    // login (time-off-last-logins).
    const lastLogin = profile?.id ? (lastLogins[profile.id] ?? null) : null;
    const accepted = !!lastLogin;
    // The newest sign-in link is the later of the invite and the last automated reminder (each reminder sends a fresh
    // 7-day link, v6.303), so "Link expired" counts from that, not from the first invite.
    const lastLinkAt = [inv.invitedAt, inv.lastReminderAt].filter(Boolean).sort().pop() || null;
    const daysSinceInvite = (!accepted && lastLinkAt) ? daysSince(lastLinkAt) : null;
    const stale = daysSinceInvite != null && daysSinceInvite > staleDays;
    const status = accepted ? 'accepted' : stale ? 'stale' : inv.invitedAt ? 'pending' : 'not_sent';
    rows.push({
      // Staged name when there is no account yet (owner, 2026-12-19: "add the name, then email").
      email: profile && String(profile.email).trim().toLowerCase() !== email ? profile.email : inv.email, invitedTo: inv.email, profileId: profile?.id || null, name: profile?.name || inv.stagedName || null,
      // Location (owner, 2026-12-19: "and location"): the staged home store, else an account's single store.
      loc: inv.stagedLoc || (Array.isArray(profile?.accessible_locs) && profile.accessible_locs.length === 1 ? profile.accessible_locs[0] : null),
      role: inv.role || null, hasInviteRecord: true,
      invitedAt: inv.invitedAt || null, acceptedAt: accepted ? lastLogin : null, accountCreatedAt: inv.consumedAt || null,
      lastLogin,
      daysSinceInvite, status,
    });
  }
  for (const p of profiles) {
    if (!p?.email || p.mergedInto || p.merged_into) continue;
    const email = String(p.email).trim().toLowerCase();
    if (claimedEmails.has(email)) continue;
    rows.push({
      email: p.email, profileId: p.id, name: p.name || null, role: p.role || null,
      hasInviteRecord: false, invitedAt: null, acceptedAt: null,
      lastLogin: lastLogins[p.id] ?? null, daysSinceInvite: null, status: 'no_record',
    });
  }

  const _PRIORITY = { stale: 0, pending: 1, not_sent: 2, no_record: 3, accepted: 4 };
  rows.sort((a, b) => (_PRIORITY[a.status] - _PRIORITY[b.status]) || (b.daysSinceInvite || 0) - (a.daysSinceInvite || 0)
    || String(b.invitedAt || '').localeCompare(String(a.invitedAt || '')));

  const counts = { total: rows.length, accepted: 0, stale: 0, pending: 0, notSent: 0, noRecord: 0 };
  for (const r of rows) {
    if (r.status === 'accepted') counts.accepted++;
    else if (r.status === 'stale') counts.stale++;
    else if (r.status === 'pending') counts.pending++;
    else if (r.status === 'not_sent') counts.notSent++;
    else if (r.status === 'no_record') counts.noRecord++;
  }
  return { staleDays, counts, rows };
}

// "Who still hasn't signed in" by store or patch (owner ask 2026-12-21/22). Groups an
// inviteAcceptanceReport() result. Only rows with an invite record count (staged people); a row's
// group is its location (store) or that store's supervisor (patch). Rows with no store fall under
// "No store". `reinviteEmails` per group = everyone invited (link sent) who has not signed in yet,
// which is exactly who a group "Re-invite" button sends to.
export function inviteStatusByGroup(report, { groupBy = 'store', storeLabel = (l) => String(l), patchOf = (l) => supervisorOf(l) } = {}) {
  const groups = new Map();
  for (const r of report?.rows || []) {
    if (!r.hasInviteRecord) continue;
    const loc = r.loc != null && r.loc !== '' ? unpadLoc(r.loc) : null;
    let key, label;
    if (!loc) { key = '__none__'; label = 'No store'; }
    else if (groupBy === 'patch') { const sup = patchOf(loc); key = sup ? `patch:${sup}` : '__nopatch__'; label = sup ? `${sup} patch` : 'No patch'; }
    else { key = `store:${loc}`; label = storeLabel(loc); }
    if (!groups.has(key)) groups.set(key, { key, label, total: 0, signedIn: 0, notSignedIn: 0, linkExpired: 0, notSent: 0, reinviteEmails: [] });
    const g = groups.get(key);
    g.total++;
    if (r.status === 'accepted') g.signedIn++;
    else {
      g.notSignedIn++;
      if (r.status === 'stale') g.linkExpired++;
      if (r.status === 'not_sent') g.notSent++;
      if (r.status === 'pending' || r.status === 'stale') g.reinviteEmails.push(r.email);
    }
  }
  return [...groups.values()].sort((a, b) =>
    (b.notSignedIn - b.notSent) - (a.notSignedIn - a.notSent) || b.notSignedIn - a.notSignedIn || a.label.localeCompare(b.label));
}

// ============================================================================
// Payroll-cycle LifeLenz-manual-entry list (owner ask, 2026-12-07, same dispatch as the report
// above). For a given pay period, every APPROVED Time Off request whose dates overlap it -- the
// exact list Molly has to key into LifeLenz by hand, since Time Off isn't auto-synced there.
// Deliberately NOT a fourth parallel request-join -- reuses timeOffDetailReport's own
// status-filtered rows (same decision-join logic, so this can never disagree with Detail/
// Denied Requests on what counts as "approved") and only adds the date-overlap filter on top.
// `periodEnd` may be null (qsr_employee_pay_period_history.period_end is nullable for an
// in-progress period) -- treated as open-ended (every row from periodStart forward still counts).
export function payrollManualEntryList({ requests = [], auditLog = [], periodStart = null, periodEnd = null } = {}) {
  if (!periodStart) return { periodStart: null, periodEnd: periodEnd || null, count: 0, rows: [] };
  const detail = timeOffDetailReport({ requests, auditLog, statusFilter: ['approved'] });
  const endBound = periodEnd || '9999-12-31';
  const rows = detail.rows.filter(r => r.startDate <= endBound && r.endDate >= periodStart);
  return { periodStart, periodEnd: periodEnd || null, count: rows.length, rows };
}

// Pure: real (start, end) pay-period boundaries (from qsr_employee_pay_period_history, e.g.
// loadQsrPayPeriods()) -> the one Deputy's own payroll reports would default to -- "the period
// currently open." Never computes a biweekly anchor date; only picks among periods the real data
// already produced. `periods` need not be sorted or deduped -- this does both. Returns null only
// when `periods` is empty (no pay-period data visible to this caller at all -- e.g. RLS blocked a
// non-admin/owner/do role reading the wage-gated table; the caller falls back to a plain manual
// date-range picker in that case, per this dispatch's own "do NOT invent a calculator" rule).
export function currentOpenPayPeriod(periods = [], todayStr = null) {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const clean = periods.filter(p => p?.start).map(p => ({ start: p.start, end: p.end || null }));
  if (!clean.length) return null;
  const sorted = [...clean].sort((a, b) => a.start.localeCompare(b.start));
  const pastOrCurrent = sorted.filter(p => p.start <= today);
  if (pastOrCurrent.length) return pastOrCurrent[pastOrCurrent.length - 1]; // latest start <= today
  return sorted[0]; // every period is still in the future -- nearest upcoming one
}

// ============================================================================
// Payroll start-date anchor -> computed recent pay periods (owner ask, 2026-12-14/15: "Need to
// add to Time Off Settings a payroll start date. Use one payroll start date range (ask input for
// one complete 2 week cycle) and populate the dropdown for recent pay periods based on that.
// continue to allow the custom start and end entry as well.").
//
// This is the "invent a biweekly anchor" calculator currentOpenPayPeriod's own header explicitly
// said NOT to build -- the owner is now explicitly asking for exactly that, as a universally
// available fallback alongside (never instead of) the real QSRSoft-sourced periods above and the
// plain manual Start/End inputs. `anchorStart` (YYYY-MM-DD) marks the start of ONE known-complete
// pay period -- the admin enters this once in Settings. Every generated period's start date is an
// EXACT multiple of `periodDays` (default 14, biweekly) away from the anchor: `anchorStart +
// periodDays*n` for some integer n (positive, negative, or zero) -- that exactness is the entire
// point of anchoring to a real date instead of guessing a cadence from scratch.
//
// Dates are always constructed with an explicit T00:00:00Z suffix (consistent with the rest of
// this file/payroll-hours.js's own date-math convention) so the day-count arithmetic below runs
// entirely in UTC milliseconds -- no DST, no local-timezone drift, and no rounding: two midnight-
// UTC instants always differ by an exact whole number of 86400000ms days.
//
// Returns the `count` most recent CLOSED-OR-CURRENT periods as of `todayStr` (defaults to today),
// each `{ start, end }` (`end = start + 13 days`, a 14-day inclusive period when periodDays=14),
// newest first. "Closed-or-current" means period.start <= today -- a period that hasn't started
// yet is never counted as "recent". Never returns anything (empty array) with no anchorStart.
export function recentPayPeriodsFromAnchor(anchorStart, { count = 6, todayStr = null, periodDays = 14 } = {}) {
  if (!anchorStart) return [];
  const anchor = new Date(`${anchorStart}T00:00:00Z`);
  const today = new Date(`${todayStr || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  if (isNaN(+anchor) || isNaN(+today) || !(periodDays > 0) || !(count > 0)) return [];

  const dayMs = 86400000;
  const diffDays = Math.round((+today - +anchor) / dayMs);
  // The period currently covering `today` is the one whose n*periodDays offset is the LARGEST
  // multiple of periodDays that is <= diffDays -- i.e. floor division, which also does the right
  // thing when diffDays is negative (anchor is in the future relative to today): e.g. anchor 5
  // days ahead of today (diffDays=-5, periodDays=14) -> currentN = floor(-5/14) = -1, whose period
  // [anchor-14, anchor-1] correctly contains a `today` that sits 5 days before the anchor.
  const currentN = Math.floor(diffDays / periodDays);

  const out = [];
  for (let i = 0; i < count; i++) {
    const n = currentN - i;
    const startMs = +anchor + n * periodDays * dayMs;
    const endMs = startMs + (periodDays - 1) * dayMs;
    out.push({ start: new Date(startMs).toISOString().slice(0, 10), end: new Date(endMs).toISOString().slice(0, 10) });
  }
  return out;
}

// ============================================================================
// PTO Summary report (backlog item, no surviving written spec beyond its one-line title --
// "Build comprehensive scoped PTO report" -- re-measured 2026-12-08 against everything the
// 2026-12-06/07 Reports push already shipped before writing this: Balances Report
// (timeOffUtilizationReport, above) covers current balances + YTD usage + at-risk/forfeiture;
// the Detail report (timeOffDetailReport, above) covers every individual request including
// denials and future-dated approved ones, filterable by status; Snapshot gives a quick
// current-week/current-month glance. None of the three puts all five pieces the backlog item's
// own wording names -- current balances, YTD usage, upcoming/scheduled time off, denial history,
// carryover/forfeiture risk -- on ONE screen/export for a given scope; today that's four tabs
// (Balances Report + Detail filtered to approved/future + Detail or Denied filtered to denied +
// the at-risk banner) to answer one question a DO/Operator actually asks ("where do we stand on
// PTO across my patch"). See memory/finding-pto-comprehensive-report-2026-12-08.md for the full
// inventory this was built from.
//
// Deliberately NOT a fourth parallel aggregation -- every number here is read straight off
// timeOffUtilizationReport (balances/usage/at-risk) and timeOffDetailReport (requests, scoped and
// joined the same way Detail already does), so this can never disagree with either report; this
// function's only real job is the one-screen ROLL-UP (per-person union of both, plus
// upcoming/denied derived by a plain status+date filter over timeOffDetailReport's own rows) and
// its own {headers,rows} shape for export. `asOfDate` is injectable (YYYY-MM-DD) purely for
// deterministic testing of the "upcoming" cutoff -- real callers omit it and get today.
export function timeOffComprehensiveReport({
  balances = [], policies = null, requests = [], year = new Date().getFullYear(),
  scopeLocs = null, scopePersonId = null, asOfDate = null,
} = {}) {
  const util = timeOffUtilizationReport({ balances, policies, scopeLocs, scopePersonId, year });
  const detail = timeOffDetailReport({ requests, scopeLocs, scopePersonId });
  const today = asOfDate || new Date().toISOString().slice(0, 10);

  // "Upcoming/scheduled" = approved and not yet fully in the past (an occurrence spanning today
  // still counts as upcoming -- someone currently out is exactly what "where do we stand" needs
  // to surface, not just strictly-future ones). "Denial history" = every denied request in scope,
  // year-independent (denials don't reset Jan 1 the way a balance does, and a denial from last
  // month is still live context for "why does this person keep getting denied").
  const upcoming = detail.rows
    .filter(r => r.status === 'approved' && r.endDate >= today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const denied = detail.rows.filter(r => r.status === 'denied');

  // Per-person union: starts from util.byPerson (every person with a balance row in scope) and
  // adds anyone who shows up in upcoming/denied requests but has no balance on file yet (e.g. a
  // brand-new hire awaiting their first grant) -- never silently dropped from the roll-up just
  // because Balances Report alone would have nothing to show them under.
  const byPerson = new Map();
  for (const p of util.byPerson) {
    byPerson.set(p.personId, {
      personId: p.personId, loc: p.loc,
      vacationAvailable: p.vacationAvailable, vacationUsed: p.vacationUsed,
      ptoAvailable: p.ptoAvailable, ptoUsed: p.ptoUsed,
      atRiskDays: 0, upcoming: [], nextUpcoming: null, deniedCount: 0,
    });
  }
  const ensure = (personId, loc) => {
    let cur = byPerson.get(personId);
    if (!cur) {
      cur = {
        personId, loc, vacationAvailable: 0, vacationUsed: 0, ptoAvailable: 0, ptoUsed: 0,
        atRiskDays: 0, upcoming: [], nextUpcoming: null, deniedCount: 0,
      };
      byPerson.set(personId, cur);
    }
    return cur;
  };
  for (const p of util.atRisk) ensure(p.personId, p.loc).atRiskDays = p.atRiskDays;
  for (const r of upcoming) {
    const cur = ensure(r.personId, r.loc);
    cur.upcoming.push(r);
    if (!cur.nextUpcoming || r.startDate < cur.nextUpcoming.startDate) cur.nextUpcoming = r;
  }
  for (const r of denied) ensure(r.personId, r.loc).deniedCount += 1;

  const totalAtRiskDays = util.atRisk.reduce((s, p) => s + p.atRiskDays, 0);
  const byPersonSorted = [...byPerson.values()].sort((a, b) =>
    b.atRiskDays - a.atRiskDays || b.upcoming.length - a.upcoming.length || b.deniedCount - a.deniedCount);

  return {
    year, asOf: today, peopleCount: byPerson.size,
    totalGrantedDays: util.totalGrantedDays, totalUsedDays: util.totalUsedDays, utilizationPct: util.utilizationPct,
    vacationGrantedDays: util.vacationGrantedDays, vacationUsedDays: util.vacationUsedDays,
    ptoGrantedDays: util.ptoGrantedDays, ptoUsedDays: util.ptoUsedDays,
    carryoverRule: util.carryoverRule, carryoverCapDays: util.carryoverCapDays,
    atRiskCount: util.atRiskCount, atRisk: util.atRisk, totalAtRiskDays,
    upcomingCount: upcoming.length, upcoming,
    deniedCount: denied.length, denied,
    byPerson: byPersonSorted, byStore: util.byStore,
  };
}

// Pure: a timeOffComprehensiveReport() result -> {headers, rows}, same flat shape every other
// exporter in this file produces. One row per person in the scope (balances report's own
// store-then-name sort), with their current availability, at-risk days, upcoming count + next
// scheduled window, and YTD denial count all on the SAME row -- the single-screen roll-up the
// backlog item asked for, not a re-derivation of any of those numbers.
// `jobTitleCodeByPersonId`/`jobCodeTable`/`roleByPersonId` (owner ask, 2026-12-14/15) -- all
// optional; omitted, every pre-existing call site behaves byte-identical (JTC/Job Title blank).
export function timeOffComprehensiveReportRows(report, {
  nameOf = (id) => id, storeLabelOf = (loc) => loc, generatedAt = null,
  jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null,
} = {}) {
  const headers = ['Name', 'Store', 'Vacation Avail', 'Vacation Used YTD', 'PTO Avail', 'PTO Used YTD', 'At-Risk Days', 'Upcoming (count)', 'Next Scheduled', 'Denied YTD', 'JTC', 'Job Title'];
  const n1 = (x) => Number((x || 0).toFixed(1));
  const sorted = (report?.byPerson || []).slice().sort((a, b) =>
    (a.loc ? storeLabelOf(a.loc) : '￿').localeCompare(b.loc ? storeLabelOf(b.loc) : '￿') || nameOf(a.personId).localeCompare(nameOf(b.personId)));
  const rows = sorted.map(p => {
    const { jtc, jobTitle } = resolveJobTitleDisplay({
      jobTitleCode: jobTitleCodeByPersonId?.get(p.personId), jobCodeTable, role: roleByPersonId?.get(p.personId),
    });
    return [
      nameOf(p.personId), p.loc ? storeLabelOf(p.loc) : 'District/patch',
      n1(p.vacationAvailable), n1(p.vacationUsed), n1(p.ptoAvailable), n1(p.ptoUsed),
      n1(p.atRiskDays), p.upcoming.length,
      p.nextUpcoming ? `${p.nextUpcoming.startDate} – ${p.nextUpcoming.endDate}` : '',
      p.deniedCount, jtc || '', jobTitle || '',
    ];
  });
  rows.push(['TOTAL', '', '', '', '', '', n1(report?.totalAtRiskDays), report?.upcomingCount ?? 0, '', report?.deniedCount ?? 0, '', '']);
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// ============================================================================
// Audit Log report (owner ask, 2026-12-07: a real, standalone "who changed what, when" screen --
// time_off_audit_log was only ever consumed as a side input to AdminDenialsTab/the Detail report
// above, never browsable on its own). Schema measured live against the real Supabase table
// (`time_off_audit_log`: id/actor_id/action/target_type/target_id/before_data/after_data/
// device_info/created_at -- NO location column of its own) before writing any of this -- see
// memory/finding-time-off-audit-log-viewer-2026-12-07.md for the full column list, the real
// distinct `action` values measured in the live table, and why store/patch/district scoping is
// deliberately NOT offered here (most actions' before/after payloads carry no `loc` at all --
// policy.edit, admin.grant/revoke, balance.adjust, routing.edit are org/person-level, not
// store-level -- so a scope-tier picker would silently hide rows for the common case rather than
// meaningfully narrow them; the few actions that DO carry a `loc` -- request.*, blackout.edit,
// exception.dismiss -- are better served by the "by person" filter this report already has).
// ============================================================================

// Every action string this codebase is currently known to write, human label -> restaurant
// words, not a raw dot-path. Deliberately a label LOOKUP, not the filter's own source of truth --
// AdminAuditLogTab derives which actions to offer as filter chips from the real rows it loads, so
// a new action type this map hasn't caught up with still renders (prettified generically below),
// it just won't yet have a nicer chip label.
const _AUDIT_ACTION_LABEL = {
  'announcement.gm_send': 'GM message sent', 'announcement.gm_stop': 'GM message stopped',
  'request.submit': 'Request submitted', 'request.draft_save': 'Draft saved', 'request.draft_expired': 'Draft expired',
  'request.approve': 'Request approved', 'request.override_approve': 'Request approved (override)',
  'request.deny': 'Request denied', 'request.reopen': 'Request reopened', 'request.cancel': 'Request cancelled',
  'request.award': 'Time off awarded', 'request.approve_bucket_override': 'Request approved (as another type)', 'request.escalate': 'Sent to next approver',
  'db.request.insert': 'Request added', 'db.request.update': 'Request changed', 'db.request.delete': 'Request removed',
  'db.balance.change': 'Balance changed', 'comm_settings.save': 'Email settings edited',
  'balance.adjust': 'Balance adjusted', 'balance.auto_grant': 'Balance auto-granted',
  'balance_change.propose': 'Balance change proposed', 'balance_change.approve': 'Balance change approved', 'balance_change.deny': 'Balance change denied',
  'admin.grant': 'Admin access granted', 'admin.revoke': 'Admin access revoked', 'admin.force_relogin': 'Forced fresh sign-in', 'admin.require_new_password': 'New password required', 'profile.new_password_set': 'New password chosen',
  'account.mark_transfer': 'Marked as store transfer', 'account.deactivate': 'Account deactivated', 'account.reactivate': 'Account reactivated',
  'exception.dismiss': 'Sync exception dismissed', 'exception.dismiss_undo': 'Sync exception un-dismissed',
  'exception.recent_hide': 'Cleared from Recently actioned', 'exception.recent_unhide': 'Restored to Recently actioned',
  'routing.edit': 'Approval routing edited', 'routing.mass_edit': 'Approval routing mass-edited',
  'temp_coverage.edit': 'Temporary coverage edited', 'blackout.edit': 'Blackout date edited',
  'benefit_tier.edit': 'Benefit tier edited', 'policy.edit': 'Policy edited',
};
// Prettified fallback for an action string this map doesn't (yet) know about -- 'foo.bar_baz' ->
// 'Foo bar baz' -- so a future action type still reads as words, never a raw dotted identifier.
export function auditActionLabel(action) {
  if (_AUDIT_ACTION_LABEL[action]) return _AUDIT_ACTION_LABEL[action];
  const s = String(action || '').replace(/[._]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '(unknown action)';
}

const _AUDIT_BUCKET_LABEL = { vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid', holiday: 'Holiday' };
// First present key wins -- these payloads mix raw snake_case DB rows (inserted/selected
// verbatim) and hand-built camelCase objects depending on which write path logged them; see this
// file's own `_fld` convention nowhere else needed because every OTHER report here only ever
// reads engine-normalized rows, never a raw audit payload.
function _fld(obj, ...keys) {
  if (!obj) return undefined;
  for (const k of keys) { if (obj[k] !== undefined && obj[k] !== null) return obj[k]; }
  return undefined;
}

// Plain-English one-line summary for one time_off_audit_log row (owner ask, 2026-12-07: "a plain-
// English one-line summary of the change where feasible... fall back to a compact before/after
// display for actions where a one-line summary isn't practical" -- same "say the number AND the
// decision" standing rule every other report in this file already follows). Pure: every id ->
// name/label resolution is a caller-supplied function (nameOf/storeLabelOf/fmtDate), the same
// dependency-injection convention timeOffReportCsvRows/timeOffDetailReportCsvRows already use, so
// this has no Supabase/React dependency and is directly unit-testable with plain fixture rows.
// Returns null for an action this function doesn't recognize -- the caller (AdminAuditLogTab)
// falls back to a compact before/after display in that case, never a crash or a blank cell.
export function timeOffAuditEntrySummary(entry, { nameOf = String, storeLabelOf = String, fmtDate = String } = {}) {
  if (!entry) return null;
  const { action, targetId, before, after } = entry;
  const bucketLabel = b => _AUDIT_BUCKET_LABEL[b] || b || 'time off';
  const dateRange = (s, e) => !s ? null : (!e || s === e ? fmtDate(s) : `${fmtDate(s)} – ${fmtDate(e)}`);
  const personOf = d => _fld(d, 'person_id', 'personId', 'target_person_id', 'targetPersonId');

  switch (action) {
    case 'request.submit': {
      const when = dateRange(_fld(after, 'start_date', 'startDate'), _fld(after, 'end_date', 'endDate'));
      const days = _fld(after, 'days_requested', 'daysRequested');
      const pid = personOf(after);
      const lead = pid && entry.actorId && entry.actorId !== pid ? `Entered ${nameOf(pid)}'s ${bucketLabel(_fld(after, 'bucket'))} request` // recorded by an admin
        : `${nameOf(pid || targetId)} submitted a ${bucketLabel(_fld(after, 'bucket'))} request`;
      return lead +
        (when ? ` for ${when}` : '') + (days != null ? ` (${days} day${days === 1 ? '' : 's'})` : '');
    }
    case 'announcement.send': case 'announcement.gm_send': {
      const n = after?.targetCount, title = after?.title ? ` "${after.title}"` : '';
      const who = action === 'announcement.send' ? (n === 1 ? 'person' : 'people') : (n === 1 ? 'manager' : 'managers');
      return `Sent${title ? '' : ' a message'}${title}${n != null ? ` to ${n} ${who}` : ''}${action !== 'announcement.send' && after?.loc ? ` at ${storeLabelOf(after.loc)}` : ''}`;
    }
    case 'request.draft_save':
      return `${nameOf(targetId)} saved an in-progress request draft`;
    case 'request.draft_expired':
      return `${nameOf(targetId)}'s in-progress request draft expired`;
    case 'request.approve':
    case 'request.override_approve': {
      const pid = personOf(before) || personOf(after);
      const when = dateRange(_fld(before, 'start_date', 'startDate'), _fld(before, 'end_date', 'endDate'));
      return `Approved ${pid ? nameOf(pid) + "'s" : 'a'} ${bucketLabel(_fld(before, 'bucket'))} request` +
        (when ? ` (${when})` : '') + (action === 'request.override_approve' ? ' -- admin override' : '');
    }
    case 'request.deny': {
      const pid = personOf(before);
      const when = dateRange(_fld(before, 'start_date', 'startDate'), _fld(before, 'end_date', 'endDate'));
      const reason = _fld(after, 'comment');
      return `Denied ${pid ? nameOf(pid) + "'s" : 'a'} ${bucketLabel(_fld(before, 'bucket'))} request` +
        (when ? ` (${when})` : '') + (reason ? ` -- "${reason}"` : '');
    }
    case 'request.reopen': {
      const pid = personOf(before);
      return `Reopened ${pid ? nameOf(pid) + "'s" : 'a'} denied request for another look`;
    }
    case 'request.cancel': {
      const was = personOf(before) ? before : entry.context;
      const pid = personOf(was), when = dateRange(_fld(was, 'start_date', 'startDate'), _fld(was, 'end_date', 'endDate'));
      return pid ? `Cancelled ${nameOf(pid)}'s ${bucketLabel(_fld(was, 'bucket'))} request` + (when ? ` (${when})` : '') : 'Cancelled a time off request';
    }
    case 'request.approve_bucket_override': {
      const pid = personOf(before), when = dateRange(_fld(before, 'start_date', 'startDate'), _fld(before, 'end_date', 'endDate'));
      return `Approved ${pid ? nameOf(pid) + "'s" : 'a'} ${bucketLabel(_fld(before, 'bucket'))} request` + (when ? ` (${when})` : '') + ` as ${bucketLabel(_fld(after, 'bucket'))}`;
    }
    case 'request.escalate': {
      const pid = personOf(after) || personOf(before) || personOf(entry.context);
      return `Sent ${pid ? nameOf(pid) + "'s" : 'a'} request on to the next approver`;
    }
    // Written by the database itself. tidyAuditLog() folds these into the entry that caused them; one that stands alone
    // (a change made outside the app) still has to read as words.
    case 'db.request.insert': case 'db.request.update': case 'db.request.delete': {
      const d = after || before, pid = personOf(d), when = dateRange(_fld(d, 'start_date'), _fld(d, 'end_date'));
      const what = `${pid ? nameOf(pid) + "'s" : 'a'} ${bucketLabel(_fld(d, 'bucket'))} request` + (when ? ` (${when})` : '');
      const was = _fld(before, 'status'), now = _fld(after, 'status');
      return action === 'db.request.insert' ? `Added ${what}` : action === 'db.request.delete' ? `Removed ${what}`
        : was !== now ? `Changed ${what} from ${was || 'new'} to ${now}` : `Changed ${what}`;
    }
    case 'db.balance.change': {
      const [pid, bucket, year] = String(targetId || '').split(':');
      const whose = `${nameOf(pid)}'s ${year || ''} ${bucketLabel(bucket)} balance`.replace(/\s+/g, ' ');
      if (!after) return `Removed ${whose}`;
      if (entry.setups?.length > 1) {
        return `Set up ${nameOf(pid)}'s ${year} balances: ` + entry.setups.map(x => `${bucketLabel(x.bucket)} ${x.days}`).join(', ') + ' days';
      }
      const moved = balanceMoves(before, after);
      return !before ? `Set up ${whose}: ${_fld(after, 'granted_days') ?? 0} days given` : moved.length ? `${whose}: ${moved.join(', ')}` : `Saved ${whose} with no change to the days`;
    }
    case 'comm_settings.save':
      return 'Updated the Time Off email settings';
    case 'request.award': {
      const when = dateRange(_fld(after, 'start_date', 'startDate'), _fld(after, 'end_date', 'endDate'));
      return `Awarded ${nameOf(personOf(after))} a ${bucketLabel(_fld(after, 'bucket'))} request` + (when ? ` for ${when}` : '');
    }
    case 'balance.adjust':
    case 'balance.auto_grant': {
      const [pid, bucket, year] = String(targetId || '').split(':');
      const granted = _fld(after, 'grantedDays');
      const verb = action === 'balance.auto_grant' ? 'Auto-granted' : 'Set';
      return `${verb} ${nameOf(pid)}'s ${bucketLabel(bucket)} balance for ${year || '—'}` +
        (granted != null ? ` to ${granted} granted day${granted === 1 ? '' : 's'}` : '');
    }
    case 'balance_change.propose':
      return `Proposed a balance change for ${nameOf(personOf(after) || 'an employee')}`;
    case 'balance_change.approve':
    case 'balance_change.deny': {
      const pid = personOf(before);
      return `${action === 'balance_change.approve' ? 'Approved' : 'Denied'} a proposed balance change for ${pid ? nameOf(pid) : 'an employee'}`;
    }
    case 'admin.grant':
      return `Granted ${nameOf(targetId)} Time Off Admin access` + (_fld(after, 'superAdmin') ? ' (Super Admin)' : '');
    case 'admin.revoke':
      return `Revoked ${nameOf(targetId)}'s Time Off Admin access`;
    // Genuine coverage gap found 2026-12-08 (owner ask: rework "What Changed" to plain English) --
    // admin_force_relogin() (lib/supabase.js) writes this with no before/after payload at all, so
    // it fell straight through to the "(no change data recorded)" compact fallback: accurate, but
    // useless -- it didn't even say who. targetId IS the person, so this needs no payload at all.
    case 'admin.force_relogin':
      return `Required ${nameOf(targetId)} to sign in fresh on next load`;
    case 'admin.require_new_password':
      return `Asked ${nameOf(targetId)} to choose a new password`;
    case 'profile.new_password_set':
      return `${nameOf(targetId)} chose a new password`;
    case 'account.mark_transfer':
      return `Marked ${_fld(after, 'name') || nameOf(targetId)} as a store transfer`;
    case 'account.deactivate':
      return `Deactivated ${nameOf(targetId)}'s Time Off account` + (_fld(after, 'reason') ? ` -- ${_fld(after, 'reason')}` : '');
    case 'account.reactivate':
      return `Reactivated ${nameOf(targetId)}'s Time Off account`;
    case 'exception.dismiss':
      return 'Dismissed a roster sync exception' + (_fld(after, 'loc') ? ` at ${storeLabelOf(_fld(after, 'loc'))}` : '');
    case 'exception.dismiss_undo':
      return 'Un-dismissed a roster sync exception' + (_fld(after, 'loc') ? ` at ${storeLabelOf(_fld(after, 'loc'))}` : '');
    case 'exception.recent_hide':
      return 'Cleared a dismissal from Recently actioned (it stays dismissed)' + (_fld(after, 'loc') ? ` at ${storeLabelOf(_fld(after, 'loc'))}` : '');
    case 'exception.recent_unhide':
      return 'Put a dismissal back on Recently actioned' + (_fld(after, 'loc') ? ` at ${storeLabelOf(_fld(after, 'loc'))}` : '');
    case 'routing.edit':
    case 'routing.mass_edit':
      if (_fld(after, 'deleted')) return 'Deleted an approval routing step';
      return `Set approval routing step ${_fld(after, 'step_order') ?? '?'} to ${_fld(after, 'approver_person_id') ? nameOf(_fld(after, 'approver_person_id')) : '(no approver)'}`;
    case 'temp_coverage.edit': {
      if (_fld(after, 'deleted')) return 'Deleted a temporary coverage assignment';
      const when = dateRange(_fld(after, 'start_date'), _fld(after, 'end_date'));
      return `Set temporary coverage to ${_fld(after, 'covering_person_id') ? nameOf(_fld(after, 'covering_person_id')) : '—'}` + (when ? ` for ${when}` : '');
    }
    case 'blackout.edit': {
      if (_fld(after, 'deleted')) return 'Deleted a blackout date';
      const when = dateRange(_fld(after, 'start_date'), _fld(after, 'end_date'));
      return `Set a blackout date${_fld(after, 'loc') ? ` for ${storeLabelOf(_fld(after, 'loc'))}` : ' (org-wide)'}` + (when ? ` (${when})` : '')
        + (Array.isArray(_fld(after, 'override_person_ids')) ? (after.override_person_ids.length ? `. Can override: ${after.override_person_ids.map(nameOf).join(', ')}` : '. No overrides') : '');
    }
    case 'benefit_tier.edit':
      if (_fld(after, 'deleted')) return 'Deleted a benefit tier';
      return `Edited the "${_fld(after, 'label') || targetId}" benefit tier`;
    case 'policy.edit':
      return 'Updated the time off policy settings';
    default:
      return null;
  }
}

const _BALANCE_WORDS = [['granted_days', 'given'], ['carried_in_days', 'carried in'], ['adjusted_days', 'adjusted'], ['used_days', 'used']];
function balanceMoves(before, after) {
  return _BALANCE_WORDS.filter(([k]) => Number(before?.[k] || 0) !== Number(after?.[k] || 0))
    .map(([k, w]) => `${w} went from ${Number(before?.[k] || 0)} to ${Number(after?.[k] || 0)} days`);
}

// One line per thing that happened (owner, 2027-01-01: "the other entries ... are not very useful or clear"). An approval writes
// three rows: the approval, and the database's own record of the request and of the balance. The database rows are folded into the
// entry that caused them, and what they add (days used) moves into its details. One with no matching entry is a change made outside
// the app, so it always stays. Nothing is deleted from the log.
const _ECHO_MS = 60000;
const _STATUS_ACTIONS = {
  approved: ['request.approve', 'request.approve_bucket_override', 'request.award'], denied: ['request.deny'], cancelled: ['request.cancel'], pending: ['request.reopen'],
};
export function tidyAuditLog(rows = []) {
  const at = e => Date.parse(e.createdAt) || 0;
  const near = (a, b) => Math.abs(at(a) - at(b)) <= _ECHO_MS && a.actorId === b.actorId;
  const byTarget = new Map();
  for (const e of rows) { const k = String(e?.targetId); if (!byTarget.has(k)) byTarget.set(k, []); byTarget.get(k).push(e); }
  const extra = new Map(), hide = new Set();
  const add = (parent, x) => { const cur = extra.get(parent.id) || { related: [] }; extra.set(parent.id, { ...cur, ...x, related: [...cur.related, ...(x.related || [])] }); };
  const decisionsByPerson = new Map(); // person -> [{ parent, echo }]
  for (const e of rows) {
    if (e?.action !== 'db.request.insert' && e?.action !== 'db.request.update') continue;
    const want = e.action === 'db.request.insert' ? ['request.submit', 'request.award'] : _STATUS_ACTIONS[e.after?.status] || [];
    const parent = (byTarget.get(String(e.targetId)) || []).find(p => want.includes(p.action) && near(p, e));
    if (!parent) continue;
    hide.add(e.id);
    add(parent, { context: e.before || e.after });
    const pid = (e.after || e.before)?.person_id;
    if (pid) { if (!decisionsByPerson.has(pid)) decisionsByPerson.set(pid, []); decisionsByPerson.get(pid).push({ parent, echo: e }); }
  }
  for (const e of rows) {
    if (e?.action !== 'db.balance.change') continue;
    const [pid, bucket, year] = String(e.targetId || '').split(':');
    const set = (byTarget.get(String(e.targetId)) || []).find(p => /^balance\.(adjust|auto_grant)$/.test(p.action) && near(p, e));
    const used = e.before && e.after && _BALANCE_WORDS.every(([k]) => k === 'used_days' ? Number(e.before[k] || 0) !== Number(e.after[k] || 0) : Number(e.before[k] || 0) === Number(e.after[k] || 0));
    const hits = used ? (decisionsByPerson.get(pid) || []).filter(d => d.echo.action === 'db.request.update' && near(d.echo, e)
      && (d.echo.after?.bucket === bucket) && String(d.echo.after?.start_date || '').slice(0, 4) === year) : [];
    const parent = set || hits.sort((a, b) => Math.abs(at(a.echo) - at(e)) - Math.abs(at(b.echo) - at(e)))[0]?.parent;
    if (!parent) continue;
    hide.add(e.id);
    const moved = balanceMoves(e.before, e.after);
    if (moved.length) add(parent, { related: [{ label: `${year} ${_AUDIT_BUCKET_LABEL[bucket] || bucket}`, text: moved.join(', ') }] });
  }
  // A new person's vacation, PTO and holiday balances are written as separate rows at the same moment: one line for the three.
  const setups = new Map();
  for (const e of rows) {
    if (e?.action !== 'db.balance.change' || e.before || !e.after || hide.has(e.id)) continue;
    const [pid, bucket, year] = String(e.targetId || '').split(':'), k = `${pid}:${year}`;
    const lead = setups.get(k);
    const item = { bucket, days: Number(e.after.granted_days || 0) };
    if (lead && near(lead, e)) { hide.add(e.id); add(lead, { setups: [...(extra.get(lead.id)?.setups || []), item] }); }
    else { setups.set(k, e); add(e, { setups: [item] }); }
  }
  // The request form saves itself while someone types. The last save of a person's day is the only one worth a line.
  const drafts = new Set();
  // A policy save logs only the new settings, and a cancel logs nothing, so what they changed comes from the row before them.
  const policies = rows.filter(e => e?.action === 'policy.edit').sort((a, b) => at(b) - at(a));
  policies.forEach((e, i) => { if (!e.before && policies[i + 1]?.after) add(e, { before: policies[i + 1].after }); });
  for (const e of [...rows].sort((a, b) => at(b) - at(a))) {
    if (e?.action === 'request.draft_save') {
      const k = `${e.targetId}|${new Date(at(e)).toDateString()}`;
      if (drafts.has(k)) hide.add(e.id); else drafts.add(k);
    } else if (/^request\.(cancel|escalate|reopen|deny|approve)/.test(e?.action || '') && !extra.get(e.id)?.context) {
      const known = (byTarget.get(String(e.targetId)) || []).map(x => x.after?.person_id || x.after?.personId ? x.after : x.before?.person_id || x.before?.personId ? x.before : null).find(Boolean);
      if (known) add(e, { context: known });
    }
  }
  return rows.filter(e => e && !hide.has(e.id)).map(e => extra.has(e.id) ? { ...e, ...extra.get(e.id) } : e);
}

// Distinct action strings actually present in a loaded batch of audit rows, newest-seen order
// collapsed to first-seen (stable, not alphabetical -- a filter bar reading top-to-bottom roughly
// follows "what's been happening lately" the same way the rows themselves do). Pure; the caller
// decides how large a batch to load, this just reflects what's really there -- never a hardcoded
// enum, per the owner's own "derive it from a live query, don't guess" instruction.
export function distinctAuditActions(auditLog = []) {
  const seen = new Set();
  const out = [];
  for (const e of auditLog) { if (e?.action && !seen.has(e.action)) { seen.add(e.action); out.push(e.action); } }
  return out;
}

// Which person id a given audit entry is "about", if any -- the Audit Log viewer's "by person"
// filter narrows to this (never just the actor, since e.g. an admin adjusting someone ELSE's
// balance is "about" that someone else, not the admin). Not every action has one -- routing/
// policy/benefit-tier edits are organizational, not person-level -- those return null, same
// honest limitation this file documents everywhere else a field just isn't on the row.
export function auditEntrySubjectPersonId(entry) {
  if (!entry) return null;
  const { action, targetId, before, after } = entry;
  switch (action) {
    case 'request.draft_save': case 'request.draft_expired':
    case 'admin.grant': case 'admin.revoke': case 'account.mark_transfer':
    case 'admin.force_relogin': case 'admin.require_new_password': case 'profile.new_password_set':
    case 'account.deactivate': case 'account.reactivate':
      return targetId || null;
    case 'balance.adjust': case 'balance.auto_grant':
      return String(targetId || '').split(':')[0] || null;
    case 'routing.edit': case 'routing.mass_edit': case 'temp_coverage.edit':
    case 'blackout.edit': case 'benefit_tier.edit': case 'policy.edit':
    case 'exception.dismiss': case 'exception.dismiss_undo': case 'exception.recent_hide': case 'exception.recent_unhide':
      return null;
    default:
      return _fld(before, 'person_id', 'personId', 'target_person_id', 'targetPersonId')
        || _fld(after, 'person_id', 'personId', 'target_person_id', 'targetPersonId') || null;
  }
}

// Compact "before -> after" fallback for an action timeOffAuditEntrySummary() doesn't have a
// one-line phrasing for -- deliberately dumb (a handful of top-level key:value pairs, not a deep
// pretty-printer) since this is the LAST resort the viewer reaches for, after the real summary
// and the real subject-person resolution have both already been tried. Caps both the number of
// keys and the string length so one oversized payload (a routing mass-edit, say) can't blow out a
// table row -- '…' marks the truncation either way, never a silent cut.
function _compactPayload(obj, maxKeys = 4, maxLen = 160) {
  if (!obj || typeof obj !== 'object') return null;
  const keys = Object.keys(obj).filter(k => obj[k] !== null && obj[k] !== undefined);
  if (!keys.length) return null;
  const shown = keys.slice(0, maxKeys).map(k => `${k}: ${JSON.stringify(obj[k])}`).join(', ');
  const suffix = keys.length > maxKeys ? ', …' : '';
  const s = shown + suffix;
  return s.length > maxLen ? s.slice(0, maxLen - 1) + '…' : s;
}
export function timeOffAuditCompactChange(entry) {
  if (!entry) return '';
  const before = _compactPayload(entry.before);
  const after = _compactPayload(entry.after);
  if (!before && !after) return '(no change data recorded)';
  if (!before) return `Set: ${after}`;
  if (!after) return `Was: ${before}`;
  return `${before} → ${after}`;
}

// Per-field plain-English diff (owner ask, 2026-12-12 follow-up to the original "What Changed"
// column, task #170): the one-line summary above answers "what kind of change was this" --
// timeOffAuditEntrySummary's "Updated the time off policy settings" is accurate but doesn't say
// WHICH setting moved or by how much, and the raw before/after JSON (JSON.stringify'd in
// AdminAuditLogTab's expanded "Details" block) answers that exactly but only for someone willing
// to read a dense object literal -- grantDay/carryoverRule/unitsByBucket.pto.hoursPerDay side by
// side. Owner's own framing: keep the raw JSON exactly as it is (it's the real record, and some
// actions carry fields this map doesn't know about yet -- never hide them), and add ONE LEVEL
// DEEPER between the one-liner and the raw JSON: a field-by-field "Label: before → after" list,
// shown only for the fields that actually changed (a 15-key policy payload where one number moved
// should read as one line, not fifteen).
//
// Pure + dependency-injected (same convention as timeOffAuditEntrySummary) -- nameOf/storeLabelOf
// resolve the handful of fields that are really an id in disguise (person/approver/covering-
// person ids, a loc code) to a real name/store label instead of a raw uuid or zero-padded code.
//
// _flatten walks two levels deep past the top level (unitsByBucket.pto.displayUnit needs both --
// unitsByBucket -> pto -> displayUnit) because policy.edit's real payload nests bucket-specific
// display settings two levels down -- a shallow, top-level-only diff would just show
// "unitsByBucket: {...} -> {...}" as a single unreadable blob, exactly the problem this function
// exists to fix. It does not recurse past that depth; nothing in a real payload today nests
// deeper than that, and a value that still is an object past this point falls back to
// JSON.stringify via _fmtDiffVal, same honest "don't guess" fallback _compactPayload above already
// uses.
const _AUDIT_FIELD_LABELS = {
  grantDay: 'Grant day (of month)', grantMonth: 'Grant month',
  displayUnit: 'Display unit', hoursPerDay: 'Hours per day',
  carryoverRule: 'Carryover rule', carryoverCapDays: 'Carryover cap (days)',
  ptoDaysPerYear: 'PTO days per year', vacationDaysPerYear: 'Vacation days per year',
  holidayDaysPerYear: 'Holiday days per year',
  prorationMethod: 'Proration method',
  vacationLockedMessage: 'Vacation-locked message', vacationSelfServiceLocked: 'Vacation self-service locked', leadersCanDecide: 'Leaders outside the chain can approve', gmMessages: 'GMs can message their managers',
  'unitsByBucket.pto.displayUnit': 'PTO display unit', 'unitsByBucket.pto.hoursPerDay': 'PTO hours per day',
  'unitsByBucket.vacation.displayUnit': 'Vacation display unit', 'unitsByBucket.vacation.hoursPerDay': 'Vacation hours per day',
  'unitsByBucket.holiday.displayUnit': 'Holiday display unit', 'unitsByBucket.holiday.hoursPerDay': 'Holiday hours per day',
  label: 'Label', roles: 'Eligible roles', job_title_codes: 'Job title codes', jobTitleCodes: 'Job title codes',
  vacation_schedule: 'Vacation schedule', vacationSchedule: 'Vacation schedule',
  pto_days_per_year: 'PTO days per year', holiday_days_per_year: 'Holiday days per year',
  step_order: 'Step order', approver_person_id: 'Approver', covering_person_id: 'Covering person',
  start_date: 'Start date', end_date: 'End date', loc: 'Store', comment: 'Comment', reason: 'Reason',
  enabledStates: 'States turned on', grantedDays: 'Granted days', superAdmin: 'Super Admin', super_admin: 'Super Admin',
};
const _AUDIT_ID_FIELD_RESOLVER = {
  approver_person_id: (v, { nameOf }) => nameOf(v),
  covering_person_id: (v, { nameOf }) => nameOf(v),
  person_id: (v, { nameOf }) => nameOf(v),
  personId: (v, { nameOf }) => nameOf(v),
  loc: (v, { storeLabelOf }) => storeLabelOf(v),
};
function _humanizeAuditKey(k) {
  const last = String(k).split('.').pop();
  const s = last.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function _fmtDiffVal(v, key, opts) {
  if (v === undefined) return '(not set)';
  if (v === null) return '(none)';
  const resolver = _AUDIT_ID_FIELD_RESOLVER[key] || _AUDIT_ID_FIELD_RESOLVER[key.split('.').pop()];
  if (resolver) { try { const r = resolver(v, opts); if (r) return r; } catch { /* fall through to plain formatting */ } }
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.length ? v.join(', ') : '(none)';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
function _flattenAuditPayload(obj, prefix = '', depth = 0) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (depth < 2 && v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, _flattenAuditPayload(v, path, depth + 1));
    else out[path] = v;
  }
  return out;
}
export function timeOffAuditFieldDiff(entry, { nameOf = String, storeLabelOf = String } = {}) {
  if (!entry) return [];
  const before = _flattenAuditPayload(entry.before);
  const after = _flattenAuditPayload(entry.after);
  const opts = { nameOf, storeLabelOf };
  const out = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[k], b = after[k];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    out.push({
      key: k, label: _AUDIT_FIELD_LABELS[k] || _humanizeAuditKey(k),
      before: _fmtDiffVal(a, k, opts), after: _fmtDiffVal(b, k, opts),
    });
  }
  return out;
}

// "Details" on an Audit Log line: only what a person would want to know, in words. No table names, ids or raw data.
const _AUDIT_SKIP = /(^|\.)(id|tenant_id|updated_at|updated_by|created_at|person_id|personId|paid|awarded_by|grant_source|dismissed_at|dismissed_by|candidate_key|hidden_from_recent_at|status|bucket|start_date|end_date|startDate|endDate)$/;
const _blank = v => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
export function auditDeviceName(ua) {
  const s = String(ua || '');
  return !s ? null : /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows computer' : /Macintosh/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'Chromebook' : 'Another device';
}
export function timeOffAuditDetails(entry, { nameOf = String, storeLabelOf = String, fmtDate = String } = {}) {
  if (!entry) return [];
  const out = [];
  const add = (label, text) => { if (!_blank(text)) out.push({ label, text: String(text) }); };
  const isRequest = /^(db\.)?request\./.test(entry.action || '');
  const before = entry.before || {}, after = entry.after || {};
  if (isRequest) {
    const d = { ...(entry.context || {}), ...before, ...Object.fromEntries(Object.entries(after).filter(([, v]) => !_blank(v))) };
    const pid = _fld(d, 'person_id', 'personId'), s = _fld(d, 'start_date', 'startDate'), e = _fld(d, 'end_date', 'endDate');
    if (pid) add('Who', nameOf(pid));
    if (pid) add('Store', _blank(d.loc) ? 'Above store' : storeLabelOf(d.loc));
    add('Type', _AUDIT_BUCKET_LABEL[d.bucket] || d.bucket);
    if (s) add('Dates', !e || s === e ? fmtDate(s) : `${fmtDate(s)} – ${fmtDate(e)}`);
    add('Days', _fld(d, 'days_requested', 'daysRequested'));
    if (after.status) add('Status', before.status && before.status !== after.status ? `${before.status} → ${after.status}` : after.status);
    add('Note', d.note); add('Comment', after.comment);
  } else if (entry.action === 'db.balance.change') {
    const loc = _fld(after, 'loc') || _fld(before, 'loc');
    add('Store', loc ? (unpadLoc(loc) === OFFICE_LOC ? 'Above store' : storeLabelOf(loc)) : null);
    for (const x of entry.setups || []) add(_AUDIT_BUCKET_LABEL[x.bucket] || x.bucket, `${x.days} days given`);
    if (entry.before && entry.after) add('Change', balanceMoves(before, after).join(', '));
  } else if (entry.action === 'announcement.gm_send') {
    add('Title', after.title); add('Store', after.loc ? storeLabelOf(after.loc) : null);
    add('Sent by', (after.channels || []).map(c => ({ alert: 'Alert', email: 'Email' })[c] || c).join(' and '));
    add('Sent to', after.targetCount != null ? `${after.targetCount} ${after.targetCount === 1 ? 'manager' : 'managers'}` : null);
  } else {
    const a = _flattenAuditPayload(entry.before), b = _flattenAuditPayload(entry.after), opts = { nameOf, storeLabelOf };
    const show = (k, v) => /_date$|Date$/.test(k) && typeof v === 'string' ? fmtDate(v) : _fmtDiffVal(Array.isArray(v) && /_ids$|Ids$/.test(k) ? v.map(nameOf) : v, k, opts);
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if ((_AUDIT_SKIP.test(k) && !/_date$|Date$/.test(k)) || JSON.stringify(a[k]) === JSON.stringify(b[k]) || (_blank(a[k]) && _blank(b[k]))) continue;
      if (entry.before && entry.after && !(k in b)) continue; // only part of the record was logged: not a change
      const label = _AUDIT_FIELD_LABELS[k] || _humanizeAuditKey(k);
      add(label, _blank(a[k]) ? show(k, b[k]) : _blank(b[k]) ? `${show(k, a[k])} → none` : `${show(k, a[k])} → ${show(k, b[k])}`);
    }
  }
  for (const r of entry.related || []) add(r.label, r.text);
  add('Done on', auditDeviceName(entry.deviceInfo));
  return out;
}

// ============================================================================
// Reports follow-up (PM onboarding dispatch, owner-approved 2026-12-13, Rowan's scoping pass) --
// four items: (1) CSV/PDF export for Invite Status + Payroll Entry List, below, (2) At-Risk-of-
// Forfeiture promoted to its own report, (3) an admin-initiated-only audit export, (4) a Manager
// Response-Time report. #1/#2 are near-zero new logic -- pure {headers,rows} transforms over data
// these reports' own engine functions already compute, same convention as every other
// *ReportCsvRows function above.
// ============================================================================

// Invite Status export (item 1) -- mirrors AdminInviteStatusTab's own on-screen columns exactly,
// so the download can never show something the screen doesn't. `statusLabelOf` is caller-injected
// (views/time-off.js's own _INVITE_STATUS_LABEL) so this stays a pure data transform with no
// display-label table of its own, same dependency-injection convention every other CsvRows
// function in this file already uses for bucket/status labels.
export function inviteAcceptanceReportCsvRows(report, { statusLabelOf = (s) => s, locLabelOf = (l) => l, generatedAt = null } = {}) {
  const headers = ['Name', 'Email', 'Location', 'Role', 'Invited', 'Accepted', 'Last login', 'Status', 'Days since invite', 'Invite sent to'];
  const rows = (report?.rows || []).map(r => [
    r.name || '', r.email, r.loc ? locLabelOf(r.loc) : '', r.role || '',
    r.invitedAt ? String(r.invitedAt).slice(0, 10) : '',
    r.acceptedAt ? String(r.acceptedAt).slice(0, 10) : '',
    r.lastLogin ? String(r.lastLogin).slice(0, 10) : '',
    statusLabelOf(r.status), r.daysSinceInvite ?? '', r.invitedAt ? r.invitedTo || r.email : '',
  ]);
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// Payroll Entry List export (item 1) -- same grouping-free flat row shape as the on-screen list
// (AdminPayrollEntryTab groups by store for DISPLAY only; the export is one flat list, same
// convention timeOffDetailReportCsvRows already uses for its own on-screen-grouped-nothing flat
// export). `policies` reuses fmtDaysCount() (above, same file) so "Amount" reads in whatever unit
// (days/hours) the org's own display settings use -- never a hardcoded "days" label that could
// disagree with the screen.
//
// Real trailing-average hours (owner ask, 2026-12-14) -- `jobTitleCodeByPersonId`/
// `payBasisOverrides`/`jobCodeTable`/`avgHoursPerDayByPersonId` are all optional; omitted (every
// existing call site before this dispatch), nothing changes -- classifyAndAverage() always
// resolves to 'hourly'+'flat_no_history' with no override data to offer, so the Amount column is
// byte-identical to before. When they ARE supplied and a row's person is classified hourly with a
// real measured average on file, the Amount cell gets that real figure substituted via
// fmtDaysCount (unchanged, reused exactly as every other caller uses it) -- and, since a
// data-driven number must never look indistinguishable from the flat default (this repo's own
// standing rule), " (trailing avg)" is appended whenever the override actually changed what's
// displayed (i.e. the bucket's effective display unit is hours -- in days mode the override has
// no visible effect, so nothing is appended).
// `roleByPersonId` (owner ask, 2026-12-14/15: JTC + Job Title columns) -- optional Map(personId
// -> role); omitted, every row's job-title resolution behaves exactly as if no role were on file
// (the supervisor-and-above fallback simply never fires), so every pre-existing call site is
// unaffected. See resolveJobTitleDisplay() (time-off-grants.js) for the one shared resolution
// rule this and every other report's CsvRows builder below reuse.
export function payrollManualEntryListCsvRows(list, {
  nameOf = (id) => id, storeLabelOf = (loc) => loc, bucketLabelOf = (b) => b, policies = null, generatedAt = null,
  jobTitleCodeByPersonId = null, payBasisOverrides = null, jobCodeTable = undefined, avgHoursPerDayByPersonId = null,
  roleByPersonId = null,
} = {}) {
  const headers = ['Name', 'Location', 'Type', 'Amount', 'Start', 'End', 'Requested', 'JTC', 'Job Title'];
  const rows = (list?.rows || []).map(r => {
    const { policies: effPolicies, source } = classifyAndAverage({
      personId: r.personId, bucket: r.bucket, jobTitleCode: jobTitleCodeByPersonId?.get(r.personId),
      payBasisOverrides, jobCodeTable, avgHoursPerDayByPersonId, policies,
    });
    let amount = r.daysRequested != null ? fmtDaysCount(r.daysRequested, effPolicies, r.bucket) : '';
    if (source === 'trailing_avg' && displayUnitLabel(effPolicies, r.bucket) === 'hrs') amount += ' (trailing avg)';
    const { jtc, jobTitle } = resolveJobTitleDisplay({
      jobTitleCode: jobTitleCodeByPersonId?.get(r.personId), jobCodeTable, role: roleByPersonId?.get(r.personId),
    });
    return [
      nameOf(r.personId), r.loc ? storeLabelOf(r.loc) : 'District/patch', bucketLabelOf(r.bucket),
      amount, r.startDate, r.endDate, r.requestedAt ? String(r.requestedAt).slice(0, 10) : '',
      jtc || '', jobTitle || '',
    ];
  });
  if (list?.periodStart) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Pay period: ${list.periodStart} – ${list.periodEnd || '(open)'}`, ...Array(headers.length - 1).fill('')]);
  }
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// ============================================================================
// At-Risk-of-Forfeiture report (item 2) -- standalone promotion of timeOffUtilizationReport()'s
// own `atRisk`/`atRiskCount`/`carryoverRule`/`carryoverCapDays` fields, which already existed and
// were already exported to the Balances Report's CSV -- they were just never a report of their
// own, only a collapsed banner + "View people" toggle inside Balances Report. No new math here at
// all, per the dispatch's own "near-zero new logic" framing -- this is purely a {headers,rows}
// view of data timeOffUtilizationReport() (above, same file) already computed.
// ============================================================================
const _CARRYOVER_RULE_LABEL = { use_it_or_lose_it: 'Use-it-or-lose-it', capped_carryover: 'Capped carryover', unlimited_carryover: 'Unlimited carryover' };
// `jobTitleCodeByPersonId`/`jobCodeTable`/`roleByPersonId` (owner ask, 2026-12-14/15) -- all
// optional; omitted, every pre-existing call site behaves byte-identical (JTC/Job Title blank).
export function timeOffAtRiskReportCsvRows(report, {
  nameOf = (id) => id, storeLabelOf = (loc) => loc, generatedAt = null,
  jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null,
} = {}) {
  const headers = ['Name', 'Location', 'Available (days)', 'At risk (days)', 'JTC', 'Job Title'];
  const atRisk = report?.atRisk || [];
  const rows = atRisk.map(p => {
    const { jtc, jobTitle } = resolveJobTitleDisplay({
      jobTitleCode: jobTitleCodeByPersonId?.get(p.personId), jobCodeTable, role: roleByPersonId?.get(p.personId),
    });
    return [
      nameOf(p.personId), p.loc ? storeLabelOf(p.loc) : 'District/patch',
      Number((p.available || 0).toFixed(1)), Number(p.atRiskDays.toFixed(1)), jtc || '', jobTitle || '',
    ];
  });
  rows.push(['TOTAL', '', '', Number(atRisk.reduce((s, p) => s + p.atRiskDays, 0).toFixed(1)), '', '']);
  const ruleNote = report?.carryoverRule === 'capped_carryover' && report?.carryoverCapDays != null
    ? `${_CARRYOVER_RULE_LABEL.capped_carryover} -- capped at ${report.carryoverCapDays} day(s)`
    : (_CARRYOVER_RULE_LABEL[report?.carryoverRule] || report?.carryoverRule || '');
  rows.push(Array(headers.length).fill(''));
  rows.push([`Carryover rule: ${ruleNote}`, ...Array(headers.length - 1).fill('')]);
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// ============================================================================
// Admin-action audit export (item 3) -- "admin-initiated actions only... scoped by the existing
// location-tier picker and a date range." time_off_audit_log has no actor-ROLE column at all --
// every row's actor_id is simply auth.uid() of whoever called the write path
// (schema-time-off.sql's own "self insert" policy reads `actor_id = auth.uid() or actor_id is
// null`), so the ACTION STRING is the only real signal for "who could have done this" -- measured
// directly against every writeTimeOffAuditLog() call site in src/lib/supabase.js (and the two DB
// triggers that write account.*/exception.* rows themselves). Exactly three actions are reachable
// ONLY from the employee's own Request form / draft autosave: request.submit, request.draft_save,
// request.draft_expired. Everything else in _AUDIT_ACTION_LABEL above -- approvals, denials,
// reopens, overrides (request.override_approve / request.approve_bucket_override), manual balance
// adjustments (balance.adjust), auto-grant applications (balance.auto_grant), holiday/retroactive
// staged awards (request.award), balance-change decisions, admin-access grants/revokes, account
// status changes, sync-exception dismissals, and every routing/policy/blackout/benefit-tier
// settings edit -- is written ONLY from an admin- or approver-only surface, never the plain
// employee flow, so it counts as admin-initiated by construction. 'request.cancel' is the one
// action reachable from EITHER side (My Time Off's own Cancel button, or an admin cancelling
// someone else's pending request) -- split by actor-vs-subject, same convention
// timeOffDetailReport()'s own `cancelledBySelf` already uses.
// ============================================================================
const _SELF_SERVICE_AUDIT_ACTIONS = new Set(['request.submit', 'request.draft_save', 'request.draft_expired']);
export function isAdminInitiatedAuditEntry(entry, subjectPersonId = null) {
  if (!entry) return false;
  if (_SELF_SERVICE_AUDIT_ACTIONS.has(entry.action)) return false;
  if (entry.action === 'request.cancel') {
    // No subject on file to compare against (request.cancel's own payload carries nothing --
    // see cancelTimeOffRequest()) -- never silently hide it; show it and let a human judge.
    if (!subjectPersonId) return true;
    return entry.actorId !== subjectPersonId;
  }
  return true;
}

// Pure: time_off_audit_log rows -> admin-initiated-only rows, scoped the SAME way every other
// Reports tab in this file is (scopeLocs/scopePersonId from the shared scope card) plus a date
// range. `requests`/`roster` are the already-loaded arrays every other report here reads (never a
// new query) -- used only to resolve a SUBJECT and a LOCATION for the action types whose own
// before/after payload doesn't carry one: request.cancel has no payload at all;
// balance.adjust/balance.auto_grant and admin.grant/revoke/account.* carry a person but no loc.
export function timeOffAdminActionReport({ auditLog = [], requests = [], roster = [], scopeLocs = null, scopePersonId = null, dateFrom = null, dateTo = null } = {}) {
  const requestById = new Map();
  for (const r of requests) { if (r?.id) requestById.set(r.id, { personId: r.personId || null, loc: r.loc ? unpadLoc(r.loc) : null }); }
  const rosterLocByPersonId = new Map();
  for (const r of roster) { if (r?.personId && r.loc) rosterLocByPersonId.set(r.personId, unpadLoc(r.loc)); }

  const enriched = tidyAuditLog(auditLog || []).map(entry => {
    let subjectId = auditEntrySubjectPersonId(entry);
    const req = requestById.get(entry.targetId);
    if (!subjectId && req) subjectId = req.personId;
    const directLoc = _fld(entry.before, 'loc') || _fld(entry.after, 'loc');
    let loc = directLoc ? unpadLoc(directLoc) : null;
    if (!loc && req) loc = req.loc;
    if (!loc && subjectId && rosterLocByPersonId.has(subjectId)) loc = rosterLocByPersonId.get(subjectId);
    return { ...entry, subjectId, loc };
  });

  const rows = enriched
    .filter(e => isAdminInitiatedAuditEntry(e, e.subjectId))
    .filter(e => !dateFrom || String(e.createdAt || '').slice(0, 10) >= dateFrom)
    .filter(e => !dateTo || String(e.createdAt || '').slice(0, 10) <= dateTo)
    .filter(e => {
      if (scopePersonId) return e.subjectId === scopePersonId;
      if (scopeLocs) return inReportScope(e.loc, scopeLocs);
      return true;
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return { count: rows.length, rows };
}

// Pure: a timeOffAdminActionReport() result -> {headers, rows}. Reuses timeOffAuditEntrySummary/
// timeOffAuditCompactChange (never a second summary renderer) for "What changed", same fallback
// order AdminAuditLogTab's own on-screen row already uses.
export function timeOffAdminActionReportCsvRows(report, { nameOf = (id) => id, storeLabelOf = (loc) => loc, generatedAt = null } = {}) {
  const headers = ['When', 'Admin / approver', 'Action', 'Subject', 'Location', 'What changed'];
  const rows = (report?.rows || []).map(e => [
    e.createdAt ? new Date(e.createdAt).toLocaleString() : '',
    e.actorId ? nameOf(e.actorId) : 'System (automated)',
    auditActionLabel(e.action),
    e.subjectId ? nameOf(e.subjectId) : '',
    e.loc ? storeLabelOf(e.loc) : '',
    timeOffAuditEntrySummary(e, { nameOf, storeLabelOf, fmtDate: (d) => d }) || auditActionLabel(e.action),
  ]);
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// ============================================================================
// Manager Response-Time report (item 4) -- time-to-decision (request created -> approved/
// denied), grouped by the approver who actually made the call. Built directly on
// timeOffDetailReport()'s own already-joined rows (requestedAt/decidedAt/decidedByActorId come
// from that function's own request<->audit-log join, above) rather than a second join of its
// own, so this can never disagree with Detail/Payroll Entry on who decided what or when. Only
// rows with a REAL recorded decision count -- pending (nothing decided yet) and cancelled (no
// approver decision at all) are excluded by the statusFilter below, and any row still missing
// either timestamp, or whose pair somehow resolves to a negative turnaround (a backfilled/bad
// timestamp), is dropped rather than silently counted as a 0-hour turnaround.
// ============================================================================
function _median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
export function managerResponseTimeReport({ requests = [], auditLog = [], scopeLocs = null, scopePersonId = null, slowHoursThreshold = 72 } = {}) {
  const detail = timeOffDetailReport({ requests, auditLog, scopeLocs, scopePersonId, statusFilter: ['approved', 'denied'] });
  const decided = detail.rows
    .filter(r => r.decidedByActorId && r.requestedAt && r.decidedAt)
    .map(r => ({ ...r, turnaroundHours: (new Date(r.decidedAt) - new Date(r.requestedAt)) / 3600000 }))
    .filter(r => Number.isFinite(r.turnaroundHours) && r.turnaroundHours >= 0);

  const byApproverMap = new Map();
  for (const r of decided) {
    const cur = byApproverMap.get(r.decidedByActorId) || { approverId: r.decidedByActorId, hours: [], slowCount: 0 };
    cur.hours.push(r.turnaroundHours);
    if (r.turnaroundHours > slowHoursThreshold) cur.slowCount++;
    byApproverMap.set(r.decidedByActorId, cur);
  }
  const byApprover = [...byApproverMap.values()].map(g => ({
    approverId: g.approverId, count: g.hours.length,
    avgHours: g.hours.reduce((s, hrs) => s + hrs, 0) / g.hours.length,
    medianHours: _median(g.hours), maxHours: Math.max(...g.hours), slowCount: g.slowCount,
  })).sort((a, b) => b.avgHours - a.avgHours);

  const allHours = decided.map(r => r.turnaroundHours);
  return {
    slowHoursThreshold, count: decided.length,
    overallAvgHours: allHours.length ? allHours.reduce((s, hrs) => s + hrs, 0) / allHours.length : null,
    overallMedianHours: allHours.length ? _median(allHours) : null,
    byApprover, rows: decided,
  };
}

// `jobTitleCodeByPersonId`/`jobCodeTable`/`roleByPersonId` (owner ask, 2026-12-14/15) -- resolved
// for the APPROVER (g.approverId, this report's own identity column), not the requester -- all
// optional; omitted, every pre-existing call site behaves byte-identical (JTC/Job Title blank).
export function managerResponseTimeReportCsvRows(report, {
  nameOf = (id) => id, generatedAt = null,
  jobTitleCodeByPersonId = null, jobCodeTable = undefined, roleByPersonId = null,
} = {}) {
  const n1 = x => Number((x || 0).toFixed(1));
  const headers = ['Approver', 'Requests decided', 'Avg turnaround (hrs)', 'Median turnaround (hrs)', 'Slowest (hrs)', `Slower than ${report?.slowHoursThreshold ?? 72}h`, 'JTC', 'Job Title'];
  const rows = (report?.byApprover || []).map(g => {
    const { jtc, jobTitle } = resolveJobTitleDisplay({
      jobTitleCode: jobTitleCodeByPersonId?.get(g.approverId), jobCodeTable, role: roleByPersonId?.get(g.approverId),
    });
    return [nameOf(g.approverId), g.count, n1(g.avgHours), n1(g.medianHours), n1(g.maxHours), g.slowCount, jtc || '', jobTitle || ''];
  });
  rows.push(['TOTAL / overall', report?.count ?? 0, n1(report?.overallAvgHours), n1(report?.overallMedianHours), '', '', '', '']);
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// ============================================================================
// Overlapping Absences (coverage-risk report, cheap version -- owner's "let's SEE the plan"
// follow-up to Rowan's store-level coverage-risk pitch, 2026-12-13). Deliberately named
// "Overlapping Absences", not "Coverage Gaps" -- `storeCoverageStatus`/`computeCoverageGaps`
// elsewhere in this file already own that name for an unrelated concept (approval-routing
// coverage: whether a store has a live approver assigned), not staffing. This is the cheap half
// of the two options presented: flags a (store, day) where 2+ people are APPROVED off at once,
// using only time_off_requests TimeOffPanel already loads -- no LifeLenz schedule join, no new
// query. The bigger, schedule-aware version (does the store actually have ENOUGH people
// scheduled that day, not just "more than one person is out") stays a follow-on, not built here.
//
// Forward-looking by design (a planning tool, not a history report): defaults to today..+90 days
// rather than all-time, since an overlap that already happened is no longer something anyone can
// act on. `dateFrom`/`dateTo` override the window the same way timeOffAdminActionReport's do.
// `minOverlap` (default 2) is the flag threshold -- a single person off is normal, not a risk.
//
// Only 'approved' requests count -- 'pending' isn't a confirmed absence yet (same reasoning
// managerResponseTimeReport's statusFilter uses), so a flagged day here is never a false alarm
// building up during the approval process.
//
// scopePersonId is accepted for signature symmetry with every other Reports function (so
// AdminReportsTab's shared scope wiring needs no special case), but a single person can never
// overlap with only themselves -- the UI tab shows an explanatory message rather than an empty
// table when Individual tier is selected.
export function overlappingAbsencesReport({ requests = [], scopeLocs = null, scopePersonId = null, dateFrom = null, dateTo = null, minOverlap = 2, now = new Date() } = {}) {
  const from = dateFrom || dKey(now);
  const to = dateTo || dKey(addD(now, 90));
  if (scopePersonId) return { minOverlap, dateFrom: from, dateTo: to, flaggedDays: [], byStore: [], count: 0 };

  const scoped = requests.filter(r => {
    if (r.status !== 'approved' || !r.loc) return false;
    if (scopeLocs && !scopeLocs.includes(unpadLoc(r.loc))) return false;
    return r.endDate >= from && r.startDate <= to;
  });

  // (loc, date) -> the people off that day. Clamped to the window so a request that started
  // before `from` or runs past `to` only contributes the days actually inside it.
  const byLocDate = new Map();
  for (const r of scoped) {
    const loc = unpadLoc(r.loc);
    const start = r.startDate < from ? from : r.startDate;
    const end = r.endDate > to ? to : r.endDate;
    let d = start;
    let guard = 0; // a corrupt row (endDate before startDate, or a years-long span) must not hang this loop
    while (d <= end && guard++ < 366) {
      const key = `${loc}|${d}`;
      if (!byLocDate.has(key)) byLocDate.set(key, { loc, date: d, personIds: [] });
      byLocDate.get(key).personIds.push(r.personId);
      d = dKey(addD(`${d}T00:00:00`, 1));
    }
  }

  const flaggedDays = [...byLocDate.values()]
    .filter(g => g.personIds.length >= minOverlap)
    .sort((a, b) => a.date === b.date ? a.loc.localeCompare(b.loc) : a.date.localeCompare(b.date));

  const byStoreMap = new Map();
  for (const g of flaggedDays) {
    const cur = byStoreMap.get(g.loc) || { loc: g.loc, flaggedDayCount: 0, maxOverlap: 0 };
    cur.flaggedDayCount++;
    cur.maxOverlap = Math.max(cur.maxOverlap, g.personIds.length);
    byStoreMap.set(g.loc, cur);
  }
  const byStore = [...byStoreMap.values()].sort((a, b) => b.maxOverlap - a.maxOverlap || b.flaggedDayCount - a.flaggedDayCount);

  return { minOverlap, dateFrom: from, dateTo: to, flaggedDays, byStore, count: flaggedDays.length };
}

export function overlappingAbsencesReportCsvRows(report, { nameOf = (id) => id, storeLabelOf = (loc) => loc, generatedAt = null } = {}) {
  const headers = ['Store', 'Date', 'People off', 'Names'];
  const rows = (report?.flaggedDays || []).map(g => [
    storeLabelOf(g.loc), g.date, g.personIds.length, g.personIds.map(nameOf).join(', '),
  ]);
  if (generatedAt) {
    rows.push(Array(headers.length).fill(''));
    rows.push([`Generated: ${generatedAt}`, ...Array(headers.length - 1).fill('')]);
  }
  return { headers, rows };
}

// "Reports to" for a store-level person (owner ask, 2026-12-19: "include their GM, and for stores
// where Ashley is supervisor, note Ashley as supervisor, then Ashley as OM"). Built from the same
// org maps the rest of the app reads (supervisor patches, OM groups, DO groups) plus the store's GM
// from the roster, so it is complete even where staff_assignments has no store rows. A person who
// holds two rungs (supervisor and OM of the same store) appears at both. The person themselves is
// left out (a GM's own card starts at their supervisor). Display only: who approves a request is
// decided by the approval rules, not this.
export function reportingChainForStore(loc, roster = [], { excludeName = null } = {}) {
  const l = loc == null ? '' : unpadLoc(String(loc));
  if (!l || l === OFFICE_LOC) return [];
  const norm = v => String(v || '').trim().toLowerCase();
  const groupOf = groups => (Object.entries(groups || {}).find(([, locs]) => (locs || []).map(x => unpadLoc(String(x))).includes(l)) || [])[0] || null;
  const gm = (roster || []).filter(r => r && r.role === 'gm' && r.loc != null && unpadLoc(String(r.loc)) === l)
    .sort((a, b) => (b.personId ? 1 : 0) - (a.personId ? 1 : 0))[0];
  const chain = [];
  if (gm) chain.push({ person: gm.name, role: 'gm' });
  const sup = supervisorOf(l);
  if (sup) chain.push({ person: sup, role: 'area_supervisor' });
  const om = groupOf(omGroups());
  if (om) chain.push({ person: om, role: 'om' });
  const dOp = groupOf(doGroups());
  if (dOp) chain.push({ person: dOp, role: 'do' });
  return excludeName ? chain.filter(c => norm(c.person) !== norm(excludeName)) : chain;
}

// Time Off's first balance year (owner, 2026-12-19: "2026 is not being used"). Every "current
// year" balance view uses timeOffCurrentYear(), which is never earlier than this; from 2027 on
// it is simply the calendar year.
export const TIME_OFF_FIRST_YEAR = 2027;
export function timeOffCurrentYear(now = new Date()) {
  return Math.max(now.getFullYear(), TIME_OFF_FIRST_YEAR);
}

// The line under a balance (run-through, 2026-12-23). It said "Resets Jan 1 -- unused days are forfeited" with no year. Everyone's first balances are
// for 2027, so a person signing in during the last week of December 2026 read that as losing them within days. Always name the year.
export function balanceCarryoverNote(policies, year) {
  if (!policies) return null;
  if (policies.carryoverRule === 'unlimited_carryover') return `For ${year}. Carries over, no cap.`;
  if (policies.carryoverRule === 'capped_carryover') {
    const cap = policies.carryoverCapDays;
    return `For ${year}. Carries over up to ${cap ?? '—'} day${cap === 1 ? '' : 's'}.`;
  }
  return `For ${year}. Use by Dec 31, ${year}; unused days are forfeited.`;
}

// ── Time Off notice text (owner, 2026-12-21, after the first live phone test) ─────────────────
// The email and bell text for a Time Off event used to be one line ("Maria Chen · 2027-01-21"). Owner: "you can
// also offer more info such as balances and time off history or at least current history". These build the detail
// as short lines joined with "\n": the bell renders them with white-space: pre-line, and send-push turns them into
// <br> in the email. Pure: every number is passed in by the caller, nothing is fetched here.
const _NOTICE_LABEL = { vacation: 'Vacation', pto: 'PTO', unpaid: 'Unpaid', holiday: 'Holiday' };
function _noticeDate(iso) {
  return new Date(String(iso).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
export function noticeRange(start, end) {
  if (!start) return '';
  if (!end || end === start) return _noticeDate(start);
  if (String(start).slice(0, 4) === String(end).slice(0, 4)) {
    const md = new Date(String(start).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return `${md} – ${_noticeDate(end)}`;
  }
  return `${_noticeDate(start)} – ${_noticeDate(end)}`;
}
// Current and upcoming time off for one person (ends today or later, pending or approved), soonest first, excluding
// `excludeId` (the request the notice is about).
export function upcomingTimeOffFor(requests = [], personId, { today, excludeId = null, limit = 3 } = {}) {
  const t = today || dKey(new Date());
  return (requests || [])
    .filter(r => r && r.personId === personId && r.id !== excludeId && (r.status === 'pending' || r.status === 'approved') && String(r.endDate || r.startDate || '') >= t)
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)))
    .slice(0, limit);
}
// mode 'request' (to the approver): who/store, type + dates + amount, balance now and if approved, other current and
// upcoming time off, note. mode 'decision' (to the requester): type + dates + amount, what is left, the bucket note
// and the approver's comment.
export function timeOffNoticeDetail({
  mode = 'request', who = null, storeLabel = null, bucket, startDate, endDate, days = null,
  balanceNow = null, balanceAfter = null, policies = null, others = null, note = null, comment = null, extra = null,
} = {}) {
  const label = _NOTICE_LABEL[bucket] || bucket || 'Time off';
  const lines = [];
  if (mode === 'request' && who) lines.push(storeLabel ? `${who} · ${storeLabel}` : who);
  const amount = days != null && Number(days) > 0 ? ` (${fmtDaysCount(Number(days), policies, bucket)})` : '';
  if (startDate) lines.push(`${label}: ${noticeRange(startDate, endDate)}${amount}`);
  if (bucket !== 'unpaid') {
    if (mode === 'request' && balanceNow != null) {
      lines.push(`${label} balance: ${fmtDaysAmount(balanceNow, policies, bucket)} now` + (balanceAfter != null ? `, ${fmtDaysAmount(balanceAfter, policies, bucket)} if approved` : ''));
    } else if (mode === 'decision' && balanceAfter != null) {
      lines.push(`${label} left: ${fmtDaysAmount(balanceAfter, policies, bucket)}`);
    }
  }
  if (extra) lines.push(String(extra));
  if (mode === 'request' && Array.isArray(others)) {
    lines.push(others.length
      ? 'Also on file: ' + others.map(r => `${_NOTICE_LABEL[r.bucket] || r.bucket} ${noticeRange(r.startDate, r.endDate)} (${r.status})`).join('; ')
      : 'No other time off on file.');
  }
  const clip = s => { const t = String(s).trim(); return t.length > 200 ? t.slice(0, 197) + '…' : t; };
  if (note && String(note).trim()) lines.push(`Note: ${clip(note)}`);
  if (comment && String(comment).trim()) lines.push(`Comment: ${clip(comment)}`);
  return lines.join('\n');
}

// Print / CSV / PDF rows for the Sync Exceptions report (owner ask, 2026-12-31): the same people the screen
// shows, one row each, with the section they are in and what is being asked. Text helpers come from the view.
export function syncExceptionsReportRows({ newOrEligible = [], flaggedInactive = [], eligChangeRows = [] } = {},
  { storeLabelOf = l => String(l), reasonOf = () => '', matchOf = () => '', changeOf = () => '', note = '' } = {}) {
  const store = l => (l ? storeLabelOf(l) : 'District/patch');
  const plain = t => String(t || '').replace(/\s*→\s*/g, ' to '); // the PDF font has no arrow
  return {
    headers: ['Section', 'Name', 'Store', 'Why they are listed', 'Suggested match', 'Time Off login'],
    rows: [
      ...newOrEligible.map(r => ['New, no login', r.name, store(r.loc), plain(reasonOf(r)), matchOf(r), 'No']),
      ...flaggedInactive.map(r => ['Left, login still on', r.name, store(r.loc), plain(reasonOf(r)), matchOf(r), 'Yes']),
      ...eligChangeRows.map(({ row, events }) => ['Role change (information only)', row.name, store(row.loc),
        plain(events.map(changeOf).join('; ')), '', row.personId ? 'Yes' : 'No']),
      ...(note ? [['Note', '', '', note, '', '']] : []),
    ],
  };
}
