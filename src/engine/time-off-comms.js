// @ts-nocheck
// Time Off communication console -- pure logic (owner ask 2026-12-21, design in memory/plan-timeoff-comm-console-2026-12-22.md).
//
// One module, three callers, so they can never disagree about who is due what:
//   - scripts/timeoff-invite-reminders.mjs  (nightly: who gets an automated reminder tonight -- planInviteReminders)
//   - scripts/timeoff-comm-summary.mjs      (8am CT: the admin summary -- summarizeEmailLog / commNeedsAttention / buildCommSummaryEmail)
//   - src/views/time-off-comms.js           (the Communications tab: same states, same "needs attention" list, the log filters)
// No I/O here; every function takes plain rows and a `now`.
//
// REMINDER RULE (owner default 2026-12-21: 4 days before expiry, 2 days before, last day)
//   A sign-in link lasts 7 days (live auth config mailer_otp_exp = 604800). The reminder cycle is anchored on the
//   invite's invited_at (every manual send rewrites it). A reminder setting of d means "when d whole days are left on the
//   original link": it becomes due once  now >= anchor + 7d - (d+1) days  -- so 0 is the last day, 2 is the day with
//   2-3 days left, 4 the day with 4-5 days left. A nightly job lands in each of those day-windows exactly once.
//   Each reminder sends a FRESH link (its own 7 days), but the cycle stays anchored on the original invite, so
//   reminders stop after the last configured one and can never loop. If a run was missed and two windows are due at
//   once, ONE reminder goes (the latest window) and both are marked done. Never two automated sends to one person
//   within 20 hours, and never within 20 hours of the manual invite itself.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
export const LINK_TTL_MS = 7 * DAY_MS;
export const MIN_REMINDER_GAP_MS = 20 * HOUR_MS;
export const DEFAULT_REMINDER_DAYS = [4, 2, 0];
export const MAX_REMINDER_DAY = 6;
// Live auth config rate_limit_otp = 150 sign-in links per hour. Automated sends stay well under it, leaving room for
// an admin sending a wave by hand in the same hour.
export const OTP_HOURLY_CEILING = 150;
export const AUTOMATED_HOURLY_CAP = 100;

export const EMAIL_KINDS = ['invite', 'invite_reminder', 'sign_in', 'auth_other', 'time_off_notice', 'announcement', 'notice', 'admin_summary', 'digest', 'other'];
export const KIND_LABELS = {
  invite: 'Invite', invite_reminder: 'Invite reminder', sign_in: 'Sign-in link', auth_other: 'Account email',
  time_off_notice: 'Time Off notice', announcement: 'Announcement', notice: 'Notice', admin_summary: 'Admin summary',
  digest: 'Digest', other: 'Other',
};
export const EMAIL_STATUSES = ['queued', 'sent', 'delivered', 'delayed', 'failed', 'bounced', 'complained'];
export const STATUS_LABELS = {
  queued: 'Queued', sent: 'Sent', delivered: 'Delivered', delayed: 'Delayed', failed: 'Failed', bounced: 'Bounced', complained: 'Marked spam',
};
export const PROBLEM_STATUSES = new Set(['failed', 'bounced', 'complained']);
export function statusTone(status) {
  if (status === 'delivered') return 'good';
  if (PROBLEM_STATUSES.has(status)) return 'crit';
  if (status === 'delayed') return 'warn';
  return 'muted';
}

export const normEmail = (e) => String(e || '').trim().toLowerCase();
const ms = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null; };
const nowMs = (now) => (now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now());

export function reminderDayLabel(d) {
  if (d === 0) return 'Last day';
  return d === 1 ? '1 day before' : `${d} days before`;
}

// null / undefined -> the owner's default; [] stays [] (reminders configured off). Whole days 0..6, unique, largest first.
export function normalizeReminderDays(days) {
  if (days == null) return [...DEFAULT_REMINDER_DAYS];
  if (!Array.isArray(days)) return [...DEFAULT_REMINDER_DAYS];
  const out = [...new Set(days.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= MAX_REMINDER_DAY))];
  return out.sort((a, b) => b - a);
}

export function describeReminderSchedule(days) {
  const d = normalizeReminderDays(days);
  if (!d.length) return 'No automated reminders';
  return d.map(reminderDayLabel).join(', ');
}

// How many automated sign-in links may go out right now: the per-run cap, less what the project already sent in the
// trailing hour (any invite / reminder / sign-in link counts against the same Auth limit).
export function reminderBudget({ maxPerRun = 60, hourlyCap = AUTOMATED_HOURLY_CAP, sentLastHour = 0 } = {}) {
  return Math.max(0, Math.min(maxPerRun, hourlyCap - (Number(sentLastHour) || 0)));
}

