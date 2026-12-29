// Keeps each person's saved email in step with the one they sign in with (owner, 2026-12-28: "Should also show updated email
// as well in app"). A person changes their sign-in email in the app and confirms it by email, which only updates the sign-in
// account; Users, approver notices and reminders read the saved copy. Runs hourly at the start of time-off-escalate.mjs.
// The address the original invite went to stays on the invite itself (pending_invites + email_log), so nothing is lost here.
import { normEmail } from '../../src/engine/time-off-comms.js';

export function planAccountEmailSync({ users = [], profiles = [] } = {}) {
  const byId = new Map(users.filter(u => u?.id && u.email).map(u => [u.id, u.email]));
  return profiles.filter(p => p && !p.merged_into && byId.has(p.id) && normEmail(byId.get(p.id)) !== normEmail(p.email))
    .map(p => ({ id: p.id, from: p.email || null, to: normEmail(byId.get(p.id)) }));
}

export async function syncAccountEmails(db, { log = console.log } = {}) {
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error('listUsers: ' + error.message);
    users.push(...(data?.users || []));
    if ((data?.users || []).length < 200) break;
  }
  const profiles = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('profiles').select('id, email, merged_into').order('id').range(from, from + 999);
    if (error) throw new Error('profiles: ' + error.message);
    profiles.push(...(data || []));
    if ((data || []).length < 1000) break;
  }
  let changed = 0;
  for (const c of planAccountEmailSync({ users, profiles })) {
    const { error } = await db.from('profiles').update({ email: c.to }).eq('id', c.id);
    if (error) throw new Error('profile email: ' + error.message);
    changed++;
    const { error: aErr } = await db.from('time_off_audit_log').insert({
      actor_id: c.id, action: 'account.email_changed', target_type: 'profiles', target_id: c.id, before_data: { email: c.from }, after_data: { email: c.to } });
    if (aErr) log(`  ! email updated but not recorded in the audit log (${aErr.message})`);
  }
  log(`Account emails: ${changed} updated.`); // counts only: this repo's logs are public
  return changed;
}
