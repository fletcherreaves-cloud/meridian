# Time Off announcements: channels, formatting, reachable count (2026-12-21, v6.299)

Owner asks (same day): send as Alert / Email / both; format messages where the channel allows,
plain text elsewhere; "matched" should count only staged invites and real users; Group should
offer the same role pills as the Users tab.

What shipped
- `createTimeOffAnnouncement({..., channels})`: `alert` writes `time_off_announcement_reads` (login
  splash) and a bell row; `email` sets `notify_email`. Email-only rows are inserted with
  `dismissed_at` set, so the bell (every loader filters `dismissed_at is null`) never shows them,
  while send-push still emails them (it does not read `dismissed_at`).
- Formatting: `src/engine/simple-format.js` is the one parser (bold, italic, https links, bullets,
  paragraphs; never raw HTML). Splash, composer preview and admin list render it with
  `src/components/FormattedText.js`; the email renders `payload.formattedBody` through the same
  file (send-push imports it from `src/engine`, sage-chat precedent). `detail` is always plain text,
  so an older send-push deploy just shows plain text.
- Count: `resolveAnnouncementAudience(..., { stagedInvites })` keeps a no-account row only if it
  matches an unconsumed `pending_invites` row by email or staged name.
- Role pills: `rolePillIds` / `rolePillLabel` / `rowMatchesRolePill` / `isOmRow` now live in
  `src/engine/time-off.js` and feed both the Users tab and the Group picker.

Open
- `supabase/schema-timeoff-announcement-channels-2026-12-21.sql` (adds `channels text[]`) needs
  to be applied; until then the insert retries without the column and the list shows "Alert + Email".
- Email formatting needs a send-push redeploy to take effect.
- v6.300 added colors ({red:..} {orange:..} {green:..} {blue:..}, theme tokens in app, fixed hex in email) and ==highlight== (fixed pale yellow + dark text in both modes).
- Device push is not offered: send-push has no VAPID keys.
