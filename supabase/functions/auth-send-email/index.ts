// Meridian — Auth "Send Email" hook (2026-12-09, owner ask: differentiate invite copy by
// audience). Supabase's built-in magic-link mailer (mailer_templates_magic_link_content,
// config/auth) is ONE static template for every signInWithOtp() send — it can't tell a brand-new
// Time Off-only invite (Ryan/Gary's AS/SM-AM-DM crew) apart from a full-access invite (Ryan,
// Gary, ZüKarr, Molly) or a routine repeat login. This function takes over as the exclusive
// sender for every GoTrue auth email once the hook is enabled (hook_send_email_enabled=true,
// hook_send_email_uri -> this function's URL) and picks the right copy per recipient.
//
// Differentiation signal: `pending_invites.access_type` ('full' | 'timeoff_only'), looked up by
// email. That's the same field admin.js's InviteUserWizard and time-off.js's roster-invite flow
// already set at stage time — no new schema, no client change. Rows are never deleted on
// consumption (confirmed via a live read, 2026-12-09), so this also classifies correctly on a
// Time-Off-only person's 50th routine login, not just their first invite. No matching row (an
// existing full-access user with no outstanding invite) falls through to the full template,
// which is correct for that case too.
//
// SECURITY: Supabase signs every hook call with a Standard Webhooks signature
// (webhook-id/webhook-timestamp/webhook-signature headers + a shared secret, SEND_EMAIL_HOOK_SECRET
// below) — verified before trusting anything in the body. An unverified payload here would let
// anyone who can reach this URL trigger a real email send to an arbitrary address.
//
// Deploy: supabase functions deploy auth-send-email --no-verify-jwt   (GoTrue calls this with its
// own HMAC signature, not a Supabase JWT, so the platform's own JWT check must be off.)
// Secrets this needs (RESEND_API_KEY already exists, shared with equipment-survey/send-push):
//   supabase secrets set SEND_EMAIL_HOOK_SECRET=<same value set as config/auth's
//   hook_send_email_secrets, generated once when the hook was wired up>

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { Webhook } from 'https://esm.sh/standardwebhooks@1.0.0';
// Email log (Time Off communication console, 2026-12-22): every email this hook sends gets an email_log row with Resend's
// message id, so resend-webhook can move it to delivered / bounced. Logging never blocks or fails a send (see that file).
import {
  classifyAuthEmail, findQueuedReminder, logEmail, updateEmailLog, resendMessageId, normEmail,
} from '../_shared/email-log.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')!;
// Supabase stores/returns this as the full "v1,whsec_<base64>" string, but the HMAC key is just
// the base64 payload after "whsec_" -- "v1," is a rotation-version label on the secret, not part
// of the key material. Supabase's own sample verify code strips this exact prefix before handing
// the secret to `Webhook`; passing the full prefixed string in (as this function originally did)
// makes every signature -- including a real, correctly-signed GoTrue call -- fail verification.
// Confirmed directly, 2026-12-09: a manually-computed, spec-correct Standard Webhooks signature
// was rejected by this function before this fix, and verified afterward with no live-auth calls
// involved (just a direct signed POST to this function's own URL).
const HOOK_SECRET = (Deno.env.get('SEND_EMAIL_HOOK_SECRET') || '').replace(/^v1,whsec_/, '');
const RESEND_URL = 'https://api.resend.com/emails';
// Real verified sending domain -- same one send-push/index.ts already uses in production. Was
// 'onboarding@resend.dev' (Resend's own sandbox test domain), found 2026-12-10 to be the actual
// reason a real invite (ZüKarr, zukarreaves@zoho.com) never arrived: Resend's sandbox sender can
// ONLY deliver to the Resend account owner's own verified email, and silently/explicitly rejects
// every other recipient (403) -- it was never going to work for a real second recipient, no
// matter how many times the invite was re-sent. equipment-survey/index.ts has the identical bug
// (same hardcoded sandbox sender, same comment chain) -- fixed there too, same commit.
const RESEND_FROM = 'Meridian <notifications@notify.meridianbi.app>';

