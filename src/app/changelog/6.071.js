// @ts-nocheck
export default {version:'6.071', date:'2026-12-12', changes:[
  'Added: Time Off Announcements -- a new admin-only authoring surface inside Time Off (owner '
  + 'ask, verbatim: "an announcement feature for admin only in Time Off... capable for audience, '
  + 'but only eligible employees... individual, group or bulk messages... minimally a splash '
  + 'screen or somehow forced way to show the message when logging in"). New "Announcements" tab '
  + '(Time Off > Admin) composes a title+message and targets it at a single person, a role/store '
  + 'group, or every Time-Off-eligible employee -- the same eligible-roster population Users & '
  + 'Balances already shows, never the whole profiles table. On send: a time_off_announcement_reads '
  + 'row is written per resolved target (this is what makes delivery trackable and "still pending" '
  + 'checkable at any time) and a best-effort push notification fires via the existing Time Off '
  + 'push pipeline (notifyTimeOffEvent/send-push) -- the SAME mechanism approve/deny/new-request '
  + 'already use, not a new one.',
  'The forced half of the ask: on login, any targeted person with an unacknowledged announcement '
  + 'gets a genuinely unclosable splash (no close button, no backdrop-dismiss) before the rest of '
  + 'the app mounts -- for both a full-access user and a Time-Off-only locked account identically. '
  + 'Clicking "I\'ve read this" acknowledges it; several pending announcements show one at a time '
  + 'until the queue is empty. Push is additive, never a substitute -- the splash\'s guarantee '
  + 'comes entirely from the delivery rows written at send time, never from whether the push '
  + 'succeeds. This is a deliberately separate feature from the existing app-wide dismissible '
  + 'announcement banner (SMG/general bulletins) -- that one is role/loc-scoped and dismissible; '
  + 'this one is named-person-scoped and forced.',
  'New tables (time_off_announcements, time_off_announcement_reads), applied live via the Supabase '
  + 'Management API and read back directly to confirm columns, all 6 RLS policies, and a real '
  + 'insert/acknowledge/un-acknowledge-blocked/cleanup round trip. New '
  + 'src/engine/time-off-announcements.js (resolveAnnouncementAudience -- the one place "who does '
  + 'this resolve to" is decided, shared by the live send-preview and the real send) and '
  + 'src/features/time-off-announcement-gate.js (the forced splash itself). ModalShell gained an '
  + 'additive `hideClose` prop for this. 23 new tests across engine-level audience resolution and a '
  + 'real-component mount proving the splash actually blocks and actually clears.',
]};
