// supabase/functions/_shared/invite-email.js -- the sign-in / invite email itself: subject and HTML (moved out of
// auth-send-email/index.ts 2026-12-24 so the app can show the real email before it goes out).
//
// Plain JS (no Deno-only APIs, no imports): the Edge Function sends exactly what this returns, and Time Off > Users,
// Bulk Import and Communications > Settings preview exactly the same thing. Change the wording here and redeploy
// auth-send-email; never keep a second copy in the app.
//
// `message` (owner, 2026-12-24: "add a custom message for that email before sending in the settings or when a batch is
// setup") is plain text typed by a Time Off admin. It is escaped, never treated as HTML, and only goes on an invite or an
// invite reminder, not on a routine sign-in link (inviteMessageFor).

const escapeHtml = (v) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const MAX_INVITE_MESSAGE = 1500;
export function cleanInviteMessage(v) {
  return String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, MAX_INVITE_MESSAGE);
}
// Blank line = new paragraph, single line break = line break.
export function messageBlock(message) {
  const text = cleanInviteMessage(message);
  if (!text) return '';
  return text.split(/\n\s*\n/).map(p => `<p style="font-size:15px;line-height:1.6;margin:0 0 16px;">${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
}
// Which message goes on this email. The invite's own message wins (an empty one means "no message for this batch");
// an invite with none saved uses the standing message from Communications > Settings.
export function inviteMessageFor({ kind, inviteMessage = null, defaultMessage = null } = {}) {
  if (kind !== 'invite' && kind !== 'invite_reminder') return '';
  return cleanInviteMessage(inviteMessage == null ? defaultMessage : inviteMessage);
}

const WRAP_OPEN = (brandLine) =>
  `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1a1a1a;">
<div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;margin-bottom:28px;">
${brandLine}
</div>`;
const WRAP_CLOSE = `</div>`;
const BUTTON = (url, label) =>
  `<p style="margin:0 0 28px;"><a href="${url}" style="display:inline-block;background-color:#f5bc00;color:#000000;font-weight:700;font-size:14px;text-decoration:none;padding:12px 26px;border-radius:6px;">${label}</a></p>`;
// The Time Off look for an email that is not a sign-in email (the Monday coverage email, 2026-12-30): same heading, type and
// button as the invite, from the same pieces, so the two cannot drift apart.
export const timeOffEmailShell = (inner) => WRAP_OPEN(BRAND(true)) + inner + WRAP_CLOSE;
export const emailButton = (url, label) => BUTTON(url, label);
// Who to contact with questions (owner, 2026-12-28): a name and address saved in Communications > Settings, so neither is in
// this file. Without a usable address the line falls back to "whoever sent you this invite".
export function cleanInviteContact(v) {
  const email = String(v?.email ?? '').trim(), name = String(v?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return { name, email: /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email) ? email : '' };
}
function questionsLine(contact) {
  const { name, email } = cleanInviteContact(contact);
  if (!email) return 'Questions getting started? Ask whoever sent you this invite.';
  return `Questions getting started? Contact ${name ? `${escapeHtml(name)} at ` : ''}<a href="mailto:${escapeHtml(email)}" style="color:#1a1a1a;">${escapeHtml(email)}</a>.`;
}
const FOOTER = (expiryNote, contact = null) => `
<p style="font-size:13px;color:#666666;line-height:1.6;margin:0 0 8px;">${expiryNote}</p>
<p style="font-size:13px;color:#666666;line-height:1.6;margin:0 0 8px;">Not expecting this? You can safely ignore it.</p>
<p style="font-size:13px;color:#666666;line-height:1.6;margin:0;">${questionsLine(contact)}</p>`;

// 6-digit code block (fix 2026-12-19): the app's "Forgot password?" screen asks for the code from this email, but the
// email only carried a button, so there was nothing to type in -- and a one-time link is often used up by an email
// security scanner before the person clicks it. Every sign-in email now shows the code too; the link still works.
const CODE_BLOCK = (code) => code ? `<p style="font-size:14px;line-height:1.6;margin:0 0 8px;color:#444444;">Or enter this code on the sign-in screen:</p>
<p style="font-size:30px;font-weight:800;letter-spacing:0.3em;margin:0 0 24px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;">${code}</p>` : '';

const LINK_EXPIRY_NOTE = "The link and the code are good for 7 days and each works once. If the link says it has expired or been used, enter the code instead.";

// Automated invite reminder (scripts/timeoff-invite-reminders.mjs): same branded email, "Reminder:" on the subject and
// one extra line, so the person can tell it apart from the first invite. Owner, 2026-12-21: no new template needed.
const REMINDER_LINE = `<p style="font-size:15px;line-height:1.6;margin:0 0 16px;">A quick reminder: you haven't signed in yet. Here's a fresh link.</p>`;
function reminderSubject(subject, reminder) {
  return reminder ? `Reminder: ${subject}` : subject;
}

export function fullMagicLinkEmail(firstName, url, code = '', reminder = false, message = '') {
  return {
    subject: reminderSubject('Your Meridian sign-in link', reminder),
    html: WRAP_OPEN('<span style="color:#f5bc00;">&#9679;</span> Meridian') +
      `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;">Hi ${firstName ? escapeHtml(firstName) : 'there'},</p>${reminder ? REMINDER_LINE : ''}${messageBlock(message)}
<p style="font-size:15px;line-height:1.6;margin:0 0 16px;">Here's your secure sign-in link for Meridian — your restaurant's operations dashboard. It pulls your store's sales, labor, food cost, and guest-satisfaction numbers into one place automatically, so you're not hunting across half a dozen logins.</p>
<p style="font-size:15px;line-height:1.6;margin:0 0 24px;">Includes Time Off — request and track vacation, PTO, and holiday time from the same place.</p>` +
      BUTTON(url, 'Sign in to Meridian') + CODE_BLOCK(code) + FOOTER(LINK_EXPIRY_NOTE) + WRAP_CLOSE,
  };
}

// How to keep Time Off on a phone like an app (owner, 2026-12-28). After signing in, because that is when the page is named
// "Time Off" for the phone (src/lib/home-screen-name.js). The iPhone wording covers both Safari layouts: Share on the bar,
// or behind the menu button by the address (iOS 26 and later). The saved app keeps its own sign-in, hence the last line.
const SAVE_STEP = (label, text) => `<p style="font-size:14px;line-height:1.6;margin:0 0 10px;"><strong>${label}:</strong> ${text}</p>`;
const SAVE_AS_APP = `<div style="background:#f6f6f6;border-radius:8px;padding:16px 18px 8px;margin:0 0 24px;">
<p style="font-size:15px;font-weight:700;margin:0 0 8px;">Keep Time Off on your phone like an app</p>
<p style="font-size:14px;line-height:1.6;margin:0 0 10px;">Sign in first, then:</p>` +
  SAVE_STEP('iPhone (Safari)', 'Tap the Share button (a square with an arrow pointing up). If you don\'t see it, tap the menu button next to the web address first. Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.') +
  SAVE_STEP('Android (Chrome)', 'Tap the three dots in the top corner, tap <strong>Add to Home screen</strong>, then <strong>Install</strong>.') +
  `<p style="font-size:14px;line-height:1.6;margin:0 0 10px;">Open it from your home screen and sign in with your email and the password you chose.</p>
</div>`;

export function timeOffOnlyMagicLinkEmail(firstName, url, code = '', reminder = false, message = '', saveSteps = true, contact = null) {
  return {
    subject: reminderSubject('Your Time Off sign-in link', reminder),
    html: WRAP_OPEN('🗓&nbsp; Time Off') +
      `<p style="font-size:15px;line-height:1.6;margin:0 0 12px;">Hi ${firstName ? escapeHtml(firstName) : 'there'},</p>${reminder ? REMINDER_LINE : ''}${messageBlock(message)}
<p style="font-size:15px;line-height:1.6;margin:0 0 24px;">Here's your secure sign-in link for Time Off — track planned vacations, and manage and request PTO and holidays, right from your phone or any browser.</p>` +
      BUTTON(url, 'Sign in to Time Off') + CODE_BLOCK(code) + (saveSteps ? SAVE_AS_APP : '') + FOOTER(LINK_EXPIRY_NOTE, contact) + WRAP_CLOSE,
  };
}

