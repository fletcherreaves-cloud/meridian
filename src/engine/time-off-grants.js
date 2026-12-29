// @ts-nocheck
import { DEFAULT_ROLES } from './permissions.js';
// ── Time Off auto grant-calculation engine (owner ask, 2026-12-06) ───────────────────────────────
// Pure logic only -- no Supabase I/O here, same engine/lib split as src/engine/time-off.js. Given a
// person's LifeLenz job-title code and their hire/promotion date, computes the VACATION + PTO
// ENTITLEMENT (not a balance row -- see applyAutoGrant in src/lib/supabase.js for how this becomes
// one) that should exist as of Jan 1 of the current eligibility year, per the real 2027 Manager
// Benefit Guide the owner read and relayed verbatim (page cites below are the owner's own
// extraction, treated as ground truth).
//
// ── Policy (verbatim from the manual) ─────────────────────────────────────────────────────────────
// Vacation + PTO entitlement by job-title code:
//   Certified Shift Manager (JTC 647)                                   -- 1 week after 1yr, 2 PTO
//   Hourly Assistant & Department Manager (JTC 10001, 10002)            -- 1 week after 1yr, 3 PTO
//   Salaried Assistant Mgr, FT/Open Availability (JTC 845, 846, 847)    -- 1wk/1yr, 2wk/5yr, 3 PTO
//   General Manager & Area Supervisor, Dept 30 (JTC 045, 541, 641)      -- 2 weeks annually, 5 PTO
// All "not to be accumulated" (use-it-or-lose-it) -- that's the carryover answer, already modeled
// by time_off_policies.carryover_rule; this engine only computes the GRANT amount, never carryover.
//
// Eligibility timing (page 5, exact quote): "Eligible employees are granted vacation days the
// following year of hire or promotion date which they are granted vacation." Example: hired/
// promoted 03/01/2024 -> eligible effective 01/01/2025 -> full bank on 1/1/2025. Same rule for PTO
// (page 8). NO proration by month-of-hire anywhere -- hired January or December of year N, same
// full allotment on Jan 1 of year N+1. A binary "completed a calendar year of service" gate, not a
// fractional one. Do NOT add month-of-hire proration here -- it would contradict the real policy
// (the only proration in the real document is a leave-of-absence taken DURING the accrual year,
// which this engine deliberately does not model -- see the PR body for why that's a separate,
// optional item).
//
// ✅ RECONCILED 2026-12-13 against the "2027 MCDOK Manager Benefit Guide" PDF (owner-supplied,
// described as containing "updated revisions"). Verdict: no numeric change needed anywhere in
// GRANT_TABLE_BY_JOB_CODE -- every vacation-schedule step, PTO-days figure, and the GM/AS-only
// 3-holiday allotment in the new PDF matches what's already coded here exactly. The one thing
// worth recording is the owner's own clarification of the Jan-1 timing above (live, verbatim,
// 2026-12-13): "every reference to vacation and pto belong[s] eligible after 1 year of service
// plays out like this. They will [be] awarded their pto, regardless of their start date or
// promotion date[,] at the beginning of the year on Jan 1." That is exactly the
// `yearsOfService = asOfYear - hireYear` cliff this file already implements (see the comment
// block above and `not_yet_eligible`/eligible branches below) -- confirming existing behavior,
// not changing it. He also flagged a related policy, NOT yet found anywhere in the PDF text
// itself and NOT modeled anywhere in this app: "if they take the time prior to being officially
// eligible and quit prior to that time, then the paid time [is] deducted from their final check."
// That is a PAYROLL-side clawback on termination, outside anything Meridian computes or stores --
// this engine's own `enforce_time_off_balance()` gate (see time-off.js) already keeps entitlement
// at 0 until the Jan-1 cliff, so the scenario can only arise from a manual admin balance override
// (`balance.adjust`) predating eligibility, not from anything this file's math would produce on
// its own. Flagged here for the record, not built -- there is no Meridian-side feature request
// behind it yet. Full reconciliation (including two PDF items -- Shoe Benefit and Bereavement Pay,
// real benefits but outside this engine's vacation/PTO/holiday scope -- plus an internal $-amount
// inconsistency found in the PDF itself) is in
// memory/finding-benefit-guide-reconciliation-2026-12-13.md.
//
// ── JTC confirmation (measured, not guessed) ──────────────────────────────────────────────────────
// Service-role read against live `lifelenz_employee_roster.job_title_code`, 2026-12-06 (1924 rows
// total): 00647 (289 rows), 10001 (11), 10002 (2), 00846 (1), 00045 (1), 00641 (27) are all REAL,
// LIVE codes held by at least one real employee today. 00845, 00847, 00541 are NOT present in any
// of the 1924 live rows (0 occurrences each) -- they are included below anyway, because they are
// the manual's own stated codes for the exact same named tier a confirmed sibling code (00846 for
// the Salaried Assistant Manager tier, 00045 for the GM/AS Dept-30 tier) already proves is real and
// parsed correctly by this pull, not fabricated -- but this is NOT independent confirmation that
// those three specific codes exist in production, and is flagged as such here and in the PR body
// per this repo's "don't guess at a JTC you can't confirm, state what you measured" standing rule.
// `unconfirmedLive: true` marks exactly those three.
//
// `vacationSchedule` is a list of {afterYears, weeks} tiers; the richest tier whose afterYears is
// <= the person's completed years of service wins (so a 1wk/1yr + 2wk/5yr code correctly resolves
// to 2 weeks once yearsOfService >= 5, not re-adds the 1-week tier on top).
//
// Assumption flagged, not measured: "1 week" of vacation is translated to days at 5 days/week
// (VACATION_DAYS_PER_WEEK) -- the standard 5-day-workweek reading. The extracted policy text never
// states a days-per-week conversion explicitly; this is the ordinary industry reading, not a
// measured fact, and is called out in the PR body as an assumption to sanity-check.
export const VACATION_DAYS_PER_WEEK = 5;

