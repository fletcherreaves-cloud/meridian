# Time Off write authority: apply + live verification plan (2026-12-19)

Status: **APPLIED LIVE 2026-12-19 (~13:45 UTC) and verified 31/31 -- see "LIVE RESULTS" at the end.** (Originally prepared as not applied, pending owner go.) Migration `supabase/schema-timeoff-write-authority-2026-12-19.sql`,
rollback `supabase/rollback-timeoff-write-authority-2026-12-19.sql`, proof `src/__tests__/dispatch-timeoff-write-authority-2026-12-19.test.js`
(PGlite against a copy of the live schema, run as simulated Supabase roles; 29 cases).

What the migration is, in one paragraph: time-off writes are limited to the requester (own pending request only), the person's active
approver, and Time Off admins; request status follows a state machine whose losing racer gets an error; balance writes need an admin or the
person's active approver (never the person) and `used_days` is database-maintained; the database writes its own audit rows
(`db.request.*`, `db.balance.change`) and no longer trusts a client-supplied actor; non-admin requests are validated (no overlap, bounded
length and note, own store, unpaid only on the unpaid bucket). No app code change is needed.

## 0. Before running (owner present)

1. Read the migration header once. Two numbers are proposals, not policy (see "Owner decisions" in the PR): max request span 31 calendar days
   for non-admins (admins 366) and note length 500 characters (admins 2000). Both are constants at the top of `time_off_requests_authority()`.
2. Snapshot today's policies for the record (the rollback file already restores them, read from live on 2026-12-19):
   `select tablename, policyname, cmd, qual, with_check from pg_policies where tablename in ('time_off_requests','time_off_balances','time_off_audit_log')`.
3. Apply through the Management API (`POST /v1/projects/$SUPABASE_PROJECT_REF/database/query`) as one statement batch. The file is idempotent.
4. Immediately run section 2. If any "must pass" line fails, run the rollback file, then section 3 to confirm today's behaviour is back.

## 1. Throwaway users (Admin API, no email is sent, no real person touched)

Create each with `POST {SUPABASE_URL}/auth/v1/admin/users` (service key) body `{"email":"zz-to-<tag>@example.invalid","password":"<random>","email_confirm":true}`.
Then set the profile with the service key (`PATCH /rest/v1/profiles?id=eq.<uid>`): role, `accessible_locs`, and the tenant as the existing
accounts have. Sign each in with the password grant (`POST /auth/v1/token?grant_type=password`, anon key) to get its JWT; every assertion below
uses anon key + that JWT, never the service key (service key only creates/seeds/cleans, per the standing RLS verification rule).

Pick two real store numbers `S1` and `S2` that already exist in `profiles.accessible_locs`/balances (the live ones are 3708 and 6972).

| tag | role | accessible_locs | extra setup |
|---|---|---|---|
| `sma` | `sm_am_dm` | `{S1}` | balance rows vacation/pto for the current year at S1 |
| `smb` | `sm_am_dm` | `{S1}` | same |
| `appr` | `area_supervisor` | `{S1}` | `time_off_approval_routing` row: loc S1, step 1, approver = appr (add its id to the cleanup list) |
| `tadm` | `gm` | `{S1}` | row in `time_off_admins` (not super) |
| `gm2` | `gm` | `{S2}` | balance row at S2 |
| `om` | `om` | `{S1}` | none |

Use dates well in the future (e.g. next-year March) so nothing collides with real requests, `note` text `ZZ-VERIFY`, and give every seeded
request/balance a `ZZ-VERIFY` marker (note, or a person id that is one of the throwaway ids) so cleanup is a single predicate.
Seed with the service key: one pending 3-day vacation request for `smb` (call it R1), vacation balance 10 for `sma`, `smb`.

## 2. After applying: what each call must return (anon key + that user's JWT)

"0 rows" = HTTP 200 with an empty array on a PATCH with `Prefer: return=representation`; "403" = HTTP 403 / 42501; "409" = HTTP 409 / PT409. (The migration deliberately raises PT409, never 40001/40P01: PostgREST treats those as serialization failures and retries the transaction in a loop, so the losing decision would never return.)

