# Help/Documentation Plan + Structure/Ease-of-Use Analysis (2026-12-08)

**Scope, per the owner's live ask:** (1) a plan for someone to write real help/documentation
content for the app, including an honest verdict on a "virtual walkthrough"; (2) a grounded
structure/ease-of-use analysis of the current ~94-panel app, from a new user's eyes. **This is a
pitch/plan — no application code was written for either part** (one unrelated, small, explicitly
owner-requested text fix *was* made and committed separately — see the note at the very end).
Every claim below is checked against the real code (symbol names, not line numbers, per CLAUDE.md's
citation rule); where I couldn't verify something directly, I say so.

**The single most important thing this pass found: most of "the help files" already exist.**
There is a mature, searchable, in-app Knowledge Base — 128 articles, a proven batch-authoring
workflow, real test coverage — that the owner's own ask ("get a plan... for someone to write the
actual help files") reads as if it doesn't exist yet. It does. The real gap isn't "nobody has
written help content" — it's that the one audience arriving *this week* (Time-Off-only employees)
is locked out of all of it by a mechanism that shipped two days ago, and the app's existing
first-run tour infrastructure (there are two, running simultaneously) was never updated to know
about that audience either. That's where this plan's priority sits.

---

## Part 0 — What already exists (read this before anything below)

Checked `memory/` for prior onboarding/help/walkthrough work (147 files matched a keyword sweep)
and the real code before proposing anything, per CLAUDE.md's "check whether a helper exists before
writing one" rule, extended to documentation itself.

