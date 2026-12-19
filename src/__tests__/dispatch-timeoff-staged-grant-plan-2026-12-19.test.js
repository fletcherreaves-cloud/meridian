// @ts-nocheck
// Readiness audit B4 (2026-12-19): the day-one balance dry run's planner, on SYNTHETIC rows only
// (no real names/emails anywhere). Checks the 2027 entitlement + store resolution + reason codes.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { planStagedGrants } from '../../scripts/lib/staged-grant-plan.mjs';

const tiers = [
  { label: 'Certified Shift Manager', jobTitleCodes: ['00647'], vacationSchedule: [{ afterYears: 1, weeks: 1 }], ptoDaysPerYear: 2, holidaysPerYear: 0, roles: [] },
  { label: 'GM / Area Supervisor (Dept 30)', jobTitleCodes: ['00045'], vacationSchedule: [{ afterYears: 1, weeks: 2 }], ptoDaysPerYear: 5, holidaysPerYear: 3, roles: ['area_supervisor', 'owner'] },
];
const policies = { vacation_days_per_year: 10, pto_days_per_year: 5 };
const plan = (invites, contacts = [], roster = []) => planStagedGrants({ invites, contacts, roster, tiers, policies, asOfYear: 2027 });
const inv = (email, role, locs = null) => ({ email, role, accessible_locs: locs });
const con = (email, loc, key) => ({ email, loc, person_key: key });
const ro = (loc, key, extra = {}) => ({ loc, person_key: key, job_title_code: '00647', hire_date: '2020-03-01', status: 'active', ...extra });

describe('planStagedGrants', () => {
  it('GM-tier job code with a hire date before 2027: 2 weeks vacation = 10 days, 5 PTO, 3 holiday, filed under their one store', () => {
    const r = plan([inv('a@x.test', 'gm', ['0001234'])], [con('a@x.test', '1234', 'k1')], [ro('1234', 'k1', { job_title_code: '00045' })]).results[0];
    expect(r.outcome).toBe('resolved_by_job_code');
    expect(r.loc).toBe('1234');
    expect(r.grant).toEqual({ year: 2027, vacationDays: 10, ptoDays: 5, holidayDays: 3 });
  });
  it('an above-store role needs no job title or hire date (matched by role), but still needs a store', () => {
    const r = plan([inv('b@x.test', 'area_supervisor', ['0007'])]).results[0];
    expect(r.outcome).toBe('resolved_by_role');
    expect(r.grant.vacationDays).toBe(10);
    const none = plan([inv('c@x.test', 'area_supervisor', null)]).results[0];
    expect(none.outcome).toBe('unresolved');
    expect(none.problems).toContain('NO_STORE');
  });
  it('hired in 2027 or later gets no 2027 balance (policy: eligible the year after hire) and is flagged, not guessed', () => {
    const r = plan([inv('d@x.test', 'sm_am_dm', ['5'])], [con('d@x.test', '5', 'k')], [ro('5', 'k', { hire_date: '2027-02-01' })]).results[0];
    expect(r.outcome).toBe('resolved_zero');
    expect(r.warnings).toContain('NOT_YET_ELIGIBLE_FOR_YEAR_NO_BALANCE');
  });
  it('reports each missing facet by reason code', () => {
    const noContact = plan([inv('e@x.test', 'gm', ['5'])]).results[0];
    expect(noContact.problems).toEqual(['NO_ROSTER_CONTACT_FOR_EMAIL']);
    const noTitle = plan([inv('f@x.test', 'gm', ['5'])], [con('f@x.test', '5', 'k')], [ro('5', 'k', { job_title_code: null })]).results[0];
    expect(noTitle.problems).toEqual(['NO_JOB_TITLE']);
    const noHire = plan([inv('g@x.test', 'gm', ['5'])], [con('g@x.test', '5', 'k')], [ro('5', 'k', { hire_date: null })]).results[0];
    expect(noHire.problems).toEqual(['NO_HIRE_DATE']);
    const unmappedFallback = plan([inv('h@x.test', 'gm', ['5'])], [con('h@x.test', '5', 'k')], [ro('5', 'k', { job_title_code: '99999' })]).results[0];
    expect(unmappedFallback.outcome).toBe('resolved_org_default');
    expect(unmappedFallback.warnings).toContain('UNMAPPED_JOB_CODE_USED_ORG_DEFAULT');
  });
  it('store: single scope wins, else a unique roster store, else multi-scope-first (flagged), else unresolved', () => {
    expect(plan([inv('i@x.test', 'gm', ['9'])], [con('i@x.test', '5', 'k')], [ro('5', 'k')]).results[0].storeSource).toBe('scope_single');
    expect(plan([inv('j@x.test', 'gm', null)], [con('j@x.test', '5', 'k')], [ro('5', 'k')]).results[0]).toMatchObject({ storeSource: 'roster', loc: '5' });
    const multi = plan([inv('k@x.test', 'owner', ['3', '4'])]).results[0];
    expect(multi).toMatchObject({ storeSource: 'scope_first', loc: '3' });
    expect(multi.warnings).toContain('STORE_FROM_MULTI_STORE_SCOPE_FIRST');
    const amb = plan([inv('l@x.test', 'gm', null)], [con('l@x.test', '5', 'k'), con('l@x.test', '6', 'k2')], [ro('5', 'k'), ro('6', 'k2')]).results[0];
    expect(amb.problems).toContain('AMBIGUOUS_STORE');
  });
  it('summary carries counts only -- no emails or names anywhere in it', () => {
    const p = plan([inv('secret@x.test', 'gm', ['5'])]);
    expect(JSON.stringify(p.summary)).not.toMatch(/secret|@x\.test/);
    expect(p.summary.byOutcome).toEqual({ unresolved: 1 });
  });
});

describe('dry-run scripts are read-only', () => {
  it('no write verbs or write-capable calls in either script or the shared fetch helper', () => {
    for (const f of ['scripts/lib/time-off-readonly.mjs', 'scripts/time-off-staged-grants-dryrun.mjs', 'scripts/time-off-routing-dryrun.mjs', 'scripts/lib/staged-grant-plan.mjs']) {
      const src = fs.readFileSync(f, 'utf8').replace(/\/\/[^\n]*/g, '');
      expect(src).not.toMatch(/method:\s*['"](POST|PATCH|PUT|DELETE)/i);
      expect(src).not.toMatch(/\.(insert|upsert|update|delete)\(/);
    }
  });
});