| # | actor | call | must return |
|---|---|---|---|
| 1 | sma | PATCH R1 status approved | 0 rows (R1 stays pending) |
| 2 | sma | PATCH own balance granted_days | 0 rows |
| 3 | sma | PATCH smb's balance adjusted_days | 0 rows |
| 4 | sma | POST balance row for self | 403 |
| 5 | gm2 | PATCH R1 status approved; PATCH smb's balance | 0 rows |
| 6 | appr | PATCH own balance granted_days | 0 rows |
| 7 | appr | PATCH R1 approved | 200, 1 row; smb vacation `used_days` becomes 3 |
| 8 | tadm | PATCH R1 denied (after 7) | 409 (no change) |
| 9 | tadm | PATCH R1 approved (after 7) | 409; `used_days` still 3 |
| 10 | smb | PATCH R1 cancelled (after 7) | 200; `used_days` back to 0 |
| 11 | appr | PATCH R1 approved (after 10) | 409; status stays cancelled |
| 12 | tadm | PATCH R1 pending (reopen) | 200; then appr PATCH approved 200 |
| 13 | race | fire `appr` approve and `tadm` deny on a fresh pending request in parallel (two HTTP calls started together, repeat 10 times) | per run: exactly one 200, exactly one 409; final status equals the winner's; `used_days` consistent with the final status |
| 14 | race | fire `smb` cancel and `appr` approve on a fresh pending request in parallel (10 runs) | one winner each run, never an `approved` row whose cancel also returned 200 before it; final `used_days` equals approved days |
| 15 | sma | POST time_off_audit_log with actor = another user | 403 |
| 16 | sma | POST time_off_audit_log with action `db.request.update`, or `request.approve` for a request sma never changed | 403 |
| 17 | sma | POST time_off_audit_log, actor omitted, action `policy.edit` | 201 and the stored actor is sma |
| 18 | admin read | `time_off_audit_log` rows for R1 | one `db.request.update` per real status change with the real actor and before/after status (the plain REST decisions in 7, 10, 12 each left one) |
| 19 | smb | POST two requests with the same dates; then one overlapping by a day | first 201; second and third refused |
| 20 | smb | POST days_requested 999 / days greater than the date range / 40-day span / 5000-char note | each refused |
| 21 | smb | POST with loc = S2 | 403 |
| 22 | smb | POST vacation with paid=false | refused |
| 23 | smb | PATCH own pending: loc to S2; days 999; paid false | each refused |
| 24 | smb | PATCH own pending: note, and days within the range | 200 |
| 25 | smb | POST with another person's person_id | 403 (unchanged) |
| 26 | appr | PATCH own request to approved | refused (self-approval, unchanged) |
| 27 | tadm (Time Off admin) | upsert a balance the way Users & Balances does (granted_days, grant_source) | 200/201 |
| 28 | tadm | PATCH any balance `used_days` | refused |
| 29 | om | upsert smb balance with no approved balance-change request | refused |
| 30 | om | gm proposes a change for smb (insert request as the proposer), om approves it, then om upserts that exact person/bucket/year | the upsert succeeds; a second upsert for a different person or bucket is refused |
| 31 | service key | PATCH `current_step` on a pending request (what `scripts/time-off-escalate.mjs` does) | 200 |