// One invite's reminder state. `account` = { id, lastSignInAt } from auth.users (null = no account yet).
// Returns { status, ... } where status is one of:
//   not_sent | no_account | signed_in | expired | done | waiting | too_soon | suppressed | due
export function inviteReminderState(invite, { now, reminderDays, account = null, suppressed = false } = {}) {
  const t = nowMs(now);
  const email = normEmail(invite?.email);
  const days = normalizeReminderDays(reminderDays);
  const anchor = ms(invite?.invitedAt);
  const base = { email, anchor: anchor != null ? new Date(anchor).toISOString() : null };
  if (anchor == null) return { ...base, status: 'not_sent' };
  if (account && account.lastSignInAt) return { ...base, status: 'signed_in' };
  if (!account) return { ...base, status: 'no_account' };

  const inCycle = ms(invite.reminderAnchor) === anchor;
  const sent = inCycle ? normalizeReminderDays(invite.reminderOffsetsSent || []) : [];
  const lastRem = inCycle ? ms(invite.lastReminderAt) : null;
  const lastTouch = Math.max(anchor, lastRem || 0);
  const linkExpiresAt = lastTouch + LINK_TTL_MS;
  const cycleEnd = anchor + LINK_TTL_MS;
  const remaining = days.filter(d => !sent.includes(d));
  const out = {
    ...base, offsetsSent: sent, remainingReminders: remaining.length,
    linkExpiresAt: new Date(linkExpiresAt).toISOString(), cycleEndsAt: new Date(cycleEnd).toISOString(),
    lastReminderAt: lastRem ? new Date(lastRem).toISOString() : null,
  };
  if (t >= linkExpiresAt) return { ...out, status: 'expired' };
  if (t >= cycleEnd || !remaining.length) return { ...out, status: 'done' };
  const dueAt = d => cycleEnd - (d + 1) * DAY_MS;
  const due = remaining.filter(d => t >= dueAt(d));
  if (!due.length) {
    const next = Math.max(...remaining);
    return { ...out, status: 'waiting', nextOffset: next, nextAt: new Date(Math.max(dueAt(next), lastTouch + MIN_REMINDER_GAP_MS)).toISOString() };
  }
  const dueOffset = Math.min(...due);
  if (suppressed) return { ...out, status: 'suppressed', dueOffset, markOffsets: due };
  if (t - lastTouch < MIN_REMINDER_GAP_MS) {
    return { ...out, status: 'too_soon', dueOffset, markOffsets: due, nextAt: new Date(lastTouch + MIN_REMINDER_GAP_MS).toISOString() };
  }
  return { ...out, status: 'due', dueOffset, markOffsets: due };
}

// The nightly plan. invites: pending_invites rows (camelCase: email, invitedAt, reminderAnchor, reminderOffsetsSent,
// lastReminderAt, stagedName, stagedLoc). accounts: Map(lowercased email -> { id, lastSignInAt }). suppressed: Set of
// lowercased emails. Most urgent first (soonest link expiry), capped at `budget`; the rest are `deferred` -- reported,
// never dropped (the next run picks them up, still inside their window or the next one).
export function planInviteReminders({ invites = [], accounts = new Map(), suppressed = new Set(), reminderDays, enabled = true, now, budget = Infinity } = {}) {
  const counts = {};
  const states = [];
  for (const inv of invites) {
    const email = normEmail(inv?.email);
    if (!email) continue;
    const st = inviteReminderState(inv, { now, reminderDays, account: accounts.get(email) || null, suppressed: suppressed.has(email) });
    st.invite = inv;
    states.push(st);
    counts[st.status] = (counts[st.status] || 0) + 1;
  }
  const dueAll = enabled ? states.filter(s => s.status === 'due').sort((a, b) => Date.parse(a.linkExpiresAt) - Date.parse(b.linkExpiresAt)) : [];
  const cap = Number.isFinite(budget) ? Math.max(0, Math.floor(budget)) : dueAll.length;
  return { enabled: !!enabled, states, counts, due: dueAll.slice(0, cap), deferred: dueAll.slice(cap) };
}

// The pending_invites write after a reminder went out (or failed for a reason retrying won't fix).
export function reminderBookkeepingPatch(state, { now } = {}) {
  const t = new Date(nowMs(now)).toISOString();
  const sent = normalizeReminderDays([...(state.offsetsSent || []), ...(state.markOffsets || [])]);
  return {
    reminder_anchor: state.anchor,
    reminder_offsets_sent: sent,
    last_reminder_at: t,
    reminder_count: (Number(state.invite?.reminderCount) || 0) + 1,
  };
}