// ── Holiday benefit (owner ask, 2026-12-08, confirmed against the real 2027 MCDOK Manager Benefit
// Guide PDF -- "Holiday policy" page, verbatim) ───────────────────────────────────────────────────
// "SOMRG, LLC Restaurants recognizes up to 3 holidays for its regular, full-time, benefits-eligible
// employees. Those holidays are Memorial Day, Thanksgiving Day, and Christmas Day. General
// Managers, Supervisors and other designated salary employees are eligible for 3 holidays."
// The per-tier benefit breakdown earlier in the SAME document only ever names ONE tier alongside
// this benefit -- "General Managers (JTC 045, 541, 641) & Area Supervisors** (Dept. 30)" -- the
// exact same JTC set already coded below for vacation/PTO. Certified Shift Manager, Hourly
// Assistant/Dept Manager, and Salaried Assistant Manager each have their own explicit benefit
// bullet list in the same document and NONE of them mention holidays. So `holidaysPerYear: 3` is
// added ONLY to the three JTCs already sharing the "GM / Area Supervisor (Dept 30)" label; every
// other tier is left with holidaysPerYear:0 (the default when the field is omitted).
// ✅ RESOLVED 2026-12-11 -- the OM/DO/VP question above is answered. Owner, live, verbatim: "for
// above store (supervisor and up)... if they are in app or org structure chart as supervisor, do,
// om, owner, etc. they will not [have] a valid job code" -- so job-code matching was never going
// to cover them, by design of the source system, not a benefit-guide gap. He also said hire dates
// aren't needed for this path. See roleTableFromTiers/computeAutoGrantEntitlement's `role`/
// `roleTable` params below: an above-store role (area_supervisor/om/do/vp/owner/admin) matches a
// tier directly by `profiles.role`, bypassing job_title_code AND hire_date entirely -- eligible
// immediately, full entitlement, no years-of-service curve. Wired to the existing GM/Area
// Supervisor tier (the only one with a holiday allotment) via its new `roles` column
// (schema-time-off-benefit-tier-roles-2026-12-11.sql); admin-editable in the Benefit Guide same as
// job title codes, not re-hardcoded here.
// ⚠️ Judgment call, flagged rather than silently assumed: the document never states a tenure
// requirement for the holiday benefit specifically (vacation/PTO each explicitly say "after 1
// year of service"; the holiday section doesn't repeat that phrase). This engine nonetheless
// gates holidaysPerYear behind the SAME yearsOfService>=1 check vacation/PTO already use (the
// no_hire_date/not_yet_eligible early-return branches below return holidaysPerYear:0 too) --
// because the holiday section opens with "for its regular, full-time, BENEFITS-ELIGIBLE
// employees," and this document ties "benefits-eligible" to that same 1-year construction
// everywhere else it defines the term. If a first-year GM should get holidays immediately
// regardless, that's a real correction to make here, not something to have guessed either way.
// Guideline 3 (verbatim): "This policy allows all eligible employees may take an extra day off
// within in the month of the holiday" -- the actual calendar holiday date is never blocked off;
// only the MONTH matters. Guideline 5: "Holidays must be used in the month in which they occur
// and may not be carried over to the next month, year or accumulated. If they are not used, they
// are forfeited." Guideline 7: "Holidays cannot be used in adjacent to Vacation or PTO days."
// These three guidelines are enforced in src/engine/time-off.js (HOLIDAY_MONTHS, the 1-day/
// month-gate request validation, and holidayAdjacencyConflict()) and at the DB layer
// (supabase/schema-time-off-holiday-2026-12-08.sql), not here -- this file only computes the
// ENTITLEMENT amount (3/year for the eligible tier), same split as vacation/PTO above.
export const GRANT_TABLE_BY_JOB_CODE = {
  '00647': { label: 'Certified Shift Manager',
    vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2, holidaysPerYear: 0 },
  '10001': { label: 'Hourly Assistant/Dept Manager',
    vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 3, holidaysPerYear: 0 },
  '10002': { label: 'Hourly Assistant/Dept Manager',
    vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 3, holidaysPerYear: 0 },
  '00845': { label: 'Salaried Assistant Manager (FT/Open Availability)',
    vacationSchedule: [{ afterYears: 1, weeks: 1 }, { afterYears: 5, weeks: 2 }], ptoDaysPerYear: 3, holidaysPerYear: 0, unconfirmedLive: true },
  '00846': { label: 'Salaried Assistant Manager (FT/Open Availability)',
    vacationSchedule: [{ afterYears: 1, weeks: 1 }, { afterYears: 5, weeks: 2 }], ptoDaysPerYear: 3, holidaysPerYear: 0 },
  '00847': { label: 'Salaried Assistant Manager (FT/Open Availability)',
    vacationSchedule: [{ afterYears: 1, weeks: 1 }, { afterYears: 5, weeks: 2 }], ptoDaysPerYear: 3, holidaysPerYear: 0, unconfirmedLive: true },
  '00045': { label: 'GM / Area Supervisor (Dept 30)',
    vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 5, holidaysPerYear: 3 },
  '00541': { label: 'GM / Area Supervisor (Dept 30)',
    vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 5, holidaysPerYear: 3, unconfirmedLive: true },
  '00641': { label: 'GM / Area Supervisor (Dept 30)',
    vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 5, holidaysPerYear: 3 },
};

