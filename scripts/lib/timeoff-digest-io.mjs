// scripts/lib/timeoff-digest-io.mjs -- the database reads for the weekly Time Off coverage digest
// (scripts/timeoff-coverage-digest.mjs). Service-role client only. Every reader returns plain camelCase rows so
// src/engine/time-off-digest.js (pure) can decide everything. Same shape as src/lib/supabase.js's Time Off loaders.

import { pageAll } from './timeoff-comms-io.mjs';
import { normalizeLowBalanceDays } from '../../src/engine/time-off-digest.js';

const ID_CHUNK = 150; // keeps an .in() filter's URL well under PostgREST's limits

async function inChunks(ids, fn) {
  const out = [];
  const list = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < list.length; i += ID_CHUNK) out.push(...(await fn(list.slice(i, i + ID_CHUNK))));
  return out;
}

// The two weekly-email settings from Time Off > Communications > Settings (schema-timeoff-digest-settings-2026-12-22.sql).
// select('*') so a database without those columns yet simply gives the defaults.
export async function loadDigestSettings(db) {
  const { data, error } = await db.from('time_off_comm_settings').select('*').eq('tenant_id', '00000000-0000-0000-0000-000000000001').limit(1);
  if (error) throw new Error('load time_off_comm_settings: ' + error.message);
  const r = (data && data[0]) || {};
  return {
    lowBalanceDays: normalizeLowBalanceDays(r.low_balance_days),
    extraIds: new Set(Array.isArray(r.coverage_extra_recipient_ids) ? r.coverage_extra_recipient_ids : []),
  };
}

// Time Off super admins: they already see every store's requests, so a picked one's roll-up covers every store.
export async function loadTimeOffSuperAdminIds(db) {
  const rows = await pageAll(() => db.from('time_off_admins').select('person_id, super_admin').order('person_id', { ascending: true }));
  return new Set(rows.filter(r => r.super_admin).map(r => r.person_id));
}

export async function loadDigestProfiles(db) {
  return pageAll(() => db.from('profiles').select('id, name, email, work_email, role, position_tag, accessible_locs, merged_into, disabled_at, is_test'));
}

const mapRequest = r => ({
  id: r.id, personId: r.person_id, loc: r.loc, bucket: r.bucket, startDate: r.start_date, endDate: r.end_date,
  daysRequested: Number(r.days_requested), status: r.status, currentStep: r.current_step, createdAt: r.created_at,
});
const REQ_COLS = 'id, person_id, loc, bucket, start_date, end_date, days_requested, status, current_step, created_at';

// Every pending request (a stale one whose dates already passed is still waiting on someone), plus approved requests
// that end on or after `fromDate` (the Monday of this week). Ranges past next week are trimmed by the engine.
export async function loadDigestRequests(db, fromDate) {
  const pending = await pageAll(() => db.from('time_off_requests').select(REQ_COLS).eq('status', 'pending').order('created_at', { ascending: true }));
  const approved = await pageAll(() => db.from('time_off_requests').select(REQ_COLS).eq('status', 'approved').gte('end_date', fromDate).order('start_date', { ascending: true }));
  return [...pending, ...approved].map(mapRequest);
}

export async function loadApprovalSteps(db, requestIds) {
  const rows = await inChunks(requestIds, async (ids) => {
    const { data, error } = await db.from('time_off_approval_steps').select('request_id, step_order, approver_person_id, decision').in('request_id', ids);
    if (error) throw new Error('load time_off_approval_steps: ' + error.message);
    return data || [];
  });
  return rows.map(s => ({ requestId: s.request_id, stepOrder: s.step_order, approverPersonId: s.approver_person_id, decision: s.decision }));
}

export async function loadDigestBalances(db, year) {
  const rows = await pageAll(() => db.from('time_off_balances')
    .select('person_id, loc, bucket, year, granted_days, carried_in_days, used_days, adjusted_days').eq('year', year));
  return rows.map(r => ({
    personId: r.person_id, loc: r.loc, bucket: r.bucket, year: r.year,
    grantedDays: Number(r.granted_days) || 0, carriedInDays: Number(r.carried_in_days) || 0,
    usedDays: Number(r.used_days) || 0, adjustedDays: Number(r.adjusted_days) || 0,
  }));
}

// The singleton policies row: display units (so balances read in days or hours the way the app shows them) and the
// states Time Off runs in. A missing row = the app's own defaults (days, Oklahoma only).
export async function loadDigestPolicies(db) {
  const { data, error } = await db.from('time_off_policies').select('display_unit, hours_per_day, units_by_bucket, enabled_states').eq('id', 1).maybeSingle();
  if (error) throw new Error('load time_off_policies: ' + error.message);
  const d = data || {};
  return {
    displayUnit: d.display_unit || 'days', hoursPerDay: Number(d.hours_per_day ?? 8), unitsByBucket: d.units_by_bucket || {},
    enabledStates: Array.isArray(d.enabled_states) && d.enabled_states.length ? d.enabled_states : ['OK'],
  };
}

// user_settings 'timeoff_notif_prefs' for these people (strictly own-row RLS in the app; the service role reads it here,
// the same way supabase/functions/send-push does for the push / email toggles).
export async function loadNotifPrefs(db, userIds) {
  const rows = await inChunks(userIds, async (ids) => {
    const { data, error } = await db.from('user_settings').select('user_id, value').eq('key', 'timeoff_notif_prefs').in('user_id', ids);
    if (error) throw new Error('load user_settings: ' + error.message);
    return data || [];
  });
  return new Map(rows.map(r => [r.user_id, r.value]));
}

// Profile ids that already got a digest (not failed) since `sinceIso`: the once-a-week guard. Keyed on profile_id, not
// the address, because in owner_only mode every digest goes to the same address.
export async function loadRecentDigestProfileIds(db, sinceIso) {
  const rows = await pageAll(() => db.from('email_log').select('profile_id, status').eq('kind', 'digest').gte('created_at', sinceIso));
  return new Set(rows.filter(r => r.status !== 'failed' && r.profile_id).map(r => r.profile_id));
}
