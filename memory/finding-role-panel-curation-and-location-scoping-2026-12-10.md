# Role Panel Curation + Location-Scoping Sweep — 2026-12-10

> **RECOMMENDATION ONLY. No code shipped in this dispatch** (not even the mechanical items below —
> they are concrete enough to ship quickly once approved, but this dispatch's job was the strategic
> pass + the measured findings, not the patch). Builds on, and in several places sharpens or
> corrects, `memory/master-rbac-release-recommendation-2026-12-05.md` (the 131-panel audit) and
> `memory/dispatch-rbac-5tier-preset-2026-12-06.md` (what shipped from it — the live 5-tier
> `disabledPanels` preset in `src/engine/rbac-tier-preset.js`, applied to `DEFAULT_ROLES` in
> `src/engine/permissions.js`). Read both before acting on this.

## 0. What this environment could and could not measure (read before trusting §2's "KEEP")

This agent session's sandbox cannot exercise a real multi-role login: `src/components/AuthGate.js`
bypasses Supabase auth entirely on `localhost` (no profile, no `accessible_locs`, zero RLS
exercised — see `e2e/README.md`), and this sandbox's own Supabase credentials return zero rows for
every tenant table regardless. There is no browser tool in this toolset to screenshot a phone-width
render either. So:

- **Workstream 2's architecture findings (§3) are real, code-and-SQL-measured** — I read the live
  policy text, the live component wiring, and the live `App.js` call sites, not a description of
  them. That is a legitimate measurement, just not a browser-driven one.
- **Workstream 2's "does a real restricted login ever see more than its `accessible_locs`" question
  is answered from the code's own architecture, not a fresh live login** — see §3.1. The
  2026-10-16 live RLS test CLAUDE.md already documents (real restricted account, real anon-key JWT,
  not service-role) is still the strongest direct evidence of that question's answer and is **not
  re-run here**; nothing in the code changed that would have invalidated it.
- **Workstream 1's mechanical checks (mobile wrap, phone-width usability) are NOT independently
  verified by screenshot in this pass** — the owner's own method ("I can only test by viewing as a
  different role") is also the right verification step before locking any of §2 in. Flagged
  candidates are marked as such, not asserted as confirmed bugs.

Nothing below should be read as "already verified end-to-end" where this section says otherwise.

---

## 1. Executive verdict

**Ship the sharpened panel cuts in §2 as a new, tighter tier preset — a stricter pass on top of
the already-approved Dec-6 preset, not a reversal of it.** The Dec-6 preset was the right structural
move (IN/OUT by altitude, `disabledPanels`-based, zero schema). What it didn't do, because it wasn't
asked to, is apply the owner's sharper "only the very best and vetted" bar from this dispatch — it
transcribed the Dec-5 audit's *availability* calls (is this panel *appropriate* for this altitude)
rather than a *quality* bar (is this panel good enough, complete enough, and fresh-labeled enough to
earn a daily look). Re-run through that bar, a meaningful slice of what's currently IN should move
OUT, concentrated in exactly the place the Dec-5 audit already flagged and the Dec-6 preset only
half-fixed: the raw-table "Phase 5 Reports" family (§2.5).

**Do not build the leaderboard-by-state exception yet — it does not exist today, in any form, and
it is new access-control surface, not a client-side filter.** §3.3 is unambiguous: there is zero
state-wide widening logic anywhere in the leaderboard code path. Scope it as its own small,
reviewed PR (a dedicated read path, not a loosened RLS policy) before promising it to any role.

**No live over-scoping bug was found for a real, non-simulated login.** The real enforcement
boundary (`accessible_locs` RLS, `public.my_locs()`) is architecturally sound and independently
exercises both the role gate AND the loc gate on the one table family (payroll) checked closely
enough to matter — see §3.1/§3.2. Two real but lower-severity gaps were found in the **admin
preview sandbox** (View-As-Role), not in real-login RLS — see §3.2.

---

## 2. Workstream 1 — sharpen the panel curation

