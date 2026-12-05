# Master RBAC / Panel-Readiness Release Recommendation (task #88)

> **Synthesis of the 5 dispatched 2026-12-05 audit batches** (`finding-rbac-panel-audit-batch1-reports-2026-12-05.md`
> through `batch5-inventory-admin-forms-2026-12-05.md` — 131 panels total, each scored against the owner's own
> 11-point rubric). **This document is a RECOMMENDATION ONLY.** No RBAC preset, permission key, registry entry,
> `disabledPanels` array, or schema file has been changed as part of producing this synthesis, and none should
> be locked down in code or settings without the owner's explicit sign-off — this is Tier C under CLAUDE.md's
> sweep policy (a genuine product-judgment call), not a Tier A/B change a sweep or dispatch can ship unattended.
> Everything below is organized around the owner's 11 evaluation points, not around the 5 arbitrary batch
> boundaries (which panels landed in which batch was a dispatch-scoping artifact, not a product distinction).

---

## 1. Executive summary

**What's actually ready to lock down today:** very little, and that's the headline finding, not a
gap in the audit. The permission model (`panel-registry.js`'s `perm:` field) genuinely
differentiates by role for only a handful of keys — `analytics.district`, `analytics.ai`,
`analytics.forecasting`, `payroll.view`, `settings.view`, `security.auditLog`, `reviews.customize`,
and (too loosely) `data.upload`. **97 of 131 panels key off `analytics.store`/`analytics.dashboard`/
`perm:null`, which are `true` for every role from `manager` up through `owner`** — i.e. no role-based
differentiation exists at the nav layer for three-quarters of the app. Where real tiering exists
today, it mostly happens at the data layer (Supabase RLS on `accessible_locs`) or inside individual
components that do their own role-aware branching (`eom-dashboard`'s single-store tab collapse,
`curated-home`'s altitude cascade, `security-panel.js`'s hardcoded allow-list) rather than through the
registry's `perm` key. **Any RBAC preset built directly from today's `perm` values would be
materially wrong** — it would either show every manager-tier role the same 97-panel surface
(no real "minimum set" at all) or require a second, UI-layer filter (at Reports Hub, Panel Manager, or
a new tab-level permission key) that doesn't exist yet.

**Two serious access-control bugs were found and already fixed** earlier in this session, before
and independent of this audit landing — see §4. **Two more serious bugs remain open** and are not
yet fixed: the `reviews` table's missing SELECT policies for 5 of 9 role ids (Batch 4), and the
`data.upload` permission key being far looser than its labeled "admin" sections imply, letting GM
through VP all trigger org-wide GitHub Actions sync pulls via Data Manager / Stream Health (Batch 5).
Neither is a judgment call — both are concrete, code-verified defects that should be fixed regardless
of how the final per-role preset lands.

**The View-As-Role admin preview sandbox cannot be trusted** to validate whatever presets come out
of this recommendation. Batch 1 and Batch 2 independently found that most panels in their scope
receive the real, unsimulated `stores` prop (or no store list at all) rather than the
`scopedStores` the admin "preview as role" simulation computes — so an admin clicking "preview as
GM" still sees company-wide store pickers in a majority of panels. This is not a live data leak for
a real restricted login (RLS still narrows actual rows), but it means the sandbox cannot be used to
sanity-check the preset work recommended here without a dedicated wiring pass first.

**Bottom line path forward:** treat this as a two-stage project, not a one-shot lockdown. Stage 1
(cheap, mechanical, no judgment calls): fix the two open access-control bugs, correct the handful of
registry/perm drift bugs each batch found, and fix the `scopedStores` wiring gap so the preview
sandbox is trustworthy. Stage 2 (the owner's actual call): decide the per-role minimum sets below,
most of which can be enforced today with the existing `disabledPanels` mechanism (already proven live
on `gm`/`pricing-engine`) with zero new code — no schema change, no new permission key, required to
ship the bulk of this recommendation. A small number of panels (Signals' LiveOps-vs-Scanner split,
Data Manager/Stream Health's upload-vs-ops-visibility split) do need a new, narrower permission key or
tab-level gate, because today's keys can't express the distinction the owner is being asked to make.

---

## 2. Per-role minimum release set

Role ids and altitude mapping are per `src/engine/permissions.js`'s `DEFAULT_ROLES` and
`src/engine/curated-home.js`'s `altitudeForRole`: **Store** = `gm` / `sm_am_dm` / `manager` · **Patch**
= `area_supervisor` · **District** = `om` / `do` · **Executive** = `vp`. `admin`/`owner` bypass every
check (level ≤ 1) and are out of scope for a "minimum set" — they always see everything.

The sets below are the audits' consolidated IN/OUT calls, collapsed into one list per tier. "IN"
means recommended as part of that tier's *default* nav surface; everything not listed stays
reachable via Reports Hub / Panel Manager / existing nav regardless (nothing recommended here is
"delete the panel"). Where OM and DO diverge from the shared "District" altitude (one real case:
`payroll.view`), it's called out explicitly.

### Store (gm / sm_am_dm / manager)

**IN:** one-pager, targets-vs-actual, location-dossier (own store), weekly-count-status,
spot-check-ruler-report, pace-target, unified-targets/targets, events, calendar-manager,
event-impact, `brief` (Forecast/Intelligence Brief), morning-brief, curated-home, attention,
quick-capture, sage, workflow, troubleshoot, role-explainer, task-queue (submission entry point),
eom-dashboard (own-store "My Store" tab), fob-analysis, forms-completion, forms-library,
forms-print, checklist-fill, squadle-checklist, inventory, kb, about, report, email-digests,
record-day, time-punches, crew-schedule, labor-analytics (Scheduling Hub tab), labor-analysis
(Scheduling Hub tab), loss-prevention-report (once it gets a decision line — see §3), weather-impact,
channel-mix, cash-variance-pattern, item-velocity (borderline), conversion-efficiency,
oil-efficiency, dt-sos, news, loc-intel (as occasional drill-down), trends (Trend Explorer),
customer-complaints, delivery-mix, graded-visits, labor-opportunity-cost (once narrative gap
closed — see §3), fob-reference-table (flagged as needing a simplified view first — see §3).

**OUT of default set (stays reachable):** above-store, operator-summary, why-engine, custom-reports,
controls-food-cost-link, price-change-impact, dt-oepe-report, daypart-oepe-report (both need a
target/judgment column first), compare, composite-indices (pending a `stores`-prop fix),
dar-daypart, district-lens, aiscan, opportunity-dollars, trend-report, yoy-trends, signals' Scanner/
Signal Lab tabs (LiveOps tab stays IN — see §5 structural note), ranking's `top-bottom` mode,
planning (Monthly/Yearly/Smart Targets tabs — Targets/Pace tabs are the Store-relevant ones),
dialedin, model-assign, dicompare, fcst-accuracy, fcst-ref (documentation, not a panel), forecast-
audit, forecast-exceptions (too new regardless), lfz-gap, lifelenz-bridge, proj, pvsa, launch-
planner, labor-allocation (power-user tool, optional not default), promo-roi (already correctly
excluded via `disabledPanels`), pricing-engine (already correctly excluded via `disabledPanels`),
**data-manager, stream-health** (currently reachable — recommend removing, see §4), **store-kb**
(currently reachable — recommend removing, see §4), metric-lineage, panel-manager, settings,
access-log, proj-brief, priority-brief (dispatch-site bug currently lets this through — see §4),
revintel (pending the overlap check batch 2 flagged), gm-brief (coaching-other-GMs tool; already
correctly excludes Store in spirit, needs its scoping bug fixed first — see §4), delivery-
reconciliation (too new/unvalidated regardless of tier).

### Patch (area_supervisor)

**IN:** everything in Store's set, plus: gm-brief (once scoping bug fixed), dt-oepe-report,
daypart-oepe-report, loss-prevention-report, labor-opportunity-cost, cash-variance-pattern,
oil-efficiency, conversion-efficiency, item-velocity, channel-mix, fob-reference-table, compare,
opportunity-dollars, dar-daypart, planning (full hub), pvsa, lifelenz-bridge (available, not
default), priority-brief (once dispatch-site perm key is corrected to match it), pricing-engine.

**OUT of default set:** above-store, operator-summary, why-engine, custom-reports,
controls-food-cost-link, price-change-impact, district-lens (too abstract at this altitude despite
having the permission), aiscan (available, not default), model-assign and dialedin (recommend
**actively removing** even though the permission currently allows them — see §4, this is the
access-control finding, not a preference), fcst-accuracy (available, not default),
**data-manager, stream-health, store-kb** (same removal recommendation as Store), metric-lineage,
panel-manager, settings, access-log, labor-allocation (optional, not default).

### District — OM (om)

**IN:** everything in Patch's set, plus: above-store, operator-summary, custom-reports,
controls-food-cost-link, price-change-impact, dt-sos/Signals rollup (optional), ranking
(`top-bottom`/compare), aiscan, district-lens, opportunity-dollars, trend-report, yoy-trends,
fcst-accuracy, lifelenz-bridge, forecast-exceptions (once graduated past test-kitchen), proj, pvsa,
monthly-proj, yearly-proj, smart-targets-v2, panel-manager, settings, metric-lineage,
**data-manager, stream-health** (this is the tier these two panels' content actually matches —
see §4), pricing-engine.

**OUT of default set:** launch-planner (too rare), fcst-ref (documentation), why-engine's batch mode
is fine to keep as-is, delivery-reconciliation (too new regardless), access-log (admin/owner-only by
the real gate — not reachable by OM/DO/VP either, this is correct as designed, not a gap),
**store-kb** at full company-wide scope (District/Executive are the recommended floor for this —
see §4), **model-assign and dialedin still need the bulk-write scoping fix before OM should be able
to run "Calibrate All"/"Backtest ALL stores" even though District is otherwise the right altitude
for these tools** (§4 is explicit that this is a code fix, not a tiering decision).

### District — DO (do)

Same as OM, **plus pay-rate-history** (`payroll.view` is `true` for `do`, `false` for `om` — this is
the one place OM and DO genuinely diverge within "District," confirmed directly in
`permissions.js`). Everything else identical to OM's set above.

### Executive (vp)

**IN:** everything in District/DO's set (VP also has `payroll.view:true`), plus: why-engine (district
batch mode), composite-indices (once `stores`-prop fix lands), signals' Scanner/Signal Lab (full
access — Executive is the correct altitude for the analyst-grade tabs), model-assign/dialedin
(appropriate altitude once the bulk-write scoping fix lands), fcst-ref (as reference material, not a
panel), launch-planner (situational, not forced into the default set, but appropriate when a launch
is in flight).

**OUT of default set:** the most operationally granular Store/Patch tools (dt-oepe-report,
daypart-oepe-report, spot-check-ruler-report, weekly-count-status, delivery-reconciliation) — these
are drill-downs, not a VP's default view, per Batch 1's own reasoning; checklist-fill (crew-facing
data-entry tool, not an Executive surface).

### A note on `admin`/`owner`

Out of scope for a minimum set by design — level-1 bypass means they always see the full 131-panel
surface regardless of whatever presets get built for the other 7 role ids. Nothing in this
recommendation changes that.

---

## 3. Consolidated near-ready-but-needs-fixing candidates (with Playwright test plans)

These are panels the audits found structurally sound but not yet "done" — distinct from the real
bugs in §4, which are access-control defects rather than polish gaps. Test plans below reuse what
each batch already proposed rather than inventing a new methodology; where a batch didn't propose a
concrete plan, one is built from the same pattern (render as each altitude tier via a seeded
`profiles.role`, assert on-screen content, assert the data-fetch scope).

### 3.1 The raw-table "Phase 5 Reports" family — missing decision lines
**Panels:** loss-prevention-report, controls-food-cost-link, weather-impact, price-change-impact,
item-velocity, channel-mix, labor-opportunity-cost, cash-variance-pattern, fob-reference-table,
dt-oepe-report, daypart-oepe-report (Batch 1). **What's broken:** these ship as sortable tables with
zero "what to do" framing, violating CLAUDE.md's "say the number AND the decision" standing rule.
`conversion-efficiency.js`'s `decisionLine()` and `oil-efficiency`'s "Quality Concern" flag are the
two panels in this family that already do this correctly and should be the template.
**Playwright plan:** for each panel, seed one store with a known-bad metric value (e.g. a T-Red
spike, a price change with a volume drop), render the panel as a `gm`-role session, and assert a
visible plain-language verdict string is present (not just a numeric cell) — fail if the only
assertion that passes is "a table rendered." Use `conversion-efficiency`'s existing decisionLine
test (if one exists) as the acceptance-criteria template; if none exists, write one first as the
reference case.

### 3.2 `district-lens`'s broken View-As-Role fix
**What's broken:** the component's own code comment claims the 2026-11-11 scoping fix derives its
`ALL_LOCS` from the `stores` prop, but the render site in `App.js` passes the real, unsimulated
`stores`, not `scopedStores` — so the fix never actually protects the admin preview sandbox it was
written to fix (Batch 2). **Playwright plan:** log in as admin, activate "preview as GM" for a
single-store account, open District Lens, and assert the location picker/heatmap shows only that
one store — today this will fail by showing the full company, which is exactly the regression test
needed. Apply the identical test shape to the other panels Batch 2 flagged with the same gap
(`composite-indices`, `trend-report`, `yoy-trends`, `trends`, `signals`, `dar-daypart`, `aiscan`,
`news`) — one parameterized test across all 9, not 9 one-off tests.

### 3.3 `trend-report` / `yoy-trends` — bypass the shared metric-sourcing helper
**What's broken:** both import `loadQsrActSummary`/`loadOpsLaborSummary`/`loadQsrFob`/
`loadOpsCashSheet` directly from `src/lib/supabase.js` instead of going through
`src/engine/metric-source.js`'s auto-first `metricDaily`/`metricSeries`/`metricAvg` — a named
violation of CLAUDE.md's "source data through the shared helpers" Dev Rule, and the same pattern
that previously caused the manual-only "blank/-100%" bug elsewhere in the app (Batch 2). **Fix is
Tier B** (changes visible math if applied) — a future dispatch, not this synthesis.
**Playwright/unit plan:** add both files to `src/__tests__/metric-chains.test.js`'s coverage (the
existing test that asserts every metric chain names a field its loader actually emits) so a future
refactor of the shared helpers can't silently stop reaching these two panels, exactly as the test's
own stated purpose describes.

