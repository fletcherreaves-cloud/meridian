---
name: finding-timeoff-tier-pills-and-audit-gap-2026-12-08
description: Time Off Users tab DM/SM tier filter pills (job-code-based, not role-based) + a real admin.force_relogin gap in the Audit Log's plain-English summary coverage.
metadata:
  node_type: memory
  type: finding
---

# Time Off Users tab tier pills + Audit Log coverage gap (2026-12-08)

## Owner ask #1 (screenshot, Users tab role-filter pills)
> "need to add sort pill for department manager/assistant manager and one for shift manager
> (cert. swing manager)"

## What was measured
The existing role-filter pills (`presentRoles` in `src/views/time-off.js`'s `AdminUsersTab`) are
gated on Meridian `profiles.role`. `buildEligibleRoster()`'s branch 3 (`src/engine/time-off.js`)
is explicit that the real Department Manager / Assistant Manager / Shift Manager / Cert. Swing
Manager population is almost entirely **LifeLenz-only roster rows** — active employees who've
never logged into Meridian — and those rows carry `role: null` by construction. A role-based pill
can never surface them, no matter how many real DMs/SMs are in the roster, because that field is
simply unset for this population. This is why the pills the owner wanted were missing, not a bug
in `presentRoles`' "never show a dead filter" logic.

The real signal already exists: `rosterTierOf()` / `JOB_TIER` (`src/engine/lifelenz-shift-jobs.js`,
confirmed-mapped `MANAGER_JOB_CODES`: `00641` GM, `00647` Cert. Swing Mgr., `00739` Shift Manager
Trainee, `10001` Dept Mgr I) — the exact tiering the Users tab's existing "Group by tier" view and
each row's own tier label already use. `JOB_TIER.DM`/`JOB_TIER.SM` cover exactly what the owner
asked for; there is no confirmed "Assistant Manager" job code, which is why the owner bundled it
with Department Manager in one ask — the data model already agrees.

## What changed
Added two new filter pills to `AdminUsersTab`, independent of the existing role pills:
- **"Dept. Mgr / Asst. Mgr"** — filters to `rosterTierOf(row) === JOB_TIER.DM`
- **"Shift Mgr (Cert. Swing Mgr)"** — filters to `rosterTierOf(row) === JOB_TIER.SM`

Same "never a dead filter" rule as the existing role pills: only shown when the loaded roster
actually has someone in that tier (`presentTierPills`). GM tier was deliberately NOT added as a
third pill — the existing `gm` role pill already covers that population (profile/staff-assignment
sourced), and a GM tier pill would be redundant.

The filter predicate (`filtered` useMemo) now checks `TIER_PILLS` first (tier-based) before
falling back to the existing `role` equality check, so both pill families share one filter state
(`roleFilter`) and one pill bar, with no change to the existing role-pill behavior.

## Owner ask #2 (screenshot, Audit Log "What Changed" column)
> "like the detail, keep full detail for needed troubleshooting by us if ever needed, but rework
> the description facing the user to easy to understand plain english please"

## What was measured
The plain-English "What Changed" summary (`timeOffAuditEntrySummary`, shipped 2026-12-07 in
`1491ac76`, "Time Off: Audit Log viewer (v5.984)") was already live and already merged to main —
this predates the owner's message in this session. Re-measured every real `action` string actually
written via `writeTimeOffAuditLog()` across `src/lib/supabase.js`/`src/views/time-off.js`/
`src/engine/time-off.js` against `timeOffAuditEntrySummary`'s switch statement: every one is
covered **except `admin.force_relogin`** (`admin_force_relogin()` in `lib/supabase.js`, the
"Force fresh sign-in" action), which logs with **no before/after payload at all** and so fell
straight through to the compact fallback's `"(no change data recorded)"` — technically accurate,
but names nobody, which is exactly the kind of non-plain-English entry the owner was pointing at.

## What changed
Added the missing case: `admin.force_relogin` → `"Required <name> to sign in fresh on next
load"` (needs no payload — `targetId` already is the affected person), plus a proper
`auditActionLabel` entry (`'Forced fresh sign-in'`, was falling back to the generic
`.replace(/[._]+/g,' ')` prettifier, "Admin force relogin"). The full raw Target/Before/After/
Device detail under "Details" (expand toggle) is unchanged — this only touches the default
collapsed-view sentence, per the owner's own "keep full detail... but rework the description"
framing.

## Verification
- New test file `dispatch-timeoff-tier-pills-2026-12-08.test.js` (5 tests): both pills render only
  when their tier is present, each pill's click correctly narrows to that tier's rows, existing
  role pills (e.g. AS) are unaffected.
- `dispatch-timeoff-audit-log-viewer-2026-12-07.test.js` extended: `admin.force_relogin` summary +
  label.
- Full suite + build run before commit (see commit body for exact counts).
