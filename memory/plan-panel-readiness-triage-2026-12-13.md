# Panel Readiness Triage — 2026-12-13

Owner-authored full panel-by-panel audit (`Panel_Readiness.xlsx`, ~70 panels, every
section of the sidebar). Owner's ask: triage into (a) things the team can just fix —
no owner input needed, (b) things that genuinely need the owner's judgment call —
routed to The Pass as a reviewable decision queue, (c) a standing-rule Daybreak sweep
across everything flagged for it. Strict verification bar on anything touching data
reliability/trustworthiness; RBAC correctness (right people see only the right info)
checked everywhere a note touches gating.

**Tier definitions reused from CLAUDE.md's sweep framework:**
- **Tier A** — matches an existing, proven pattern in this codebase (LocationSelector
  fix, RoutePanelShell panel-not-popup conversion, Daybreak solid-fill conversion,
  count-transparency pattern, additive metric display). Dispatched directly, no owner
  review needed.
- **Tier B** — real feature/bug work, not purely cosmetic, but the *what* is already
  clear from the owner's note (no naming/taste/scope ambiguity). Dispatched directly,
  reported back when shipped.
- **Tier C** — a genuine product-judgment call: a rename, a promote/demote decision, an
  open-ended "research and report back," a "let's discuss," or anything where two
  reasonable people could land in different places. Goes to The Pass's new **Panel
  Readiness Review** queue as a decision card (my recommendation pre-filled) for the
  owner to approve/reject/comment — never shipped unilaterally.