// Fallbacks for auth email kinds this app doesn't currently generate (recovery/invite/
// email_change/signup/reauthentication) -- kept close to Supabase's own defaults so none of
// those flows silently break if one is ever triggered, now that this function is the exclusive
// sender for EVERY GoTrue auth email once the hook is enabled, not just magic links.
const BRAND = (timeOffOnly) => timeOffOnly ? '🗓&nbsp; Time Off' : '<span style="color:#f5bc00;">&#9679;</span> Meridian';
const GENERIC_SUBJECTS = {
  recovery: 'Reset your password',
  invite: "You've been invited",
  email_change: 'Confirm your new email address',
  email_change_current: 'Confirm your new email address',
  signup: 'Confirm your email address',
  reauthentication: 'Your verification code',
};
export function genericEmail(actionType, url, code = '', { timeOffOnly = false, contact = null } = {}) {
  const subject = GENERIC_SUBJECTS[actionType] || (timeOffOnly ? 'Time Off: action required' : 'Meridian — action required');
  const label = actionType === 'recovery' ? 'Reset your password'
    : actionType === 'invite' ? 'Accept invitation'
    : actionType === 'signup' ? 'Confirm email address'
    : 'Continue';
  return {
    subject,
    html: WRAP_OPEN(BRAND(timeOffOnly)) +
      BUTTON(url, label) + CODE_BLOCK(code) + FOOTER(LINK_EXPIRY_NOTE, contact) + WRAP_CLOSE,
  };
}

