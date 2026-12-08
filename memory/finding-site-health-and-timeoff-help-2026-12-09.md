# Site-health dot for all users + Time-Off-only self-serve Help Topics (2026-12-09)

Two owner decisions from the morning review of the overnight completeness pass, both shipped
directly in the same session (v5.993).

## 1. Red/yellow/green site-health, extended to all users

**Gap:** the 2026-12-08 topbar audit (PR #2253) gave the admin/owner-only, opt-in (`?trace=1`)
Developer Strip a real "Startup load" tile with red/yellow/green thresholds (≤5s/≤15s/>15s,
sourced from `src/utils/load-trace.js`'s fetch-layer wall-clock measurement). Every other role's
sidebar footer kept the old binary green/gray "Data loaded"/"No data" dot — no health signal at
all, and most users will never flip on the Developer Strip to see one.

**Fix:**
- `load-trace.js`'s `initLoadTrace()` now **always installs** the fetch-layer tracer (still
  headers-only, never reads a response body, same safety contract as before) — `?trace=1`/
  `?trace=0` now control only the VERBOSE console waterfall + `window.mfTrace`, not whether the
  measurement itself runs. `_scheduleQuietPrint()`'s quiet-listener notification (what the UI
  reads) now always fires too; only the console `printTrace()` call stays gated.
- New shared pure helper `classifyLoadHealth(wallMs)` in the same file — the ONE place the
  ≤5s/≤15s/>15s thresholds and the 3 color literals (`#34d399`/`var(--warn)`/`#f87171`) live.
  `DeveloperStrip`'s own `traceColor` now calls this instead of carrying a second inline copy of
  the same thresholds.
- `AppSidebar`'s footer dot (`src/app/shell.js`) now computes the same health via
  `getQuietSummary()`/`onQuietTrace()` + `classifyLoadHealth()`, for every role. Label:
  "No data" (gray, unloaded) / "Data loaded" (green, loaded + fast or still measuring) / "Slow
  load" (yellow) / "Very slow load" (red). A hover tooltip gives the real number + thresholds.
  **Deliberate choice:** while `ds.loaded` is true but no quiet period has fired yet this
  session, the dot reads green (not the helper's `'unknown'` gray) — gray is reserved for "no
  data at all," and showing it for the first second after a successful login would read as a
  false alarm.

Tests: `src/__tests__/dispatch-site-health-sidebar-2026-12-09.test.js` (5 tests, mocks
`getQuietSummary`/`onQuietTrace` to drive each state). Existing `dispatch-topbar-audit-2026-12-08
.test.js` and `shell-nav-snapshot.test.js` assertions on "Data loaded"/"No data" still pass
unchanged — both strings are still used, just now health-aware.

## 2. Time-Off-only locked-down accounts get real self-serve Help

**Gap, flagged but not yet decided** (see `memory/plan-help-docs-ux-structure-2026-12-08.md`,
Finding 2): `buildTimeOffOnlyOverrideRows` (`src/engine/permissions.js`) denies every registered
panel except `time-off` for a Time-Off-only locked-down account, by design — that's also exactly
what `panel-registry.js`'s `isRestrictedToTimeOffOnly` predicate reads to decide whether to render
`MinimalTimeOffShell` instead of the real app shell. That deny-list includes `kb` and
`troubleshoot`, so this audience had zero in-app self-serve help — only the existing
`TimeOffHelpModal` "contact a human" form (dispatch 2026-12-07).

**Why NOT just allow `kb`/`troubleshoot` in the override rows:** `isRestrictedToTimeOffOnly` is
defined as "time-off visible AND nothing else is" — un-denying either panel for an already-locked
account would make that predicate flip to `false`, which would stop `MinimalTimeOffShell` from
rendering at all for that account. It would also require a one-time migration to retroactively
clean up existing accounts' already-written override rows. Neither is necessary for what the
owner actually asked for.

**Why NOT reuse `forecast.js`'s real `KnowledgeBasePanel`/`KB_ARTICLES`:** that content (128
articles, 'App Guide' category included) is written for power users and leans on panels this
audience can never open (Data Manager, Metric Lineage, Admin → Users, the full 90+-panel index).
Filtering it down to a "safe" category still isn't actually safe content for this audience.

**What shipped instead** (same precedent as the existing Contact form — self-contained content
rendered inside `TimeOffHelpModal`'s own output, never a route through `canSeePanel`):
- New `TIME_OFF_HELP_SECTIONS` in `src/views/time-off.js` — fresh, grounded content in 3 sections
  (Requesting time off / Approvals & what happens next / Signing in & getting help), same
  `{heading, color, items:[{q,a}]}` shape as `troubleshooting.js`'s `END_USER_SECTIONS` for a
  consistent house style. Covers: how to request, how balances/carryover work, blackout dates,
  who approves + escalation-after-hours, denial reasons, notifications, and why Time-Off-only
  accounts need a fresh magic-link sign-in every time (a real, deliberate security design from
  the 2026-12-08 session-security PR — this is the first place it's explained to the end user).
- New `TimeOffHelpTopics()` component — a search box + the sections, same filter pattern as
  `TroubleshootingPanel`.
- `TimeOffHelpModal` now opens with a `SegmentedPills` tab switch: **📖 Help Topics** (new
  default — self-serve first) and **✉️ Contact Us** (the existing form, unchanged, now a second
  tab instead of the only view).

Tests: extended `src/__tests__/dispatch-vacation-lockdown-help-2026-12-07.test.js` — 4 existing
tests updated to click into the Contact Us tab first (since it's no longer the default view), plus
4 new tests covering the Help Topics default view, search filtering, the empty-search state, and
tab round-tripping. 22/22 passing in that file.

## Verification

Full suite 1067/10080 passing, `npm run build` clean, 764.44 KB / 850 KB eager-payload budget
(85.56 KB headroom). One real catch along the way: the new `TimeOffHelpTopics` component
originally tinted its section headers with a hand-rolled `sec.color + '1a'` hex-alpha
concatenation — exactly the anti-pattern `ratchet-color-alpha-concat.test.js` (R4) guards
against, since `sec.color` can be a literal hex today but nothing stops it becoming a `var()`
reference later, at which point the concat silently produces an invalid CSS string. Fixed by
switching to `withAlpha(sec.color, '1a')` (`src/utils/fmt.js`), the same helper
`troubleshooting.js`'s own section rendering already uses — the ratchet caught it before it ever
shipped, not after.
