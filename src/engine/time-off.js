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
import { unpadLoc } from '../constants.js';
import { DEFAULT_ROLES } from './permissions.js';
import { currentHolderOfTarget, AssignmentCycleError } from './assignment-graph.js';

const _key = s => String(s == null ? '' : s).trim();
const _normName = s => _key(s).toLowerCase().replace(/\s+/g, ' ');

export function roleLevel(roleId) {
  const r = DEFAULT_ROLES.find(r => r.id === roleId);
  return r ? r.level : null;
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
//   - `lifelenzRoster` -- LifeLenz's own manager-tier roster snapshot (name/job title/status).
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
//            lifelenzStatus }], one row per distinct person, loc = their current store (for a
// store-level role) or null (for AS/OM/DO, whose scope is a set of stores, not one store).
export function buildEligibleRoster({
  profiles = [], staffAssignments = [], lifelenzRoster = [], lifelenzContact = [], asOfDate = new Date(),
} = {}) {
  const byKey = new Map(); // dedup key -> row

  const contactByPersonKey = new Map();
  for (const c of lifelenzContact) contactByPersonKey.set(_key(c.personKey), c);
  const rosterByPersonKey = new Map();
  for (const r of lifelenzRoster) rosterByPersonKey.set(_key(r.personKey), r);
  const rosterByName = new Map(); // normalized full_name -> roster row, for profiles with no person_key match
  for (const r of lifelenzRoster) if (r.fullName) rosterByName.set(_normName(r.fullName), r);

  function upsert(key, patch) {
    const existing = byKey.get(key) || { key, provenance: new Set() };
    byKey.set(key, { ...existing, ...patch, provenance: existing.provenance });
    if (patch.__source) byKey.get(key).provenance.add(patch.__source);
  }

  // 1) Profiles -- anyone who can already log in. Eligible roles only (store/district/patch
  // manager tiers); 'admin'/'owner' excluded on purpose -- they bypass Time Off Admin entirely
  // per the owner's own "my primary role should simply remain able to access everything" and
  // don't need a balance row of their own to use the app.
  const ELIGIBLE_ROLES = new Set(['vp', 'do', 'om', 'area_supervisor', 'gm', 'sm_am_dm', 'manager']);
  for (const p of profiles) {
    if (!ELIGIBLE_ROLES.has(p.role)) continue;
    const key = p.person ? `person:${_key(p.person)}` : `profile:${p.id}`;
    const matchedRoster = (p.person && rosterByPersonKey.get(_key(p.person)))
      || (p.name && rosterByName.get(_normName(p.name)));
    const matchedContact = p.person ? contactByPersonKey.get(_key(p.person)) : null;
    upsert(key, {
      personId: p.id, personKey: p.person || null, name: p.name || p.email || '(unnamed)',
      email: matchedContact?.email || p.email || null, phone: matchedContact?.cellPhone || null,
      role: p.role, loc: p.accessible_locs && p.accessible_locs.length === 1 ? unpadLoc(p.accessible_locs[0]) : null,
      lifelenzStatus: matchedRoster?.status || null, __source: 'profile',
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
      __source: 'staff_assignment',
    });
    if (matchedRoster) upsert(key, { __source: 'lifelenz' });
  }

  // 3) LifeLenz roster rows that matched nobody above yet -- a manager-tier person active in
  // LifeLenz who hasn't logged into Meridian and has no staff_assignments row (brand-new hire,
  // or an assignment nobody has entered yet). Listed as lifelenz-only; the Sync Exceptions
  // "new or possibly eligible" flow is exactly what surfaces these for an invite.
  for (const r of lifelenzRoster) {
    const key = `person:${_key(r.personKey)}`;
    if (byKey.has(key)) continue;
    const matchedContact = contactByPersonKey.get(_key(r.personKey));
    upsert(key, {
      personId: null, personKey: r.personKey, name: r.fullName || r.personKey,
      email: matchedContact?.email || null, phone: matchedContact?.cellPhone || null,
      role: null, loc: unpadLoc(r.loc), lifelenzStatus: r.status, __source: 'lifelenz',
    });
  }

  return [...byKey.values()].map(row => {
    const provenance = [...row.provenance].sort(); // ['lifelenz'] | ['staff_assignment'] | ['lifelenz','profile'] | ...
    const hasLifelenz = provenance.includes('lifelenz');
    const hasAssignment = provenance.includes('staff_assignment') || provenance.includes('profile');
    return {
      key: row.key, personId: row.personId || null, personKey: row.personKey || null,
      name: row.name, email: row.email || null, phone: row.phone || null, role: row.role || null,
      loc: row.loc ?? null, lifelenzStatus: row.lifelenzStatus || null,
      provenance: (hasLifelenz && hasAssignment) ? 'both' : hasLifelenz ? 'lifelenz' : 'staff_assignment',
      sources: provenance,
    };
  }).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

// ============================================================================
// Approval chain resolution (owner decision, 2026-12-05): person_id override > loc override >
// the reports-to graph (for district/patch-tier requesters, per schema-time-off.sql's header) >
// the org-wide default (loc=null, person_id=null rows in routingRows).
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
export function resolveApprovalChain({ personId, loc, routingRows = [], personKey = null, staffAssignments = [], asOfDate = new Date() }) {
  const personRows = routingRows.filter(r => r.personId && r.personId === personId);
  if (personRows.length) return sortChainRows(personRows);

  if (loc) {
    const locRows = routingRows.filter(r => !r.personId && r.loc && unpadLoc(r.loc) === unpadLoc(loc));
    if (locRows.length) return sortChainRows(locRows);
  } else if (personKey) {
    const overseerKey = nextOverseerOf({ personKey, asOfDate, staffAssignments });
    if (overseerKey) return [{ stepOrder: 1, approverPersonId: null, approverPersonKey: overseerKey, escalateAfterHours: null }];
  }

  const orgRows = routingRows.filter(r => !r.personId && !r.loc);
  return sortChainRows(orgRows);
}

function sortChainRows(rows) {
  return rows
    .slice()
    .sort((a, b) => a.stepOrder - b.stepOrder)
    .map(r => ({ stepOrder: r.stepOrder, approverPersonId: r.approverPersonId, approverPersonKey: null, escalateAfterHours: r.escalateAfterHours }));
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

export function blackoutConflicts({ startDate, endDate, loc, blackoutRows = [] }) {
  if (!startDate || !endDate) return [];
  return blackoutRows.filter(b => {
    if (b.loc && loc && unpadLoc(b.loc) !== unpadLoc(loc)) return false;
    return b.startDate <= endDate && b.endDate >= startDate;
  });
}

export function daysRequested(startDate, endDate) {
  if (!startDate || !endDate) return 0;
  const s = new Date(startDate + 'T00:00:00Z'), e = new Date(endDate + 'T00:00:00Z');
  if (isNaN(+s) || isNaN(+e) || e < s) return 0;
  return Math.round((e - s) / 86400000) + 1;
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
