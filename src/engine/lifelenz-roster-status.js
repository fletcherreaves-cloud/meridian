// @ts-nocheck
// ── LifeLenz roster STATUS change detection (Time Off Sync Exceptions, 2026-12-06) ─────────────
// Pure logic, deliberately ZERO imports: shared by scripts/lifelenz-pull.mjs (Node, writes the
// change log at its read-before-overwrite moment) and src/engine/time-off.js (browser, reads the
// change log back for Admin > Sync Exceptions). One copy of "what counts as inactive" and "what
// counts as a change", not two that can drift -- CLAUDE.md's standing "two files that disagree"
// caution.
//
// Why a change log at all, instead of reading lifelenz_employee_roster.updated_at (measured live,
// service-role read, 2026-12-06 -- 1924 rows): updated_at only says "this run re-reported this
// person", NOT "this person's status changed". The roster report only requests people with a
// shift in the last 60 days (pullEmployeeRoster's getRecentShiftIdentities), so a Terminated
// person keeps getting re-reported -- and their updated_at keeps refreshing -- for up to 60 days
// after termination: 170 of the 12-05 run's 866 fresh rows were already non-Active. A fresh
// updated_at on a Terminated row is therefore indistinguishable from "terminated two months ago".
// The only cheap, correct place to see a transition is the moment the pull already reads the
// prior row before overwriting it (the same moment employee_pay_rate_changes uses for pay_rate).

// Real LifeLenz status values, measured live 2026-12-06: 'Active' (1415), 'Terminated' (507),
// 'LOA' (2) of 1924 rows. Capitalized -- the pre-2026-12-06 Sync Exceptions code compared against
// a lowercase 'inactive' that never appears in real data, so "flagged inactive" could never fire.
// Anything unrecognized maps to 'unknown' (never silently to 'inactive' -- a deactivation
// suggestion must rest on a status we actually understand).
export function normalizeLifelenzStatus(status) {
  const s = String(status == null ? '' : status).trim().toLowerCase();
  if (!s) return 'unknown';
  if (s === 'active') return 'active';
  if (s === 'terminated' || s === 'inactive' || s === 'term' || s === 'separated') return 'inactive';
  // Leave of absence: still employed, coming back -- NOT a deactivation candidate.
  if (s === 'loa' || s.includes('leave')) return 'leave';
  return 'unknown';
}

const _normName = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
const _sameStatus = (a, b) => String(a == null ? '' : a).trim().toLowerCase() === String(b == null ? '' : b).trim().toLowerCase();

// rows: this run's parsed roster rows for ONE store batch ({ loc, personKey, fullName,
//   jobTitleCode, status }), exactly as pullEmployeeRoster() hands them to the upsert.
// priorRows: the lifelenz_employee_roster rows for the same loc(s), read BEFORE the upsert
//   overwrites them ({ loc, person_key, full_name, status }).
// Returns rows ready to insert into lifelenz_roster_status_changes.
//
// Rules (each one a deliberate decision, tested in time-off-engine.test.js):
//   - A prior row with a real status that differs (case-insensitively) from this run's status ->
//     change_type 'status_change'.
//   - No prior row under this person_key, but a prior row at the same loc with the same
//     normalized name -> NOT a new person: person_key churned (a synthetic 'name:<x>' key later
//     resolving to a real employment id, or vice versa -- see resolveRosterPersonKeys()). Compared
//     against that row's status instead, so key churn never manufactures a fake "new hire".
//   - No prior row at all -> change_type 'first_seen' (prior_status null) -- UNLESS the prior
//     read for that loc was empty, i.e. this store has never been pulled before. Then everyone
//     would look "new", so nothing is recorded (it is a baseline, not an event) -- the same
//     "no real prior, no change" stance computePayRateChanges() takes for a first-ever rate.
//   - Either side null -> not comparable, skipped (a missing status is not a transition).
export function computeRosterStatusChanges(rows, priorRows, today) {
  const priorByKey = new Map();
  const priorByName = new Map();
  const locsWithBaseline = new Set();
  for (const p of (priorRows || [])) {
    locsWithBaseline.add(p.loc);
    priorByKey.set(`${p.loc}|${p.person_key}`, p);
    if (p.full_name) priorByName.set(`${p.loc}|${_normName(p.full_name)}`, p);
  }
  const changes = [];
  const seen = new Set();
  for (const r of (rows || [])) {
    if (!r || !r.personKey || r.status == null || String(r.status).trim() === '') continue;
    const k = `${r.loc}|${r.personKey}`;
    if (seen.has(k)) continue; // one event per person per run, even if the CSV repeats a row
    seen.add(k);
    const prior = priorByKey.get(k) || (r.fullName ? priorByName.get(`${r.loc}|${_normName(r.fullName)}`) : undefined);
    const base = {
      loc: r.loc, person_key: r.personKey, employee_name: r.fullName || null,
      job_title: r.jobTitleCode || null, new_status: String(r.status).trim(), effective_date: today,
      // matched_by (Task 1, 2026-12-07): carries resolveRosterPersonKeys()' own 'job_code' flag
      // through to this change log, which is the ONLY LifeLenz signal a GM-tier Time Off Admin
      // can read at all (lifelenz_employee_roster itself is wage-gated to admin/owner/do) -- see
      // schema-lifelenz-employee-roster-matched-by.sql's header for the known gap this doesn't
      // close: a job-code match that recurs on a day whose STATUS didn't also change emits no new
      // row here (this function only logs transitions), so a Time Off Admin who isn't admin/
      // owner/do only sees the caveat on the day it was first detected, not every day after.
      matched_by: r.matchedBy || null,
    };
    if (prior) {
      if (prior.status == null || String(prior.status).trim() === '') continue;
      if (_sameStatus(prior.status, r.status)) continue;
      changes.push({ ...base, change_type: 'status_change', prior_status: String(prior.status).trim() });
    } else if (locsWithBaseline.has(r.loc)) {
      changes.push({ ...base, change_type: 'first_seen', prior_status: null });
    }
  }
  return changes;
}

