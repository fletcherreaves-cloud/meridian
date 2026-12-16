# "Third check" cards 3, 10, 11, 12 -- v6.153 (2026-12-15)

Owner's re-test of v6.146 (~1:20 PM Central). Branch `claude/third-check-cards-3-10-11-12`
off `claude/meridian-pm-onboarding-l5heel`, draft PR. Everything below was measured, not reasoned;
the measuring harness is described last because the next person to touch phone layout will want it.

## Card 3 -- "Upload summary" opening by itself (CAME BACK)

- **Producer (measured by reading every `handleFiles` caller):** `handleFiles()` in `src/app/App.js`
  is the single parse/merge/persist pipeline. Two AUTOMATIC cloud syncs in the mount effect feed it on
  every sign-in -- the `pending_reports` email auto-ingest (`mf_email_report_ids`) and the cross-device
  manual-upload sync (`mf_synced_report_ids`) -- and it raised the modal unconditionally at the end of
  every batch. It skipped the 2nd load only because both syncs are one-shot per device.
- **Reproduced before fixing:** 4 pending On-Hand reports served through a mocked Supabase -> the modal
  opened by itself with "Received 4 files / parsed 4 / On-Hand Inventory (EOM count progress)" -- the
  owner's exact text.
- **Fix:** both producers call `handleFiles(files, {background:true})`; the setter is reachable only
  through `shouldShowUploadSummary()` (`src/lib/upload-summary-gate.js`). Strictly `=== true`, so a
  junk second argument can never silence a real upload. Picker / drag-drop / Web Share Target / Quick
  Upload do not pass it and keep the summary. The `loadMsg` toast is non-blocking and left as is.
- **Revert test:** removing the two flags in App.js makes the modal open after the background sync
  again (run in Chromium); with them it does not. A hand-picked file through the real
  `#file-input-main` shows it either way.
- Not done: "5 fresh loads" literally -- every fresh browser context IS a "first load after a new
  sign-in" for this code path (empty `mf_email_report_ids`), and the single fresh-context run showed no
  modal; the gate is deterministic so a 5x loop adds no information.

## Card 10 -- developer details to everyone; bell "99+"

- **Which gate, and why:** `canSeePipelineDetail(role, isDeveloper)` in `src/engine/permissions.js`
  (admin or owner role, or `profiles.is_developer`), wrapped as `canSeeDevDetail()` in
  `src/lib/dev-detail.js`. It is already the owner-directed (2026-12-13) gate for "table/field name, which
  backend system is sourcing a column" text (SwingAlarm, Store Assessments, DT Speed use it). Not
  `hasPermission`: no permission key means "diagnostics" and minting one needs a migration of every saved
  role template. Not `is_developer` alone: CLAUDE.md scopes that flag to three named capabilities, and an
  admin with it unset must still see the timer ("as admin they show"). Follows the View-as sandbox
  (real role AND the independent flag are both ignored while previewing), which is also how a GM view is
  testable in the real app.
- **Sidebar footer:** non-admin gets plain "Data loaded"/"No data" + a neutral dot; no
  "Slow/Very slow load", no `vX.Y`, no `Startup load ...s` tooltip. This NARROWS the 2026-12-09
  "red/yellow/green for every role" owner ask -- deliberate, per the card, flagged in the changelog.
- **Banner:** the table/loader name and the technical `detail` are stripped at the event listener
  (`redactDataError`), so neither the text nor the hover `title` can leak. WORDING is Wren's (card 9);
  a non-admin's source label is the placeholder "a data source".
- **Bell measured (service-role read, 2026-12-15):** 24 unread `app_notifications` (13 panel_ownership,
  9 personal `time_off`/holiday rows with 1 target each, 1 forecast-drift, 1 movers_down) + 90 unread
  `eom_count_notifications` = 114 -> "99+". The count was a blind head-count; the list loaded 20 rows
  per source and filtered by `target_user_ids` and by the panel each row links into. Now one predicate
  (`countVisibleUnread`) serves both; the list loads up to 100/source and re-derives the badge from the
  rows on screen when neither source hit the cap.
- **Open, not fixed (product call):** an admin still has 114 genuinely unread rows and there is no
  "mark all read". Settings -> System Status (`management.js`) also prints the version but sits behind
  `settings.view`, which no non-admin built-in role has -- left alone.
- **How the GM view was tested:** the real `AppSidebar`/`AppTopbar`/`NotificationBell` mounted with the
  flag computed from the real role id (`canSeeDevDetail({userRole:'gm'})`), and the real `canSeePanel`
  for role `gm` (sees Curated Home, not SAGE) driving the bell; plus the count loader run against a fake
  client. Revert check: all 4 count-loader tests and 7 of 13 card-10 tests fail on the pre-fix tree.

## Card 11 -- phone layout

Measured in Chromium at 390px and 500px (mock data: 6 stores of `labor_rows`, 4 long `org_events` for
Pauls Valley, one table forced to 500 so the banner appears).

