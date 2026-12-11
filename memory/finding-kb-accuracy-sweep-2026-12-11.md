---
name: finding-kb-accuracy-sweep-2026-12-11
description: "First real run of the [sweep:kb-accuracy] dimension (memory/sweep-dimensions.md #7) — in-app KB/Workflow Guide wording checked against real panel-registry.js entries, App.js call sites, and the real sage-chat TOOLS array. Same method as the 2026-11-02 precedent audit."
metadata:
  type: finding
---

# KB-accuracy sweep (2026-12-11)

Per `memory/sweep-dimensions.md` #7, re-measured against the real current code before writing
anything (same method as `memory/finding-workflow-guide-kb-staleness-2026-11-02.md`). `git log
--grep='[sweep:'` confirmed this dimension had never run under the tagging scheme — 6 of the
other 7 had. Started from the tip of `claude/meridian-pm-onboarding-l5heel` (`c55666b9`, "v6.054:
Split Settings into User Settings + Organization Settings" — not the v6.063 the task description
assumed; the real tip is what was audited, per the "measure it" rule).

## Method

Enumerated every real `kind:'nav'` panel-registry.js entry grouped by `section:` (confirmed via
`shell.js`'s `SECTIONS.filter(...).flatMap(s => renderSection(s.id))` that the real sidebar
renders strictly off `section:` — not a separate narrative taxonomy), then diffed that list
against every claim in `KB_ARTICLES.panel_index` (`src/engine/forecast.js`), the Workflow Guide
(`App.js`'s `WORKFLOW_GUIDE_SECTIONS`), `troubleshooting.js`, the Time Off onboarding guide, and
SAGE's tool list (`sage.js`'s `buildSystemPrompt` vs `supabase/functions/sage-chat/index.ts`'s
real `TOOLS` array).

**Important calibration finding:** `panel_index`'s own narrative categories (DAILY / PERFORMANCE
/ PEOPLE-HR / OPERATIONS / etc.) are a **deliberate curated taxonomy**, not a literal mirror of
`panel-registry.js`'s `section:` field — confirmed against `memory/panel-catalog.md` (the dev
reference `panel_index`'s own header comment says it mirrors), which uses the identical grouping
(e.g. `events` has `section:'planning'` in the registry but has always been grouped under DAILY
in both the dev catalog and the KB article — a real, intentional, long-standing convention, not
drift). So "Events listed under DAILY" and "Graded Visits/Visit Readiness listed under PEOPLE/HR
despite `section:'operations'`" are **NOT** findings — they match the app's own curated grouping
convention and were correctly left alone.

## What was actually stale (fixed)

All fixes are Tier A (text-only, matches the exact precedent the 2026-11-02 audit set).

### `KB_ARTICLES.panel_index` (`src/engine/forecast.js`) — substantial drift, never updated since real nav growth

This is where almost all of the real staleness was. Verified by building the complete list of
every current `kind:'nav'` panel-registry entry (grouped by `section:`) and checking each one for
a mention anywhere in `panel_index`'s text. At least 15 real, default-visible nav panels had zero
mention:

- **DAILY** — added **Curated Home** (`id:'curated-home'`, shipped 2026-11-06, a real sidebar
  nav entry, completely unmentioned) and **Log Something** (`id:'quick-capture'`).
- **PERFORMANCE** — added **Launch Planner** (`id:'launch-planner'`, shipped 2026-11-06,
  `section:'planning'`, sibling to the Planning hub, never mentioned) and **Email Digests**
  (`id:'email-digests'`, shipped 2026-09-01) with a one-line distinction from Reports Hub's "My
  Reports" (confirmed via `email-digest-subscriptions-panel.js`'s own header comment: different
  table, different mechanism).
- **PEOPLE / HR** — added **Time Off**, **Crew Schedule**, **Pay Rate History**, **Security** —
  all real `section:'people'` nav entries, none mentioned anywhere in the article. Time Off in
  particular (the panel with the most active churn right now) had zero presence in the panel
  index at all.
