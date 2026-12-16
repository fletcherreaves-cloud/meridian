# Contact directory moved out of the public repo (2026-12-15)

Owner-approved security change (condition: "certain nothing will break"). The repo is PUBLIC and
`src/engine/contact-directory.js` held 43 real GM / supervisor / operator / leadership work emails as
string literals (also copied into 13 tests and 5 memory notes). **This note contains no address.**

## What moved, what stayed
- **Moved:** every email. `CONTACTS.aboveStore[].email`, `CONTACTS.operators[].emails`,
  `CONTACTS.supervisors[].email`, `STORE_STAFF[loc].gmEmail` ship EMPTY now and are filled at runtime.
- **Stayed:** the roster of NAMES and the routing logic (`getReportRecipients`, `resolveDigestRecipients`,
  GM-assignments timeline). Names are the join keys for `supervisorGroups`, operators and GM assignments
  all over the app. They are still public in the repo (also in `DEF_SETTINGS` and many tests) — an owner
  call whether that also needs to move; this change was scoped to the addresses.
- **Table:** `org_contact_directory` (`supabase/schema-org-contact-directory-2026-12-15.sql`): PK
  `(tenant_id, kind, key)`, `emails text[]`. `kind` = `above_store|operator|supervisor` (key = name) or
  `gm` (key = unpadded loc). RLS: SELECT for `get_my_role() in ('admin','owner')`, own tenant only; no
  client write policy; anon revoked. Service role (scripts) bypasses RLS.
- **Seed:** `scripts/seed-org-contact-directory.mjs <local.json> [--dry-run]` — env-only credentials,
  prints counts only, never an address. The seed file is LOCAL and git-ignored
  (`contact-directory-seed*.json`, `*-seed.local.json` in `.gitignore`). 41 rows / 43 addresses
  (3 above-store, 4 operator rows carrying 6 addresses, 7 supervisor, 27 GM).

## Consumer map (who runs it, as whom, what happens when the table returns nothing)
| Consumer | Runs as | Empty/unreachable table |
|---|---|---|
| `scripts/lib/eom-digest-notify.mjs` `recipientsFor()` (via `eom-digest-send.mjs`, workflow "EOM Digest Send (roll-up email)", hourly) | GitHub Action, service role | Loads the table itself (`ensureContactDirectory`). Empty: recipients resolve to `[]` (never `['']`); `::error::` logged; owner-only-gated copy STILL sends but carries a red "Recipient directory problem" block and the intended-recipients list is absent; run exits 1 (watched by `sync-failure-watch.yml`). Gate lifted + 0 recipients: `sendDigestEmail` returns **false** (old code returned true having sent nothing). |
| `scripts/spot-check-ruler-digest.mjs` (workflow "Spot-Check Ruler Weekly Digest") via `recipientsFor()` | Action, service role | Same loader; exit 1 + `::error::` when the directory is wholly unavailable. |
| `src/views/eom-dashboard.js` digest modal ("📬 Recipients" checklist, `resolveDigestRecipients`) | Browser, signed-in user | Directory loads only for admin/owner (App.js, after the profile role resolves). Other roles: neutral "Admin/Owner only" note. Admin with unseeded/failed table: red banner with the exact reason. Modal re-resolves live when the load lands after first render. The send itself is a workflow dispatch that resolves recipients server-side, so it is unaffected by what the browser can read. |
| `src/engine/pipeline.js` (`STORE_STAFF`/`CONTACTS` via morning-brief re-export) → `store.gmEmail`/`supEmail` | Browser, any role | Names unaffected. Emails only feed a hover `title=` in `store-analytics.js`; blank for non-admin roles (they previously saw them — now correctly hidden). |
| `src/views/management.js` GmAssignmentsEditor seed (`seedGmAssignmentsFromStaff`) | Browser, admin | Seed rows carry no email for non-admin. See "Open risk" below. |
| `src/app/App.js` `setLiveGmAssignments(settings.gmAssignments)` | Browser | `setLiveGmAssignments` now keeps an address already on file for the SAME GM when a timeline row has none (old code blanked it). A different GM never inherits the old address. |
| `scripts/lib/resend-notify.mjs`, `scripts/test-eom-notification-send.mjs` | Action/CLI | Use their own hardcoded owner address (`EMAIL_TO`); do not read the directory. |
| `weekly-cycle-digest-send.mjs` | Action | Does not use the directory (verified by grep). |

## Behaviour-when-empty decision
**Fail loudly, no fallback list.** `org_email_directory` was considered and rejected: its policies are
`using (true)` (world-readable/writable, see `schema-org-email-directory-2026-12-06.sql`) and its contents
(a name-keyed upload) cannot be proven to cover these people, so it is neither a safe nor a faithful
substitute. `contactDirectoryHealth()` returns `{ok, complete, state, have, expected, missing[]}` with
`state` in `unloaded|no-client|restricted|empty|error|loaded`; `missing` lists roster names only.
`ok` = at least one leadership address present; `complete` = every roster entry has one.

## Deploy order (explicit)
1. Run `supabase/schema-org-contact-directory-2026-12-15.sql` (idempotent).
2. Seed: `VITE_SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/seed-org-contact-directory.mjs <seed.json>`
   (run `--dry-run` first; no env needed).
3. THEN merge/deploy the code. Merged before the seed: digests report the directory UNAVAILABLE and exit
   red; the owner copy still sends; no panel breaks; admins see the banner in the digest modal.
4. Rollback: `drop table if exists public.org_contact_directory;` (digests go loud, not silent), or
   revert the PR.

## Verification done without a database
Old module vs new module + real seed compared over 1,641 outputs (every `getReportRecipients` scope and
every `resolveDigestRecipients` level × group × operator/store combination, plus `CONTACTS`/`STORE_STAFF`
deep-equal and GM timeline helpers): 0 mismatches. The comparison harness and the seed live outside the
repo.

## Open risk / follow-ups (not fixed here)
- The GM-assignments editor persists `gmEmail` into `org_config` `app_settings` (authenticated-read for
  every role) whenever an admin saves; addresses entered there are not protected by this table's RLS.
- The EOM digest modal sends `exclude` as a workflow-dispatch input (an address list) — visible in run
  metadata on a public repo's Actions tab if used.
- `resend-notify.mjs` `EMAIL_TO`/`SMS_TO` hold the owner's own address and a carrier-gateway number.
- Bare work-domain names remain in comments (`time-off.js`, `views/time-off.js`, `parsers/index.js`),
  changelog 5.963 and one memory note's counts table. Domain-preference logic itself keys off
  `isSyntheticLifelenzEmail` (a placeholder domain) and name-keyed `org_email_directory`, never the
  work domains, so no code constant needed changing.
