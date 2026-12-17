// @ts-nocheck
export default {version:'6.211', date:'2026-12-17', headline:'A new data health badge shows whether this morning\'s check of the sales and speed numbers has run.', changes:[
  'New badge in the top bar and at the top of Home: green, yellow or red once the morning check of sales and speed numbers against MyQSRSoft is in, grey "Not checked yet" if it is still missing after 10:00 AM Central. Tap it for the headline, one line per check and the time it ran. Admin and owner also get a Stream Health link.',
  'The color is the worse of the morning check and the app\'s own freshness check (the same rule SAGE and Stream Health already use, summarizeDataHealth), so a green morning check cannot hide a stale stream. With no morning check yet, a warn or crit freshness result still shows its own color instead of grey.',
  'New table claude_data_health (supabase/schema-claude-data-health-2026-12-17.sql): one row per business day, readable by any signed-in user, written only at the service level. The badge code is small and eager; the logic and popover load on demand.',
  'Stream Health (admin and owner) gains one line: how many of the last 14 business days the morning check ran. At 14 of 14 it also names the parked Claude integrations ready to pick up.',
]};
