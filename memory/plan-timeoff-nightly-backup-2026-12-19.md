# Time Off nightly backup + restore drill (2026-12-19)

Owner decision (relayed by The Pass, part of the Time Off go-live plan): "free nightly export plus
a restore drill" for the Time Off data. Test invites go out 2026-12-23; real employees from
2027-01-01. Built by Briggs (Receiving), dispatched by Mise. Shipped as v6.262 in a draft PR; the
bucket setup SQL was NOT run by that PR.

## What Supabase already gives this project (measured 2026-12-19, Management API, read-only)

- Organization plan: **pro**. Compute add-on `ci_small`. Postgres 17.6.
- `GET /v1/projects/{ref}/database/backups`: `walg_enabled: true`, **`pitr_enabled: false`**.
  **8 daily physical backups listed, all `COMPLETED`, taken at ~06:06 UTC each day**
  (2026-12-12 through 2026-12-19). So real daily backups DO exist, kept about 7 days.
- No point-in-time recovery (that is a paid add-on, not on).

So the honest framing: this export is **not** the only backup. It is an independent second copy.
What it adds over the Supabase daily backups:
1. **Table-level restore.** A Supabase physical backup restores the WHOLE database to that
   moment, rolling back every other table (sales, labor, everything) along with it. This copy can
   put back just Time Off, or just one table, or just one person's rows.
2. **30 days instead of ~7.** A mistake noticed after a week is still recoverable.
3. **Opens without Supabase.** Plain `openssl` + `tar` + `gunzip`; readable on any laptop.
4. **A drill that proves it.** The Supabase backups have never been test-restored here; this has
   a scripted drill with a pass/fail table.
