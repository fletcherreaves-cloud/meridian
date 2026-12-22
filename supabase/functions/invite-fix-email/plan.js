// supabase/functions/invite-fix-email/plan.js -- who may change an invitee's sign-in email, and when (Time Off
// communication console, 2026-12-22). Plain JS so the Edge Function and vitest share it.
//
// The safe line: an account that has NEVER signed in has never been used by anyone, so moving its email to the
// corrected address (and sending a fresh invite there) hands nothing to anybody that wasn't already theirs to accept.
// An account that HAS signed in belongs to a real, active person; changing its login email from an admin screen is an
// account-takeover lever (whoever controls the new address controls the account), so this refuses it outright. That
// person changes their own email from their Time Off profile (Change email), which proves they hold both addresses.
//
// Gate: Time Off SUPER admins only (admin / owner role, or time_off_admins.super_admin) -- the same tier that can see
// every store's email log and bounce flags. A store-scoped Time Off admin can still fix an invite that was staged but
// never sent (no account yet) from the console, through pending_invites' own store-scoped RLS.

export const normEmail = (e) => {
  const s = String(e || '').trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : '';
};

export function isSuperAdminCaller(caller, adminRows) {
  if (!caller || !caller.id) return false;
  if (caller.role === 'admin' || caller.role === 'owner') return true;
  return (adminRows || []).some(a => a && a.person_id === caller.id && a.super_admin === true);
}

// target: { profile: {id, email, role} | null, authUser: {id, last_sign_in_at} | null }
// newEmailTaken: an account or a different staged invite already uses the new address.
export function planFixEmail({ caller, adminRows, oldEmail, newEmail, target, newEmailTaken = false }) {
  if (!isSuperAdminCaller(caller, adminRows)) return { action: 'forbidden' };
  const from = normEmail(oldEmail), to = normEmail(newEmail);
  if (!from || !to) return { action: 'bad_email' };
  if (from === to) return { action: 'no_change' };
  if (!target?.profile || !target?.authUser) return { action: 'no_account' };
  if (target.profile.role === 'admin' || target.profile.role === 'owner') return { action: 'protected' };
  if (target.authUser.last_sign_in_at) return { action: 'signed_in' };
  if (newEmailTaken) return { action: 'taken' };
  return { action: 'change', from, to, userId: target.authUser.id };
}

export const PLAN_MESSAGES = {
  forbidden: ['Only a Time Off super admin can change an invite email.', 403],
  bad_email: ['Enter a valid email address.', 400],
  no_change: ['That is already their email.', 400],
  no_account: ['No account exists for that email yet; edit the staged invite instead.', 404],
  protected: ['Admin and owner accounts are not changed from here.', 403],
  signed_in: ['This person has signed in before, so only they can change their email (Time Off profile > Change email).', 409],
  taken: ['Another account or staged invite already uses that email.', 409],
};
