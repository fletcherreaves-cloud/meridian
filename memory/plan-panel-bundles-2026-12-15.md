# Panel bundles — off-by-default access (Claude role and panel plan, cards 2-5, 2026-12-15, v6.154)

> **Read the "Follow-up (v6.157)" half at the bottom too: it SUPERSEDES parts of this top half** (manager = B16 only, the
> "assignments that GAIN panels" list, the role defaults for gm/area_supervisor/sm_am_dm/vp/it_tech, the `RETIRED_KILL_IDS`
> idea). Sections below are marked SUPERSEDED where they are no longer true.

Source: The Pass cards req-1797365100001..005 (Fletcher-approved). Code: `src/engine/panel-bundles.js`
(bundles, per-role defaults, gates, kill-switch list), `src/engine/permissions.js` (`canSeePanel`,
`isPanelEnabledForRole`, `usesBundles`, `buildBundleMigration`), `src/app/App.js` (`panelGate`, route guard),
`src/views/admin.js` (Roles & Permissions UI), `scripts/migrate-org-roles-bundles.mjs` (live org_config
migration), `supabase/schema-panel-bundles-roles-2026-12-15.sql` (role_level()).

## READ FIRST — scope of what this PR does and does not deliver
- **Tile / non-panel kills are NOT delivered.** Card 4 names the Needs You Today tile, the Controls and Integrity tile,
  the Digital Sales tile, the Product Outage panel and SAGE findings. None is a registry panel; they live on Home
  (At-A-Glance, view `command`), which is not gated by `canSeePanel`. So "Office Staff sees only the listed bundles",
  "none appear for DO" and every other DONE-WHEN here hold **for registry panels only** — the same tiles still show on
  Home to every role. Building tile gating is deliberately out of scope here (at-a-glance.js is another station's area).
- **Perm keys no longer cap sensitive panels for a bundle-model role.** The bundle is the one decider. In particular
  `pay-rate-history` has no internal `payroll.view` check, so whether a bundle-model role sees that panel rests on B15 being in its
  bundles (and on no per-person ALLOW override), not on the permission key. **Owner decision 2026-12-16: OM KEEPS `payroll.view`**
  ("they can keep the view") -- `buildBundleMigration` no longer rewrites it, and `ROLE_DEFAULT_BUNDLES.om` now carries B15 so the Pay Rate
  History panel stays visible (the live OM sees it today, so it is not a gain; OM 59 -> 60 visible after migration). Pay (B15) is therefore
  DO and OM; VP stays without it. Still open, for the owner: the `DEFAULT_ROLES` OM template still says `payroll.view` false.
- **Inert until migrated is real only because `DEFAULT_ROLES` carries NO `enabledBundles`.** A role is on the bundle
  model only when a PERSISTED role has the field (written by the migration script or the "Switch to panel bundles"
  button, both from `ROLE_DEFAULT_BUNDLES`). Roles appended by `mergeMissingDefaultRoles` and the defaults used when an
  org_config fetch fails therefore stay legacy. `usesBundles` is `'enabledBundles' in role`: a hand-edited null/string
  stays on the bundle model and grants nothing (fail closed) rather than reverting to the broader legacy path.
- Before/after visible registry panels per role (code-default roles; the live persisted lists may differ):
  gm 81->44, om 125->54, area_supervisor 115->54, do 128->55, vp 125->46, sm_am_dm 82->18, manager 82->4,
  office_staff 102->12, maintenance 102->7, it_tech 102->7, people_training 102->12, store_support 102->6.
- **SUPERSEDED by v6.157 (owner: keep as is; no role gains a panel) — Assignments that GAINED panels in #2458:** area_supervisor gains above-store, district-lens,
  operator-summary. GM gains proj, ranking, top-bottom, labor-opportunity-cost, lfz-gap, fcst-accuracy, forecast-exceptions,
  forecast-reports, trend-report, yoy-trends (reversing the 2026-11-03 GM trims). sm_am_dm gains lfz-gap and
  labor-opportunity-cost. vp gains dt-oepe-report and daypart-oepe-report. it_tech gains stream-health.

## Model
- A role with `enabledBundles: [...]` is on the BUNDLE model: it sees a panel only if a bundle holds it. The panel's
  own `perm` key is NOT consulted (card 2(h): the bundle is the one decider). Admin/owner (level 1) see everything.
- A panel in no bundle = admin/owner only. A new registry panel is therefore invisible to every other role until
  someone puts it in a bundle (pinned by test).
- A role WITHOUT `enabledBundles` (un-migrated persisted list, custom roles, roles appended from the defaults) keeps the
  legacy model exactly (perm key AND NOT in disabledPanels). Shipping the code changes nobody until the migration writes bundles.
- Order inside canSeePanel: admin/owner bypass -> kill switch -> per-person DENY -> per-person ALLOW -> role.
  Per-person overrides therefore still work on top of bundles in both directions; a kill switch beats an ALLOW.
- The onOpenModal chains in App.js shadow `perm` with `panelGate(modal)` so a bundle-granted panel can actually be
  OPENED (they used to be `perm('analytics.forecasting')&&goRoute(..)`, which would have shown GM `proj` in the
  sidebar and then silently ignored the click).

## Semantics CHANGED (be explicit)
`globally_disabled_panels` used to hide a panel from EVERYONE incl. admin/owner (2026-11-12 "including your own"
Panel Manager kill switch). Per card 2(g)/4 it now hides from every role EXCEPT admin/owner. Anything already in the
live list (not read — DB was down) will now show to admin/owner again. The old "hide even from me" is gone.

## Rollback
1. Code: revert the PR. Roles with `enabledBundles` are ignored by old code (it reads disabledPanels, untouched).
2. Data: the migration script writes `memory/backup-org-roles-before-bundles-<ts>.json` BEFORE any write;
   `node scripts/migrate-org-roles-bundles.mjs --restore <file>` puts both org_config values back.
3. Per role: delete `enabledBundles` (or Settings > Roles & Permissions > "Back to the old per-panel list").
4. role_level(): re-run the previous definition (first 9 `when` lines; in git history of supabase/schema.sql).
`disabledPanels` is never deleted or rewritten by the migration (tested: deep-equal before/after).

## Migration script facts (reviewed 2026-12-15)
- org_config PK is `(key, tenant_id)` once schema-fix-org-config-tenant-pk-2026-11-13.sql is live. The script reads
  pg_constraint (printed), reads ONE tenant (`--tenant` required if the keys exist for several), and writes with
  `UPDATE ... WHERE key AND tenant_id` falling back to an INSERT with that explicit tenant — never `on conflict (key)`.
  `--restore` uses the same writer and the backup's recorded tenant.
- The first backup `memory/backup-org-roles-before-bundles.json` is the clean one and is never overwritten (a later run
  writes a timestamped sibling and notes if the live value was already migrated).
- Dry run also lists every Time-Off-only user (>=40 deny rows) lacking an ALLOW row for time-off; `--apply` refuses
  until none (or `--ignore-timeoff-gaps`). Reason: a bundle role without Time Off + no ALLOW row = zero panels.

## Live-write order (when the DB is healthy again)
1. `role_level()` SQL (additive, safe any time).
2. `node scripts/migrate-org-roles-bundles.mjs` (dry run, shows diff, writes the backup), then
   `--apply --only=roles` (inert under old code: it adds `enabledBundles`/descriptions only; every role's permissions are left as saved, OM keeps `payroll.view` -- owner decision 2026-12-16).
3. Deploy this PR's code.
4. `--apply --only=globals` — AFTER the deploy: old code applies that list to admin/owner too and would hide the
   card-4 panels from the owner until the new code is live. The script UNIONS the card-4 list with whatever is saved.

## Decisions / findings for Fletcher (nothing here was guessed silently)
- **Card-4 kill-switch panels are in NO bundle** (all 27 ids). They are admin/owner-only already because of card 3's
  "not in a bundle = admin only" rule, so the kill switch is belt-and-braces today. Consequence for card 4 DONE WHEN 3
  ("removing one id brings it back for DO"): removal alone returns a panel to DO only if a bundle holds it — none does
  yet. When a gate passes, put the panel in a bundle AND remove it from the list. Mechanism is tested on panels DO's
  bundles do hold.
- **Unassigned AND not on the kill list — these vanish for every non-admin role once migrated, owner to assign:** brief,
  daily-review, dicompare, forms-library, forms-print, live-ops, loc-intel, weather-impact, email-digests
  (leader-one-pager is reached inside above-store; legal and user-settings are special-cased above).
- 39 registry panels are in no bundle (admin/owner only): attention brief launch-planner channel-intel daily-review
  delivery-mix dicompare forms-completion forms-reviews forms-library forms-print checklist-fill graded-visits
  customer-complaints legal live-ops leader-one-pager loc-intel loss-prevention weather-impact channel-mix
  cash-variance-pattern spot-check-ruler-report conversion-efficiency oil-efficiency morning-brief one-pager
  perf-reviews priority-brief email-digests quick-capture user-settings skills-matrix smg-voice store-assessments
  task-queue time-punches delivery-reconciliation visit-readiness. Notable: `user-settings` (My Settings) and `legal`
  (Terms & Privacy) are reached from the topbar/profile menu without a gate; `legal` is route:true so the route guard
  exempts it explicitly (otherwise every non-admin would be bounced from Terms & Privacy). `quick-capture`/`task-queue`
  (Log Something / Task Queue), `perf-reviews`, `forms-library`/`forms-print`, `email-digests` and `live-ops` disappear
  for every non-admin role the moment a role is migrated.
- Card ids that do not match the registry: `proj-brief` (B8; retired registry id 2026-12-08). Not registry panels at
  all (views/tiles/sub-features, nothing for canSeePanel to gate): Home, store dashboard, District View (still gated by
  `analytics.district` in shell.js), Intelligence Summary tile, AI Narrative, Needs You Today tile, Controls and
  Integrity tile, Digital Sales tile, Product Outage panel, SAGE findings. Tile kill-switching needs a follow-up in
  at-a-glance.js (not touched: other stations are in that area).
- **SUPERSEDED by v6.157 (manager = B3 + B16, Time Off kept)** — `manager` (new sign-ups) = B16 only per card 3, so a new sign-up can no longer see Time Off. Card-literal; the
  Time-Off-only flow is unaffected (it writes an explicit ALLOW for time-off). Say the word to add B3.
- **SUPERSEDED by v6.157 (manager is level 7 now)** — `manager` has LEVEL 3 in DEFAULT_ROLES and role_level() (same as DO) — not in cards; looks wrong for the default
  sign-up role. Any "level <= N" test misclassifies it, which is why the Theft-Signal gate uses an explicit role-id list.
- **SUPERSEDED by v6.157 (AS no longer sees District Lens)** — Area Supervisor now sees District Lens (B12, card 3 "same as om") — supersedes the 2026-12-13 Patch trim — and no
  longer sees priority-brief (in no bundle, also on the kill list).
- Qualifiers card 3 attaches that a panel-level bundle cannot express are NOT enforced: "B4 read-only", "B5 today
  only", "B6 own store first", "B8 own store", "B1 store view" (card 6). GM sees B8's panels but `projections.own` is
  still false for GM, so the lock/commit write path is unchanged — "GMs make the projection commits" needs a decision.
- Interpretations (flagged in code): "B11 (events only)" for GM = B11a {events, event-impact, calendar-manager} (the
  last two are Events' own Impact tab / Calendar overlay); IT/Tech "stream-health" = B17a {stream-health}.
- Starred bundles are NOT on yet (gates not mine to pass): see `ROLE_PENDING_BUNDLES` in panel-bundles.js.
- Role descriptions are Claude's reading (`descriptionDraft:true`, shown "Claude's reading — Fletcher to confirm");
  the seven in card 5(5) are verbatim, the rest (admin, owner, maintenance, it_tech, people_training, store_support)
  are Claude-written.


---
# Follow-up (v6.157, 2026-12-16) — owner decisions on #2458's open calls

## Decisions applied
1. **Unassigned panels.** live-ops + brief -> B20 (OM, DO, VP). forms-library + forms-print -> B22 (gm, om, area_supervisor,
   do, vp). email-digests -> admin only, an EXPLICIT decision (`EXPLICITLY_ADMIN_ONLY`; in no bundle on purpose).
   **Still open (undecided, admin/owner only): daily-review, dicompare, loc-intel, weather-impact** (`OPEN_UNASSIGNED`).
2. **Daily Brief + Log Something.** The owner first said GMs must not lose them, then explicitly agreed to HOLD them
   (morning-brief until card 7 passes, quick-capture until a task shows only for its own store). The later answer wins:
   both stay on the hold list. Bundle B21 (gm, sm_am_dm, area_supervisor, om, do, vp) means the roles that have them
   today get them back the moment the hold lifts. Their causes (CRITICAL cash cards, OEPE 0s) are being fixed by
   #2457/#2454. attention, task-queue, perf-reviews, one-pager, checklist-fill remain held, each with its own condition.
3. **"Revert = keep as it is currently."** The bundle model never exposes more than a role's legacy visible panels,
   done with split bundles (each a strict subset of its parent — pinned by test): B5a (GM, SM/AM/DM: no lfz-gap /
   labor-opportunity-cost), B6a (GM: no ranking/top-bottom/trend-report/yoy-trends), B7a (VP: no OEPE-without-parked),
   B8a (GM: monthly/yearly projections only, no proj/forecast reports), B12a (AS: no district-lens/above-store/
   operator-summary), B23 (AS keeps priority-brief — still held), it_tech without B17a. A test asserts for EVERY role
   and EVERY registry panel that visible(bundle) is a subset of visible(legacy). "Legacy" = the code-default roles; the
   live persisted lists may differ, re-run the diff against the live org_roles before migrating.
   Before -> after registry panels: gm 81->38, om 125->60, area_supervisor 115->56, do 128->61, vp 125->50,
   sm_am_dm 82->18, manager 82->5, office_staff 102->12, maintenance 102->7, it_tech 102->6, people_training 102->12,
   store_support 102->6. (priority-brief for OM/DO/VP, who had it legacy, is still in no bundle: only AS was asked to keep it.)
4. **SUPERSEDED by v6.166 (manager = the Account Setup splash only, B24)** — **manager (new sign-up default)** = Time Off + Help only (B3 + B16) and level 3 -> 7 (`DEFAULT_ROLES`,
   `KNOWN_STALE_VALUES` reconcile, `role_level()` in schema.sql + schema-panel-bundles-roles-2026-12-15.sql — NOT run).
   Nothing else keyed off level 3 except: review_overrides RLS (role_level(GM) - role_level(caller) >= 2 passed for a
   brand-new account at 3) and Time Off's blackout-override picker (roleLevel) — both now correct. B16 includes
   `store-kb` (analytics.store) which the legacy manager already had: no gain, but note a new sign-up with
   accessible_locs NULL can open it. **The new sign-up must never get a store-data bundle.**
   Descriptions unchanged (owner: fine as-is).

## Hold wording (owner: "it is a pause, not a kill")
User-facing text says "on hold" / "turns back on when ...". Identifiers keep the old names (`KILL_SWITCH_PANELS`,
`KILL_SWITCH_IDS`, `isPanelKilledForRole`, org_config `globally_disabled_panels`). Panel Manager lists every held group
with its reason and condition; "What You Can Do" lists a role's paused panels; admin/owner still see held panels, and
now get a banner on the panel + an "On hold" nav pill (src/components/PanelHold.js, one shared wrapper). Not covered by
the banner: a per-person DENY (skipped, not trivial) and the nav SEARCH result rows (sidebar rows only).
Conditions: stale-feed group = "the feed is under 8 days old (it reappears automatically)"; QSRSoft group =
"a good source is found (paused until then)"; Digital group is simply held.

## Backlog (written up, NOT built)
- **Roster-suggested role + store(s) for new sign-ups.** Users admin tab: for unassigned `manager` accounts show a
  suggested role and store(s) from the LifeLenz roster / org-structure match by WORK EMAIL
  (src/engine/org-structure-match.js already does a roster match for Roles & Assignments), with one-click approve.
  Never auto-grant; the suggestion only pre-fills the same assignment the admin makes by hand. Prerequisite already true:
  a new sign-up sees Time Off + Help only.
- **Automatic freshness hiding for the stale-feed group** (smg-voice, customer-complaints, graded-visits,
  visit-readiness): owner intent is "hide when the data is not current enough to act on" and "reappears automatically
  once the feed is under 8 days old". TODAY it is a manual hold list (someone removes the ids). Build: derive the held
  set from per-stream freshness (`stream-freshness.js` STREAMS already knows each stream's last date) instead of a saved
  list, with the same banner/pill. The hold copy already promises the automatic behavior, so this closes a gap between
  wording and behavior — do it before the first of those feeds is fixed.

## Migration script additions
`--apply` skips roles that already carry `enabledBundles` (`--force` resets them); `--tenant` must be a UUID.
`RETIRED_KILL_IDS` is empty (the owner ended up holding morning-brief/quick-capture after all).

## Starred bundles (B7 speed, B9 FOB, B13 Squadle, B14 card 7) — owner: "auto-enable once the gate passes"
Audited against the code, not assumed: **no gate is fully machine-checkable today, so none auto-enables; all four stay
pending** and `BUNDLE_GATE_SPECS` (src/engine/panel-bundles.js) records, per gate, the exact condition, the existing
single-load signal and what is missing. Why: every condition ends in "on 3 fresh loads" and nothing persists a per-load
pass history; `speed` and `card 7` also depend on a request card closing on The Pass; and the FOB stream is paused
(QSR compliance pause), so its signal would not move anyway. Making access depend on one viewer's session data would also
make visibility differ per user/load. To automate later: persist a per-gate pass history (or let the owner flip one
`bundle gates passed` flag), then set `autoEnable` and add the check. daily-review, dicompare, loc-intel, weather-impact
stay admin/owner only (owner confirmed).

## Review of #2462 — fixes (same v6.157)
- **Held TABS are gated at the tab bar.** Time Punches (a tab of Crew Schedule) and Skills (a tab of the Scheduling hub) are
  not routes, so the route guard never saw them. Both tab bars now hide the tab from everyone but admin/owner
  (`tabHiddenByHold`), a deep link to a hidden tab falls back to the first tab, and admin/owner see an "On hold" pill on the tab.
- **The banner follows the tab actually shown**, not App state: each tab host wraps its shell in `HoldTabScope` with the
  active tab's panel id (state is local to the host, so a click is followed at once). `holdContextFor` no longer takes
  `crewTab`/`schedTab`.
- **The hold applies in EVERY mode.** `panelGateFor` refuses a held panel for everyone but admin/owner before it falls back to
  the bare `perm` of a legacy-model role (the forms-reviews modal chain ignored the hold).
- **`manager` stays VP+-managed.** At level 3 only VP and above out-ranked it; at level 7 GM/AS/OM/DO (who carry
  `users.manage.lower`) would have managed every unassigned sign-up org-wide. `canManageRole` special-cases the unassigned
  sign-up role: `mine.level <= 2`. UI-layer only (RLS hardcodes role names and does not read levels for this); the only SQL
  consumer of `role_level()` is the review-override policy.
- **Migration safety.** The dry run computes, per role, the panels the bundle model would show that the role's CURRENT
  setup (the fetched live org_roles, each saved role's perm keys + `disabledPanels`) does not, prints every GAIN, and
  `--apply` REFUSES unless `--allow-gains`. A role already migrated by the first PR keeps its older, broader bundles unless
  `--force`: printed loudly in the dry run. A dry run writes its backup to the OS temp dir, never into `memory/`; a refused
  apply writes nothing at all.
- **Starred bundles stay pending.** What each needs to auto-enable: a persisted per-gate pass history ("3 fresh loads")
  and a machine-readable close state for card req-1797362800001 / card 7.
- **Real eager gzip (`node scripts/check-bundle-budget.mjs`, which is what `npm run build` ends with), measured 2026-12-16:**
  base before this PR 828.16 KB with the Supabase VITE vars present in the environment (698.86 KB with them blank) ->
  this PR 831.14 KB (701.84 KB blank): +2.98 KB, headroom 18.86 KB under the 850 KB budget. The earlier "700 KB" figure was a
  blank-env build; the figure that matters is the one with the env present (the bundle is ~130 KB larger with it).

---
# Follow-up (v6.160, 2026-12-16) — zero gains against the owner's LIVE saved roles

**Why.** The #2462 subset test ran against `DEFAULT_ROLES`; the owner's live saved roles are NARROWER (his earlier
per-role trims). The migration dry run against them (live read 2026-12-15, `role_level()` already applied) refused to
apply: area_supervisor would gain my-reports, planning, forecast-exceptions, forecast-reports, lfz-gap, opportunity-dollars,
proj, revintel, trend-report, yoy-trends; vp pay-rate-history, opportunity-dollars, proj, revintel; om lfz-gap. Standing
rule: "keep it as it is currently" — no role may gain a panel versus what it sees today.

**Fix (data only, no new mechanism).** Split bundles, each its parent minus ONLY the named panels (a typo'd exclusion
throws at import): B5b (-lfz-gap: AS, OM), B6b (-my-reports, revintel, trend-report, yoy-trends: AS), B6c (-revintel: VP),
B8b (-proj, forecast-reports, forecast-exceptions: AS), B8c (-proj: VP), B11b (-planning: AS), B12b (compare only: AS),
B12c (-opportunity-dollars: VP). **VP no longer carries B15 (Pay):** pay-rate-history is payroll-sensitive and the live VP does
not see it (DO keeps B15 — the live DO sees it today). Nothing a role sees today was dropped by the closure: the fix removed
exactly the gained panels (tested per role against the previous compositions).

**Result (offline dry run against the live role shapes), registry panels today -> after, gained:**
admin 135->135, owner 135->135, area_supervisor 87->46, manager 88->5, vp 113->46, do 129->61, om 122->59, gm 84->38,
sm_am_dm 88->18, office_staff 102->12, maintenance 102->7, it_tech 102->6, people_training 102->12, store_support 102->6
— **gained: 0 for every role.** (The big drops are the off-by-default design — panels in no bundle are admin/owner only —
plus the owner's hold list; they are not a side effect of this fix.) Reproduce without the database:
`node scripts/migrate-org-roles-bundles.mjs --offline <roles.json> [<globals.json>]` now prints the per-role counts and gains.

**Fixture.** `src/__tests__/fixtures/live-role-shapes-2026-12-15.json` is role shapes only (id, level, permission booleans,
disabledPanels): no labels, names, emails or other org config. It is FROZEN — it pins today's result; if the owner changes the
live roles materially, re-run the dry run against the new live list rather than editing this file.

---
# Follow-up (v6.166, 2026-12-16) — manager = the Account Setup splash, nothing else

**Owner:** the new-sign-up role (`manager`, the DB default) gets *no Time Off until officially granted and no data panels* —
"just a splash page informing them their account is being set up". No live profile has role `manager` today (live: 2 admin,
2 area_supervisor, 1 om, 1 gm), so there is zero impact on anyone now. VP/DO losing Settings and Panel Manager under the
bundles: owner OK.

**Built.**
- `account-setup` panel (`src/views/account-setup.js`, lazy; registry: route:true, kind:'internal' so never a sidebar/search entry,
  section 'help', perm:null). Shows the headline "Your account is being set up", the sentence "An administrator is assigning your role and
  stores. You will get access to your panels as soon as that is done.", the signed-in person (name / email from the ONE profile fetch App
  already makes — `userEmail` is set beside `userName`, no new read), their current role label, "Ask your supervisor or the app owner" (there
  is no org contact/support setting in the app; `org_contact_directory` is admin-only and not read here) and the shell's existing Sign out
  button. No data tile, no store name, no load, no effect.
- Bundle **B24 = ['account-setup']**; `manager = [B24]` ONLY (B3 Time Off and B16 Help removed). admin/owner also carry B24 via the bypass.
- **Landing.** The shell does not hardcode a default panel for the other roles (Home/At A Glance is a view; Curated Home is only a redirect
  for roles that see it), so there was no "first visible panel" fallback to extend. Instead `isRestrictedToAccountSetupOnly(sees)`
  (panel-registry.js) is true when the splash is the viewer's whole visible surface, and App.js renders the splash INSTEAD of the sidebar,
  topbar, Home and tours — the same mechanism as the Time-Off-only shell, placed right after it. So a manager lands on the splash and can
  never reach a blank screen or a denied panel.
- **Per-person Time Off ALLOW keeps working exactly as today.** A manager with an ALLOW row for time-off sees Time Off + the splash and is
  Time-Off-only (the Time Off shell wins, checked first). `isRestrictedToTimeOffOnly` now ignores the splash, so a lockdown written BEFORE
  the splash existed (no DENY row for it) still resolves to Time Off only; lockdowns written from now on also DENY it.
- **Zero-gain rule.** The splash is perm:null, so in the LEGACY model every role already sees it — it is a gain for nobody, and the live-shape
  zero-gain test needs no exception (the counts are +1 across the board). Under bundles only admin/owner and manager see it.
- role-explainer: a manager's "What You Can Do" says the account is new and only the Account Setup page is shown; the manager role
  description says the same and a saved list still on the old text is brought forward on load (`KNOWN_STALE_VALUES`).
- Migration script: no change needed — it takes the manager list from `ROLE_DEFAULT_BUNDLES`; a role already carrying `enabledBundles` keeps it
  unless `--force`, so an already-migrated manager (none live) would need `--force` to move to B24.

**OWNER-FACING SECURITY FINDING (measured by the coordinator, 2026-12-15/16).** The splash controls only what is RENDERED; the real protection
for a new sign-up is the database. Measured under real RLS (anon key + a signed-in JWT, never service-role):
1. `handle_new_user()` gave every uninvited sign-up role `manager` + `accessible_locs` NULL, and `public.my_locs()` treats NULL as unrestricted.
   Such a profile read **18,276 `lifelenz_schedule` rows across 28 stores**. Supabase sign-ups are open (`disable_signup=false`), so anyone with an
   email address could do this. **Live fix already applied by the coordinator:** uninvited sign-ups now get `accessible_locs = ['__none__']`
   (invited ones keep their invite's value). Measured afterwards (rolled-back transaction): that profile sees NO rows in the loc-scoped tables
   (`lifelenz_schedule`, `qsr_fob`, `labor_rows`, ...).
2. **Still open until the DB trigger change lands:** `profiles.tenant_id` defaults to the single tenant, and about 60 tenant-wide tables check only
   `tenant_id = current_tenant_id()`, so a `['__none__']` manager STILL reads them. Named by the coordinator: `qsr_daily_activity`, `qsr_sales_mix`,
   `qsr_service_stats`, `qsr_labor_summary`, `qsr_product_mix`, `qsr_peaks_sales`, `time_off_balances`, `tasks`, `org_config`, `user_settings`,
   `one_pagers`, `customer_complaints`, `panel_access_overrides`, `pending_reports`, `reviews`, `staff_assignments`, `security_findings`,
   `sage_prompts` (the list is the coordinator's measurement, not an exhaustive audit; re-measure before relying on it). Any tenant member can read
   these regardless of role or `accessible_locs`; role/RBAC and the splash do nothing about it, and the invite path (below) deliberately keeps that.
3. **Principled fix (DB, applied by the coordinator AFTER this code is on main -- no DDL in this PR):** an UNINVITED sign-up gets `tenant_id` NULL
   (the column is nullable), so `current_tenant_id()` is NULL and every tenant policy fails closed. The tenant is set only when an admin
   approves/assigns the person.
4. **What this PR does for that (code only):** every place an admin assigns/changes a person's role or stores now goes through
   `src/lib/profile-tenant.js`'s `updateProfileAsAdmin()`, which writes the role/stores FIRST and then, only if the person's `tenant_id` is still
   NULL, sets it to the ACTING ADMIN'S OWN tenant (read from the admin's own profile row, never a hardcoded UUID; the adopting UPDATE carries
   `.is('tenant_id', null)` so a person who already has a tenant is never touched, even from a stale screen). Sites: Admin > Users role change,
   Admin > Users stores save, Bulk Import's existing-profile update, Time Off's "Role & Stores" modal. A ratchet test fails if any other src file
   updates `profiles.role`/`accessible_locs`/`position_tag` directly. An acting admin whose own tenant is NULL adopts nobody. If the adopting write
   fails the admin is told ("Saved, but this person still has no tenant...") -- the person stays locked out, never the reverse.
   **Unverified, no live access:** whether profiles RLS lets an admin write `tenant_id` on another person's row. If it does not, the UI now says so
   loudly on the first assignment; the coordinator should check that when applying the trigger change.
5. **Invite path unchanged:** `pending_invites` -> `handle_new_user()` keeps tenant 1 by default for an invited person (the invite is the admin's
   approval). Time Off Only / Time Off Admin invites and Bulk Import's staged invites are unaffected. `stagePendingInvite` writes no tenant (pinned).
6. **`['__none__']` on the client** (`src/engine/accessible-locs.js`): App state keeps the list as-is, so every membership filter (announcements'
   loc scope, store lists) yields zero stores; wherever a list is counted or listed, Settings and the Role Explainer say "No stores assigned yet"
   (never "1 of 27 stores: __none__"), and the single-store EOM landing never treats the sentinel as the viewer's store. The splash itself loads
   nothing and renders for a profile with no name/email at all, so a null-tenant, zero-store profile cannot crash it. Startup loads that run before
   the splash branch return empty under RLS for such a profile (same tolerance the Time-Off-only shell has always relied on).
   Tests: `src/__tests__/dispatch-null-tenant-adoption-2026-12-16.test.js` (drives the REAL Admin > Users handler against an in-memory table that
   honours `.eq/.is/.select`; four mutations -- guard removed, adoption removed, sentinel ignored, raw update restored -- each fail it).

**Review rework (v6.166, independent review of #2466 = REWORK; all addressed in the same PR).**
- **Live fact (coordinator, measured):** profiles policies are `admin_write_profiles` (ALL, authenticated, `get_my_role()='admin'`, NO tenant
  condition), `profiles_select_own` (`id = auth.uid() OR get_my_role()='admin'`) and `profiles: tenant read`. So a role=`admin` CAN read and update a
  NULL-tenant profile and adoption needs no DB change. **Role `owner` has NO write policy on profiles (admin only)**: an owner-role account cannot
  assign roles/stores/tenant, and the adoption UPDATE would match zero rows for them -- which is why the helper now treats a zero-row write as a
  failure to surface, not success. The repo's `schema-multitenant-phase2-rls.sql` is NOT what is live.
- **Fail-closed sign-up role.** A tenant-less sign-up cannot read `org_config`, so roles fall back to `DEFAULT_ROLES`, which used to carry no
  `enabledBundles`: a manager there saw 83 panels including Time Off and the splash never showed (reviewer-measured). Now `DEFAULT_ROLES.manager`
  carries `enabledBundles:['B24']` (the one exception to "DEFAULT_ROLES carry none"; the legacy-parity tests strip it from their LEGACY baseline), and
  `reconcileSignupRoleBundles` (in `normalizeOrgRoles`/`getOrgRoles`/`syncOrgRolesFromSupabase`) brings a persisted manager with NO `enabledBundles`
  or the superseded B3+B16 pair to `['B24']` on every load. A manager an admin deliberately gave other bundles is left alone. A signed-in user whose
  profile read succeeded but returned no row now fails closed to `manager` (splash) instead of the local-dev 'admin' default
  (`roleAfterProfileRead`); an ERRORED read (outage) keeps the current role. `identityResolved` already blocked any shell until the profile + overrides
  settled, so there is no legacy flash.
- **Adoption is verified.** `updateProfileAsAdmin` selects the written row (zero rows = error), and `adoptNullTenant` RE-READS `tenant_id` after
  the write; a person still tenant-less is reported as `tenantError` (never success). An admin whose own tenant is NULL cannot adopt anyone and says so.
- **More assignment paths adopt the tenant:** `savePanelAccessOverride`/`savePanelAccessOverridesBatch` (user scope; includes the Time Off only
  lockdown) and `grantTimeOffAdmin` -- a tenant-less person cannot read their own overrides or admin grant. Invites for an email that ALREADY has a
  profile (Admin invite wizard, Time Off Add User Manually and `sendRosterInvite`, Bulk Import's non-profile rows) apply role/stores/position tag to
  that profile via `applyInviteToExistingProfile` instead of staging a `pending_invites` row `handle_new_user()` will never consume, and the UI no
  longer says "locked in" for them. A brand-new email still stages as before.
- **Zero-store sentinel hygiene.** Users list ("0 stores -- none assigned yet"), person card, `LocationsEditorModal` (sentinel seeds no checkbox;
  footer "0 stores selected"), `locsToPersist` (never persists the sentinel beside real stores; an EMPTY save of a zero-store person stays zero-store
  instead of becoming NULL = ALL stores), Time Off `RoleStoresEditModal` (a real role with no stores needs an explicit confirm; the sentinel is kept,
  never widened), bulk-onboarding `locsLabel`, profile-dedup `sameStore`, and Time Off's single-store resolvers all read it as zero stores.
- **View-as trap.** `shouldRenderAccountSetupSplash({sees, viewAsActive})` (panel-registry.js) is the whole App.js decision, exported and tested with
  real inputs; an admin/owner previewing "View as Manager" gets the normal shell (with its exit), never the exit-less splash.
- **Known limits:** `grantTimeOffAdmin` is pinned structurally (it uses the module-private client, so not injectable). The migration script still
  keeps a raw-persisted manager that carries B3+B16 "as is" when run; the load-time normalization covers the app side without a DB write.

**Second review rework (v6.166, after CI red + re-review).**
- **CI was red from unhandled rejections, not failing tests.** `updateProfileAsAdmin` now selects the written row, and two older test mocks still
  modelled `update().eq()` resolving directly (bulk-onboarding-import, pending-invites; plus the ia-reports and super-admin-roster-lockdown ones):
  the TypeError escaped the click handlers as an unhandled rejection, which fails vitest (exit 1) even with every test green. `updateProfileAsAdmin`
  now NEVER rejects (a thrown error becomes `{error}`), the stale mocks use `update().eq().select()`, and the full suite (1229 files, 5 chunks, blank
  Supabase env, one process at a time) reports zero `Errors`/`Unhandled` lines.
- **Fail closed, completely.** `reconcileSignupRoleBundles` treats null / [] / non-array `enabledBundles` as missing (they grant nothing and leave
  the normal shell, whose Home renders regardless of panel visibility, in front of an unvetted sign-up). `shouldRenderAccountSetupSplash` takes the
  `roleId` and, for the sign-up role (`UNASSIGNED_SIGNUP_ROLE='manager'`), returns true whenever it sees no panel other than the splash -- including
  none at all, or a DENY/hold on the splash itself. `roleAfterProfileRead` now fails closed on an ERRORED or THROWN profile read (and a thrown
  `getUser`) for a real host; `localhost` (AuthGate bypass) keeps the dev 'admin' default. Trade-off, deliberate: a real admin whose profile read
  blinks during an outage sees the splash until a reload, rather than the full admin shell on an unreadable identity.
- **Quick Upload (`?quickupload=1`)** used to return before the identity gate and the splash / Time-Off-only branches, so any sign-up could open the
  upload screen; it now sits after all three.
- **`buildEligibleRoster`** used `unpadLoc(accessible_locs[0])` for a one-element list: `['__none__']` rendered "NaN". It uses `singleRealLoc` now.
- **Time Off admin toggles** (`toggleAdmin`/`toggleSuper`) surfaced nothing from `grantTimeOffAdmin`; a failed write and a grant that left the person
  tenant-less are both shown now.
- **Existing-account invites no longer overwrite silently.** `applyInviteToExistingProfile` asks for confirmation (default `window.confirm`; no confirm
  available = declined) before changing the role or stores of an already-assigned person (role other than `manager`), and refuses to change the acting
  admin's OWN role. Only `admin` can read a tenant-less profile (`profiles_select_own`), so for any other acting role "no profile found" can mean "exists
  but you cannot see it": the staged-invite surfaces then say a full admin has to apply it instead of "locked in" (`LIMITED_VIEW_NOTE`).
- **Cosmetics:** the stale "DEFAULT_ROLES deliberately do NOT carry enabledBundles" comment is corrected; the splash registry icon is `''` (the
  hub-tab convention) instead of an emoji.

**Third review rework (v6.166, independent verification of 4087f516).**
- **Fail-open fixed (HIGH).** supabase-js `getUser()` does NOT throw for an AuthError (session missing, revoked/invalid JWT, retryable network error): it resolves
  `{ data: { user: null }, error }`. App.js's mount effect's `!user` branch left `userRole` on its local-dev 'admin' default and flipped `identityResolved`,
  painting the full admin shell + Home for a signed-in session (an uninvited sign-up on a network blip included). It now fails closed through
  `roleAfterProfileRead` on a real host; AuthGate still keeps a genuinely signed-out visitor out and `localhost` keeps the dev bypass. Pinned by REAL
  `<App/>` mount tests (`dispatch-identity-fail-closed-2026-12-16.test.js`: getUser `{user:null,error}`, no error, thrown getUser, errored profile read,
  all on a non-localhost URL; localhost control) -- not source regexes; reverting the wiring fails them.
- **Announcement gate vs splash.** The Time Off forced-announcement gate rendered before the splash, and `manager` is in `buildEligibleRoster`'s eligible
  roles, so an adopted-but-unassigned sign-up with a pending announcement saw the Time Off modal. The gate now has `&& !accountSetupOnly`.
- **Inline role dropdown (Admin > Users) now confirms** before promoting a zero-store person (the marker is kept, so a real role with no stores is a
  deliberate choice), matching Time Off's Role & Stores editor.
- **Single definition of the sign-up role id:** `UNASSIGNED_SIGNUP_ROLE` lives only in the dependency-free `panel-registry.js`; `permissions.js` re-exports it,
  `admin.js` / `profile-tenant.js` import it. Honest wording: a tenant-less account is not "locked out" -- it can sign in, runs on the built-in roles
  (DEFAULT_ROLES) and every tenant-scoped read returns nothing, i.e. an empty, unusable account; `TENANT_ADOPT_FAIL_NOTE` and the helper's comments say that.