Then, in the real app signed in as the owner (UI smoke, 3 minutes): submit a request as a test user, approve it from My Approvals, deny
another with a comment (check the Denied Requests report still shows the comment and who denied it), cancel one, Undo a denial, Log Partial
Day, and Apply auto-grants on one throwaway row. The Time Off Audit Log screen will show the new `db.*` rows as generic labels ("Db request
update"); that is expected until the optional label addition noted in the PR.

## 3. Rollback check (only if section 2 fails)

Run `supabase/rollback-timeoff-write-authority-2026-12-19.sql`; confirm `pg_policies` shows the three original names again
(`time_off_requests: self or overseer update`, `time_off_balances: overseer write`, `time_off_audit_log: self insert`) and that the new triggers are
gone (`select tgname from pg_trigger where tgname like 'time_off_%_a_%' or tgname like 'time_off_%_z_audit'` returns no rows).

## 4. Cleanup (always, pass or fail)

With the service key: delete the throwaway requests/balances/change-requests/routing row (all marked `ZZ-VERIFY` or keyed by a throwaway
id), delete the `time_off_admins` row for `tadm`, delete the audit rows whose actor is a throwaway id, then delete each throwaway auth user
(`DELETE /auth/v1/admin/users/<id>`; the profile row cascades). Verify: zero rows remain referencing any throwaway id in `profiles`,
`time_off_requests`, `time_off_balances`, `time_off_audit_log`, `time_off_approval_routing`, `time_off_admins`. Record the results table in this file
(or `memory/finding-rls-hardening-2026-12-16.md`'s style) and flip the PR from draft.

## LIVE RESULTS 2026-12-19

Applied with the owner's direct OK (migration at commit 95b6ac97, PT409). Every check ran through real RLS (anon key + throwaway-user JWTs, never the
service key, except check 31 which is the service-key job by design). Table rows are the plan's section 2 numbers.

BEFORE (pre-migration, same harness): a coworker approving another person's request returned 200 with 1 row changed; editing own balance 200;
editing a coworker's balance 200; an audit row naming someone else as actor was already refused (403).

| # | check | result |
|---|---|---|
| 1 | coworker cannot approve (0 rows, stays pending) | PASS |
| 2 | cannot edit own balance (0 rows) | PASS |
| 3 | cannot edit coworker balance (0 rows) | PASS |
| 4 | cannot create own balance row (403) | PASS |
| 5 | other-store GM cannot touch request or balance (0 rows) | PASS |
| 6 | approver cannot edit own balance (0 rows) | PASS |
| 7 | routed approver approves, used_days 3 | PASS |
| 8 | second decision (deny) refused, 409 PT409, stays approved | PASS |
| 9 | approve twice refused 409, days booked once | PASS |
| 10 | requester cancels approved, days returned | PASS |
| 11 | cannot approve a cancelled request (409) | PASS |
| 12 | admin reopens, approver approves | PASS |
| 13 | approve vs deny race x10: exactly one winner each run | PASS (10/10) |
| 14 | cancel vs approve race x10, used_days equals approved days | PASS (10/10; 10 = 10) |
| 15 | audit row naming another actor refused (403) | PASS |
| 16 | db.* action and unbacked approve refused (403) | PASS |
| 17 | plain audit row stamped with the real actor | PASS |
| 18 | database audit rows carry real actors | PASS |
| 19 | duplicate and overlapping requests refused | PASS |
| 20 | 999 days / days over range / 40-day span / long note refused | PASS |
| 21 | other store refused (403) | PASS |
| 22 | unpaid vacation refused | PASS |
| 23 | own pending: loc / days / paid tampering refused | PASS |
| 24 | own pending: note and in-range days edit ok | PASS |
| 25 | forged person_id refused (403) | PASS |
| 26 | self-approval refused (403) | PASS |
| 27 | Time Off admin balance upsert ok | PASS |
| 28 | used_days not client-writable (403) | PASS |
| 29 | om upsert without an approved change refused (403) | PASS |
| 30 | om applies only its own approved change; other person refused | PASS |
| 31 | escalation (service key) still works | PASS |

Cleanup: 0 rows referencing throwaway ids in profiles, requests, balances, audit log, routing, admins; 0 throwaway auth users.

History, kept honest:
- Run 1 (the 40001 version) hung in a PostgREST retry loop (it retries serialization-failure codes) and was rolled back; rollback verified.
- Run 2 (PT409) scored 28/31. All three misses were harness faults: a wrong on_conflict target (person_id,loc,bucket,year instead of the primary key
  person_id,bucket,year), and same-status decisions sent without decided_at. The app does send decided_at on its decide update, so the migration's
  same-status guard is correct for real traffic.
- Run 3: 31/31, kept live.

Expected behaviour change (not a failure): a GM or other store manager who is not a routed approver can no longer decide requests at their own store.
Routing rows come later.

Still open: the owner's in-app UI smoke (end of section 2): submit, approve from My Approvals, deny with a comment and check the Denied Requests report,
cancel, Undo a denial, Log Partial Day, apply auto-grants on one throwaway row.