const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
const escapeHtml = (v: string) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c]);

function confirmationUrl(tokenHash: string, actionType: string, redirectTo: string) {
  const u = new URL(SUPABASE_URL + '/auth/v1/verify');
  u.searchParams.set('token', tokenHash);
  u.searchParams.set('type', actionType);
  if (redirectTo) u.searchParams.set('redirect_to', redirectTo);
  return u.toString();
}

const WRAP_OPEN = (brandLine: string) =>
  `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
<div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;margin-bottom:28px;">
${brandLine}
</div>`;
const WRAP_CLOSE = `</div>`;
const BUTTON = (url: string, label: string) =>
  `<p style="margin:0 0 28px;"><a href="${url}" style="display:inline-block;background-color:#f5bc00;color:#000000;font-weight:700;font-size:14px;text-decoration:none;padding:12px 26px;border-radius:6px;">${label}</a></p>`;
const FOOTER = (expiryNote: string) => `
<p style="font-size:13px;color:#666666;line-height:1.6;margin:0 0 8px;">${expiryNote}</p>
<p style="font-size:13px;color:#666666;line-height:1.6;margin:0 0 8px;">Not expecting this? You can safely ignore it.</p>
<p style="font-size:13px;color:#666666;line-height:1.6;margin:0;">Questions getting started? Ask whoever sent you this invite.</p>`;

// 6-digit code block (fix 2026-12-19): the app's "Forgot password?" screen asks for the code from this email, but the
// email only carried a button, so there was nothing to type in -- and a one-time link is often used up by an email
// security scanner before the person clicks it. Every sign-in email now shows the code too; the link still works.
const CODE_BLOCK = (code: string) => code ? `<p style="font-size:14px;line-height:1.6;margin:0 0 8px;color:#444444;">Or enter this code on the sign-in screen:</p>
<p style="font-size:30px;font-weight:800;letter-spacing:0.3em;margin:0 0 24px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;">${code}</p>` : '';

const LINK_EXPIRY_NOTE = "The link and the code are good for 7 days and each works once. If the link says it has expired or been used, enter the code instead.";

// Automated invite reminder (scripts/timeoff-invite-reminders.mjs): same branded email, "Reminder:" on the subject and
// one extra line, so the person can tell it apart from the first invite. Owner, 2026-12-21: no new template needed.
const REMINDER_LINE = `<p style="font-size:15px;line-height:1.6;margin:0 0 16px;">A quick reminder: you haven't signed in yet. Here's a fresh link.</p>`;
function reminderSubject(subject: string, reminder: boolean) {
  return reminder ? `Reminder: ${subject}` : subject;
}

function fullMagicLinkEmail(firstName: string, url: string, code = '', reminder = false) {
  return {
    subject: reminderSubject('Your Meridian sign-in link', reminder),
    html: WRAP_OPEN('<span style="color:#f5bc00;">&#9679;</span> Meridian') +
      `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;">Hi ${firstName ? escapeHtml(firstName) : 'there'},</p>${reminder ? REMINDER_LINE : ''}
<p style="font-size:15px;line-height:1.6;margin:0 0 16px;">Here's your secure sign-in link for Meridian — your restaurant's operations dashboard. It pulls your store's sales, labor, food cost, and guest-satisfaction numbers into one place automatically, so you're not hunting across half a dozen logins.</p>
<p style="font-size:15px;line-height:1.6;margin:0 0 24px;">Includes Time Off — request and track vacation, PTO, and holiday time from the same place.</p>` +
      BUTTON(url, 'Sign in to Meridian') + CODE_BLOCK(code) + FOOTER(LINK_EXPIRY_NOTE) + WRAP_CLOSE,
  };
}

