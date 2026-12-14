// scripts/lib/geid-match.mjs
// ── QSRSoft geid <-> Time Off profile identity bridge (owner ask, 2026-12-14) ────────────────────
// Pure logic, zero Supabase/fetch dependency -- same "pure matching, testable without I/O" split
// scripts/lifelenz-pull.mjs's resolveRosterPersonKeys() already uses for the identically-shaped
// problem (bridging an external vendor's identity to a known Meridian identity, by name, with a
// flagged fallback). This module is that SAME two-pass pattern, pointed at
// qsr_employee_tenure (geid + full_employee_name + job_title_code + a start date) instead of
// LifeLenz's roster CSV.
//
// Why this exists: qsr_employee_pay_period_history (the Payroll Entry List's hours-worked
// source) is keyed by QSRSoft's `geid`; Time Off profiles have none. Measured live 2026-12-14
// (memory/plan-payroll-hours-trailing-average-2026-12-14.md): qsr_employee_pay_period_history's
// geid ('19288885', ...) and lifelenz_employee_roster's person_key
// ('01a10dcd-36b5-704c-b0cf-865c8a8f98e0', ...) are two architecturally separate identifier
// systems (short numeric vs. UUID) -- there is no shared id to merely expose, so this builds the
// actual matching connector the owner asked for as the fallback.
//
// PII posture: `tenureRows` carries a real name (qsr_employee_tenure.full_employee_name) --
// this module's caller (scripts/qsrsoft-employee-roster-pull.mjs) reads that column
// SERVER-SIDE ONLY, with a service-role key, and this module's OUTPUT never includes a name --
// only {profileId, geid, matchedBy}. Nothing here is ever safe to expose to a client-readable
// table; the caller persists the output to qsr_geid_link (schema-qsr-geid-link-2026-12-14.sql),
// which carries no name column at all.
//
// ── Matching strategy (mirrors resolveRosterPersonKeys' own two-pass shape) ─────────────────────
//   Pass 1: exact (loc, normalized full name) match. A real id already claimed by an exact name
//     match this same run is never also offered as a job-code candidate in pass 2 -- one real
//     geid cannot resolve two different profiles in the same pass.
//   Pass 2 (only for profiles pass 1 couldn't place): a UNIQUE (loc, job_title_code) candidate
//     among this store's still-unclaimed tenure rows, with hireDate cross-checked ONLY as extra
//     confidence when both sides have one (never required on its own -- a profile's hire_date can
//     legitimately be missing or resolved from a different source than QSRSoft's own start date).
//   0 candidates (no signal) or 2+ candidates (genuinely ambiguous) both fall through to
//   unresolved, same as resolveRosterPersonKeys' own 'AMBIGUOUS'/unresolved discipline -- never
//   guess between two plausible people.
//
// `tenureRows`: [{ loc, geid, fullEmployeeName, jobTitleCode, hireDate }] -- hireDate is whichever
//   of qsr_employee_tenure's store_start_date/org_start_date the caller chose to pass (see that
//   table's own header on why the two are never interchangeable; this module takes whatever the
//   caller resolves and never re-derives the choice itself).
// `profileRows`: [{ profileId, loc, name, jobTitleCode, hireDate }] -- `loc` must already be
//   resolved by the caller to a single store (e.g. buildEligibleRoster's own
//   `p.accessible_locs.length === 1 ? unpadLoc(p.accessible_locs[0]) : null` convention) -- a
//   profile with no single-store loc (an above-store role) is never a match candidate here, same
//   as it's never a hourly/crew person to begin with.
//
// Returns { matches, ambiguous, unresolved, jobCodeMatched, jobCodeAmbiguous }:
//   matches: [{ profileId, geid, loc, matchedBy: 'name' | 'job_code' }]
//   ambiguous: count of profiles whose name matched 2+ distinct tenure geids at their store
//   unresolved: count of profiles with no name match and no (unique) job-code fallback
//   jobCodeMatched / jobCodeAmbiguous: pass-2 breakdown, same reporting shape
//   resolveRosterPersonKeys() already gives its own caller for log lines.
function normalizeName(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function toDateStr(d) {
  if (!d) return null;
  const s = String(d).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

// Job codes can arrive as '00647' (LifeLenz/profiles, zero-padded text) or 647 (QSRSoft,
// numeric) -- both systems use the same McDonald's JTC numbering space (confirmed by the shared
// code values already live in src/engine/time-off-grants.js's GRANT_TABLE_BY_JOB_CODE, e.g.
// '00045' there vs. job_title_code numeric 45 on a real qsr_employee_tenure GM row), so this
// normalizes both sides to a plain integer before comparing rather than requiring an exact string
// match that would never fire.
function normJobCode(code) {
  if (code == null || code === '') return null;
  const digits = String(code).replace(/[^\d]/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return Number.isFinite(n) ? n : null;
}

export function resolveGeidMatches(tenureRows, profileRows) {
  const byLocName = new Map(); // `${loc}::${normalizedName}` -> [tenureRow, ...]
  for (const t of (tenureRows || [])) {
    if (!t || !t.loc || !t.geid) continue;
    const key = `${t.loc}::${normalizeName(t.fullEmployeeName)}`;
    if (!byLocName.has(key)) byLocName.set(key, []);
    byLocName.get(key).push(t);
  }

  const usedGeids = new Set();
  const matches = [];
  let ambiguous = 0, unresolved = 0, jobCodeMatched = 0, jobCodeAmbiguous = 0;

  // Pass 1: exact (loc, name) match.
  const unmatchedProfiles = [];
  for (const p of (profileRows || [])) {
    if (!p || !p.profileId) continue;
    if (!p.loc || !p.name) { unmatchedProfiles.push(p); continue; }
    const key = `${p.loc}::${normalizeName(p.name)}`;
    const candidates = (byLocName.get(key) || []).filter(t => !usedGeids.has(t.geid));
    if (candidates.length === 1) {
      usedGeids.add(candidates[0].geid);
      matches.push({ profileId: p.profileId, geid: candidates[0].geid, loc: p.loc, matchedBy: 'name' });
    } else if (candidates.length > 1) {
      ambiguous++; // 2+ distinct geids share this (loc, name) -- never guess
    } else {
      unmatchedProfiles.push(p); // no name match at all -- try job-code fallback below
    }
  }

  // Pass 2: job-code (+ optional hire-date cross-check) fallback, only for profiles pass 1
  // couldn't place. A tenure row already claimed by an exact name match this run (usedGeids) is
  // never offered as a candidate here.
  for (const p of unmatchedProfiles) {
    const pCode = normJobCode(p?.jobTitleCode);
    if (!p?.loc || pCode == null) { unresolved++; continue; }
    const pHire = toDateStr(p.hireDate);
    const candidates = (tenureRows || []).filter(t =>
      t && t.loc === p.loc && t.geid && !usedGeids.has(t.geid) &&
      normJobCode(t.jobTitleCode) === pCode &&
      (!pHire || !toDateStr(t.hireDate) || toDateStr(t.hireDate) === pHire));
    if (candidates.length === 1) {
      usedGeids.add(candidates[0].geid);
      jobCodeMatched++;
      matches.push({ profileId: p.profileId, geid: candidates[0].geid, loc: p.loc, matchedBy: 'job_code' });
    } else if (candidates.length > 1) {
      jobCodeAmbiguous++;
      unresolved++;
    } else {
      unresolved++;
    }
  }

  return { matches, ambiguous, unresolved, jobCodeMatched, jobCodeAmbiguous };
}