| Surface | What it is | Status |
|---|---|---|
| **Knowledge Base** (`KnowledgeBasePanel`/`KB_ARTICLES`, oddly homed in `src/engine/forecast.js`) | Searchable, category-filtered article browser. **128 articles today** (measured by walking the real object literal, not assumed) across App Guide, Panel Guide (~90), Forecast Engine, Forecast Quality, Operations, Controls, Food Cost. Each article: title/summary/markdown detail, written by reading the real view/engine file first. | **Live, mature, actively maintained.** `memory/finding-kb-panel-guide-2026-11-03.md` documents 21+ batches (2026-11-03 → 2026-11-14, plus later delivery-reconciliation articles) of exactly this "someone writes the help files" work already happening — each batch reads the real component, drafts the article, ships 2 tests per article mounting the real `KnowledgeBasePanel` and asserting the real text renders. Several batches caught and fixed real stale claims (Performance Reviews "6 KPI dimensions" → really 4 categories + Administration; a mislabeled "Forecast Brief" that's actually retrospective, not forward-looking) — this workflow has already proven it catches drift, not just produces prose. |
| **`InfoIcon` rollout** | A small `?` icon on a panel header that opens its one specific KB article inline. | **Substantially done.** As of the last logged measurement (2026-11-14): 94 of 119 wirable articles wired; the remaining gaps are 2 genuine UI-judgment calls (`condiment_pct`, `count_cycle_guide` — no single header to anchor an icon to) plus `panel_index`/Forecast-Engine-internals, which are deliberately cross-referenced rather than wired to one spot. |
| **Workflow panel** (`id:'workflow'`, section `help`) | The DAILY/WEEKLY/MONTHLY/KEY FEATURES checklist — renamed from the app's original single `'help'` entry (dispatch #196: *"Help should MEAN troubleshooting"*). | Live. |
| **Troubleshooting panel** (`id:'troubleshoot'`, `src/views/troubleshooting.js`) | Real, dedicated End User / Developer FAQ. End User: stale data, blank panels, disagreeing numbers, how to report a bug. Developer: LifeLenz/QSRSoft token quirks, the 4am business-day boundary, stream freshness, SAGE's own troubleshooting checklist — explicitly *seeded* from CLAUDE.md/`sage.js` content rather than re-invented. | Live, genuinely new (no prior surface existed before dispatch #196). |
| **"What You Can Do"** (`id:'role-explainer'`) | Plain-language summary of the signed-in user's own role, generated live from `PERMISSION_GROUPS`/`panel-registry.js` — not hand-written per role, so it can't go stale the way prose would. | Live. |
| **`OnboardingTour.js`** | A narrow, 4-step **spotlight tour** (sidebar, Home, location-scope filter, notification bell) — shell landmarks only, deliberately not a per-panel tour. Fires once, via a `sessionStorage` flag set by `AuthGate.js`'s `NotificationConsentScreen` on the exact first-sign-in path (OTP invite → password set). Anchor-skip-safe: if a step's DOM anchor isn't present for this role, it silently skips to the next step. | Live (task #107, 2026-11-07). |
| **`tutorial.js` `TutorialOverlay`** | An older, **9-step full-screen modal** walkthrough ("Welcome to Meridian" → Load Data → Home/AtAGlance → Priority Brief → Store Dashboards → Food Cost → Guest Voice → Monthly Targets → Performance Reviews → Settings). Fires on first launch, gated only by a `localStorage` flag (`mf_tutorial_v1`) — **no role check, no anchor-skip logic.** | Live, **and this is a real problem — see Finding 1 below.** |
| **`TimeOffHelpModal`** ("Help & Support" inside the Time Off panel) | A **support** channel (ask a human), not documentation: category + free-text → writes a `feature_requests` row. Shipped 2026-12-07, deliberately scoped narrow by the owner ("Simple request form only, for now"). | Live. Not a substitute for self-serve docs, and currently the *only* thing a Time-Off-only employee can reach (see Finding 2). |
| `memory/panel-catalog.md` | The dev-facing exhaustive reference notes-24 asked for in 2026-07-24 ("live panel summary brief"). | Exists, but has drifted — its own header still reads "as of v4.518 (2026-07-24)" despite a touch as recent as 2026-11-16. Low-stakes (it's a dev reference, not user-facing), but it's the same doc-drift pattern CLAUDE.md warns about, happening to the catalog about the help system itself. |
| Separate docs site / repo-committed markdown, surfaced in-app (notes-24's old idea) | — | **Not built, and I'm recommending against building it** — see Part 1 §2. The in-app KB already is this, just not under that name. |

### Finding 1 — two unrelated first-run tours are both live, and they collide

`src/app/App.js` mounts **both** `TutorialOverlay` (`showTutorial`, initialized from
`shouldShowTutorial()`, a bare `localStorage` check) and `OnboardingTour` (no gating condition in
`App.js` at all — the component gates itself on its own `sessionStorage` flag) unconditionally,
every render. For a brand-new employee signing in for the first time on a fresh browser:
- `localStorage['mf_tutorial_v1']` is unset → `TutorialOverlay` fires.
- The OTP-invite → password-set → `NotificationConsentScreen` path sets
  `sessionStorage['mf_new_signin_tour_pending']` → `OnboardingTour` fires too.

Both can be showing at once (`OnboardingTour`'s spotlight is `zIndex:9000`, sitting on top of
`TutorialOverlay`'s own full-screen modal). Nobody designed this as a two-part sequence — they're
two independently built features that happen to both key off "is this the first time this browser
has seen the app," and nothing reconciles them. This was never caught before because the real
*first* use of `OnboardingTour` is this week's invite wave — it's only now that the two surfaces
are both live for the same new-user moment.

**Worse for this week specifically:** `TutorialOverlay`'s 9 steps name Priority Brief, Store
Dashboards, Food Cost, Guest Voice, Monthly Targets, Performance Reviews, and Settings by name and
tell the user to go click them. A Time-Off-only employee (see Finding 2) is explicitly **denied**
every one of those panels. Their first click in the app, guided by a tour the app itself is
showing them, lands on something that doesn't open. That reads as broken, not as "a lean first
environment" — the opposite of what the lockdown was built to feel like.

### Finding 2 — the Time-Off-only lockdown (shipped 2 days ago) denies the help system too

`src/engine/permissions.js`'s `timeOffLockdownPanelIds()`/`buildTimeOffOnlyOverrideRows()` (PR
#2194, 2026-12-06) is a genuine hard lockdown: an explicit `panel_access_overrides` DENY row for
**every** registered panel except `time-off`, plus one ALLOW for `time-off` itself. `canSeePanel`'s
precedence (as of this writing, pre-2026-12-10) meant a DENY won even over a level-1 role's
unconditional bypass. ⚠️ **Corrected 2026-12-10** (decision
`dec-panel-override-admin-bypass-2026-12-05`): admin/owner are now unconditionally un-restrictable,
so that specific phrasing no longer holds AT the admin/owner tier — but it is still exactly true
for the Time Off invite flow this finding is about, since that flow pins the new person to
`manager` (well below level 1), not to admin/owner. See
`memory/finding-panel-override-admin-bypass-decision-2026-12-10.md`. This also means it denies
`kb`, `troubleshoot`, `workflow`, and
`role-explainer` — the entire help system documented in Part 0. **A Time-Off-only employee has
exactly one panel and zero self-serve help.** Their only path to any question not answered inside
the Time Off panel itself is `TimeOffHelpModal` — ask a human and wait.

This is not a design flaw in the lockdown (the lockdown is doing exactly what it was built to do —
deny everything else). It's that nothing building the lockdown, and nothing in the help system, knew
about the other. Neither `finding-fresh-eyes-role-audit-2026-11-11.md` (predates Time Off) nor any
KB batch (zero of 128 articles mention "Time Off") has ever looked at this combination, because it
didn't exist as a combination until this week.

---

## Part 1 — Help/documentation plan

### 1. Who actually writes this

**Not "assign a person" from a blank slate — continue the workflow already proven in
`memory/finding-kb-panel-guide-2026-11-03.md`,** because it already answers the real tension in the
question: restaurant-ops domain knowledge (what OEPE means operationally, why the 4am business day
matters, what a GM actually does each morning) lives in the owner's head and in the code's own
behavior — not in a technical writer's. An outside writer with no QSRSoft/LifeLenz background would
have to read the same source files an AI dispatch already reads, just slower and without the
"flag anything uncertain rather than invent it" discipline each batch has been held to. And the
owner does not have the bandwidth to hand-write ~94 panels' worth of SOP-depth prose solo — that was
never realistic, and isn't what got 128 articles written so far.

So: **the owner stays the domain-knowledge source and the approver, not the author.** The actual
drafting is a Claude dispatch (same shape as every KB batch to date): read the real view/engine
file, draft the article in the house style (overview / how the data is obtained / what it
represents / how to read and use it), add 2 tests mounting the real component, flag anything
uncertain. The owner reviews in batches (as he has been — the batches are explicitly "owner-
confirmed scope" before each starts), not line-by-line per article. This is not a new process to
set up; it's continuing one that's already 128 articles deep.

### 2. Shape of the content — stay in the system that already works

**Do not build a second system.** Notes-24 (2026-07-24) proposed "extend the Knowledge Base modal
into a real docs browser backed by a `docs` table," as if from scratch — that's exactly what
happened, just without a separate table (it's a plain JS object, which is fine; it's small, text-
only, and ships in the bundle). Recommending a *second* in-app docs surface, or a separate docs
site, now would fragment a system that's working and already has its own drift-catching discipline.

Concretely, for what's actually open:

- **Organize by panel (existing), by role/altitude (thin, new), by task (Workflow panel, existing).**
  The role/altitude layer is the one genuinely missing piece: today an article is written once and
  reads the same to a GM and to the owner. A short "if you're a GM..." callout at the top of the
  highest-traffic Panel Guide articles (Home/AtAGlance, Store Dashboard, Food Cost) — not a rewrite,
  an addendum — would match the "say the number and the decision" voice-by-role rule CLAUDE.md
  already states as policy for panels themselves, extended to the docs about those panels.
- **Add Time Off to the KB.** Zero of 128 articles mention it. This is the most concrete, smallest,
  highest-priority single article to write (see rollout, below) — and whether a Time-Off-only
  employee can even reach the KB to read it is a separate, access-layer decision (Finding 2) that
  has to be made first, or the article ships to an audience that structurally cannot open it.
- **Finish the `InfoIcon` rollout opportunistically**, same convention CLAUDE.md already uses for
  the panel contract ("touching a panel for any reason? also check it against..."): when a panel is
  next touched for an unrelated reason, add its `InfoIcon` if it's one of the ~25 remaining
  candidates, rather than a dedicated sweep.
- **Staying current — this is the real risk, and the KB's own convention already addresses most of
  it.** Every batch in `finding-kb-panel-guide-2026-11-03.md` re-measures the real key count before
  starting and checks the touched panels' existing docs for stale wording, which is exactly the
  "measure it, don't reason about it" discipline CLAUDE.md asks for everywhere else. The one gap:
  that discipline runs only when someone is *actively writing a new KB batch* — it doesn't run when
  a panel changes for an unrelated reason. Recommend folding "does this panel have a KB article, and
  is it still accurate" into the existing panel-contract checklist (CLAUDE.md's "touching a panel for
  any reason" rule already lists close-button/date-picker/LocationSelector/mobile-scroll/`route:true`
  — add KB-article accuracy as one more item on that same opportunistic list). That's a one-line
  addition to an existing, already-followed rule, not a new process.

### 3. The virtual walkthrough — honest verdict

**A bigger interactive tour is not the right next build. A reconciliation of the two that already
exist is.** `OnboardingTour.js`'s own header comment already makes the correct call here — a full
click-through tour of every panel "would be a maintenance trap in an app whose nav has already been
reshuffled several times this year." That's not a hypothetical risk: `TutorialOverlay`'s own step
text has already drifted twice in ways a KB batch had to catch and fix (the "6 KPI dimensions"
Performance Reviews claim; a stale Why Engine description). A content-heavy tour is exactly the
kind of thing that goes stale the fastest in this codebase, for the same reason `panel_index`'s
one-liners keep drifting — it's prose about a UI that keeps changing shape, maintained separately
from the UI itself.

So, concretely:
1. **Retire or shrink `TutorialOverlay` to match `OnboardingTour`'s own discipline** — landmark/
   shell-level steps only (it already has one: "Load fresh data" via the top bar), anchor-skip-safe,
   no panel-specific feature claims that can drift. The KB's Panel Guide articles are the right home
   for the depth `TutorialOverlay` currently tries to carry in a modal that nobody re-reads for
   accuracy on its own schedule.
2. **Gate whichever tour remains by what the signed-in user can actually reach.** Neither tour today
   checks `canSeePanel`/`panel_access_overrides` before telling someone to go click something —
   `OnboardingTour` gets this right by accident (it skips a step whose DOM anchor is missing, and a
   Time-Off-only user's sidebar genuinely won't render `home`/`bell` the normal way — not verified
   against a real locked-down render in this pass, flagged as worth confirming, not assumed fixed).
   `TutorialOverlay` has no such check at all and needs one explicitly, or needs its content split so
   a locked-down user gets a different (or no) tour.
3. **A dedicated, short Time-Off-only first-run moment is worth building — see rollout #1 below.**
   Not a bigger tour; a smaller, correctly-scoped one for the one audience that currently gets
   nothing appropriate.

### 4. Prioritized rollout

1. **This week's real audience first.** Three small, concrete pieces, each independently shippable:
   - Write the one Time Off KB article (content work — cheap).
   - Decide the access question Finding 2 raises: either (a) add `troubleshoot`/`kb` (or a new,
     narrower Time-Off-specific help surface) to the lockdown's ALLOW list so self-serve help still
     reaches a locked-down employee, or (b) deliberately keep them fully locked and put everything
     they'd need to know directly inside the `time-off` panel itself (a short "How this works"
     reference, reachable without leaving the panel). This is a genuine product-judgment call — Tier
     C per CLAUDE.md's sweep framework — not something to decide unattended; flagging it as a
     decision for the owner, not pre-deciding it here.
   - Fix `TutorialOverlay` firing unconditionally for this audience (Finding 1) — at minimum, stop it
     from pointing a locked-down user at 7 panels they can't open.
2. **Reconcile the double-tour for the "full access" audience too** (GM/supervisor/owner invites) —
   same Finding 1, the other half of it.
3. **Keep going on the KB batch backlog** — it's not stalled, it's mid-flight; the right move is
   "continue the existing cadence," not a new initiative.
4. **Role/altitude addendums on the highest-traffic articles** (§2) — valuable, not urgent.
5. **`panel-catalog.md` header refresh** — trivial, low-stakes, do it the next time that file is
   touched for any other reason.

### 5. What's worth its own dispatch, not built here

- **Build A — Time-Off-only onboarding + help-access reconciliation** (rollout #1). Small, scoped,
  and the one with a real deadline (people are being invited *this week*). Recommend dispatching
  this first, once the owner has made the ALLOW-list-vs-everything-inside-the-panel call above.
- **Build B — tour reconciliation** (rollout #2). Small; depends on Build A's gating logic if the
  two share code.
- **Build C — continue the KB batch backlog.** Not a single dispatch; an ongoing cadence, as it has
  been.

None of this was built in this pass — it's the plan, per the role this report was asked for.

---

## Part 2 — Structure/ease-of-use analysis

**Read `memory/finding-fresh-eyes-role-audit-2026-11-11.md` first — it already did a thorough,
code-grounded, per-role "open this cold" pass, and most of what it found is still true today
(re-checked, not assumed).** I'm not re-running that exercise. What follows either (a) confirms a
still-open finding from that audit with a fresh check against today's code, or (b) is new —
specifically, everything touching the Time-Off-only audience and the 2026-12-06 RBAC preset, both
of which postdate that audit.

### Still open, re-confirmed today

- **`defaultLandingPanel` is still `null` in `src/constants.js`'s `DEF_SETTINGS`** — every role,
  including a brand-new GM, still lands on the classic district-scale At-A-Glance dashboard, not
  the altitude-aware **Curated Home** (`curated-home.js`'s `ALTITUDE_BY_ROLE`, built specifically to
  say-the-number-and-the-decision per role) that already exists and already has its own KB article.
  This remains, per that audit, the single biggest fact governing a new user's first few seconds —
  **confirmed still true, not fixed since 2026-11-11.**
- **Jargon without inline expansion** (OEPE, R2P, FOB%) — confirmed still present with no inline
  expansion in the components read this pass, and it recurs at a level that audit didn't check:
  **panel names themselves**, not just tile labels (see below).
- **Modal-vs-route inconsistency** (34/94 panels `route:true` as of the audit's own citation) — not
  re-measured this pass; flagged as still open per that file, not re-verified here.

### New since that audit (2026-12-05/06/07 work)

**1. The 2026-12-06 5-tier RBAC preset is a real, shipped improvement — worth crediting, and worth
knowing its edges.** `src/engine/rbac-tier-preset.js` (owner-approved 2026-12-06, v5.952) finally
gives `DEFAULT_ROLES` a real per-tier `disabledPanels` set instead of the ~97-of-131-panels-
undifferentiated state `memory/master-rbac-release-recommendation-2026-12-05.md` measured just one
day earlier. This is exactly the kind of role-appropriate curation a new user needs and didn't have
as of the fresh-eyes audit. **Its own header comment names two real, honest limits, worth
surfacing to a new admin before they're confused by them:** (a) `disabledPanels` hides a panel from
the sidebar, Test Kitchen, and nav search, but **not** from Reports Hub's own catalog (perm-key
filtered only) or a direct `onOpenModal`/route dispatch — so a trimmed panel is "off the default
nav," not actually unreachable, and a GM who finds one anyway via Search or a stale deep link isn't
seeing a bug, they're seeing the documented design. (b) `data-manager`/`stream-health` deliberately
stayed on the older `data.opsVisibility` permission key rather than `disabledPanels`, because a perm
key is the only mechanism that also blocks the direct dispatch path — a good design choice, but one
more reason "hidden in the sidebar" and "actually can't get there" aren't the same guarantee
everywhere yet.
**Recommendation:** add one line to the `role-explainer` ("What You Can Do") article or the
Troubleshooting FAQ stating this plainly — "a panel not in your sidebar may still be reachable by
search or a direct link; that's not a bug" — so the first person who notices this (likely an admin
checking a trimmed role) doesn't file it as one.

**2. The Time-Off-only lockdown interacts with the help system (Finding 2, Part 0) — new, not in
the 2026-11-11 audit because Time Off didn't exist yet.** Already covered above; repeating only to
flag it as a structure finding, not just a docs one: **an employee's very first experience of
Meridian this week is a single panel with no visible path to "what else is this app" at all** —
not even the "What You Can Do" explainer, which would otherwise be the exact right thing to show
someone in a minimal role (it already renders correctly for any `perm:null` panel-less role; it's
just also denied by the blanket lockdown). Worth deciding, as part of Build A above, whether
`role-explainer` specifically should be exempted from the lockdown even if `kb`/`troubleshoot`
aren't — it's the one self-serve surface that's *about* the restriction itself ("here's exactly
what your account can do"), which is a different kind of thing from "here's how 93 other panels
you can't open work."

### Named, specific findings — structure/findability, not analytics content

**3. The Knowledge Base is filed under the wrong section for a new user to find it.** `kb` is
`section:'admin'` in `panel-registry.js`, sitting next to Settings/Panel Manager/Changelog — while
Workflow/Troubleshooting/"What You Can Do" are correctly `section:'help'`. A new user scanning for
"where's the help" finds three thin entries under Help and the single richest content source (128
searchable articles) filed as an admin tool. This is exactly the "`section:` must be truthful"
problem CLAUDE.md's own standing rule describes, just for the KB's own home rather than a feature's.
**Fix:** move `kb` to `section:'help'` — a one-line registry change, Tier A (reversible, matches an
existing precedent — `troubleshoot`/`workflow`/`role-explainer` already live there).

**4. "Reports" is the largest section (28 panels, 23 of them standalone `kind:'nav'` entries) and
buries its own front door.** `my-reports` ("Reports Hub") — the panel whose own KB article describes
it as the aggregator, with several of its sibling reports documented elsewhere as its own
"deep-dives" — sits alphabetically/positionally as just one more row among 22 near-identical
siblings (`DT OEPE w/o Parked`, `OEPE w/o Parked by Daypart`, `Spot-Check Ruler`, `FOB Reference
Table`, `Cash Variance Pattern`...). A new user opening this one accordion section sees 23 flat,
often QSRSoft-jargon-named rows with no visual signal that one of them is the index for several of
the others. This is the single densest, most jargon-concentrated list in the whole nav, and it has
no sub-grouping at all (unlike Planning/Scheduling, which genuinely did get consolidated into hub-
tabs per notes-24's 2026-07-24 recommendation — worth noting that merge actually happened and
worked: Planning is now 5 `hub-tab` + 3 `nav`, Scheduling is 8 `hub-tab` + 1 `nav`, not 10-11 flat
rows each).
**Fix, concrete and scoped:** pin/reorder `my-reports` to the top of the Reports section (sidebar
section order is already per-panel-registry-order, not alphabetical, so this is a position change,
not new code), and consider which of the 23 are genuinely only reachable *as* Reports-Hub deep-dives
today vs. which earn standalone nav rows on real traffic — that's an editorial call for whoever owns
the Reports Hub content, not something to decide here, but the audit trail (which KB articles
cross-reference which reports as "Reports-Hub deep-dives") already exists to make that call from.

**5. Two unrelated first-run tours, already covered as Finding 1 — repeating here because it is also
a structure finding, not just a content one.** The fact that two independently-built "is this
someone's first time" mechanisms exist, using two different storage keys, with no shared state and
no awareness of each other, is itself evidence of the same root cause Part 1 names: onboarding
surfaces get built once, for the audience of the moment, and never re-checked against what else the
app already does for a first-time user. The fix in Part 1 (reconcile, don't add a third) applies
here as the structural fix too.

**6. `panel-catalog.md`'s own drift is a small instance of a repo-wide pattern worth naming once:**
the app now has at least three places that each try to be "the list of all panels" — `panel-
registry.js` (the real source of truth), `KB_ARTICLES.panel_index` (the user-facing one-liner
version, itself documented in its own finding file as having had 4 real stale-label bugs as of
2026-11-03), and `panel-catalog.md` (the dev reference, stale header). None of this needs fixing in
one sweep — CLAUDE.md is explicit that a documentation-drift sweep isn't the right unit of work —
but it's worth the owner knowing all three exist and only one is load-bearing, so a future session
doesn't spend time reconciling three sources of truth when one of them (`panel-registry.js`) is
simply correct by construction and the other two are translations of it that can and do drift.

---

## One small code change made in this pass, outside the pitch scope

While finishing this plan, the coordinator relayed a live, explicit owner ask unrelated to the
analysis above: remove the "-- goes to Molly" attribution from the Time Off **Help & Support**
modal (`TimeOffHelpModal`, `src/views/time-off.js`), since naming one specific person as the
recipient doesn't scale as Hugh/Ashley and future admins come online. This was a two-line text
change (the modal's subtitle, and its post-submit confirmation line) with no behavior change — it
still writes to the same `feature_requests` row via `saveFeatureRequest()`. Verified: the existing
test for this modal (`dispatch-vacation-lockdown-help-2026-12-07.test.js`, 13 tests) asserts on
`submitted_by`/category, never on this copy, and still passes; `npm run build` is clean, 750.34 KB
eager payload (budget 850 KB). Committed separately
(`src/views/time-off.js`, not pushed, per this dispatch's instructions) from this memory file.