function timeOffOnlyMagicLinkEmail(firstName: string, url: string, code = '', reminder = false) {
  return {
    subject: reminderSubject('Your Time Off sign-in link', reminder),
    html: WRAP_OPEN('🗓&nbsp; Time Off <span style="font-size:12px;font-weight:500;color:#888;">— part of Meridian</span>') +
      `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;">Hi ${firstName ? escapeHtml(firstName) : 'there'},</p>${reminder ? REMINDER_LINE : ''}
<p style="font-size:15px;line-height:1.6;margin:0 0 24px;">Here's your secure sign-in link for Time Off — request and track your vacation, PTO, and holiday time right from your phone.</p>` +
      BUTTON(url, 'Sign in to Time Off') + CODE_BLOCK(code) + FOOTER(LINK_EXPIRY_NOTE) + WRAP_CLOSE,
  };
}

// Fallbacks for auth email kinds this app doesn't currently generate (recovery/invite/
// email_change/signup/reauthentication) -- kept close to Supabase's own defaults so none of
// those flows silently break if one is ever triggered, now that this function is the exclusive
// sender for EVERY GoTrue auth email once the hook is enabled, not just magic links.
const GENERIC_SUBJECTS: Record<string, string> = {
  recovery: 'Reset your password',
  invite: "You've been invited",
  email_change: 'Confirm your new email address',
  email_change_current: 'Confirm your new email address',
  signup: 'Confirm your email address',
  reauthentication: 'Your verification code',
};
function genericEmail(actionType: string, url: string, code = '') {
  const subject = GENERIC_SUBJECTS[actionType] || 'Meridian — action required';
  const label = actionType === 'recovery' ? 'Reset your password'
    : actionType === 'invite' ? 'Accept invitation'
    : actionType === 'signup' ? 'Confirm email address'
    : 'Continue';
  return {
    subject,
    html: WRAP_OPEN('<span style="color:#f5bc00;">&#9679;</span> Meridian') +
      BUTTON(url, label) + CODE_BLOCK(code) + FOOTER(LINK_EXPIRY_NOTE) + WRAP_CLOSE,
  };
}

// Returns Resend's message id (null if the response carried none) so the email_log row can be matched by the webhook.
async function sendViaResend(to: string, subject: string, html: string): Promise<string | null> {
  const resp = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: RESEND_FROM, to: [to], subject, html }),
  });
  if (!resp.ok) throw new Error(`Resend send failed (${resp.status}): ${await resp.text()}`);
  return await resendMessageId(resp);
}

