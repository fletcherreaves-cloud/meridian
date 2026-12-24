// @ts-nocheck
// "Copy emails" on Time Off > Users and Bulk Import (owner, 2026-12-24: "an easy way to copy all batched email addresses
// for an easy copy/paste in case we want to send emails outside of time off"). Pure: which addresses, in which group.
// An address nobody can receive at (placeholder, store inbox) is left out and reported by name, same rule as an invite.
import { inviteEmailProblem } from './time-off.js';

export const EMAIL_GROUPS = [
  { id: 'not_invited', label: 'Not invited yet' },
  { id: 'not_signed_in', label: 'Invited, not signed in' },
  { id: 'signed_in', label: 'Active' },
];
// "Active" also covers an account whose last sign-in is not known here.
function groupOf(row, lastLogins) {
  if (!row.personId) return row.invitedAt ? 'not_signed_in' : 'not_invited';
  return row.personId in lastLogins && !lastLogins[row.personId] ? 'not_signed_in' : 'signed_in';
}

export function emailListGroups(rows = [], { profiles = [], lastLogins = {} } = {}) {
  const accountEmail = new Map((profiles || []).map(p => [p.id, p.email]));
  const groups = Object.fromEntries(EMAIL_GROUPS.map(g => [g.id, []]));
  const seen = new Set(), skipped = [];
  for (const r of rows || []) {
    if (!r || (!r.personId && !r.staged)) continue;
    const email = String((r.personId && accountEmail.get(r.personId)) || r.email || r.preferredEmail || '').trim().toLowerCase();
    if (inviteEmailProblem(email)) { skipped.push(r.name || email || 'Unknown'); continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    groups[groupOf(r, lastLogins || {})].push(email);
  }
  return { groups: EMAIL_GROUPS.map(g => ({ ...g, emails: groups[g.id] })), skipped };
}

// Gmail and Apple Mail take commas; Outlook wants semicolons; one per line pastes into a spreadsheet column.
export const EMAIL_FORMATS = [
  { id: 'comma', label: 'Gmail', sep: ', ' },
  { id: 'semicolon', label: 'Outlook', sep: '; ' },
  { id: 'line', label: 'One per line', sep: '\n' },
];
export function joinEmails(emails = [], format = 'comma') {
  return emails.join((EMAIL_FORMATS.find(f => f.id === format) || EMAIL_FORMATS[0]).sep);
}
