#!/usr/bin/env node
// Time Off day-one balance dry run (B4, readiness audit 2026-12-19). READ-ONLY: GETs only, no
// writes, no email, nothing staged. For every unconsumed pending_invites row, computes the 2027
// balance the engine would give them and the store it would be filed under, and lists the ones it
// cannot resolve by REASON CODE. Output is counts and reason codes only -- never an email or a name.
//   node scripts/time-off-staged-grants-dryrun.mjs [--year=2027] [--json]
import { getAll } from './lib/time-off-readonly.mjs';
import { planStagedGrants } from './lib/staged-grant-plan.mjs';

const yearArg = process.argv.find(a => a.startsWith('--year='));
const asOfYear = yearArg ? Number(yearArg.split('=')[1]) : 2027;
const mapTier = t => ({ id: t.id, label: t.label, jobTitleCodes: t.job_title_codes || [], vacationSchedule: t.vacation_schedule || [], ptoDaysPerYear: t.pto_days_per_year, holidaysPerYear: t.holiday_days_per_year, roles: t.roles || [] });
const [invites, contacts, roster, tiers, policies, balances] = await Promise.all([
  getAll('pending_invites', 'select=email,role,accessible_locs,staged_loc,staged_grant_year,staged_vacation_days,staged_pto_days,staged_holiday_days&consumed_at=is.null'),
  getAll('lifelenz_employee_contact', 'select=loc,person_key,email'),
  getAll('lifelenz_employee_roster', 'select=loc,person_key,job_title_code,hire_date,status'),
  getAll('time_off_benefit_tiers', 'select=*'),
  getAll('time_off_policies', 'select=vacation_days_per_year,pto_days_per_year&limit=1'),
  getAll('time_off_balances', 'select=year,bucket,grant_source'),
]);
const plan = planStagedGrants({ invites, contacts, roster, tiers: tiers.map(mapTier), policies: policies[0], asOfYear });
const staged = invites.filter(i => i.staged_grant_year != null && i.staged_loc != null).length;
const out = {
  asOfYear, unconsumedInvites: invites.length,
  alreadyStagedWithGrant: staged, stagedGrantYearNull: invites.filter(i => i.staged_grant_year == null).length, stagedLocNull: invites.filter(i => i.staged_loc == null).length,
  existingBalanceRowsByYear: balances.reduce((m, b) => { const k = `${b.year}/${b.bucket}/${b.grant_source}`; m[k] = (m[k] || 0) + 1; return m; }, {}),
  ...plan.summary,
};
console.log(JSON.stringify(out, null, 1));