### 2.1 Baseline: what's already live (Dec-6 preset)

`src/engine/rbac-tier-preset.js`'s `TIER_PRESET` is the current IN/OUT-by-tier truth, cumulative
upward (Store ⊂ Patch ⊂ District ⊂ Executive, each tier's own OUT beating an inherited IN). Full
detail in that file and `memory/dispatch-rbac-5tier-preset-2026-12-06.md` — not re-derived here.
One open fact the owner should confirm, since this dispatch's sandbox can't check it: **the code
defaults don't reach production until someone clicks Settings → Roles → "Apply 5-tier preset."**
That dispatch's own write-up says production's persisted `org_config.org_roles` (as of 2026-12-06)
still ran the OLD per-role manual `disabledPanels`. If that button was never clicked between
2026-12-06 and today, the live app is still on the pre-preset gating — confirm before assuming
any of §2 below is adjusting an already-live surface rather than a still-pending one.

### 2.2 The sharper cut: the "Phase 5 Reports" family — inconsistently gated, should be uniform

The Dec-5 audit (§3.1) flagged **11 raw-table reports** as shipping with zero "what to do" framing —
a sortable table and nothing else, which fails CLAUDE.md's "say the number AND the decision" rule
outright. **Re-measured directly against the live code just now: all 11 still have it — confirmed
by grepping each panel file for `decisionLine`/`verdict` (the pattern `conversion-efficiency.js` and
`oil-efficiency.js` already use correctly, 2 hits each) and finding zero hits in every one of the
11:**

`loss-prevention-report.js`, `controls-food-cost-link.js`, `weather-impact.js`,
`price-change-impact.js`, `item-velocity.js`, `channel-mix.js`, `labor-opportunity-cost.js`,
`cash-variance-pattern.js`, `fob-reference-table.js`, `dt-oepe-report.js`, `daypart-oepe-report.js`
— **zero matches, all 11.**

**The Dec-6 preset only acted on 3 of the 11.** `STORE_PENDING` in `rbac-tier-preset.js` correctly
held `loss-prevention`, `labor-opportunity-cost`, and `fob-reference-table` OUT of Store's default
nav pending exactly this fix. But the other **8 — `weather-impact`, `channel-mix`,
`cash-variance-pattern`, `item-velocity` (shipped straight into `STORE_IN`), and `dt-oepe-report`,
`daypart-oepe-report`, `controls-food-cost-link`, `price-change-impact` (shipped into
`PATCH_IN_EXTRA`/`DISTRICT_IN_EXTRA`) — have the identical defect and were not held back.** That's
an inconsistency in applying the audit's own standard, not a deliberate distinction — nothing in
either document explains why these 8 were treated differently from the other 3.

**Recommendation: gate all 8 the same way the other 3 already are.** Move
`weather-impact`/`channel-mix`/`cash-variance-pattern`/`item-velocity` from `STORE_IN` into a
`STORE_PENDING`-style hold, and `dt-oepe-report`/`daypart-oepe-report`/`controls-food-cost-link`/
`price-change-impact` out of their current tier's default IN, each pending the same decision-line
fix `conversion-efficiency`/`oil-efficiency` already model. This is squarely the owner's own bar —
"a number nobody acts on is not a shipped feature" — applied consistently instead of to 3/11 of the
family. The decision-line fix itself is Tier B (changes what's on screen, not schema) and is the
natural very-next dispatch once this memo is approved.

### 2.3 Per-tier sharpening, weighted toward Supervisor and up (per the dispatch's own priority)

These are *incremental* tightenings on top of the Dec-6 base (§2.1) — not a rebuild. Where a panel
isn't named, its current Dec-6 placement stands; silence is not an oversight.

#### Executive (vp) — cut the single-store diagnostic tables out of default nav

A VP runs multiple districts/states. The current preset hands them everything District has, which
means ~25 single-store raw-table/diagnostic panels sit in the VP's default nav. **None of these
belong in a VP's "log in and see something that matters now" surface — cut from Executive default
nav (stays reachable via Reports Hub, nothing deleted):**

`weather-impact`, `item-velocity`, `channel-mix`, `cash-variance-pattern`, `labor-opportunity-cost`,
`oil-efficiency`, `conversion-efficiency`, `fob-reference-table`, `controls-food-cost-link`,
`price-change-impact`, `custom-reports`, `dt-sos`, `dt-oepe-report`, `daypart-oepe-report` (already
OUT), `fob-analysis`, `inventory`, `graded-visits`, `customer-complaints`, `delivery-mix`,
`loc-intel`, `trends`, `news`, `crew-schedule`, `time-punches`, `equipment-layout`,
`equipment-results`, `weekly-count-status` (already OUT), `count-cycle`, `squadle-checklist`,
`forms-completion`, `forms-library`, `forms-print` — one-line reason, same for the whole group:
**store-granular diagnostic or crew-facing data-entry tooling, wrong altitude for a VP's default
view, not an "is this good" complaint.**

**KEEP for Executive** (the actual "logs in to see this" set): Curated Home / Daily Brief, Needs
Attention, Above-Store One-Pager, Org Summary, District Lens, Composite Indices, Opportunity $,
Leaderboards, Projections, Proj vs Actuals, Performance Trends, YoY Trends, Data Manager, Stream
Health, SAGE, Task Queue, Signals (full — LiveOps + Scanner/Signal Lab), Forecast Models / DI
Calibration, Why Engine, Pay Rate History, Performance Reviews, Security, Visit Readiness, Planning
hub (Monthly/Yearly/Smart Targets), Panel Manager, Settings, Events, Promo/Discount ROI, Pricing
Engine, EOM Dashboard (its own-district rollup tabs), Labor Analytics/Labor Analysis (hub).

#### District (om / do) — mostly confirmed right, a narrower crew-tool cut

An OM/DO's real job IS running one district day to day, so most of what Patch adds (the Phase 5
report family, Planning, PVSA, etc. — once §2.2's decision-line fix lands) is the correct altitude,
not fluff. **Narrower cut than Executive's, same reasoning only for genuinely crew-facing /
single-store-administrative tools an OM/DO does not personally use:**

`forms-completion`, `forms-library`, `forms-print`, `checklist-fill`, `squadle-checklist`,
`equipment-layout`, `equipment-results`, `weekly-count-status`, `spot-check-ruler-report`,
`record-day`, `news`. Reason: these are the crew/store's own data-entry and recognition tools, not
oversight tools — an OM/DO reviewing a district doesn't fill out a food-safety checklist or need a
"record day" trophy case in their own nav; they reach a specific store's version of these (if ever)
through that store's own account or a drill-down, not their own default surface.

**KEEP everything else District currently has** — confirmed as the right altitude, not sharpened
further.

#### Patch (area_supervisor) — confirmed correct as-is, one addition worth flagging

Patch's current set (Store's IN + the Phase 5 family, Planning, PVSA, pricing-engine, etc.) reads as
genuinely the AS's own working set — the person who IS walking stores and running the comparisons
day to day. **No cuts recommended beyond §2.2's decision-line gate.** One candidate ADD worth the
owner's own call, not asserted here: `model-assign`/`dialedin` stay OUT for Patch today (District+
only) — that's probably still right (bulk backtest/calibration is a forecasting-governance action,
not a store-walking one), flagged only so it isn't silently assumed settled forever.

