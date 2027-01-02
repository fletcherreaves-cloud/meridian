// scripts/time-off-missed-notices.mjs — send an "approved" / "denied" notice that never went out.
//
// Until v6.359 an approval for someone who works above the stores was saved but the person was never told. The app is
// fixed; this sends the ones already missed. Run by hand (.github/workflows/time-off-missed-notices.yml). A notice is
// "missed" when a request was decided by someone else and no decision notice was written for that person around the
// time of the decision or since. Writing the notice is what stops a second run from sending it again.
//
// Nothing is sent unless EXPECT matches the number found, so a surprise never turns into emails. Same wording, opt-out,
// bounce list and email_log as the app's own notice. Logs are public: counts only, never a name or an address.
import { pathToFileURL } from 'node:url';
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { postResendWithId } from './lib/resend-notify.mjs';
import { loadNotifPrefs } from './lib/timeoff-digest-io.mjs';
import { loadSuppressions, activeSuppressedSet } from './lib/timeoff-comms-io.mjs';
import { availableDays, timeOffNoticeDetail } from '../src/engine/time-off.js';
import { buildAppNotification, TIME_OFF_DECISION_TITLES } from '../src/engine/app-notifications.js';
import { logEmail } from '../supabase/functions/_shared/email-log.js';
import {
  readTimeOffEmailConfig, planTimeOffEmails, timeOffAddressBook, filterByPersonalEmailPrefs, buildEmailContent, TIME_OFF_FROM_NAME,
} from '../supabase/functions/send-push/push-targets.js';

const read = async q => { const { data, error } = await q; if (error) throw new Error(error.message); return data || []; };

/** Pure. Decided requests whose person was never told. `decisions` = audit rows request.approve / request.deny. */
export function missedDecisions({ requests = [], decisions = [], notices = [] } = {}) {
  const titles = new Set([TIME_OFF_DECISION_TITLES.approved, TIME_OFF_DECISION_TITLES.denied]);
  return requests.filter(r => {
    if (!['approved', 'denied'].includes(r.status) || !r.decided_at) return false;
    const action = r.status === 'approved' ? /^request\.approve/ : /^request\.deny$/;
    const last = decisions.filter(d => d.target_id === r.id && action.test(d.action)).sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
    if (!last?.actor_id || last.actor_id === r.person_id) return false; // unknown, or they decided their own
    const from = Date.parse(r.decided_at) - 60000;
    return !notices.some(n => titles.has(n.title) && (n.target_user_ids || []).includes(r.person_id)
      && (n.payload?.decidedRequestId ? n.payload.decidedRequestId === r.id : Date.parse(n.created_at) >= from && Date.parse(n.created_at) <= from + 11 * 60000));
  });
}

