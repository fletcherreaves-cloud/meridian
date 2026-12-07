# Time Off Audit Log viewer — real schema measurement + design (2026-12-07)

## Why

`time_off_audit_log` already captured every real admin write surface (`writeTimeOffAuditLog()`
in `src/lib/supabase.js`, ~25 call sites across `src/lib/supabase.js`/`src/views/time-off.js`,
plus two DB-trigger-written tables), and `loadTimeOffAuditLog()` already read it back — but only
ever as a *side input* to `AdminDenialsTab` (who denied a request, and why) and the Detail
report's "decided by" join. There was no place to just browse the log itself. With the owner,
Molly, and eventually Hugh/Ashley all real Time Off Admins, "who changed what, when" is real
accountability infrastructure, not a nice-to-have — so this adds a standalone **Audit Log**
section to Admin → Reports (`AdminReportsTab` in `src/views/time-off.js`), alongside Snapshot /
Eligibility / Utilization / Detail / Denied Requests / Sync Exceptions.

## Real schema, measured live (Supabase Management API, project `oiajpwdcihgvhofntjcn`)

`time_off_audit_log` columns (measured via `information_schema.columns`, not assumed):

| column | type | nullable |
|---|---|---|
| `id` | uuid | no |
| `actor_id` | uuid | yes — null means system/automated |
| `action` | text | no |
| `target_type` | text | no |
| `target_id` | text | yes |
| `before_data` | jsonb | yes |
| `after_data` | jsonb | yes |
| `device_info` | text | yes |
| `created_at` | timestamptz | yes |

**No location column at all.** This is the load-bearing fact behind the one deliberate omission
in this build: there is no store/patch/district scope-tier picker on the Audit Log section, unlike
every other Reports section. Measured, not assumed, before designing the UI around it.

Real `action` × `target_type` distribution in the live table at measurement time (65 rows total,
3 distinct actors, spanning 2026-12-06 to 2026-12-07 — this is a brand-new table, still mostly
test/dev traffic from building the Time Off system itself):

| action | target_type | count |
|---|---|---|
| `request.draft_save` | `time_off_request_drafts` | 36 |
| `request.submit` | `time_off_requests` | 10 |
| `balance.adjust` | `time_off_balances` | 8 |
| `request.deny` | `time_off_requests` | 3 |
| `admin.grant` | `time_off_admins` | 2 |
| `policy.edit` | `time_off_policies` | 2 |
| `routing.edit` | `time_off_approval_routing` | 1 |
| `request.approve` | `time_off_requests` | 1 |
| `request.cancel` | `time_off_requests` | 1 |
| `blackout.edit` | `time_off_blackout_dates` | 1 |

Sampled real rows (via a direct `select *` on the non-draft rows) to see the actual `before_data`/
`after_data` shapes before writing any summarizer code. Two things that mattered:

- **Payload key casing is inconsistent across actions**, because some writes insert a raw
  snake_case DB row object verbatim (`request.submit`'s `after_data` has `person_id`/`start_date`/
  `days_requested`) while others hand-build a camelCase object (`balance.adjust`'s `after_data` is
  `{grantedDays, carriedInDays, adjustedDays}`). `timeOffAuditEntrySummary()`'s `_fld()` helper
  checks both spellings per field rather than assuming one.
- **`target_id` shape varies by action**, not just by convention but by what the write path had
  on hand: a request id (uuid) for `request.*`, a bare person id for `admin.grant`/`admin.revoke`/
  `account.mark_transfer`/`request.draft_save`, a composite `personId:bucket:year` string for
  `balance.adjust`/`balance.auto_grant`, and a composite `loc:startDate` or an upsert id for
  `blackout.edit`/`temp_coverage.edit`/`routing.edit`. `auditEntrySubjectPersonId()` switches on
  `action` to know which shape it's looking at rather than guessing from the string itself.

Beyond the 10 action strings actually present in the live table, two more write paths exist in
code but hadn't fired yet at measurement time (`request.override_approve`, read from
`src/views/time-off.js`'s `overrideApprove()`), and four more are written by DB triggers, not the
app (`schema-time-off.sql`'s `log_time_off_account_status()` → `account.deactivate`/
`account.reactivate` on `time_off_account_status`, and `log_time_off_exception_dismissal()` →
`exception.dismiss`/`exception.dismiss_undo` on `time_off_exception_dismissals`). All of these were
read directly from the trigger/call-site source (not guessed) and are covered by
`timeOffAuditEntrySummary`/`auditActionLabel`/`auditEntrySubjectPersonId`. Two documented-but-
unseen actions (`request.draft_expired`, `routing.mass_edit` — named in `schema-time-off.sql`'s own
column comment, no call site found yet) are also handled, since a label/summary miss for an action
that fires later is worse than a few extra `case`s now.