// Named holidays this benefit covers, each pinned to its fixed calendar MONTH (1-12) -- these are
// the only 3 the real policy names, and all 3 land in the same month every year (no moving-holiday
// date math needed): Memorial Day = May, Thanksgiving = November, Christmas = December. Shared by
// the request-validation helpers in time-off.js and by the holiday-month reminder job.
export const HOLIDAY_MONTHS = [
  { month: 5, label: 'Memorial Day' },
  { month: 11, label: 'Thanksgiving' },
  { month: 12, label: 'Christmas' },
];
export const HOLIDAY_MONTH_SET = new Set(HOLIDAY_MONTHS.map(h => h.month));
export function holidayLabelForMonth(month) {
  return HOLIDAY_MONTHS.find(h => h.month === Number(month))?.label || null;
}

// Human-readable rendering of a vacationSchedule array (e.g. "1 wk after 1 yr, then 2 wks after
// 5 yrs") -- shared by grantTableSummary() below (the hardcoded-constant grouping) and
// benefitTierSummaryRows() (the DB-backed table, src/lib/supabase.js's loadTimeOffBenefitTiers),
// so both render identically regardless of which source is feeding the Settings screen.
export function scheduleTextOf(vacationSchedule) {
  return (vacationSchedule || [])
    .map(t => `${t.weeks} wk${t.weeks === 1 ? '' : 's'} after ${t.afterYears} yr${t.afterYears === 1 ? '' : 's'}`)
    .join(', then ');
}