export async function runMissedNotices({ db, send = null, env = process.env, expect = null, dryRun = true, appUrl = 'https://meridianbi.vercel.app' }) {
  const since = '2026-12-01';
  const requests = await read(db.from('time_off_requests').select('id,person_id,loc,bucket,start_date,end_date,days_requested,status,decided_at').in('status', ['approved', 'denied']).gte('decided_at', since).limit(1000));
  const decisions = await read(db.from('time_off_audit_log').select('target_id,actor_id,action,created_at').like('action', 'request.%').gte('created_at', since).limit(1000));
  const notices = await read(db.from('app_notifications').select('title,target_user_ids,payload,created_at').in('title', [TIME_OFF_DECISION_TITLES.approved, TIME_OFF_DECISION_TITLES.denied]).gte('created_at', since).limit(1000));
  if ([requests, decisions, notices].some(x => x.length >= 1000)) throw new Error('1,000 rows came back from one table: some may be missing, so nothing was sent.');
  const missed = missedDecisions({ requests, decisions, notices });
  const out = { found: missed.length, sent: 0, skipped: 0, failed: 0 };
  console.log(`${missed.length} decided request(s) whose person was never told.`);
  if (dryRun) { console.log('Dry run: nothing written or sent.'); return out; }
  if (!missed.length) return out;
  if (missed.length !== expect) throw new Error(`Expected ${expect}, found ${missed.length}. Nothing was sent.`);
  if (!send) throw new Error('No email key. Nothing was sent.');

  const [pol] = await read(db.from('time_off_policies').select('display_unit,hours_per_day,units_by_bucket').eq('id', 1).limit(1));
  const policies = pol ? { displayUnit: pol.display_unit, hoursPerDay: Number(pol.hours_per_day), unitsByBucket: pol.units_by_bucket || {} } : null;
  const ids = [...new Set(missed.map(r => r.person_id))];
  const people = await read(db.from('profiles').select('id,email,work_email').in('id', ids));
  const prefs = await loadNotifPrefs(db, ids);
  const blocked = activeSuppressedSet(await loadSuppressions(db));
  for (const r of missed) {
    try {
      let balanceAfter = null;
      if (r.status === 'approved' && r.bucket !== 'unpaid') {
        const [b] = await read(db.from('time_off_balances').select('granted_days,carried_in_days,adjusted_days,used_days').eq('person_id', r.person_id).eq('bucket', r.bucket).eq('year', Number(r.start_date.slice(0, 4))).limit(1));
        if (b) balanceAfter = availableDays({ grantedDays: Number(b.granted_days) || 0, carriedInDays: Number(b.carried_in_days) || 0, adjustedDays: Number(b.adjusted_days) || 0, usedDays: Number(b.used_days) || 0 });
      }
      const row = {
        ...buildAppNotification({
          type: 'time_off', title: TIME_OFF_DECISION_TITLES[r.status], loc: String(r.loc || '').trim() || null, severity: 'info', link: 'time-off',
          detail: timeOffNoticeDetail({ mode: 'decision', bucket: r.bucket, startDate: r.start_date, endDate: r.end_date, days: r.days_requested, policies, balanceAfter }),
          // Not `requestId`: that marks an approver's notice, and its email carries Approve and Deny buttons.
          payload: { decidedRequestId: r.id }, notifyPush: false, notifyEmail: false, // emailed here; nothing else may send a second one
        }),
        target_user_ids: [r.person_id],
      };
      const { error } = await db.from('app_notifications').insert(row);
      if (error) throw new Error(`notice not saved: ${error.message}`); // no notice, no email: a rerun would send twice
      const plan = planTimeOffEmails({ row, recipientIds: filterByPersonalEmailPrefs([r.person_id], prefs), emailByUserId: timeOffAddressBook(row, people), config: readTimeOffEmailConfig(env) });
      const to = plan.to.filter(x => !blocked.has(x));
      if (!to.length) { out.skipped++; continue; }
      const { subject, html } = buildEmailContent(row, appUrl);
      for (const addr of to) {
        const res = await send({ to: addr, subject, html, text: row.detail, fromName: TIME_OFF_FROM_NAME });
        out[res.ok ? 'sent' : 'failed']++;
        await logEmail(db, { kind: 'time_off_notice', email: addr, profileId: r.person_id, loc: row.loc, subject, providerMessageId: res.id || null,
          status: res.ok ? 'sent' : 'failed', error: res.ok ? null : res.error, source: 'time-off-missed-notices', meta: { mode: plan.mode, request_id: r.id } });
      }
    } catch (e) { out.failed++; console.error('  one notice failed: ' + e.message); }
  }
  console.log(`Done: ${out.sent} emailed, ${out.skipped} saved without an email (turned off or blocked), ${out.failed} failed.`);
  return out;
}

async function main() {
  const db = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (!db) throw new Error('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  const out = await runMissedNotices({ db, send: process.env.RESEND_API_KEY ? postResendWithId : null, dryRun: process.env.DRY_RUN !== '0', expect: Number(process.env.EXPECT || 0), appUrl: process.env.MERIDIAN_APP_URL || undefined });
  if (out.failed) process.exit(1);
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error('✗ ' + e.message); process.exit(1); });