| | before | after |
|---|---|---|
| account button (390px) | x=487-513 inside the bar's own scroll | x=356-382, row 1 |
| DATA INCOMPLETE banner | 118px (4 lines) | 29px, expands on tap |
| store page `.mf-main-content` scrollWidth @390 | 475 (page scrolls sideways) | 390 |
| Recent Events box | 433px wide on a 390px screen | wraps inside the box |

Root causes: (1) bar was one 44px row with the account group inside an `overflowX:auto` wrapper;
(2) Recent Events label was `nowrap` -> min-content width, no `minWidth:0` on the flex item;
(3) Metric Vitals `repeat(5,1fr)` left ~70px tiles narrower than "71.4/100" (19px mono).
Fix: bar wraps to two rows below 768px (row 1 = hamburger/title/bell/settings/account; row 2 =
SAGE/Log/scope/date); banner collapses on `<768px`; label wraps; grid is `auto-fit,minmax(120px,1fr)`.
Desktop is byte-identical. Known leftover: `tutorial.js` positions its overlay at `top:44` (the old
bar height) -- on a phone the bar is now ~85px, so the tutorial overlay starts under row 2.
Intentional horizontal scrollers (tab strips, Quick Links) are unchanged.

## Card 12 -- number formats

- Reported figure is `at-a-glance.js` Controls & Integrity "Cash O/S $":
  `(v<0?'(':'')+'$'+Math.abs(v).toFixed(2)+(v<0?')':'')`. Now `fmtMoney(v)` -> `-$14,481`.
- **The formatter:** `fmtMoney(n, {cents:'auto'|'never'|'always', blank})` in `src/utils/fmt.js` (reuse
  target `fmtCompact$` for K/M already lived there; `f$` was whole-dollar only and printed negatives as
  `$-1,234`, fixed). Rule: commas always, real minus in front of `$`, whole dollars from $1,000, cents
  kept below it, `—` for missing, never `-$0`.
- **Converted (24 files + fmt.js, ~75 added call expressions):** the bracket-negative sites (at-a-glance,
  fob-eom x4), no-comma aggregate $ sites (inventory ~16, store-analytics Controls & Integrity employee
  tables + totals ~14, morning-brief alert headlines, eom-dashboard waste cells, spot-check negative
  on-hand, gm-monthly-recap), 19 local one-line helper definitions that now delegate (each fans out to
  its whole file: the `money` copies in eom-dashboard/eom-recount/eom-missing-items/missed-count/
  labor-analysis/yearly-projections/analytics/signals/store-cockpit/scheduling/launch-planner/
  patch-plan-view/pricing-engine/record-day...), and K/M abbreviations moved to `fmtCompact$`
  (morning-brief 6, analytics 4, store-dash, store-analytics).
- **Hand-rolled `'$'+x.toFixed(...)` money: 95 -> 34 sites.** The 34 are DELIBERATE: unit prices /
  hourly rates / avg check / $ per second / $ per $1,000 (cents ARE the number: labor-tools AROP,
  pay-event-modal, location-dossier, schedule-summary, pay-rate-history `rate`, smart-targets `dollar2`,
  analytics avg-check x3, store-dash avg-check, at-a-glance avg check, composite-indices x4,
  store-cockpit avg-rate delta, spot-check unit-price line, top-bottom-performers, pipeline, manual-pull-
  triggers), SAGE prompt context that needs exact cents (eom-dashboard x3), and target calculators /
  delivery-mix with their own k/M style (performance-calculator x3, delivery-mix). Pinned by a per-file
  ceiling test.
- **Percent NOT done.** 480 ad-hoc `(x*100).toFixed(n)+'%'` sites vs the shared `fP`/`fPct` in 16 files:
  precision (1 vs 2 dp, signed delta, '—' for 0) is a per-metric decision, so folding it into one helper
  here would silently change numbers. The "no percent without the shared formatter" half of the card's
  DONE-WHEN is therefore explicitly NOT met; it needs an owner call on a house percent precision.
- **Behaviour change worth knowing:** FOB-EOM tables used to bracket every `dolDiff` regardless of sign
  (an overage printed as a "(loss)"); they now print the true sign.
- Existing assertions of the old misprint (`$-300`, `$-80`) in dispatch-227 updated to `-$300`/`-$80`.

## Harness note (so nobody re-derives it)

- Vite's dev server in this sandbox does not see file edits -- restart it after every change.
- The app resolves Supabase data AFTER its own empty-ds init; a mock that answers instantly loses the
  race and the store list never fills (`setDs(prev=>...)` drops when `prev` is null). Delay mock
  responses ~2.5s.
- Real tenant data was NOT loaded into the browser: the session's only read credential is an
  `sb_secret_` key, which Supabase refuses from browser contexts by design, so layout was verified
  against mocked data (store ids/names are real, figures are synthetic), not real stores.
- Specs: `e2e/third-check-upload-summary.spec.js`, `e2e/third-check-phone-layout.spec.js` (skip without
  `VITE_SUPABASE_URL`; not in CI, same as the rest of `e2e/`).