// A retry next run cannot help a rejected address; it can help a rate limit or a network blip.
export function isRetryableSendError(err) {
  const s = String(err?.status || err?.code || '') + ' ' + String(err?.message || err || '');
  return /429|rate.?limit|too many|timeout|timed out|network|fetch failed|ECONN|5\d\d/i.test(s);
}

// ── Log summaries ───────────────────────────────────────────────────────────────────────────────
export function summarizeEmailLog(rows = [], { now, windowMs = DAY_MS } = {}) {
  const t = nowMs(now);
  const inWin = rows.filter(r => { const c = ms(r.createdAt); return c != null && c > t - windowMs && c <= t; });
  const byStatus = Object.fromEntries(EMAIL_STATUSES.map(s => [s, 0]));
  const byKind = {};
  for (const r of inWin) {
    byStatus[r.status] = (byStatus[r.status] || 0) + 1;
    byKind[r.kind] = (byKind[r.kind] || 0) + 1;
  }
  const failures = inWin.filter(r => PROBLEM_STATUSES.has(r.status)).sort((a, b) => (ms(b.statusAt) || 0) - (ms(a.statusAt) || 0));
  const attempted = inWin.filter(r => r.status !== 'queued').length;
  return {
    total: inWin.length, attempted, byStatus, byKind, failures,
    delivered: byStatus.delivered + byStatus.complained,      // a complaint means it was delivered
    failed: byStatus.failed + byStatus.bounced + byStatus.complained,
    pending: byStatus.sent + byStatus.delayed + byStatus.queued,
  };
}

// Problems an admin should act on: the LATEST email to each address within the lookback is failed / bounced / marked
// spam (a later successful send resolves an earlier failure), plus every active bounce/complaint flag. And invites
// whose links are expiring with no reminders left, or have expired without a sign-in.
// Two kinds are left out because nobody can act on them (owner, 2027-01-02); both stay in the email log:
//   - texts to a phone, which are not a person's email;
//   - a sign-in email to an address its person no longer uses, once an email has gone through at their new one. Only the
//     sign-in kinds, because Time Off notices can go to a work address that differs from the sign-in one on purpose.
// profiles: [{ id, email }], the addresses people use now.
const SIGN_IN_KINDS = new Set(['invite', 'invite_reminder', 'sign_in', 'auth_other']);
export function commNeedsAttention({ logRows = [], suppressions = [], inviteStates = [], profiles = [], now, lookbackMs = 14 * DAY_MS, expiringWithinMs = 2 * DAY_MS } = {}) {
  const t = nowMs(now);
  const latest = new Map();
  for (const r of logRows) {
    const c = ms(r.createdAt);
    if (c == null || c < t - lookbackMs || r.status === 'queued') continue;
    const e = normEmail(r.recipientEmail);
    const prev = latest.get(e);
    if (!prev || c > ms(prev.createdAt)) latest.set(e, r);
  }
  const active = suppressions.filter(s => !s.clearedAt);
  const supByEmail = new Map(active.map(s => [normEmail(s.email), s]));
  const emailNow = new Map(profiles.filter(p => p.id && p.email).map(p => [p.id, normEmail(p.email)]));
  const replaced = (e, r) => {
    const cur = SIGN_IN_KINDS.has(r.kind) && r.profileId ? emailNow.get(r.profileId) : null;
    const next = cur && cur !== e ? latest.get(cur) : null;
    return !!next && next.status === 'delivered' && ms(next.createdAt) > ms(r.createdAt);
  };
  const problems = [];
  const seen = new Set();
  for (const [e, r] of latest) {
    if (isTextAlertAddress(e) || replaced(e, r)) { seen.add(e); continue; }
    if (!PROBLEM_STATUSES.has(r.status) && !supByEmail.has(e)) continue;
    seen.add(e);
    const sup = supByEmail.get(e) || null;
    problems.push({ email: e, profileId: r.profileId || null, loc: r.loc || null, kind: r.kind, subject: r.subject || '',
      status: PROBLEM_STATUSES.has(r.status) ? r.status : (sup ? sup.reason : r.status), error: r.error || sup?.detail || '',
      at: r.statusAt || r.createdAt, suppressed: !!sup });
  }
  for (const s of active) {
    const e = normEmail(s.email);
    if (seen.has(e) || isTextAlertAddress(e)) continue;
    problems.push({ email: e, profileId: null, loc: null, kind: null, subject: '', status: s.reason, error: s.detail || '', at: s.lastEventAt, suppressed: true });
  }
  problems.sort((a, b) => (ms(b.at) || 0) - (ms(a.at) || 0));
  const expiring = inviteStates.filter(s => s.status === 'done' && Date.parse(s.linkExpiresAt) - t <= expiringWithinMs)
    .sort((a, b) => Date.parse(a.linkExpiresAt) - Date.parse(b.linkExpiresAt));
  const expired = inviteStates.filter(s => s.status === 'expired')
    .sort((a, b) => Date.parse(b.linkExpiresAt) - Date.parse(a.linkExpiresAt));
  return { problems, expiring, expired };
}

