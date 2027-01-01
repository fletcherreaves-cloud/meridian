# Time Off invite reminders moved to daytime (2027-01-01, owner ask)

- Was: about 1:13, 2:37 and 4:07 AM Central. Now: about 9:13 AM, 10:13 AM and 2:13 PM Central (an hour later in summer), either side of the lunch rush.
- Two things start the job and both changed: GitHub's schedule (`.github/workflows/time-off-invite-reminders.yml`) and the database timer (`supabase/schema-timeoff-reminders-daytime-2027-01-01.sql`, which supersedes the reminder line in `schema-external-heartbeat-time-off-2026-12-22.sql`; do not re-run that older file's reminder statement).
- GitHub starts scheduled runs hours late, so the script also refuses to send outside 8am to 7pm Chicago time (`isReminderHour` in `scripts/timeoff-invite-reminders.mjs`). A dry run prints at any hour.
- Unchanged: who is due, the 60-a-run and 100-an-hour limits, and the 20-hour gap per person.
- Left for the next app release (admin-only wording): the Communications screen and the daily summary still say "overnight run" / "tonight's run", and the pull catalog says "Three runs overnight".
