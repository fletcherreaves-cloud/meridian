# Time Off data safety net (2026-12-19, before go-live)

Owner ask: "make sure as we update in the future it does not affect data in time off".

`src/__tests__/timeoff-data-safety-2026-12-19.test.js` runs in CI on every PR:

1. **Migrations.** No forward `supabase/**/*.sql` (rollback files excluded) may DROP TABLE,
   TRUNCATE, DROP COLUMN or DELETE FROM a `time_off_*` table, `pending_invites` or `profiles`.
   The only exception is `schema-profile-merge-2026-12-12.sql` (merge moves rows before removing
   the duplicate's). A new exception goes in `DESTRUCTIVE_SQL_ALLOWED` with its reason.
2. **App code.** No `.delete()` from src/ on the record tables (balances, requests, audit log,
   account status, balance-change requests, profiles). People leave via Deactivate, never delete.
   `saveTimeOffBalance`, `applyAutoGrant` and `decideBalanceChangeRequest` never write `used_days`
   (the database books it from approved requests).
3. **Round trips** through the real `src/lib/supabase.js` against `fake-time-off-supabase.js`:
   a blank-store Adjust files under the office (99999), marks it manual and keeps used days; a save
   comes back on the next load for its year; an auto grant never overwrites a manual row; every
   Adjust writes an audit entry; Time Off's current year is never before 2027.

Each guard was checked by breaking the thing it protects (a planted `delete from
time_off_balances` migration, and the office-store fix reverted): both tests failed, then passed
once restored.

Already in place before this and still relevant: `time-off-e2e-harness.test.js` and
`time-off-stress.test.js` (request/approve/cancel lifecycle against the same fake, with drift
guards pinning the fake to the SQL), `scripts/time-off-sql-probe.mjs` (real RLS policies in an
embedded Postgres), and the live RLS probe pattern (signed-in JWT claims inside a rolled-back
DO block) used for the super-admin and deactivate checks on 2026-12-19.

Not covered by tests (needs a decision, not code): Supabase backups / point-in-time recovery for
the live database. Check the plan's backup settings before Jan 1.