// ── Who is this address? ────────────────────────────────────────────────────────────────────────
// roster: Time Off eligible roster rows ({personId, name, email, loc}); profiles: {id, name, email, accessible_locs};
// pendingInvites: camelCase rows ({email, stagedName, stagedLoc}). Returns resolve(email, profileId) -> {name, loc, personId}.
// Meridian's own data alerts also go out as texts, through a phone carrier's email-to-text address (number@txt.att.net). They land in the same log but are
// nobody's email, so they get a plain label and no "Fix email" (owner, 2026-12-23: "noticed, lack of name").
export const TEXT_ALERT_LABEL = 'Text alert to a phone (system)';
const TEXT_GATEWAYS = /@(txt|mms)\.att\.net$|@(vtext|vzwpix)\.com$|@tmomail\.net$|@messaging\.sprintpcs\.com$/;
export const isTextAlertAddress = (email) => TEXT_GATEWAYS.test(normEmail(email));

export function buildPersonResolver({ roster = [], profiles = [], pendingInvites = [] } = {}) {
  const byId = new Map(), byEmail = new Map();
  const put = (id, email, v) => {
    if (id && !byId.has(id)) byId.set(id, v);
    const e = normEmail(email);
    if (e && !byEmail.has(e)) byEmail.set(e, v);
  };
  for (const r of roster) put(r.personId, r.email, { name: r.name || null, loc: r.loc || null, personId: r.personId || null });
  for (const p of profiles) {
    const locs = Array.isArray(p.accessible_locs) ? p.accessible_locs.filter(l => l && l !== '__none__') : [];
    const nm = p.name && !String(p.name).includes('@') ? p.name : null;
    put(p.id, p.email, { name: nm, loc: locs.length === 1 ? String(locs[0]).replace(/^0+/, '') : null, personId: p.id });
  }
  for (const i of pendingInvites) put(null, i.email, { name: i.stagedName || null, loc: i.stagedLoc ? String(i.stagedLoc).replace(/^0+/, '') : null, personId: null });
  return (email, profileId) => {
    const a = (profileId && byId.get(profileId)) || byEmail.get(normEmail(email)) || null;
    return { name: a?.name || (isTextAlertAddress(email) ? TEXT_ALERT_LABEL : null), loc: a?.loc || null, personId: a?.personId || profileId || null };
  };
}

// The Log view's filter. query matches name or email; loc matches the row's own store or the person's store.
export function filterEmailLog(rows = [], { query = '', kind = 'all', status = 'all', loc = 'all', sinceMs = null, now, resolve = null } = {}) {
  const t = nowMs(now);
  const q = String(query || '').trim().toLowerCase();
  return rows.filter(r => {
    if (kind !== 'all' && r.kind !== kind) return false;
    if (status === 'problem' ? !PROBLEM_STATUSES.has(r.status) : (status !== 'all' && r.status !== status)) return false;
    if (sinceMs != null) { const c = ms(r.createdAt); if (c == null || c < t - sinceMs) return false; }
    const who = resolve ? resolve(r.recipientEmail, r.profileId) : { name: null, loc: null };
    const rowLoc = r.loc || who.loc || null;
    if (loc !== 'all' && String(rowLoc || '').replace(/^0+/, '') !== String(loc).replace(/^0+/, '')) return false;
    if (q && !(`${who.name || ''} ${r.recipientEmail || ''} ${r.subject || ''}`.toLowerCase().includes(q))) return false;
    return true;
  });
}

// ── The 8am admin summary email ─────────────────────────────────────────────────────────────────
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtWhen = (iso, tz = 'America/Chicago') => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-US', { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
};

export function failureReason(p) {
  if (p.status === 'bounced') return 'Bounced (address rejected)' + (p.error ? `: ${p.error}` : '');
  if (p.status === 'complained') return 'Marked as spam by the recipient';
  return 'Failed to send' + (p.error ? `: ${p.error}` : '');
}