// Pure, display-only grouping of GRANT_TABLE_BY_JOB_CODE by its real tiers (owner report, live,
// 2026-12-07: "the grant and carryover screen needs to be more intuitive... it is not a one size
// fits all" -- the Settings screen used to show only a single flat org-wide number and never
// surfaced this real, already-live per-title table at all). Several job codes share one tier
// (e.g. 10001/10002 are both "Hourly Assistant/Dept Manager") -- grouped here by label+schedule so
// the UI renders one row per real tier, not one row per code. A human-readable `scheduleText` is
// built here (not duplicated in the view) so the view stays presentation-only.
//
// This stays the FALLBACK source for an environment where time_off_benefit_tiers (owner ask,
// 2026-12-07: "ability to manage and create or edit and remove categories") hasn't been read yet
// or hasn't been migrated/seeded -- src/views/time-off.js's AdminGrantCarryoverTab calls this
// only when the DB-backed benefitTiers list is empty; see benefitTierSummaryRows() below for the
// DB-backed equivalent, and jobCodeTableFromTiers() for the DB-backed lookup table
// computeAutoGrantEntitlement/autoGrantForRosterRow read instead of GRANT_TABLE_BY_JOB_CODE.
export function grantTableSummary() {
  const byKey = new Map();
  for (const [code, t] of Object.entries(GRANT_TABLE_BY_JOB_CODE)) {
    const key = `${t.label}::${JSON.stringify(t.vacationSchedule)}::${t.ptoDaysPerYear}::${t.holidaysPerYear || 0}`;
    const cur = byKey.get(key) || { label: t.label, vacationSchedule: t.vacationSchedule, ptoDaysPerYear: t.ptoDaysPerYear, holidaysPerYear: t.holidaysPerYear || 0, jobTitleCodes: [], anyUnconfirmed: false };
    cur.jobTitleCodes.push(code);
    if (t.unconfirmedLive) cur.anyUnconfirmed = true;
    byKey.set(key, cur);
  }
  return [...byKey.values()]
    .map(g => ({ ...g, jobTitleCodes: g.jobTitleCodes.sort(), scheduleText: scheduleTextOf(g.vacationSchedule) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// benefitTierSummaryRows: the SAME display shape grantTableSummary() produces, but straight off
// admin-managed tiers (time_off_benefit_tiers rows, as src/lib/supabase.js's
// loadTimeOffBenefitTiers returns them: {id, label, jobTitleCodes, vacationSchedule,
// ptoDaysPerYear}). No grouping needed here -- unlike the hardcoded constant, which is keyed by
// job code and has to be grouped back UP into tiers, each DB row already IS one tier/category.
// Sorted by label to match grantTableSummary()'s own ordering, so switching between the two
// sources (DB-backed vs. fallback) never visibly reorders the table.
export function benefitTierSummaryRows(tiers) {
  return (tiers || [])
    .map(t => ({ ...t, scheduleText: scheduleTextOf(t.vacationSchedule) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

// jobCodeTableFromTiers: turns an array of admin-managed benefit-tier rows into the SAME
// {code: {label, vacationSchedule, ptoDaysPerYear}} shape GRANT_TABLE_BY_JOB_CODE already has, so
// computeAutoGrantEntitlement/autoGrantForRosterRow work identically whichever source they're
// given -- one lookup shape, two possible sources (the hardcoded constant, or this). A job code
// listed on more than one tier (an admin data-entry mistake, not expected) resolves to whichever
// tier appears LAST in the array -- same "last write wins" a plain object literal would give.
export function jobCodeTableFromTiers(tiers) {
  const table = {};
  for (const t of tiers || []) {
    for (const code of t.jobTitleCodes || []) {
      const c = String(code).trim();
      if (c) table[c] = { label: t.label, vacationSchedule: t.vacationSchedule || [], ptoDaysPerYear: Number(t.ptoDaysPerYear) || 0, holidaysPerYear: Number(t.holidaysPerYear) || 0 };
    }
  }
  return table;
}

// roleTableFromTiers: the same shape as jobCodeTableFromTiers, keyed by RBAC role id
// (profiles.role, e.g. 'area_supervisor') instead of job title code -- for above-store positions
// that are never tracked in the LifeLenz roster and so never carry a job_title_code (owner,
// 2026-12-11: "if they are in app or org structure chart as supervisor, do, om, owner, etc. they
// will not [have] a valid job code"). A tier opts into role-matching by listing role ids in its
// `roles` array (schema-time-off-benefit-tier-roles-2026-12-11.sql); most tiers leave it empty and
// are never role-matched. computeAutoGrantEntitlement checks a role match FIRST, ahead of any job
// code, and -- per the owner's own instruction that a hire date "is not necessary" for this path --
// grants the tier's full entitlement unconditionally, never gated on years of service.
export function roleTableFromTiers(tiers) {
  const table = {};
  for (const t of tiers || []) {
    for (const role of t.roles || []) {
      const r = String(role).trim();
      if (r) table[r] = { label: t.label, vacationSchedule: t.vacationSchedule || [], ptoDaysPerYear: Number(t.ptoDaysPerYear) || 0, holidaysPerYear: Number(t.holidaysPerYear) || 0 };
    }
  }
  return table;
}

// Deliberately NOT implemented: the manual's separate "Hourly managers (unspecified JTC, PTO
// policy page) -- 2 PTO" catch-all row. Which job codes that row is meant to cover (any hourly
// management code not individually named above? every code tierForJobCode() calls a management
// tier? something narrower?) isn't answerable from the extracted text alone, and guessing the
// scope would be exactly the kind of guess this file's own header warns against. Flagged in the
// PR body as a deliberately deferred judgment call for the owner, not silently dropped.

function _yearOf(dateLike) {
  if (dateLike == null || dateLike === '') return null;
  const s = String(dateLike);
  const m = s.match(/^(\d{4})-\d{2}-\d{2}/);
  if (m) return Number(m[1]);
  const d = new Date(dateLike);
  return isNaN(+d) ? null : d.getUTCFullYear();
}

// Pure: given a job-title code and a hire/promotion date, what SHOULD this person's vacation +
// PTO entitlement be as of Jan 1 of `asOfYear` (defaults to the current calendar year).
//
// Returns { matched, eligible, reason, yearsOfService, label, jobTitleCode, vacationWeeks,
//           vacationDays, ptoDaysPerYear }.
//   matched: false  -- the job code isn't in GRANT_TABLE_BY_JOB_CODE at all (nothing to suggest --
//                       the caller should show "no auto suggestion for this job code", never a
//                       guessed number). reason: 'unmapped_job_code'.
//   matched: true, eligible: false, reason: 'no_hire_date' -- the code IS a recognized management
//                       title, but no hire date could be resolved for this person (e.g. RLS
//                       blocked the read, or the roster row has none) -- show "—", not 0, since
//                       this is a missing-data case, not a real policy answer.
//   matched: true, eligible: false, reason: 'not_yet_eligible' -- code + date both known, but the
//                       person has not yet completed a calendar year of service. Show 0 -- that
//                       IS the real policy answer (no proration -- see header), not a placeholder.
//   matched: true, eligible: true, reason: null -- the real computed entitlement.
// `fallback` (owner report, live, 2026-12-07: "it is not a one size fits all" + the Grant &
// Carryover screen's flat org-wide vacation/PTO numbers were discovered to be fully inert -- never
// read by this engine or by anything else in the app, so an admin editing them was changing a
// number that did nothing) -- an optional {vacationDaysPerYear, ptoDaysPerYear} used ONLY for an
// unmapped job code (a title with no entry in the benefit guide's table at all). It is NOT used
// for 'no_hire_date' or 'not_yet_eligible' -- those are real, known answers (missing data / not
// yet earned) that a generic fallback number would wrongly paper over. `usedFallback: true` marks
// a result that came from this org default rather than the per-title benefit guide, so a caller
// can show that distinction rather than implying it's an exact tiered-title match.
// `jobCodeTable` (owner ask, 2026-12-07: "ability to manage and create or edit and remove
// categories") -- defaults to the hardcoded GRANT_TABLE_BY_JOB_CODE constant so every existing
// caller that doesn't pass this behaves EXACTLY as before; a caller with admin-managed
// time_off_benefit_tiers rows passes jobCodeTableFromTiers(tiers) instead to read the live,
// editable table.
// `role` + `roleTable` (owner ask, live, 2026-12-11) -- an above-store RBAC role
// (area_supervisor/om/do/vp/owner/admin) that matches an entry in `roleTable` (built by
// roleTableFromTiers() above) is granted that tier's FULL entitlement immediately: no job code
// needed, no hire-date gate, no years-of-service curve -- the owner's own words were "if I need to
// go and find start dates, I can, but don't think they are necessary here." Checked BEFORE job
// code matching, since an above-store role structurally never has a meaningful job code to begin
// with (see this file's header, "JTC confirmation") -- a role match should never lose to an
// 'unmapped_job_code' fallback. `vacationWeeks` takes the RICHEST step in the tier's
// vacationSchedule regardless of afterYears, since there is no years-of-service figure to gate on.
// Owners are exempt from time off allotments (owner, 2026-12-19: "the owners don't need vac/pto or
// holiday as they are exempt and take whatever they want"). Admins are NOT exempt: they keep their
// grants ("admin, such as me, molly and zukarr still get time off grants"). Checked before the role
// table and the org-wide default, so neither can hand an owner a grant.
export const TIME_OFF_EXEMPT_ROLES = ['owner'];
// The app never restricts the 'owner' role, so a business owner who should see only Time Off is set up as VP with the
// Position Tag "Owner" or "Operator" (owner decision, 2026-12-28: the business owners get "Only Time Off"). The tag keeps
// the exemption, so that setup gets no allotments either.
export const TIME_OFF_EXEMPT_TITLES = ['owner', 'operator'];
export function isExemptOwner({ role = null, positionTag = null } = {}) {
  return TIME_OFF_EXEMPT_ROLES.includes(String(role || '').trim())
    || TIME_OFF_EXEMPT_TITLES.includes(String(positionTag || '').trim().toLowerCase());
}

// An owner set up as Time Off only (VP + Position Tag Owner/Operator) can look and approve but not change anything (owner, 2026-12-28:
// "they should be able to do most functions, such as reports and what-not, just not change anything at this time"): reports and settings are
// view only, approving and denying still works. The database already refuses settings and balance changes from anyone who is not a Time Off
// admin. Making them a Time Off admin lifts it.
export function isViewOnlyOwner({ role = null, positionTag = null, isAdmin = false } = {}) {
  return !isAdmin && String(role || '').trim() === 'vp' && isExemptOwner({ positionTag });
}

export function computeAutoGrantEntitlement({ jobTitleCode, hireDate, asOfYear, fallback = null, jobCodeTable = GRANT_TABLE_BY_JOB_CODE, role = null, roleTable = null, positionTag = null } = {}) {
  const year = asOfYear == null ? new Date().getUTCFullYear() : asOfYear;
  const roleKey = role == null ? null : String(role).trim();
  if (isExemptOwner({ role: roleKey, positionTag })) {
    return {
      matched: true, eligible: false, usedFallback: false, reason: 'exempt', yearsOfService: null,
      label: 'Owner (exempt)', jobTitleCode: null, matchedByRole: true,
      vacationWeeks: 0, vacationDays: 0, ptoDaysPerYear: 0, holidaysPerYear: 0,
    };
  }
  const roleMatch = roleKey && roleTable ? roleTable[roleKey] : null;
  if (roleMatch) {
    const weeks = (roleMatch.vacationSchedule || []).reduce((max, s) => Math.max(max, Number(s.weeks) || 0), 0);
    return {
      matched: true, eligible: true, usedFallback: false, reason: null, yearsOfService: null,
      label: roleMatch.label, jobTitleCode: null, matchedByRole: true,
      vacationWeeks: weeks, vacationDays: weeks * VACATION_DAYS_PER_WEEK,
      ptoDaysPerYear: roleMatch.ptoDaysPerYear, holidaysPerYear: roleMatch.holidaysPerYear || 0,
    };
  }

  const code = jobTitleCode == null ? null : String(jobTitleCode).trim();
  const table = code ? jobCodeTable[code] : null;

  if (!table) {
    const fbVacation = Number(fallback?.vacationDaysPerYear) || 0;
    const fbPto = Number(fallback?.ptoDaysPerYear) || 0;
    const hasFallback = fbVacation > 0 || fbPto > 0;
    return {
      matched: false, eligible: hasFallback, usedFallback: hasFallback, reason: 'unmapped_job_code',
      yearsOfService: null, label: null, jobTitleCode: code, vacationWeeks: null,
      vacationDays: fbVacation, ptoDaysPerYear: fbPto, holidaysPerYear: 0,
    };
  }

  const hireYear = _yearOf(hireDate);
  if (hireYear == null) {
    return { matched: true, eligible: false, usedFallback: false, reason: 'no_hire_date', yearsOfService: null, label: table.label, jobTitleCode: code, vacationWeeks: 0, vacationDays: 0, ptoDaysPerYear: 0, holidaysPerYear: 0 };
  }

  // "Eligible the following year of hire/promotion" -- hired 2024, eligible 2025: yearsOfService
  // (asOfYear - hireYear) = 1 is the FIRST eligible year. yearsOfService 0 (asOfYear === hireYear,
  // or asOfYear before hireYear for a bad/future hireDate) means not yet eligible -- 0 entitlement,
  // never a fraction of one (no proration -- see header).
  const yearsOfService = year - hireYear;
  if (yearsOfService < 1) {
    return { matched: true, eligible: false, usedFallback: false, reason: 'not_yet_eligible', yearsOfService, label: table.label, jobTitleCode: code, vacationWeeks: 0, vacationDays: 0, ptoDaysPerYear: 0, holidaysPerYear: 0 };
  }

  let weeks = 0;
  for (const tier of table.vacationSchedule) if (yearsOfService >= tier.afterYears) weeks = Math.max(weeks, tier.weeks);

  return {
    matched: true, eligible: true, usedFallback: false, reason: null, yearsOfService, label: table.label, jobTitleCode: code,
    vacationWeeks: weeks, vacationDays: weeks * VACATION_DAYS_PER_WEEK,
    ptoDaysPerYear: table.ptoDaysPerYear, holidaysPerYear: table.holidaysPerYear || 0,
  };
}

// Convenience wrapper over a buildEligibleRoster() row + a hire-date lookup (keyed by the SAME
// identity space that row's lifelenzPersonKey/personKey use -- the caller resolves the join, this
// stays pure). `hireDateByKey` is a plain object/Map {personKey: hireDate}. Returns the same shape
// as computeAutoGrantEntitlement, plus `hireDate` (null when no hire date could be resolved for
// this row -- e.g. the viewer's role can't read lifelenz_employee_roster at all, per that table's
// own Owner/Admin/DO RLS gate; see src/lib/supabase.js's loadLifelenzHireDates header).
// `profileDatesByPersonId` (owner ask, 2026-12-07) -- an optional {personId -> {hireDate,
// jobTitleCode, jobTitleStartedAt}} map off profiles' own denormalized columns (see
// schema-profiles-roster-dates-2026-12-07.sql), tried FIRST for every field: hireDate/jobTitleCode
// because profiles is readable broadly (any admin session) where lifelenz_employee_roster
// (hireDateByKey's source) is Owner/Admin/DO only, and jobTitleStartedAt because it has no other
// source at all. Backward compatible -- omit it and this behaves exactly as it always has.
export function autoGrantForRosterRow(row, { hireDateByKey = new Map(), asOfYear, fallback = null, profileDatesByPersonId = null, jobCodeTable = GRANT_TABLE_BY_JOB_CODE, roleTable = null } = {}) {
  if (!row) return { matched: false, eligible: false, hireDate: null, vacationDays: 0, ptoDaysPerYear: 0 };
  const get = k => (hireDateByKey instanceof Map ? hireDateByKey.get(k) : hireDateByKey[k]);
  const fallbackHireDate = (row.lifelenzPersonKey && get(row.lifelenzPersonKey))
    || (row.personKey && get(row.personKey)) || null;
  const profDates = (profileDatesByPersonId && row.personId)
    ? (profileDatesByPersonId instanceof Map ? profileDatesByPersonId.get(row.personId) : profileDatesByPersonId[row.personId])
    : null;
  const jobTitleCode = profDates?.jobTitleCode || row.jobTitleCode;
  const hireDate = eligibilityAnchorDate({
    hireDate: profDates?.hireDate || fallbackHireDate,
    jobTitleStartedAt: profDates?.jobTitleStartedAt || null,
  });
  // hireDate stays the eligibility anchor (job-title start when known, else hire date). The two
  // dates the Eligibility Worksheet shows separately (owner, 2026-12-19): orgStartDate is the
  // LifeLenz hire date, jobTitleStartDate the date the current job title began (tracked since
  // 2026-12-07, so for most people it equals the hire date until their next title change).
  return {
    ...computeAutoGrantEntitlement({ jobTitleCode, hireDate, asOfYear, fallback, jobCodeTable, role: row.role, roleTable, positionTag: row.positionTag }),
    hireDate,
    orgStartDate: profDates?.hireDate || fallbackHireDate || null,
    jobTitleStartDate: profDates?.jobTitleStartedAt || null,
  };
}

// ── Eligibility anchor date (owner ask, 2026-12-07: "job title start dates... keep track of
// that in the profiles") ─────────────────────────────────────────────────────────────────────────
// computeAutoGrantEntitlement's `hireDate` param is really "the date the eligibility clock
// anchors on" -- and the real benefit guide text (header above) says that's "the following year
// of hire OR PROMOTION date", not hire date alone. Until now this engine only ever had hire_date
// to pass it. `job_title_started_at` (computed by resolveJobTitleStartDates/
// backfillProfilesFromRoster in scripts/lifelenz-pull.mjs, from the NEW job-title-change log --
// computeJobTitleChanges in lifelenz-roster-status.js) is the promotion-date signal: the most
// recent detected job-title change for this person, or hire_date itself when none has ever been
// observed. Because it already falls back to hire_date at the point it's computed, preferring it
// here can never LOSE information -- it only ever prefers a more specific date when one exists.
// Honest limitation, stated plainly rather than hidden: job-title-change tracking starts the day
// this shipped, so for anyone promoted before then, job_title_started_at is indistinguishable from
// hire_date (same value) until their next real title change is observed going forward -- this is
// not a backfilled promotion history, it's the mechanism that starts building one from here on.
export function eligibilityAnchorDate({ hireDate, jobTitleStartedAt } = {}) {
  return jobTitleStartedAt || hireDate || null;
}

// ============================================================================
// Hourly vs. salaried pay-basis classification (owner ask, 2026-12-14, AskUserQuestion-locked
// decision #1) -- used by the Payroll Entry List's trailing-hours feature (see
// src/engine/payroll-hours.js) to decide who gets a real measured 4-pay-period average hours/day
// instead of the flat admin-set day->hours conversion. Owner's verbatim decision, as recorded in
// memory/plan-payroll-hours-trailing-average-2026-12-14.md: "tier label containing 'Salaried', or
// the 'GM / Area Supervisor (Dept 30)' tier, = salaried; everything else (including 'Certified
// Shift Manager') = hourly by default." An unmapped job code (tierLabelForJobCode returns null,
// e.g. an above-store role with no job code at all, or a title genuinely absent from the benefit
// guide) also defaults to hourly -- there is no tier to call salaried, and the owner's own
// wording is "everything else... by default," not "only a recognized hourly tier."
// ============================================================================

// 'GM / Area Supervisor (Dept 30)' is salaried by name alone (it doesn't contain the literal
// substring "Salaried"), so it needs its own exact-match entry alongside the regex below.
const SALARIED_TIER_LABEL_EXACT = new Set(['GM / Area Supervisor (Dept 30)']);

// Resolves a job title code to its tier's display label, using whichever jobCodeTable the caller
// is on (the hardcoded GRANT_TABLE_BY_JOB_CODE fallback, or jobCodeTableFromTiers(benefitTiers)
// for the live, admin-managed table) -- same default-parameter convention
// computeAutoGrantEntitlement already uses, so a caller that never passes one behaves identically
// whichever table is actually live for this org.
export function tierLabelForJobCode(jobTitleCode, jobCodeTable = GRANT_TABLE_BY_JOB_CODE) {
  if (jobTitleCode == null || jobTitleCode === '') return null;
  const code = String(jobTitleCode).trim();
  return jobCodeTable[code]?.label || null;
}

// Is this job title a benefit-eligible role? Same test the Eligibility Worksheet already applies
// (AdminEligibilityTab, via autoGrantForRosterRow -> computeAutoGrantEntitlement's `matched`): the
// code is in the benefit guide's job-code table the caller is on (the admin-managed
// jobCodeTableFromTiers(benefitTiers) when live, else GRANT_TABLE_BY_JOB_CODE). Years of service
// are deliberately NOT part of this -- that decides WHEN the grant starts, not whether the role
// carries one. An unmapped code (crew, maintenance, a title the guide doesn't name) is not eligible.
export function isBenefitEligibleJobCode(jobTitleCode, jobCodeTable = GRANT_TABLE_BY_JOB_CODE) {
  if (jobTitleCode == null || String(jobTitleCode).trim() === '') return false;
  return computeAutoGrantEntitlement({ jobTitleCode, jobCodeTable }).matched === true;
}

// Pure label->boolean classifier, standalone so a caller that already has a label (e.g. from a
// Settings-screen row) doesn't need to re-resolve a job code to get the same answer.
export function isTierLabelSalaried(label) {
  if (!label) return false; // no tier at all -- "everything else... = hourly by default"
  if (SALARIED_TIER_LABEL_EXACT.has(label)) return true;
  return /salaried/i.test(label);
}

// `payBasisOverrides`: { [personId]: 'hourly' | 'salaried' }, the per-person override plumbing
// the owner asked to have built now even though the actual exception list (a handful of
// Assistant GMs who are hourly/salaried against the tier default) isn't ready yet -- see this
// file's own reference plan doc. Stored on time_off_policies.pay_basis_overrides (jsonb), same
// "one JSONB column, not N new flat columns" shape as units_by_bucket
// (schema-time-off-units-by-bucket-2026-12-09.sql) -- see
// schema-time-off-pay-basis-overrides-2026-12-14.sql. An override wins over the tier default
// unconditionally when present and valid; any other stored value (a typo, a future third value)
// is ignored and falls through to the tier default rather than silently matching nothing.
export function classifyPayBasis({ personId = null, jobTitleCode = null, payBasisOverrides = null, jobCodeTable = GRANT_TABLE_BY_JOB_CODE } = {}) {
  if (personId && payBasisOverrides && Object.prototype.hasOwnProperty.call(payBasisOverrides, personId)) {
    const ov = payBasisOverrides[personId];
    if (ov === 'hourly' || ov === 'salaried') return ov;
  }
  return isTierLabelSalaried(tierLabelForJobCode(jobTitleCode, jobCodeTable)) ? 'salaried' : 'hourly';
}

// ============================================================================
// JTC + Job Title display, for reports (owner ask, 2026-12-14/15: "add the Job Title Code of the
// employee (JTC) and Job Title if we know it, else, list job title for supervisors and above...
// to Payroll Entry report and other reports as well"). Resolved interpretation (coordinator's
// call, per the dispatch): show JTC + whatever Job Title it maps to via the benefit-guide table
// (GRANT_TABLE_BY_JOB_CODE, or the admin-managed jobCodeTableFromTiers(benefitTiers) when live --
// same fallback convention as classifyPayBasis/tierLabelForJobCode above). When the JTC doesn't
// map to a known label (or there is no JTC on file at all), Job Title is blank for an ordinary
// crew/manager-tier employee -- but for anyone whose ROLE is area_supervisor/om/do/vp/owner/admin
// (DEFAULT_ROLES, permissions.js), fall back to that role's own display label ("Area Supervisor",
// "DO (District Ops)", etc.) instead, since those role labels are reliable even when the granular
// JTC mapping isn't (per this file's own "JTC confirmation" header -- above-store roles
// structurally never carry a real job code to begin with). `gm` is deliberately NOT in this
// fallback tier (owner's own words, quoted in the dispatch: only "supervisor and up"). Never
// fabricates a label outside these two real sources.
//
// One small shared helper, called from every report's CsvRows builder (payrollManualEntryListCsvRows,
// timeOffBalanceDetailRows, timeOffDetailReportCsvRows, timeOffComprehensiveReportRows,
// timeOffAtRiskReportCsvRows, managerResponseTimeReportCsvRows -- all in src/engine/time-off.js)
// rather than each one copy-pasting the fallback logic, so a future change to the rule (e.g.
// widening the supervisor tier) has exactly one place to make it.
const SUPERVISOR_AND_ABOVE_ROLE_IDS = new Set(['area_supervisor', 'om', 'do', 'vp', 'owner', 'admin']);

// Plain role id -> its DEFAULT_ROLES display label ("area_supervisor" -> "AS (Area Supervisor)"),
// or null for an unrecognized/missing role. Standalone so a caller that already has a role label
// in hand (unlikely today, but the same dependency-injection convention every other resolver in
// this file follows) doesn't need to re-derive it.
export function roleDisplayLabel(role) {
  if (!role) return null;
  return DEFAULT_ROLES.find(r => r.id === role)?.label || null;
}

// `jobTitleCode`/`jobCodeTable`: same inputs tierLabelForJobCode already takes. `role`: the
// person's profiles.role (e.g. 'area_supervisor', 'gm', 'manager') -- omit it (or pass one not in
// the supervisor tier) and this behaves exactly as tierLabelForJobCode alone would, just wrapped
// in the {jtc, jobTitle} shape every report needs. Returns `source` ('jtc' | 'role' | null) purely
// for callers/tests that want to assert WHICH rule produced the label, never rendered itself.
export function resolveJobTitleDisplay({ jobTitleCode = null, jobCodeTable = GRANT_TABLE_BY_JOB_CODE, role = null } = {}) {
  const jtc = (jobTitleCode == null || jobTitleCode === '') ? null : String(jobTitleCode).trim();
  const mappedLabel = tierLabelForJobCode(jtc, jobCodeTable);
  if (mappedLabel) return { jtc, jobTitle: mappedLabel, source: 'jtc' };
  const roleKey = role == null ? null : String(role).trim();
  if (roleKey && SUPERVISOR_AND_ABOVE_ROLE_IDS.has(roleKey)) {
    const roleLabel = roleDisplayLabel(roleKey);
    if (roleLabel) return { jtc, jobTitle: roleLabel, source: 'role' };
  }
  return { jtc, jobTitle: null, source: null };
}
