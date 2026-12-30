# Time Off approval emails go to the work address; real recipients on (2026-12-30)

Owner: "You can turn on, but lets make the approval emails go to everyones work email".

- `profiles.work_email` (`supabase/schema-timeoff-work-email-2026-12-30.sql`): optional, not readable from the app (SELECT on
  profiles is granted per column), never a sign-in address. Values were filled on the live database only, never in this repo.
- One rule, `timeOffAddressBook` in `supabase/functions/send-push/push-targets.js`: approver emails (payload.requestId) use the
  work address, else `profiles.email`. Decisions about someone's own time off and announcements use `profiles.email`.
  Used by send-push and `scripts/time-off-escalate.mjs`. The weekly coverage email (managers only) prefers it too.
- Real recipients: Edge Function secret TIMEOFF_EMAIL_MODE=recipient, and the two workflows default to recipient through
  `vars.TIMEOFF_EMAIL_MODE || 'recipient'`. **Off switch:** set BOTH the secret and the repository variable to owner_only.
- Still off by its own setting: the daily admin summary (`time_off_comm_settings.summary_enabled`).
- No screen edits work_email yet: a new approver who signs in with a personal address needs it set on the database.