export function buildCommSummaryEmail({ now, summary, attention, waiting = 0, consoleUrl, resolve = () => ({}), storeName = (l) => l, maxRows = 25 } = {}) {
  const who = (email, profileId) => {
    const p = resolve(email, profileId) || {};
    const store = p.loc ? ` (${storeName(p.loc)})` : '';
    return `${p.name || email}${store}`;
  };
  const s = summary;
  const subject = `Time Off emails, last 24 hours: ${s.attempted} sent, ${s.delivered} delivered, ${s.failed} failed`;
  const link = (label) => `<a href="${esc(consoleUrl)}" style="color:#0a66c2">${esc(label)}</a>`;
  const list = (items, render) => items.length
    ? `<ul style="margin:0 0 14px;padding-left:18px">${items.slice(0, maxRows).map(i => `<li style="margin:0 0 4px">${render(i)}</li>`).join('')}</ul>` +
      (items.length > maxRows ? `<p style="margin:0 0 14px;color:#666">…and ${items.length - maxRows} more in the console.</p>` : '')
    : '<p style="margin:0 0 14px;color:#666">None.</p>';
  const failuresHtml = list(attention.problems, p => `<strong>${esc(who(p.email, p.profileId))}</strong>, ${esc(p.email)}: ${esc(failureReason(p))}${p.at ? ` <span style="color:#888">(${esc(fmtWhen(p.at))})</span>` : ''}`);
  const expiringHtml = list([...attention.expiring, ...attention.expired.filter(x => Date.parse(x.linkExpiresAt) > nowMs(now) - 7 * DAY_MS)],
    x => `<strong>${esc(who(x.email, null))}</strong>, ${esc(x.email)}: ${x.status === 'expired' ? 'link expired' : 'link expires'} ${esc(fmtWhen(x.linkExpiresAt))}, not signed in, no reminders left`);
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:14px;color:#222;max-width:560px">
<p style="margin:0 0 4px;font-weight:700;font-size:16px">Time Off email summary</p>
<p style="margin:0 0 14px;color:#666">The 24 hours to ${esc(fmtWhen(new Date(nowMs(now)).toISOString()))} CT. Follow up on anything below in the ${link('Communication console')}.</p>
<table style="border-collapse:collapse;margin:0 0 16px"><tr>
<td style="padding:6px 14px 6px 0"><strong>${s.attempted}</strong> sent</td>
<td style="padding:6px 14px">${s.delivered} delivered</td>
<td style="padding:6px 14px">${s.pending} not confirmed yet</td>
<td style="padding:6px 14px;color:${s.failed ? '#b00020' : '#222'}"><strong>${s.failed}</strong> failed</td></tr></table>
<p style="margin:0 0 6px;font-weight:700">Needs follow-up: failed, bounced or marked spam (${attention.problems.length})</p>
<p style="margin:0 0 8px;color:#666">Usually a mistyped or old address. Fix the email in the console and the invite goes again.</p>
${failuresHtml}
<p style="margin:0 0 6px;font-weight:700">Invites running out with no reminders left</p>
${expiringHtml}
${waiting ? `<p style="margin:0 0 14px;color:#666">${waiting} reminder${waiting === 1 ? ' is' : 's are'} due and waiting for the next run.</p>` : ''}
<p style="margin:0">${link('Open the Communication console')}</p>
</div>`;
  const text = [
    `Time Off email summary (last 24 hours): ${s.attempted} sent, ${s.delivered} delivered, ${s.pending} not confirmed yet, ${s.failed} failed.`,
    '', `Needs follow-up (${attention.problems.length}):`,
    ...attention.problems.slice(0, maxRows).map(p => `- ${who(p.email, p.profileId)}, ${p.email}: ${failureReason(p)}`),
    '', 'Invites running out with no reminders left:',
    ...[...attention.expiring, ...attention.expired].slice(0, maxRows).map(x => `- ${who(x.email, null)}, ${x.email}: ${x.status === 'expired' ? 'expired' : 'expires'} ${fmtWhen(x.linkExpiresAt)}`),
    '', `Console: ${consoleUrl}`,
  ].join('\n');
  return { subject, html, text };
}

// Hour-of-day in Chicago (the summary goes at 8am CT whatever daylight saving is doing; the workflow fires at both
// candidate UTC hours and the script keeps the one that lands in the 8 o'clock window).
export function chicagoHour(now) {
  return Number(new Date(nowMs(now)).toLocaleString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }));
}
export function isSummaryHour(now) {
  const h = chicagoHour(now);
  return h >= 8 && h < 10;
}