// Changing the sign-in email (owner, 2026-12-28: "what happens if user changes their email here"). Supabase asks both
// addresses to confirm when Secure Email Change is on, in ONE hook call, and this function has to send both emails. The
// field names are crossed on purpose by Supabase: token_hash_new belongs to the CURRENT address, token_hash to the NEW one.
// Returns [{ to, tokenHash, which }], new address first. With the setting off there is only the new-address link.
export function emailChangeSends({ currentEmail = '', newEmail = '', tokenHash = '', tokenHashNew = '' } = {}) {
  const out = [];
  if (newEmail && tokenHash) out.push({ to: newEmail, tokenHash, which: 'new' });
  if (currentEmail && tokenHashNew) out.push({ to: currentEmail, tokenHash: tokenHashNew, which: 'current' });
  return out;
}
export function emailChangeEmail({ timeOffOnly = true, firstName = '', url = '#', which = 'new', newEmail = '', both = true, contact = null } = {}) {
  const app = timeOffOnly ? 'Time Off' : 'Meridian';
  const p = (t, gap = 16) => `<p style="font-size:15px;line-height:1.6;margin:0 0 ${gap}px;">${t}</p>`;
  return {
    subject: which === 'new' ? `Confirm your new ${app} email` : `Confirm the change to your ${app} email`,
    html: WRAP_OPEN(BRAND(timeOffOnly)) + p(`Hi ${firstName ? escapeHtml(firstName) : 'there'},`, 12) +
      p(`You asked to change your ${app} sign-in email to <strong>${escapeHtml(newEmail)}</strong>.`) +
      p(both ? `We emailed a link to your old address and your new one. Open both to finish. Until then, keep signing in with your old email.`
        : 'Open the link to finish. Until then, keep signing in with your old email.', 24) +
      BUTTON(url, which === 'new' ? 'Confirm new email' : 'Confirm the change') +
      FOOTER("The link is good for 7 days and works once. If you didn't ask for this, don't open it, and nothing will change.", contact) + WRAP_CLOSE,
  };
}

// Who the email says it is from (owner, 2026-12-26). Same rule as magicLinkEmail: Time Off only people see "Time Off",
// everyone else "Meridian". Only the display name changes; the address stays the verified one.
export function emailSenderName(timeOffOnly) { return timeOffOnly ? 'Time Off' : 'Meridian'; }

// The email for a magic link: Time Off only people get the Time Off version, everyone else the full Meridian one.
export function magicLinkEmail({ timeOffOnly = true, firstName = '', url = '#', code = '', reminder = false, message = '', saveSteps = true, contact = null } = {}) {
  return timeOffOnly ? timeOffOnlyMagicLinkEmail(firstName, url, code, reminder, message, saveSteps, contact) : fullMagicLinkEmail(firstName, url, code, reminder, message);
}