Deno.serve(async (req: Request) => {
  const payload = await req.text();
  const headers = Object.fromEntries(req.headers);

  let data: any;
  try {
    data = new Webhook(HOOK_SECRET).verify(payload, headers);
  } catch (err) {
    console.error('auth-send-email: signature verification failed', err);
    return new Response(JSON.stringify({ error: 'invalid signature' }), { status: 401 });
  }

  // Filled in as the request is understood, so the catch below can log a failed send with whatever is known.
  const logCtx: { email: string; kind: string; subject: string | null; profileId: string | null; loc: string | null; reminderRowId: string | null; meta: any } =
    { email: '', kind: 'auth_other', subject: null, profileId: null, loc: null, reminderRowId: null, meta: null };
  try {
    const user = data.user || {};
    const emailData = data.email_data || {};
    const email: string = user.email || '';
    const actionType: string = emailData.email_action_type || '';
    const url = confirmationUrl(emailData.token_hash, actionType, emailData.redirect_to || '');
    const code: string = /^\d{6}$/.test(String(emailData.token || '')) ? String(emailData.token) : '';

    logCtx.email = normEmail(email);
    logCtx.profileId = user.id || null;
    let chosen;
    if (actionType === 'magiclink') {
      // Time Off-only people get the Time Off email (fix 2026-12-19): a staged invite marked timeoff_only, OR an
      // existing account with the same "__timeoff_only__" access setting the app itself uses (is_timeoff_only_user()).
      // Before, only the staged invite was checked, so anyone who already had an account got the full-Meridian email.
      const { data: inv } = await supabase
        .from('pending_invites')
        .select('access_type, staged_name, staged_loc, invited_at')
        .ilike('email', email)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      let timeOffOnly = inv?.access_type === 'timeoff_only';
      let greetName: string = inv?.staged_name || '';
      let profileLoc: string | null = null;
      if (user.id) {
        const [{ data: prof }, { data: ov }] = await Promise.all([
          supabase.from('profiles').select('name, role, accessible_locs').eq('id', user.id).maybeSingle(),
          supabase.from('panel_access_overrides').select('panel_id').eq('scope_type', 'user').eq('scope_id', String(user.id))
            .eq('panel_id', '__timeoff_only__').eq('mode', 'deny').limit(1).maybeSingle(),
        ]);
        if (ov && !['admin', 'owner'].includes(prof?.role || '')) timeOffOnly = true;
        if (prof?.name && !String(prof.name).includes('@')) greetName = prof.name;
        const locs = Array.isArray(prof?.accessible_locs) ? prof.accessible_locs.filter((l: string) => l && l !== '__none__') : [];
        if (locs.length === 1) profileLoc = String(locs[0]);
      }
      const who = greetName ? String(greetName).split(/\s+/)[0] : '';
      // An automated reminder queued by scripts/timeoff-invite-reminders.mjs in the last 15 minutes for this address?
      // A failed lookup just means the email goes out as an ordinary invite / sign-in link -- never a failed send.
      const queued = await findQueuedReminder(supabase, email);
      const reminder = !!queued;
      logCtx.reminderRowId = queued?.id || null;
      logCtx.kind = classifyAuthEmail({ actionType, hasInvite: !!inv, everSignedIn: !!user.last_sign_in_at, reminderClaimed: reminder });
      logCtx.loc = queued?.loc || inv?.staged_loc || profileLoc || null;
      logCtx.meta = queued?.meta || null;
      chosen = timeOffOnly
        ? timeOffOnlyMagicLinkEmail(who, url, code, reminder)
        : fullMagicLinkEmail(who, url, code, reminder);
    } else {
      chosen = genericEmail(actionType, url, code);
      logCtx.meta = { action_type: actionType };
    }
    logCtx.subject = chosen.subject;

    const providerMessageId = await sendViaResend(email, chosen.subject, chosen.html);
    const sentEntry = { status: 'sent', subject: chosen.subject, provider_message_id: providerMessageId, error: null };
    if (logCtx.reminderRowId) {
      await updateEmailLog(supabase, logCtx.reminderRowId, sentEntry);
    } else {
      await logEmail(supabase, { kind: logCtx.kind, email: logCtx.email, profileId: logCtx.profileId, loc: logCtx.loc,
        subject: chosen.subject, providerMessageId, status: 'sent', source: 'auth-send-email', meta: logCtx.meta });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    console.error('auth-send-email: send failed', err);
    // Log the failure too (never throws), so the console and the 8am summary can list it by person.
    if (logCtx.email) {
      const msg = String((err as Error)?.message || err);
      if (logCtx.reminderRowId) await updateEmailLog(supabase, logCtx.reminderRowId, { status: 'failed', error: msg, subject: logCtx.subject });
      else await logEmail(supabase, { kind: logCtx.kind, email: logCtx.email, profileId: logCtx.profileId, loc: logCtx.loc,
        subject: logCtx.subject, status: 'failed', error: msg, source: 'auth-send-email', meta: logCtx.meta });
    }
    // Supabase's Auth Hook error contract expects `error` to be an OBJECT ({http_code, message}),
    // not a bare string -- found 2026-12-10 while diagnosing why a real Resend failure (see the
    // RESEND_FROM fix above) surfaced to the signed-in client as the opaque, contentless
    // "Could not send invite: {}" instead of the real reason. With the string shape this function
    // used before, GoTrue couldn't extract a message from the hook's error response at all, so
    // ANY failure here -- not just this one -- was silently losing its real cause before it ever
    // reached admin.js's `err.message`. This shape fixes that for every future failure, not just
    // this specific sender bug.
    const message = String((err as Error)?.message || err);
    return new Response(JSON.stringify({ error: { http_code: 500, message } }), { status: 500 });
  }
});
