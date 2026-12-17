// scripts/lib/pay-rate-changes.mjs -- pure pay-rate diff shared by a LIVE script.
//
// Extracted verbatim on 2026-12-17 from scripts/qsrsoft-employee-roster-pull.mjs when that script
// (a QSRSoft credential-login pull) was archived to archive/qsrsoft-login-pulls/.
// scripts/lifelenz-pull.mjs's crew roster pull reuses this diff (source:'lifelenz_roster'); the
// archived script imports it back from here, so restoring it is still a plain move.
// See memory/archive-qsrsoft-login-pulls-2026-12-17.md.

// ── Pay-rate change detection (owner request 2026-10-15) ──────────────────────────────────────
// qsr_employee_tenure is upserted on (tenant_id,loc,geid) every run -- the PRIOR hourly_pay_rate
// is gone the instant upsertTenure() below writes the new one, so this MUST run first, reading
// the about-to-be-overwritten value, and insert a change row into employee_pay_rate_changes
// (append-only, role-gated -- see schema-employee-pay-rate-changes.sql) before it disappears.
// Best-effort, same posture as every other secondary write in this script: a failure here must
// never block or roll back the tenure upsert that already works today.
//
// Pure diff logic pulled out (no supabase dependency) so it's directly testable the same way
// this file's own toTenureRows() already is -- priorByKey is {loc}|{geid} -> hourly_pay_rate
// (or absent entirely for a person never seen before).
// `source` is a 4th, optional param (default unchanged: 'qsr_tenure') so
// scripts/lifelenz-pull.mjs's own crew roster-pull can reuse this SAME diff logic with
// source:'lifelenz_roster' instead of duplicating it -- "check whether a helper exists before
// writing one" (CLAUDE.md standing rule). Existing qsr-tenure callers/tests are unaffected
// (they never pass a 4th arg).
export function computePayRateChanges(rows, priorByKey, today, source = 'qsr_tenure') {
  const changes = [];
  for (const row of (rows || [])) {
    if (row.hourly_pay_rate == null) continue; // nothing to compare -- this run has no rate at all
    const key = `${row.loc}|${row.geid}`;
    const prior = priorByKey.has(key) ? priorByKey.get(key) : undefined;
    // undefined = genuinely new person (never seen before) -- not a "change," just a baseline;
    // recording it as one would manufacture a false "hired at $X" change event with no real
    // prior to compare against. null = seen before with NO rate on file -- also not comparable.
    // Only a REAL prior NUMBER that differs from the new one is a change.
    if (prior == null || prior === row.hourly_pay_rate) continue;
    changes.push({
      loc: row.loc, source, person_key: row.geid,
      employee_name: row.full_employee_name || null, job_title: row.job_title_code_description || null,
      prior_rate: prior, new_rate: row.hourly_pay_rate, effective_date: today,
    });
  }
  return changes;
}