// ── Job-title CHANGE detection (owner ask, 2026-12-07: "job title start dates... keep track of
// that") ───────────────────────────────────────────────────────────────────────────────────────
// Same read-before-overwrite moment and same prior-row shape as computeRosterStatusChanges above
// (one prior read already feeds that diff + employee_pay_rate_changes; this is the third diff off
// the same read, not a new query) -- but comparing job_title_code instead of status, so the real
// 2027 Manager Benefit Guide's own eligibility rule ("...the following year of hire OR PROMOTION
// date..." -- time-off-grants.js's header) has an actual promotion-date signal to anchor on,
// instead of only ever using original hire_date.
//
// Deliberately narrower than computeRosterStatusChanges: this ONLY logs a real transition (prior
// row exists, had a real code on file, and it differs from this run's code). It never logs a
// "first_seen" row of its own -- a brand-new person's first job-title code is not a promotion, and
// computeRosterStatusChanges already records their arrival via its own first_seen event; a second
// one here would just be noise. person_key churn (synthetic 'name:<x>' <-> real employment id) is
// matched by normalized name at the same loc, same reasoning as the status-change function, so a
// key resolving mid-stream never manufactures a fake promotion either.
export function computeJobTitleChanges(rows, priorRows, today) {
  const priorByKey = new Map();
  const priorByName = new Map();
  for (const p of (priorRows || [])) {
    priorByKey.set(`${p.loc}|${p.person_key}`, p);
    if (p.full_name) priorByName.set(`${p.loc}|${_normName(p.full_name)}`, p);
  }
  const changes = [];
  const seen = new Set();
  for (const r of (rows || [])) {
    if (!r || !r.personKey || !r.jobTitleCode) continue; // no signal to compare -- never a candidate
    const k = `${r.loc}|${r.personKey}`;
    if (seen.has(k)) continue; // one event per person per run, even if the CSV repeats a row
    seen.add(k);
    const prior = priorByKey.get(k) || (r.fullName ? priorByName.get(`${r.loc}|${_normName(r.fullName)}`) : undefined);
    if (!prior || !prior.job_title_code) continue; // no comparable prior code -- not a transition
    if (String(prior.job_title_code).trim() === String(r.jobTitleCode).trim()) continue;
    changes.push({
      loc: r.loc, person_key: r.personKey, employee_name: r.fullName || null,
      job_title: r.jobTitleCode, prior_job_title: String(prior.job_title_code).trim(),
      change_type: 'job_title_change', new_status: r.status || null, prior_status: null,
      effective_date: today, matched_by: r.matchedBy || null,
    });
  }
  return changes;
}