#### Store (gm / sm_am_dm / manager) and office_staff — light pass, as instructed

No cuts beyond §2.2's decision-line gate recommendation. The existing `gm.disabledPanels` trim
(pricing-engine, promo-roi, ranking, the cross-store analytical tools) already reads as the right
shape for a single-store GM, and `sm_am_dm`/`manager` inherit a narrower permission template on top
of it. `office_staff`'s template is still explicitly flagged in `permissions.js`'s own comment as an
unverified judgment call (a straight copy of `manager`'s perms) — that flag stands; this pass found
nothing to add to it or subtract from it, and it's the lowest-priority tier per this dispatch's own
instruction.

### 2.4 Naming

Checked against the "would a GM/supervisor immediately know what this is" bar. Most labels pass —
`Food Cost`, `Inventory Control`, `Leaderboards`, `Needs Attention`, `Workflow`, `Troubleshooting`
all read as self-explanatory. Three genuine candidates, not asserted as must-fix, offered for the
owner's call:

- **`DI Calibration`** (`dialedin`) — "DI" (Dialed-In) is internal shorthand nowhere explained in
  the label itself; a District/Executive user seeing it cold has no way to know it means "forecast
  model calibration." Candidate rename: **"Forecast Calibration."**
- **`Proj vs Actuals`** (`pvsa`) — abbreviated past the point of self-explanation. Candidate:
  **"Projections vs Actuals"** (just the un-abbreviated word; `proj` itself is already spelled out
  as "Projections" two lines above it in the registry, so the inconsistency is visible side by
  side).
- **`FOB Reference Table`** — "FOB" (Food/Beverage... actually "Food and Beverage" in McDonald's
  shorthand) is already explained nowhere in-app outside tribal knowledge; `aliases` already covers
  search, but the sidebar LABEL is what a new GM reads cold. Lower priority than the other two since
  "FOB" is used consistently as a label across many already-shipped panels (`fob-analysis`), so
  changing just this one creates a naming split, not a fix — **recommend leaving as-is unless the
  owner wants to rename the whole FOB family at once, not just this one panel.**

### 2.5 Freshness

`src/engine/stream-freshness.js`'s `STREAMS` + per-tile/per-panel freshness display is already the
reference pattern and is already consumed by `at-a-glance.js`, `eom-dashboard.js`, `fob-eom.js`,
`forms-panel.js`, `forms-reviews-panel.js`, `squadle-checklist-panel.js`, `bridge-view.js`,
`sage.js`, and `stream-health.js` directly — **reuse it, do not invent a second pattern.** This pass
did not have budget to audit all ~40 Store/Patch-tier panels individually for whether each one shows
an on-screen freshness cue; that is a reasonable, bounded follow-on sweep (grep each Phase-5-family
panel + the §2.2 decision-line fix could both land in the same PR, since both touch the same 11
files). Flagged as a real gap to close, not asserted as closed or counted.

### 2.6 Mechanical — one concrete code gap, one candidate needing the owner's own device

**Concrete, not visual:** `LeaderboardPanel`'s mode-tab row (`src/views/store-dash.js:2977`) uses
`flexWrap:'wrap'` for its 3 pills ("🏆 Rankings" / "🏆 Record Days" / "🏆 Top/Bottom") rather than the
horizontal-scroll pattern CLAUDE.md's panel-contract standing rule asks for on tab/pill rows
(`overflowX:'auto'`, not wrap). With only 3 short pills this may render fine even at phone width —
**flagged as a candidate, not a confirmed bug**, since this session has no way to screenshot it.
Worth a 10-second check on the owner's own phone before deciding whether it needs the
`overflowX:'auto'` treatment or is a non-issue.

---

## 3. Workstream 2 — location-scoping security sweep

### 3.1 The architecture: RLS is the real boundary, and it's sound where checked closely

Per CLAUDE.md's own already-recorded 2026-10-16 measurement (real restricted account, real anon-key
JWT, never service-role — not re-run here, nothing in the code since has touched that mechanism),
`accessible_locs`/`public.my_locs()` RLS is the actual enforcement boundary for a real, non-simulated
login, and it was shown to actively block (not just omit) a different store's rows.