Grades (owner's own 1-7 scale, informal): Needs work < OK < Good < Great < Really Good
< Amazing. Used below only to flag true "Needs work"/bug items as higher priority.

---

## Dispatch batches (Tier A/B — shipped without waiting on owner review)

### Batch 1 — Reyes: Daybreak sweep + panel-not-popup + location-selector batch
Explicit "Convert/Update scheme to Daybreak" notes: **Revenue**, **Location Dossier**,
**Food Cost**, **Scheduling**, **Projections**, **Anomaly Scan**.
"Fix location selector" (same proven LocationSelector-tier-label fix as today's #2366):
**District Lens**, **Priority Actions**, **DT Speed of Service**, **Opportunity $**,
**Weekly Count Status**, **Graded Visits**, **Pricing Engine**, **Form Completions**.
"Panel instead of popup" (RoutePanelShell conversion, proven pattern): **Revenue**,
**Priority Actions**, **Opportunity $**, **DI Calibration**, **Proj vs Actuals**,
**Events** (calendar/impact/rules tabs).
Small additive/display items bundled in: DT Speed of Service station icons (logical
icons for Lane/Front Counter/KVS/Beverage — cosmetic, reversible); Store One-Pager
(hide Store Context); Needs Attention (state the data date explicitly); DT OEPE w/o
Parked + OEPE w/o Parked by Daypart (bold column for the selected period); Labor
Opportunity Cost (TPPH ahead of SPPH); FOB Reference Table (add YTD column — rename
held for Pass review).

### Batch 2 — Priya: RBAC/gating batch
**District Lens** (gate to real role permissions), **Stream Health** (gate refresh
button to Supervisor+), **Reports Hub** (gate reports by role + fix description
overrun — CSS half goes to Reyes), **Forms Library** (gate forms by role),
**Troubleshooting** (gate its 2 panels by role), **What You Can Do** (must reflect
real per-user overrides, not just role defaults — ties directly into Priya's own
panel-access-override build), **Task Queue** (scope to the logged-in user's own
items only, move destination nav to Help — nav move is Reyes's half).
Also asked to independently re-verify: **Security**'s "unlock all names" note against
the already-resolved `finding-dossier-coaching-library-2026-11-11.md` policy (names
visible to whatever role already has access via existing gates) — confirm this note
is just asking to finish applying a decision already made, not re-opening it.

### Batch 3 — briggs/data-pipeline: real bugs, not ambiguous
**Price Change Impact** + **Item Velocity** (not detecting price changes even at
180-day lookback — likely one shared root cause, dispatch together). **Leaderboards**
("new store" label showing next to every location in GC vs LY — real mislabeling
bug). **Data Manager**'s session-only persistence bug: Monthly Targets and FOB EOM
Troubleshooter files are supposed to persist to Supabase and currently don't (owner
confirms this directly — "verify and correct. They should definitely persist") — a
real data-loss-risk bug, highest priority item in the whole audit.

### Batch 4 — Wren: data-stream reliability
**Product Mix** ("need to work on reliable data stream"), **Promo/Discount ROI**
("not showing data, probably due to auto pulls — rewire or turn off"), **Daily
Activity Feed** (find an alternate way to populate QSRSoft-pause-blanked columns, or
hide them — ties directly to the DAR-pause ripple work Wren already did), **Daily
Brief** (refund/overring references need the real transaction count alongside them —
literally the same pattern just shipped today in PR #2367, quick add).

### Batch 5 — Reyes/general: smaller UI fixes, no ambiguity
**Data Manager**: hide the QSRSoft-auto-pull lines behind a brief explanatory message
(compliance pause is already documented, just needs surfacing here); nest the Voice
Performance line items and the Manual Feed section under click-to-expand groups to
de-clutter; review whether the panel's own displayed auto-sync schedule matches the
real one. **Custom Report Builder** (cascading/multi-select dropdowns instead of the
current flat layout). **Layout Planner** (catalog items below the fold can't be
dragged once the page scrolls — give the catalog its own scrollable pane). **Equipment
Results** (align column formatting across every report section — the "persist
uploaded photos" feasibility question is Tier C, held for Pass). **Performance
Reviews** (a visible "current/in-progress month" pill, distinct from completed
months). **Pay Rate History** (add a date-range selector; also flagged slow to load —
perf pass). **About** (one-line theme summary per changelog entry, full text on
click). **Forecast Brief**: wait-screen context while generating (it looks frozen for
minutes), a location/patch scope selector, and — the one that matters most — show the
actual math behind a "$600K–$750K annualized opportunity" claim rather than just
asserting it (this is the project's own "measure it, don't reason about it" standard
applied to itself). **Market Intelligence** (state the represented timeframe and make
it selectable). **Graded Visits** bug half folded into Batch 3; **Layout
Planner**/**Equipment Results** here are UI-only.

---

## The Pass — Panel Readiness Review queue (Tier C, owner decision needed)

Each becomes a decision card with my recommendation pre-filled; nothing in this list
ships until approved. Grouped by the kind of call being asked:

**Promote out of Test Kitchen** (visibility change — who sees it by default):
- GM Letters ("review and consider promoting, it is good") — *my rec: promote*
- Anomaly Scan ("Promote panel") — *my rec: promote, alongside its rename below*
- Why Engine ("Promote panel") — *my rec: promote*
- Priority Actions ("Promote panel") — *my rec: promote*
- District Lens ("Promote panel") — *my rec: promote*

**Renames** (naming is pure taste — never auto-applied):
- Anomaly Scan → "Historical Sales Anomaly Scanner" (owner's own suggestion, matches
  the underlying report name) — *my rec: approve as stated*
- Why Engine → something that reads instantly on click (owner floated "Why did it
  happen?") — *my rec: approve owner's own suggestion, or a tighter "What Happened?"*
- Loss Prevention Summary → rename to match what it actually is (a controls report)
  — *my rec: "Controls Summary" or similar; open to owner's call*
- FOB Reference Table → "something appropriate" — *my rec: "FOB Trend Table" or
  "Food Cost Reference"*
- Spot-Check Ruler → more descriptive of its real use — *no strong rec, need the
  owner's framing of what it's actually for*
- Date-Range Report → state what it does — *my rec: "Custom Date-Range Export" or
  similar*
- Forecast Brief / Market Intelligence → sidebar label vs. in-panel title mismatch on
  both — *my rec: pick one name per panel, consistently, owner's call which*
- Inventory → "On-Hand and Product Usage" (owner's own suggestion) — *my rec: approve*
- Signals → broader name requested, no suggestion given — *no rec yet, open question*

**Genuinely open-ended / "let's discuss together" (owner's own words)**:
- Store Compare — "see what we can do to make this more powerful... research and
  report back" — *dispatched to Rowan for a pitch, not a build; result comes back to
  Pass as a decision card, not shipped code*
- DAR Analysis — "unfinished development... revisit and build out" — scope/priority
  question, not a quick fix; *recommend: backlog, not this round*
- Visit Readiness scoring — explicitly "we can work on this together as well as you
  can research and present a plan" — *dispatched to Marlowe/Finch for a grounded
  options memo; comes back as a Pass decision, this is NOT a code change yet*
- Projections commit/lock — "help me understand if there is a need for
  committing/locking" — *this is a question for me to answer directly, not a dispatch;
  answered inline below*
- SAGE tool/response enhancements — open-ended "look for ways to enhance" — *routed to
  Rowan for a pitch, not a build*
- Email Digests expansion (more reports by role, custom delivery timing, "smart"
  suggested timing) — a real feature, scoped enough to estimate but big enough to
  deserve a yes/no and a priority call — *Pass decision card with a scoped pitch*
- Workflow help page split (one version for upload/projection-capable roles, one for
  everyone else) — *Pass decision: approve the split, or prefer a single page with
  role-conditional sections (cheaper, no duplicate-maintenance risk — my rec)*
- Terms & Privacy — "answer all the fillable parts and lingering questions" — *this
  cannot be done by a dispatch at all; it needs the owner's own answers. Routed as a
  direct Q&A list, not a code task.*
- Log Something — "unused as of yet, unsure effectiveness" — *Marlowe already has the
  Access Log usage-tracking data to answer this with a real number rather than a
  guess; dispatched to measure first, decision card follows with the actual usage
  figure attached*

---

## Answered directly (no dispatch, no Pass card needed)

**Projections: do you need commit/locking at all?** Short answer: only if more than
one person will ever edit the same month's projection, or if you want a record of
"what we committed to" distinct from "what we're currently projecting" for
accountability/coaching conversations later. Today it's an owner-only tool used
solely by you — if that stays true, locking buys nothing and is pure friction; it
starts to matter the moment a DO or supervisor gets edit access and two people could
clobber each other's numbers, or you want to show a GM "here's what we committed to
at the start of the month" distinct from a moving live number. Recommend: skip
committing/locking until multi-editor access is real, revisit then.

---

## Deliberately deferred (owner flagged as low-priority/curious, not urgent)

Trend Explorer ("anything further? not required, just curious"), Planning ("continue
refining, innovative new uses" — no concrete ask), Launch Planner ("refine for future
use" — worked fine for its one real use so far), 3PO Delivery ("only look for
additional enhancements"), Weather Impact ("can it be expanded upon" — no concrete
ask), Local News ("any more sources? links open in-app?" — research question, low
stakes), Curated Home ("need to further refine" — too vague to act on without a
follow-up from the owner on what specifically).

---

## Cross-cutting recommendations (stepping back, whole-app view)

1. **RBAC audit, not just the notes that mention it.** The owner's own notes surface
   gating gaps on District Lens, Stream Health, Reports Hub, Forms Library,
   Troubleshooting, Task Queue, What You Can Do — six panels in one pass, none of them
   obscure. That's a pattern, not six unrelated bugs: worth a full re-sweep of every
   panel's `perm:` field in `panel-registry.js` against what it actually shows,
   instead of waiting for the next audit to surface the next six. Recommend Priya run
   this as a standing quarterly check, not a one-off.
2. **"Panel instead of popup" is the single most repeated note in this file** (8+
   panels). Worth checking whether `panel-contract.md`'s `route:true` adoption ratio
   should become a more active push rather than purely opportunistic, given how often
   the owner is independently flagging the same gap.
3. **The "state the represented date/timeframe" note shows up three separate times**
   (Needs Attention, Market Intelligence, Forecast Brief) under three different
   phrasings. This is the same underlying gap `at-a-glance.js`'s `_spanTag()` helper
   already solved for 8 AAG tiles — worth checking whether that same helper (or its
   pattern) can be reused here instead of three separate bespoke fixes.
4. **Two "not detecting X automatically" bugs (Price Change Impact, Item Velocity) and
   one real data-persistence bug (Data Manager's Monthly Targets/FOB EOM) are the only
   items in this whole 70-panel audit the owner rated "Needs work"** or flagged as a
   correctness problem outright — everything else is refinement on an already-working
   panel. That's a genuinely good signal about where this app actually stands.
5. **A reusable process for next time**: this triage (spreadsheet → tiered dispatch +
   Pass review queue) worked well enough to turn into a repeatable skill/workflow
   rather than a one-off — worth formalizing once this round is through, so a future
   "here's my full panel review" lands the same way without a from-scratch read.

---

## Commit discipline

This file is committed in the same commit as the first dispatch batch it describes,
per the standing "never end a session with an uncommitted memory file" rule.