## Why no scope-tier picker

Every other Reports section (Utilization/Detail/Snapshot/Eligibility) uses the shared scope card
(tier picker + `scopeLocs`/`scopePersonId`) because the underlying rows carry real location
context. Checked directly for the audit log: `time_off_audit_log` has no `loc` column, and most of
its real action volume — `policy.edit`, `admin.grant`/`admin.revoke`, `balance.adjust`,
`routing.edit`, `temp_coverage.edit`, `benefit_tier.edit` — is organization- or person-level by
nature, not store-level. A handful of actions' `after_data` *do* carry a `loc` field
(`request.*`, `blackout.edit`, `exception.dismiss`), but building a scope picker around a field
only some actions have would either silently hide the majority of rows when a store/patch is
picked, or fake a real filter that fails open for most of the log — both worse than not offering
it. The "by person" text filter (`auditEntrySubjectPersonId` + actor name) is the honest
substitute, and it's real for every action that has a subject at all.

## Design

- **Data loading**: `AdminAuditLogTab` loads its own copy via the existing `loadTimeOffAuditLog()`
  (no signature change — `{ limit: 2000 }` is generous headroom over the current 65-row table,
  same self-contained-tab convention `AdminDenialsTab` already uses, not the state lifted to
  `AdminReportsTab` that Detail uses).
- **Action-type filter chips** are derived from the real loaded batch (`distinctAuditActions`),
  never a hardcoded enum — a future action type this file hasn't learned a nice label for still
  gets its own chip (`auditActionLabel()` falls back to a generic prettified string, e.g.
  `'widget.frobnicate'` → `'Widget frobnicate'`).
- **Plain-English summaries** (`timeOffAuditEntrySummary`) cover every action above by name. It's
  pure and dependency-injected (`nameOf`/`storeLabelOf`/`fmtDate` passed in, same convention
  `timeOffReportCsvRows`/`timeOffDetailReportCsvRows` already use) so it's unit-testable with
  plain fixture rows, no Supabase/React involved. Returns `null` for anything it doesn't
  recognize; the UI falls back to `timeOffAuditCompactChange()` (a capped, generic
  before→after key:value dump) rather than a blank cell or a crash.
- **Depth stays reachable**: every row has a "Details" toggle showing the raw `target_type`/
  `target_id`/before/after/device info underneath the plain-English line, regardless of whether
  the summary rendered — matches this file's "say the number AND the decision, never hide the
  supporting data behind a click an operator won't make" standing convention, just inverted (the
  plain-English line is primary here since this *is* the depth screen; raw JSON is the drill-down).
- **Gating**: no separate admin check — `AdminAuditLogTab` only ever renders from inside
  `AdminReportsTab`, which is already gated at its own call site (`tab === 'reports' &&
  effectiveAdmin && h(AdminReportsTab, …)` in `TimeOffPanel`), same as every other Reports section.

## Tests

`src/__tests__/dispatch-timeoff-audit-log-viewer-2026-12-07.test.js` — pure-logic coverage of all
five new `engine/time-off.js` exports (summary text for every real + documented action type, the
null fallback for an unrecognized action, label prettification, dedup/first-seen order, subject-
person resolution, the compact-change formatter's three shapes), plus a rendered-integration suite
proving `AdminReportsTab`'s "Audit Log" tab actually wires it together: real rows render with
resolved names, the compact fallback renders for an unrecognized action instead of a blank row,
the action/date/person filters each actually narrow the list, and no scope card renders on this
section.

One test-infra note worth keeping for later: this test environment's controlled `<input>` does
**not** respond to the plain `el.value = x; el.dispatchEvent(new Event('input'))` pattern most of
this file's existing tests use for other panels — the native setter has to be called off the
`HTMLInputElement.prototype` directly first (`setNativeValue()`, same trick
`command-palette.test.js` already uses) or React's own change-tracker never sees a diff. Measured
directly (a 2-line isolated controlled-input repro failed with the plain pattern, passed with
`setNativeValue`) rather than assumed from the first failure's symptom.