**This pass added one more direct SQL measurement, on the one table family worth checking closely
(wage data, the highest-sensitivity case in the app):** `employee_pay_rate_changes`,
`lifelenz_employee_roster`, `lifelenz_shift_pay`, `qsr_employee_pay_period_history` each carry **two**
RESTRICTIVE policies, ANDed together — a role gate (`get_my_role() = any(['admin','owner','vp','do'])`,
confirmed `as restrictive` since the 2026-12-05 fix) **and a separate, independent `my_locs()`
location gate** (`schema-employee-pay-rate-changes.sql`'s own `"...: loc"` policy, same file). So a
`do` seeing Pay Rate History is scoped to their own `accessible_locs`, not company-wide, even though
the role array alone would otherwise look like a blanket grant. **This is correctly designed — no
finding here, recorded so the question doesn't get re-raised without being re-measured.**

### 3.2 View-As-Role admin preview sandbox — substantially fixed since Dec 5, 2 new gaps found

The Dec-5 audit (§3.2/§4.8) named 9 panels reading the admin's own unscoped `stores` instead of the
View-As-Role-narrowed `scopedStores`: `district-lens`, `composite-indices`, `trend-report`,
`yoy-trends`, `trends`, `signals`, `dar-daypart`, `aiscan`, `news`. **Re-measured directly against
every call site in `src/app/App.js`: all 9 now receive `scopedStores`.** `AtAGlance` and
`CuratedHomePanel` were checked independently and are correctly wired too — `AtAGlance` via its own
further-narrowed `aagStores` (`scopedStores` + the FL/OK pill), `CuratedHomePanel` via its own
internal `viewAsAllowedLocs(altitude, viewAsScope, ...)` call (it doesn't take a `stores` prop at
all — it narrows `ds` itself). **This whole class of finding is closed for the 9 named panels plus
these 2 — do not re-raise it for any of these 11.**

**Two NOT-yet-covered panels found in this pass, same bug class, previously unnamed:**
`App.js`'s routed calls for `crew-schedule` (→ `CrewSchedulePanel`) and `pay-rate-history` (→
`PayRateHistoryPanel`) both pass the raw, unscoped `stores` prop, not `scopedStores`. **Severity:
low, and sandbox-only, not a live-login leak** — for a real `do`/`gm`/etc. login, `ds` (and
therefore `stores`) is already RLS-narrowed at the fetch layer regardless of which prop name is
used, and §3.1 confirms Pay Rate History's own table-level RLS enforces `accessible_locs`
independently of whatever store list the picker offers. The actual exposure is narrower: **an
admin/owner previewing "View as DO" (narrowed to one district) would see the FULL company store
picker in these two panels instead of the simulated district** — a preview-fidelity bug that could
mislead the owner about how restricted a DO really is, not a real unauthorized read (the admin's own
account is already authorized for everything in Pay Rate History; nothing in it is shown that the
admin wasn't already allowed to see). **Fix is the same one-line pattern §3.2's other 11 panels
already got** (`stores:scopedStores` in place of `stores` at the two call sites) — mechanical, Tier
A, no judgment call, safe to ship on its own whenever convenient.

### 3.3 The leaderboard-by-state exception — does NOT exist today, confirmed by reading the code

The owner's ask: AS and every role below it (`gm`/`sm_am_dm`/`manager`/`office_staff`) should see
**the whole state's** leaderboard (all OK stores, or all FL stores), not just their own
`accessible_locs` subset — an explicit, deliberate exception to every other panel's scoping rule.

**Checked directly, not assumed:** `LeaderboardPanel` (`src/views/store-dash.js:2959`) and its three
mode tabs (`RankingTab`, `RecordDayTab`, `TopBottomTab`) operate **purely over the `stores` prop
they're given** — `App.js` passes `scopedStores` at the `routePanel==='ranking'` call site, exactly
like every other scoped panel. **There is no state-wide widening logic anywhere in this code path.**
For a real `gm` login (one store in `accessible_locs`), the Leaderboard today can only ever show that
one store — not "their own patch," not "their own state," because the underlying `ds` itself was
never fetched with any other store's rows. `top-bottom` mode is additionally gated to
`analytics.district` (District+ only) today, so AS/GM/SM/manager/office_staff don't even see that
tab — only `ranking` (current standings) and `record-day` (all-time records), both scoped to their
own `accessible_locs` only.

**Verdict: this needs new work, not a flag flip.** Expanding a leaderboard to "every store in this
person's state" for a role whose `accessible_locs` is narrower than that is not a client-side filter
change — it's a deliberate, scoped widening of what data that role's login is allowed to read, and
it has to be built as its own reviewed access path, not as a loosening of the general
`accessible_locs` RLS policies (which would widen every OTHER panel too, the exact mistake this
whole sweep exists to prevent). **Recommended shape, for scoping only — not built here:**

1. A dedicated, narrow Postgres view or function (e.g. `public.leaderboard_rows(state text)`) that
   returns only the aggregated, per-store KPI columns the Leaderboard already shows (sales, OEPE,
   labor %, T-Red %, etc. — no employee-level or wage data, ever) for every store in the requested
   state, independent of the caller's own `accessible_locs`.
2. Gate that function/view's grant to exactly the roles the owner named (`area_supervisor` and
   below) plus everyone already above them (who already see everything) — not a blanket RLS
   loosening on the base tables.