- **OPERATIONS** — the biggest single error: the article still described **"End of Month"** and
  **"EOM Supervisor"** as two standalone panels. Verified against `panel-registry.js`'s own
  comments: "End of Month" was merged into **Food Cost** as a mode tab (dispatch #188,
  2026-08-10) and "EOM Supervisor" was folded into the **Inventory Control** hub (`id:'eom-
  dashboard'`, real label "Inventory Control") as its "Supervisor Rollup" tab (dispatch #202,
  2026-08-28) — over four months before this sweep, and **Inventory Control itself was never
  mentioned in the article at all**. Rewrote the two false bullets into accurate ones and added
  Inventory Control, plus three more completely-missing real nav panels: **Inventory** (the
  separate basic inventory panel, `id:'inventory'`), **Pricing Engine**, **Customer Complaints**,
  **Layout Planner**, **Equipment Results**.
- **ANALYTICS** — added **Local News**, **Opportunity $**, **Trend Explorer** — all real
  `kind:'nav'`/`section:'analytics'` entries, none mentioned.
- **ADMIN** — stale for the single most current reason possible: the HEAD commit of this very
  branch (`c55666b9`/`4e2607f7`, "v6.054: Split Settings into User Settings + Organization
  Settings") split the single `Settings` panel the article still described into **Organization
  Settings** (admin/owner-only) and **My Settings** (open to every role) — confirmed against the
  real registry (`id:'settings'` label "Organization Settings", `id:'user-settings'` label "My
  Settings", `section:'help'`). The article still said "Settings — app settings" as if one panel
  existed. Also added **Stream Health** (`id:'stream-health'`, shipped 2026-12-04, zero mentions)
  and **About** (holds the real Changelog link — the article mentioned "Changelog" as its own
  bullet with no panel backing it). Split the trailing Admin-grouped Help items (Workflow,
  Troubleshooting, Knowledge Base, What You Can Do, Terms & Privacy) into their own **HELP**
  section, matching the real `section:'help'` sidebar group that now exists (confirmed: Knowledge
  Base moved from `section:'admin'` to `section:'help'` 2026-12-08, per the registry's own
  comment — the article still listed it under ADMIN).

### `src/views/troubleshooting.js` — one stale panel name

`'I used to see a panel and now I can't find it'` still said *"Calendar now lives inside Events &
Tags"* — the registry (`id:'events'`) has had `label:'Events'` (not "Events & Tags") since the
rename `panel_index` itself already documents ("relabeled from 'Events & Tags'"). Fixed to
"Events", and added the EOM Supervisor → Inventory Control fold-in as a second example in the
same line (same real merge `panel_index` now also documents).

## What was checked and is NOT stale (left alone)

- **`App.js`'s `WORKFLOW_GUIDE_SECTIONS`** (the 📖 Workflow Guide daily/weekly/monthly modal) —
  every panel name, nav path ("sidebar → Forecasting and Labor Projections"), and the Test-
  Kitchen-promotion note (v5.685) checked against the real registry and all still match. The
  2026-11-02 audit's fixes to this file held.
- **SAGE's `buildSystemPrompt`** (`src/views/sage.js`) vs. the real `TOOLS` array
  (`supabase/functions/sage-chat/index.ts`) — counted the real array directly: **15 tools**, not
  the 14 CLAUDE.md's SAGE section currently claims ("14 tools total now"). The 15th is
  `check_delivery_tax_rates` (Delivery Reconciliation's tax-mismatch checker), added after
  CLAUDE.md's last correction pass. **`sage.js` itself is already correct** — its numbered list
  already runs 1–15 (14 named tools + `web_search` as "tool 15"), and `check_delivery_tax_rates`'s
  description/caveats match `index.ts`'s real tool verbatim in substance. So **no code fix
  needed in `sage.js`** — only CLAUDE.md's own count is stale (flagged below, not edited directly
  per the sweep rule).
- **`timeoff_onboarding_guide`** (`KB_ARTICLES`) — spot-checked every concrete claim against the
  real `time-off.js`/`supabase.js` code: Bulk Import, the three-state (Staged/Invited/Logged in)
  model, Apply Auto Grants' skip-until-login behavior, custom benefit tiers
  (`benefitTiers`/`jobCodeTableFromTiers`), the Eligibility Worksheet, the autosave "nothing was
  lost" recovery banner (`bulk-import.js`), and the `notify.meridianbi.app` Resend sending
  subdomain all verified present and matching in the real code. No practice-mode preview exists
  in this checkout yet (the task description's assumed v6.063 state is ahead of this branch's
  real tip) — nothing to check there.
- **Food Cost / Planning Hub / Proj vs Actuals / DI Calibration / MBI vs LifeLenz Accuracy /
  Forecast Accuracy / Targets Editor / Performance Calculator / Calendar Manager / Reports Hub /
  Above-Store One-Pager / Metric Lineage** KB articles' own `**Access:**` lines — all checked
  against the real registry `section`/`kind`/redirect wiring and all still correct (Test Kitchen
  demotions, hub-tab redirects, and relabels are all accurately described).
- **`roles_and_permissions`** KB article — already reflects the current 10-role table, the
  2026-12-09 Owner/Operator relabel, and the separate `is_developer` flag exactly as CLAUDE.md's
  own (already-corrected) RBAC section describes. Not stale.
- **`model_types`** article's "Five codes exist" (DOW/DI/AE/EWMA/Simple) — already correct (fixed
  by an earlier pass per its own in-file comment); still matches `forecast.js`/`metric-
  provenance.js` today.
- **Guest Voice article title** `'Guest Voice (SMG VOICE)'` — already reflects the 2026-12-09
  label-only rename correctly (old name kept as a parenthetical, matching CLAUDE.md's note that
  internal `smg*` identifiers are unchanged).
- **Reports Hub's "29 direct-launch panel tiles plus 5 subscription tiles (34 total)" count** —
  re-measured directly (`reports-catalog.js`'s `DIRECT_PANELS` = 32, `report-subscriptions.js`'s
  `REPORTS` = 5, so 37 real today, not 34). Deliberately **not fixed**: the article's own text
  already says *"that count will grow... treat as a snapshot, not a hard number"* — it is a
  self-aware approximation, not a factual claim to correct, and chasing an ever-growing count is
  exactly the retrofit CLAUDE.md's "cite anchors, not line numbers" reasoning warns against for
  this kind of drift-by-design number.

## CLAUDE.md inaccuracy found (reported, not edited — never edit CLAUDE.md from a sweep)

CLAUDE.md's SAGE section says *"This paragraph's own '12 tools' had gone stale again by
2026-12-01 ([sweep:doc-drift])... 14 tools, not 12... **14 tools total now.**"* That count is
stale again — the real `TOOLS` array in `supabase/functions/sage-chat/index.ts` now has **15**
entries (`check_delivery_tax_rates` was added after CLAUDE.md's last correction pass, and is
already correctly documented in `sage.js`'s own system prompt as tool 12). Suggested exact fix
for an interactive pass: append a sentence to that paragraph, same pattern as the existing
corrections in it: *"⚠️ Stale again by 2026-12-11 ([sweep:kb-accuracy]) — re-measured directly
against `index.ts`'s real `TOOLS` array, 15 tools, not 14. Missing from the list above:
`check_delivery_tax_rates` (checks Uber Eats delivery orders against each store's own sales-tax
rate, same engine the Delivery Reconciliation panel uses). `sage.js`'s `buildSystemPrompt` was NOT
stale this time — already documents all 15 correctly."*

## Tier B / Tier C

None found. This was a pure KB-text sweep; nothing here changes visible behavior, math, schema,
or touches PII/credentials/a product-judgment call.

## Deliberately not done in this pass

- A full word-for-word audit of every one of the ~120 `KB_ARTICLES` entries (forecast-engine
  model math articles, every individual metric glossary entry like `oepe`/`tpph`/`labor_pct`) —
  out of scope for a nav-structure-focused sweep; spot-checked a representative sample (model
  math articles, SMG/Guest Voice, roles, Time Off) and found them current.
- Keeping `memory/panel-catalog.md` (the dev-reference catalog `panel_index` mirrors) in sync —
  that file is already far out of date (dated "as of v4.518, 2026-07-24") and is a separate memory
  file, not an in-app KB surface; out of this sweep's scope per the task definition.