### 3.4 `model-assign` / `dialedin` — scoping fix
**Status:** Already fixed, see §4.1. Listed here only as a reminder that the fix needs a regression
test, not a design review — see the Playwright plan in §4.1.

### 3.5 `forecast-exceptions` — shipped the day of the audit, zero field mileage
**What's broken:** nothing identified structurally (Batch 3 calls the code well-built — try/catch
around forecast-engine calls, decision-first design with a plain-English `reason` string per row),
but it shipped literally the same day as this audit and has no real-world usage history yet.
**Recommendation:** not a code fix — a time-based graduation criterion. **Playwright plan:** once
the owner has used it through a real monthly cycle, add a smoke test asserting the panel renders a
non-empty exception rail against real historical data and that each row's deep-link to Monthly
Targets resolves to the correct store/metric — then promote it out of `test-kitchen`.

### 3.6 `delivery-reconciliation` — fresh, unvalidated
**Status:** correctly already in Test Kitchen (`kind:'test-kitchen'`), not exposed by default.
**Recommendation:** leave as-is until run against at least one real reconciliation cycle; no code
change needed, this is a "don't promote yet" flag, not a bug.

### 3.7 `why-engine` — hand-rolled modal backdrop
**What's broken:** `position:'fixed'`/`inset:0`/`rgba(0,0,0,.82)` backdrop instead of
`ModalShell`/`RoutePanelShell` — a direct panel-contract violation (Batch 1). **Playwright plan:**
reuse whatever test already enforces the close-button convention elsewhere in the app (per
`memory/panel-contract.md`'s own guarded ratchet) and add `why-engine` to its coverage list; assert
the close button is reachable via the shared shell component, not a hand-rolled one.

### 3.8 `pvsa` — panel-contract gap, no `route:true`
**What's broken:** registered `kind:'nav'` but never got `route:true`, unlike its sibling nav panels
in the same batch — no shareable URL (Batch 3). **Playwright plan:** navigate directly to the
panel's expected `?panel=pvsa` URL and assert it opens the report (today this will 404/no-op);
once fixed, assert the URL round-trips.

### 3.9 `gm-brief` — location-picker scoping bug + missing `lazyPanel()`
**What's broken:** `src/engine/coaching.js:70`'s `LOCS` still enumerates every company store by name
rather than deriving from the `stores` prop (the same bug class every sibling panel already got
fixed under the 2026-11-11 audit) — picker-only leak, not a data leak, since `buildContext` already
falls back to null outside `stores`. Also statically imported in `App.js` rather than behind
`lazyPanel()` despite its `kind:'optional'` registry entry (Batch 1). **Playwright plan:** preview
as a single-store GM, open GM Letters, and assert the store picker lists only that GM's own
accessible store(s) — today this fails by listing all 27.

### 3.10 `priority-brief` — dispatch-site perm mismatch
See §4.3 — tracked there as it's closer to an access-control defect than a polish item, but the fix
itself is mechanical (change one permission string at the dispatch site, or strike the stale
comment that documents the wrong assumption).

### 3.11 `count-cycle` registry perm drift
**What's broken:** registry lists `perm:'analytics.store'`, but the real redirect handler enforces
`perm('analytics.district')` — doc-only drift, the stricter real check already wins, so no live
behavior changes, but the registry is misleading to anyone reading it to understand the gate
(Batch 5). **Fix:** correct the registry field to match; add a lint/test asserting registry `perm`
matches the real dispatch-site check for every legacy-redirect id, so this class of drift gets
caught mechanically going forward rather than only by audit.

---

## 4. Consolidated real bugs / security findings

### 4.1 Already fixed this session — Model Assignment backtest + Dialed-In "Calibrate All" unscoped bulk write
**Originally surfaced by:** Batch 3 (`model-assign` / `dialedin` access-control flags). Independently
re-confirmed against the exact same code paths cited in Batch 3's write-up
(`src/engine/backtest.js`'s `runModelAssignmentBacktest` reading `Object.keys(STORE_NAMES)` instead
of the caller's scope; `DialedInPanel.runAll` reading `ds.storeIds` instead of the `stores` prop).
**Fixed in commit `f1f79439`** this session (`DialedInPanel.runAll` now derives `LOCS` from the
`stores` prop; `runModelAssignmentBacktest` gained a 5th `locs` param; `ModelAssignmentPanel` and
`App.js` wire the scoped `stores` through). Covered by
`src/__tests__/dispatch-rbac-audit-bulk-backtest-scoping-2026-12-05.test.js` (3 tests). **No further
action needed** beyond what §3.4 already notes (a dedicated regression test exists; keep it).

### 4.2 Already fixed this session — Pay Rate History RLS regression (RESTRICTIVE → PERMISSIVE)
**Originally surfaced by:** Batch 4 (the "two concrete, code-verified findings" at the top of that
batch's summary). Batch 4's own text: `schema-payroll-view-add-vp-2026-11-11.sql` dropped and
recreated the role-gate policy on 4 wage tables (`employee_pay_rate_changes`,
`lifelenz_employee_roster`, `lifelenz_shift_pay`, `qsr_employee_pay_period_history`) **without**
`as restrictive`, which under Postgres RLS semantics means the tenant-wide PERMISSIVE policy alone
satisfies the SELECT check and the role gate becomes a no-op OR condition — any authenticated role
could read wage data within their own `accessible_locs`, not just admin/owner/vp/do. **Fixed in
commit `05e505f7`** this session (`schema-fix-payroll-role-restrictive-2026-12-05.sql` restores
`as restrictive` on all 4 tables). Documented in
`memory/finding-payroll-rls-restrictive-regression-2026-12-05.md`. **No further action needed** on
the fix itself — but see §4.5 below, since Batch 4 flagged this needs a live `pg_policies` check to
confirm the fix actually reached production, not just the committed migration.

### 4.3 Still open — `reviews` table has no SELECT policy for 5 of 9 role ids
**Surfaced by:** Batch 4. `reviews` table RLS (`schema.sql`) has exactly 3 real SELECT policies:
`admin all` (role=`'admin'` only — **not** `'owner'`), `supervisor read` (`area_supervisor`,
accessible_locs-scoped), `manager read own locs` (`manager`, accessible_locs-scoped), plus an
additive hierarchy policy that only fires if `profiles.person` is populated and
`person_oversees_loc()` resolves true. **There is no SELECT policy naming `vp`, `do`, `om`, `gm`,
`sm_am_dm`, or `owner`.** A profile with one of those 6 role ids and no `person` mapping gets zero
rows from `reviews` — the panel looks broken, not forbidden. This is under-access (availability),
not over-exposure, but it is a real landmine for onboarding any new account at those 6 role ids
before this is fixed — directly relevant to the beta-rollout plan this whole audit is in service of.
**Status: NOT fixed.** Batch 4 explicitly flagged this needs an owner-run live check (does any real
or planned profile use one of those 6 role ids without a `person` mapping) before scoping the fix —
this is new information this synthesis is surfacing to the owner for the first time, not something
already actioned.

### 4.4 Still open — `data.upload` permission key too loose for Data Manager / Stream Health
**Surfaced by:** Batch 5. `data-manager` and `stream-health` read as the app's clearest "admin tool"
pair by label and section (`section:'admin'`), but the actual gating key, `data.upload`, is `true`
for `area_supervisor`/`om`/`gm`/`do`/`vp` — only `manager` and `sm_am_dm` are excluded. A GM today
can open Stream Health and trigger live GitHub Actions re-pulls for the whole org's DAR/eBOS/FOB/
LifeLenz streams, and can open Data Manager's full coverage tiles and sync triggers for every store,
not just their own. **Status: NOT fixed.** `data.upload` was evidently designed around "who can
upload their own store's Ops Report/FOB Excel" (a legitimate Store-tier need) rather than "who
should see cross-stream pull health and trigger org-wide GitHub Actions workflows" — two different
questions sharing one key today. **Recommended fix path (mechanical, not a judgment call):** either
split a new `data.opsVisibility`-style key off `data.upload`, or add `disabledPanels` entries for
`gm`/`area_supervisor`/`om` on both panel ids — the same proven mechanism already live on
`gm.disabledPanels` → `'pricing-engine'`. This is explicitly the fix pattern §2's District-tier
recommendation above assumes.

### 4.5 Still open — `store-kb` unscoped store-list + sensitive bundle content
**Surfaced by:** Batch 5. `StoreKBEditor` takes no `accessibleLocs` prop; its own store selector is
built from the full, unscoped `STORE_NAMES` (all 27 stores), reachable by any role via the universal
`analytics.store` perm. The underlying `STORE_KB` object is a hardcoded module-level constant shipped
in the client JS bundle to every logged-in user, containing candid, sometimes unflattering per-GM
performance commentary about every store in the company (e.g. one GM described as
"GM-in-training with no prior management experience... Patient development approach needed"),
visible to any other store's manager purely because it's a static import, not a server-scoped
fetch. Edits are `localStorage`-only (no Supabase write), so this is not a cross-device write leak,
but the read-side exposure is real. **Status: NOT fixed.** **Recommended fix path:** a full fix
requires moving `STORE_KB` server-side with real per-row RLS (a larger lift); a narrower, immediate
mitigation that needs no schema change is scoping the store-picker's list to `accessibleLocs` when
present, closing the UI-side "browse everyone's notes" gap without touching where the underlying
data lives.

### 4.6 Still open — `priority-brief` dispatch-site perm mismatch
**Surfaced by:** Batch 5. The component's own source comment documents an assumption that every
role opening it already passes `analytics.district` (Patch+ only); the real, live dispatch-site
check in `App.js` is `perm('analytics.brief')`, which is universal — a GM can reach it despite the
author's own stated design intent. Blast radius is low today (the panel's `stores` prop is always
the pre-scoped `scopedStores`, so a GM just sees their own one store reflected back), but it is a
dead/wrong perm wire waiting to bite if that scoping assumption is ever loosened elsewhere without
re-checking this call site. **Status: NOT fixed.** **Fix:** one-line change — either correct the
dispatch-site check to `analytics.district` to match the component's own documented intent, or
strike the stale comment if universal access is in fact what's wanted.

### 4.7 Still open — registry/enforcement drift bugs (documentation-only, no live behavior change)
- **`count-cycle`:** registry `perm` says `'analytics.store'`, real redirect-handler check is
  `'analytics.district'` (Batch 5, §3.11 above). The stricter real check already wins; this is a
  "fix the doc so it doesn't mislead the next reader" item.
- **`scheduling` (hub-tab):** byte-for-byte redundant registry entry pointing at the exact same tab
  as `sched-hub`'s default — recommend deleting the redundant id (Batch 4).
- **`targets` / `unified-targets`:** literal duplicate — same component (`PlanningHubPanel`'s
  default tab), two registry ids, one `perm:null` and one `perm:'analytics.store'` (Batch 3).
  Harmless today (both resolve to the same universally-open screen) but worth collapsing to one id
  so "which perm applies" isn't ambiguous in a future audit.
- **`lfz-gap` vs `lifelenz-bridge`:** genuine redundancy, not a literal duplicate — both answer
  "Meridian vs LifeLenz forecast accuracy" via two independently-maintained code paths, one of which
  (`lfz-gap`) has already drifted into a wrong number once in production before being fixed
  (Batch 3). Recommend consolidating into one, with `lifelenz-bridge` as the survivor (more recent,
  more carefully leak-free design per Batch 3's own comparison).

### 4.8 Still open — View-As-Role sandbox wiring gap (cross-batch, not panel-specific)
See §3.2. This is listed again here because it is, functionally, an access-control-*tooling* defect
— the mechanism meant to let the owner verify this whole audit's eventual presets does not currently
do so reliably for a majority of the panels in Batches 1 and 2's scope. Fixing the `scopedStores`
vs. `stores` render-site wiring across the ~14 panels both batches named should happen before — or
at minimum, concurrently with — any preset lockdown, since otherwise the owner has no reliable way
to preview what a given role will actually see.

### 4.9 Needs an owner-run live verification (not a code bug, a confirmation step)
Two items from Batch 4 need a live Postgres check before being treated as "confirmed in production"
rather than "confirmed in the committed code/migration" — both genuinely orthogonal to the fixes
above:
1. Run `select * from pg_policies where tablename='employee_pay_rate_changes'` (or equivalent) to
   confirm `05e505f7`'s restrictive-policy fix is actually live, not just committed.
2. Check whether any real or planned profile uses `vp`/`do`/`om`/`gm`/`sm_am_dm`/`owner` without a
   `profiles.person` mapping — if yes, that account currently gets zero rows from `reviews` (§4.3).

---

## 5. Operational-impact grading (consolidated)

One tiering across all 131 panels, replacing the 5 batches' separately-worded impact language with
one consistent scale:

- **Critical** — an access-control defect with real financial/PII blast radius if left unfixed.
  *Only §4.2 (payroll RLS regression, already fixed) qualifies at this tier among the findings; no
  open finding is rated Critical.*
- **High** — a core daily/weekly operating lever (sets or validates a number the business runs on,
  or a tool whose misuse/mis-scoping has org-wide reach). Examples: `proj`, `targets-vs-actual`,
  `location-dossier`, `one-pager`, `pace-target`, `unified-targets`, `opportunity-dollars`,
  `labor-analytics`, `visit-readiness`, `attention`, `sage`, `eom-dashboard`, `fob-analysis`,
  `dt-sos`, `model-assign`/`dialedin` (high-impact *and* currently higher-risk than it should be —
  see §4.1), `data-manager`/`stream-health` (high on the access-gap finding specifically, medium on
  the underlying tool).
- **Medium-High** — a real, named dollar or compliance lever, but narrower in scope or lower
  frequency than the High tier. Examples: `loss-prevention-report` (once decision-lined),
  `labor-opportunity-cost`, `fob-reference-table`, `promo-roi`, `pricing-engine`,
  `dt-oepe-report`/`daypart-oepe-report`, `inventory`, `forecast-exceptions` (once trusted),
  `pvsa`/`fcst-accuracy`, `graded-visits`/`squadle-checklist`.
- **Medium** — a genuine, regularly-useful tool that informs rather than drives day-to-day
  decisions. The majority of the "raw-table Phase 5 Reports family," `composite-indices`,
  `district-lens`, `compare`, `ranking`, `channel-mix`, `weather-impact`, `item-velocity`,
  `cash-variance-pattern`, `settings`, `panel-manager`, `store-kb` (the finding itself is Medium —
  management-sensitive but not financial/safety), `access-log` (Low day-to-day, Medium for incident
  response).
- **Low-Medium / Low** — reference, utility, navigational, or cosmetic panels: `about`, `kb`,
  `email-digests`, `forms-library`/`forms-print`, `role-explainer`, `workflow`, `metric-lineage`
  (Low operationally, Medium for data-integrity maintenance), `fcst-ref` (documentation, not a
  panel), `news` (Low most days, situationally High), `record-day` (morale/recognition).

---

## 6. Problem-solving vs. informative-only classification (consolidated)

**Genuinely problem-solving** (produces or directly supports a concrete decision/action, not just a
number): `one-pager`, `targets-vs-actual`, `location-dossier`, `conversion-efficiency`,
`oil-efficiency`, `pace-target`, `proj`, `opportunity-dollars`, `attention`, `sage`, `quick-capture`,
`why-engine`, `spot-check-ruler-report`, `visit-readiness`, `graded-visits` (feeds a downstream
problem-solving tool), `labor-allocation`, `labor-analysis`, `labor-analytics`, `promo-roi`,
`pricing-engine`'s simulators, `inventory`'s transfer recommendations, `eom-dashboard`,
`fob-analysis`, `forms-completion`/`squadle-checklist` (threshold-based, actionable), `panel-manager`,
`settings`, `checklist-fill` (it *is* the data-entry action), `forecast-exceptions` (decision-first
by design, once trusted), `priority-brief`/`curated-home` (role-cascaded decision framing).

**Informative-only today, with a clear path to becoming problem-solving** (the "aspires to a
decision line but doesn't deliver one yet" group — this is the single largest fixable gap the
audits found): loss-prevention-report, controls-food-cost-link, weather-impact, price-change-impact,
item-velocity, channel-mix, labor-opportunity-cost, cash-variance-pattern, fob-reference-table,
dt-oepe-report, daypart-oepe-report, district-lens, trend-report, yoy-trends, fcst-accuracy,
composite-indices (close — has a verdict pattern modeled on Visit Readiness, just not wired to
`stores` yet), ranking's comparison modes, compare.

**Legitimately informative-only, and that's fine for what they are** (reference, reporting,
recognition, or audit tools that were never meant to prescribe an action): above-store,
operator-summary, custom-reports, fcst-ref, dicompare, forecast-audit, lfz-gap, lifelenz-bridge,
access-log, about, kb, metric-lineage, report, news, record-day, forms-reviews (mixed, review/rating
layered on top), store-kb, email-digests.

---

## 7. Recommended path forward given recent auto-pull setbacks

Grounded strictly in what the batches themselves surfaced on this axis (not extrapolated):

1. **Batch 5's `stream-health` finding is the direct evidence here.** The panel's own header
   comment admits a prior claim ("in-app Sync buttons dispatch any pull workflow") was measured
   false before this build — only 9 of 31 streams had any dispatch wired at all; the PR meant to
   add 11 more has its Edge Function change written but **not yet deployed**, so today a user
   clicking "↻ Refresh" on one of those 11 streams calls a workflow key the live Edge Function
   doesn't recognize yet. This is a deploy gap, not a code or RBAC gap — but it directly bears on
   whether Data Manager/Stream Health should be in anyone's default set right now.
2. **Combine that with the §4.4 access-gap finding** (GM/AS/OM can already trigger org-wide sync
   workflows today, correctly-working ones included) and the recommended sequencing is: (a) narrow
   who can reach the sync-trigger buttons to District+ first (§4.4's fix, mechanical,
   `disabledPanels`-based, no schema change), (b) deploy the pending Edge Function change so the 11
   newly-wired streams actually work before anyone is told to rely on them, (c) only then consider
   promoting Stream Health into District/Executive's default set — doing it in the other order
   means fewer, correctly-scoped users hit a known-broken button instead of more, incorrectly-scoped
   ones hitting it.
3. **No batch found evidence that the underlying pull scripts themselves need RBAC changes** — the
   finding is entirely about who can see/trigger the *in-app* dispatch surface, not about the
   GitHub Actions workflows or their QSRSoft/LifeLenz auth paths, which are out of this audit's
   scope and already covered by CLAUDE.md's own standing documentation on those setbacks.

---

## 8. Sign-off requirement

**This entire document is a recommendation, not a decision.** Per CLAUDE.md's Tier A/B/C
classification, locking down any RBAC preset, permission key, or `disabledPanels` array based on
§2's per-role tables is a Tier C change — a genuine product-judgment call with real blast radius
(who sees what data, and who can trigger what action) — and must not be applied unattended by any
future sweep or dispatch. The §4 bug fixes that are still open (reviews RLS, `data.upload` scoping,
`store-kb` scoping, `priority-brief`'s perm mismatch) are closer to mechanical Tier A/B fixes once
the owner confirms the intended behavior, but even those should go through the owner's review given
they touch access control. Nothing in this document should be read as already-approved for
implementation.

---

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01BT59P11WmBzrF5wizsEv1q