What it does NOT add: protection against losing the Supabase project or account entirely (the copy
lives in that project's own Storage). If that matters later, the free extension is a second
destination (for example, downloading the newest copy weekly to the owner's own drive); not built.

## Design

- `scripts/lib/timeoff-backup.mjs`: every rule as a pure function (table list, profiles column
  allow-list, forbidden columns, retention, OpenSSL-compatible encryption, a minimal tar,
  manifest + checksums, scratch-schema guard, drill SQL). Tested in
  `src/__tests__/timeoff-nightly-backup.test.js`.
- `scripts/timeoff-backup-export.mjs` + `.github/workflows/timeoff-nightly-backup.yml`
  (`name: Time Off Nightly Backup`, cron `41 8 * * *` = 2:41 AM CT, outside 6-9 AM Pacific, clear
  of Supabase's ~06:06 UTC backup; on the `sync-failure-watch.yml` list so a failure opens an
  issue and emails/texts the owner).
  1. Fails at once if `TIMEOFF_BACKUP_PASSPHRASE` is missing or under 16 characters. There is no
     unencrypted path.
  2. Lists live tables from PostgREST's schema description (service role). The 17 known
     `time_off_*` tables, `panel_access_overrides`, `pending_invites`, `profiles` must all be there
     (a missing one fails the run); any NEW `time_off_*` table is picked up automatically, ordered
     by its primary key.
  3. Pages each table (1000 rows, ordered by primary key, `count=exact`; re-reads once if the row
     count changed mid-read). Rows are kept as the exact JSON text Postgres produced (never parsed
     and re-written), so a numeric `1.50` stays `1.50` and the drill's checksum can match live.
  4. tar of `manifest.json` (table, columns, rows, bytes, sha256) + one `<table>.json.gz` each,
     encrypted AES-256-CBC with PBKDF2-SHA256, 600,000 iterations, random salt: byte-for-byte the
     `openssl enc -pbkdf2` format (checked with the real openssl CLI).
  5. Uploads `timeoff-backup-YYYYMMDDTHHMMSSZ.tar.enc` to the private bucket `timeoff-backups`,
     then deletes our own copies past the newest 30 (only names matching that exact pattern; never
     the new one; nothing at all if the new one is not in the listing yet).
  6. Logs table names and row counts only. No Actions artifact, nothing written to the repo
     (`*.tar.enc` is also in `.gitignore`). The job needs no `npm ci` (Node built-ins only).
- Columns. Every `time_off_*` table, `panel_access_overrides` and `pending_invites`: all columns
  (all Time Off data). `profiles`: only `id, name, email, role, accessible_locs, tenant_id,
  person, position_tag, hire_date, job_title_code, job_title_started_at, is_test, merged_into,
  disabled_at, created_at`. These come from: every `time_off_*` foreign key points at `profiles(id)`
  (measured from `pg_constraint`), `src/lib/supabase.js`'s `loadTimeOffEligibleProfiles` and
  `loadProfileRosterDates`, tenant scoping, and test-account separation. Left out on purpose:
  the three Time Off PIN columns (a credential), `phone*`, `notification_consent*`,
  `force_relogin_at`, `is_developer`, `org`. There is no `ssn` column on profiles; the forbidden
  list refuses one anyway, and a select-all table that ever grows a forbidden column has it dropped.
  **Owner call, open:** with the PIN hash left out, each person sets a new Time Off PIN after a
  restore of `profiles`. Adding `timeoff_pin_hash` to the allow-list would keep PINs across a
  restore, at the cost of putting a credential hash in the (encrypted) copy. Left out by default.
- Restore drill: `scripts/timeoff-backup-restore-drill.mjs` +
  `.github/workflows/timeoff-backup-restore-drill.yml` (`workflow_dispatch` only, so not on the
  watch list). Downloads the newest copy (or `--object NAME`, or `--file PATH`), decrypts, checks
  each table against the manifest, creates `timeoff_restore_drill` (the guard refuses `public`
  and every other schema), builds each table there as an empty copy of the live table's shape
  (`create table ... as select <cols> from public.T with no data`), loads the JSON through a
  staging table with `json_populate_recordset`, compares count + an order-independent md5
  checksum (same SQL on scratch and on live), prints a pass/fail table, and drops the schema in a
  `finally`. Counts and pass/fail only. A difference against live can also mean Time Off data
  changed after the backup, so the workflow takes a fresh backup first by default.
  SQL access: `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_REF` (Management API), or
  `TIMEOFF_DRILL_DATABASE_URL` (psql).

## Verified when built (2026-12-19)

- Full export -> encrypt -> `openssl enc -d` (CLI) -> `tar -xf` -> restore drill, against a
  throwaway local Postgres 16 holding synthetic rows in the live column types (17 + 3 tables,
  including a 2,350-row audit log split across several 200 KB SQL chunks, `numeric` `1.50`,
  `jsonb`, `text[]` with commas/braces/nulls, quotes, unicode, a fake `$tod...$` tag in text):
  all 20 tables PASS, scratch schema gone afterwards. Changing one live row made that table FAIL
  (`differs`); a wrong passphrase failed cleanly; a missing passphrase exited before any read.
- A read-only run of the real exporter against production with `TIMEOFF_BACKUP_NO_UPLOAD=1`
  (throwaway passphrase, output decrypted and verified, then deleted): 20 tables, 424 rows,
  45 KB encrypted, profiles 15 columns, no forbidden column. Nothing was uploaded.
- NOT verified: the Storage upload/list/delete calls (the bucket does not exist until the setup
  SQL runs) and the drill against the production database (not to be run before the first real
  backup).

## Owner / Mise steps

1. **Mise:** run `supabase/schema-timeoff-backups-bucket.sql` (creates the private bucket, adds
   no policies), then trigger "Time Off Nightly Backup" once by hand and run the drill once.
2. **Owner: create the GitHub secret `TIMEOFF_BACKUP_PASSPHRASE`** (Settings -> Secrets and
   variables -> Actions). At least 16 characters; a long random one (`openssl rand -base64 32`).
   Until it exists, the nightly job fails loudly and the sync-failure watcher reports it.
3. **Owner: keep the passphrase somewhere other than GitHub** (password manager). GitHub secrets
   cannot be read back, so without a second copy every backup is unreadable.
4. Optional, only for running the drill from GitHub instead of by hand: secrets
   `SUPABASE_ACCESS_TOKEN` and `SUPABASE_PROJECT_REF`. That token is account-wide; keeping the
   drill a by-hand run avoids putting it on GitHub at all.

## How to restore

Open a copy by hand (no repo needed):

```
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 \
  -in timeoff-backup-YYYYMMDDTHHMMSSZ.tar.enc -out backup.tar -pass env:TIMEOFF_BACKUP_PASSPHRASE
tar -xf backup.tar          # manifest.json + <table>.json.gz
gunzip time_off_requests.json.gz   # a JSON array of rows
```

Download: Supabase dashboard -> Storage -> `timeoff-backups`, or
`node scripts/timeoff-backup-restore-drill.mjs` (which also proves the copy restores).

Putting rows back into live is a deliberate, attended decision, not a script: run the drill
first (it leaves nothing behind), then in one transaction load the rows the same way the drill
does (`json_populate_recordset`) into `public`, for only the tables/rows that need it, parents
before children: `profiles` (its `id` must still exist in `auth.users`), then `time_off_policies`,
`time_off_benefit_tiers`, `time_off_admins`, `time_off_account_status`, `time_off_announcements`,
`time_off_requests`, then everything that points at those (`time_off_approval_steps`,
`time_off_announcement_reads`, balances, routing, and the rest). Use `insert ... on conflict do
nothing` (or an explicit update) rather than truncating, so rows created since the backup survive.