3. `INV_ORG_COORDS[loc].state`/`getStoreOrg` (`src/constants.js`) is the existing, correct source
   for the OK/FL split — reuse it for the state parameter, don't reintroduce a second mapping.
4. Wire `LeaderboardPanel` to call this new path only for the roles it applies to, falling back to
   today's `accessible_locs`-scoped `stores` prop for `om`/`do`/`vp`/`admin`/`owner` (who already see
   their own real scope or everything).

This is explicitly a Tier C decision (new access-control surface, genuine product judgment on what's
safe to expose state-wide) — a follow-on dispatch once the owner signs off on the shape above, not
something to build from this memo alone.

### 3.4 Severity summary

| Finding | Severity | Status |
|---|---|---|
| Real-login RLS scoping (AAG, Curated Home, general `accessible_locs`) | — | **No defect found.** Architecturally sound; re-confirmed on the wage-data table family specifically (dual role+loc RESTRICTIVE policies). |
| View-As-Role sandbox — 9 panels named Dec-5 | — | **Fixed** (all now receive `scopedStores`). |
| View-As-Role sandbox — `crew-schedule`, `pay-rate-history` (new) | Low | Open — sandbox-only, one-line mechanical fix, Tier A. |
| Leaderboard-by-state exception | — | **Not built.** Needs a new, scoped access path (§3.3) — Tier C, owner sign-off required before building. |
| "Phase 5 Reports" decision-line gap (11 panels) | Medium | Open, pre-existing (Dec-5 §3.1); newly found: Dec-6 preset applied the resulting gate to only 3/11 inconsistently (§2.2). |

---

## 4. Sign-off required before anything here ships

Per CLAUDE.md's Tier A/B/C framework:

- **Tier A (ship on approval, no further judgment needed):** the `crew-schedule`/`pay-rate-history`
  `scopedStores` fix (§3.2); the §2.2 "gate the other 8 Phase-5 panels behind their own decision-line
  precondition" change (mechanical — it only extends a rule the owner already approved on 2026-12-06
  to the 8 panels it should have covered then).
- **Tier B (own flagged PR, visible behavior change):** the §2.2 decision-line fix itself for all 11
  panels (new on-screen text, not schema); the §2.3 per-tier default-nav cuts (changes what a VP/OM/
  DO sees by default — a real product call, even though it's "remove from default nav, stays
  reachable," the same category the Dec-6 preset itself was).
- **Tier C (owner decision required before any code is written):** the leaderboard-by-state exception
  (§3.3) — new access-control surface; the §2.4 naming changes (genuine judgment calls, low stakes
  but still the owner's call per his own stated preference to review this kind of thing).

**Nothing in this document is authorization to implement anything.** This is the recommendation the
owner asked for; the next dispatch is the one that touches code, once he's responded to this one.

---

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01BT59P11WmBzrF5wizsEv1q
