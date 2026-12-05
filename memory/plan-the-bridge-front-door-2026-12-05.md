# The Bridge — the new District/VP/Owner/Admin home screen (2026-12-05)

## Where this came from

Fourth and last real build from the "Four Decks" role-based home-screen exploration (owner's own
private Artifact gallery, 2026-11-07: The Bridge/Owner-VP-Admin, The Patch/DO-OM, Game Plan/GM,
Shift Scoreboard/SM-AM-DM). Game Plan and The Patch shipped real that same week; Shift Scoreboard
shipped shortly after; The Bridge was explicitly deferred in both of their own memory docs
("deliberately out of scope for this pass") pending the owner's own review of the gallery. This
dispatch builds it for real, completing the set.

Verified before writing a line of code (per this repo's "measure, don't reason" standing rule):
a full-tree grep for `Bridge`/`'bridge'` in `src/` turned up nothing but two unrelated test-name
substring hits (`reports-catalog-phase1.test.js`'s "resolves real values through the bridge" —
plain English, not this feature). Zero code referenced The Bridge anywhere before this dispatch.

## What altitude this is, and why that changes what belongs on it

`src/engine/curated-home.js`'s `ALTITUDE_BY_ROLE` puts `vp`/`owner`/`admin` at `'district'`
altitude — the TOP of the role ladder, i.e. the owner's own daily view. Game Plan is one store's
day; The Patch is one supervisor's territory. The Bridge is neither scaled up — it is
district/company-wide rollups and cross-store comparisons, the things only someone reviewing the
whole operation would want first. Every tile below exists because it answers a real decision at
THAT altitude (CLAUDE.md's "say the number and the decision" / "a number nobody acts on is not a
shipped feature" standing rules), not because it was available to show:

| Tile | Decision it changes | Who makes it |
|---|---|---|
| District rollup (sales/vs-LY/labor%/OSAT) | Is the whole operation up or down right now, in real dollars, not an average of percentages | Owner/VP, every login |
| Oklahoma vs Florida | Which state needs the owner's attention this cycle | Owner/VP |
| Patch Standings (every patch ranked) | Which supervisor's territory to review/coach, and which patch to hold up as the model | DO/VP/Owner |
| Profit-Leak Index + Operational Coherence | WHICH stores to coach this week on margin leak or speed/labor/accuracy alignment, and on which specific leg | Owner/VP |
| Needs Attention (capped, district-wide) | Which individual store needs a call today | Owner/VP/Admin |
| Data-health banner | Whether to trust the numbers on this screen before acting on any of them | Owner/Admin |

A tile that didn't clear this bar was left out. The original Four Decks mockup's "today's one
thing" headline became `TodaysPatternCard`, reusing the SAME district-altitude pattern item
(`buildCuratedHomeItems()`) every other format already surfaces — not a new invented headline.

## What it's built on — no new rollup math

Per "check whether a helper exists before writing one," `src/engine/bridge-home.js` invents no
new aggregation. Every real number is produced by an engine this app already shipped and proved
at a *different* scope; this file only widens the scope (the whole district's `stores` instead
of one patch/operator) and summarizes:

- `computePatchRollup`/`computePatchStandings`/`rankNeedsAttention` (`src/engine/patch-plan.js`)
  — The Patch's own dollar-weighted vs-LY math and cross-patch ranking, called here over every
  store the viewer's RLS-scoped `ds` covers instead of one supervisor's own patch. Nothing about
  the math changes; only the `stores` array passed in gets wider.
- `operatorRegions` (`src/engine/operator-ledger.js`) — groups by each store's real
  `INV_ORG_COORDS` state. Built for one operator's own footprint, but it carries no operator
  filtering internally, so calling it unfiltered on the FULL district is exactly "Oklahoma vs
  Florida" — the one real cross-state comparison this org has (CLAUDE.md's own Organization
  Context: MCDOK/Oklahoma, Emerald Arches/Florida). Nothing else in this app rolled that up, and
  nothing new had to be written to get it.
- `computeProfitLeakIndex`/`computeOperationalCoherence` (`src/engine/composite-indices.js`,
  shipped the day before this dispatch, v5.907) — the two "novel composite index"
  differentiators from `memory/vision-and-roadmap.md`'s Workstream E. Per-store already;
  `summarizeComposite()` reduces to a district average + the real worst 3, keeping each worst
  store's own full object (`topDriver`/`worstArea`, `legs`/`areas`, `band`) intact so
  `leakVerdict()`/`coherenceVerdict()` can be called on it directly with zero re-derivation.
- `worstStream` (`src/engine/stream-freshness.js`) — "can I trust what I'm about to read," a
  question that only really belongs at this altitude. Reused verbatim; renders nothing when every
  loaded stream is healthy (never a fabricated "all clear," never a second, possibly-disagreeing
  verdict from a parallel freshness check).

Two small, backward-compatible extensions to existing shared components, both additive:
- `PatchStandingsCard` (`src/views/patch-plan-view.js`) gained an optional `onPick` — every
  existing call site (inside The Patch itself, viewing *other* patches it can't drill into)
  passes nothing and is completely unchanged; The Bridge is the first caller to pass it.
- `RegionCard` (`src/views/operator-ledger-view.js`) is now exported, so The Bridge's own "By
  state, right now" section renders with the exact same map+rollup card The Ledger already uses,
  instead of a second, slightly different one.

**Every number is real or it doesn't render**, same discipline as every other Deck:
- `computeStateComparison` returns `[]` (nothing renders) when fewer than 2 states are
  represented — never a fabricated 1-row "comparison."
- `computeAllPatchStandings` returns `null` under the same honesty rule `computePatchStandings`
  already enforces (fewer than 2 patches = nothing to rank).
- `summarizeComposite` returns `avgScore: null` (the card doesn't render) when no store in scope
  has a real score — never a 0 presented as a real figure.
- `districtNeedsAttention` caps the RENDERED list at 6 but always reports the real total, so
  "+N more" never understates how many stores are actually flagged.
- `districtDataHealth` returns `null` (banner doesn't render) when every loaded stream is
  healthy.

## Cascading views — completing the chain The Patch's own doc predicted

The Patch's own header comment (`src/views/patch-plan-view.js`, written 2026-11-07) said: *"one
real drill-down per tier, composable (Bridge will embed The Patch the same way later)."* This
dispatch is that "later":

- Clicking a row in **Patch Standings** sets `drillPatch` and renders the real `PatchPlanFormat`
  scoped to that one patch's stores (via `supervisorOf()`, the same live assignment lookup
  `computePatchStandings` itself grouped by) — the exact DO/OM/Area-Supervisor view, not a
  summary of it.
- Clicking a store in **Needs Attention** (or a map dot inside a state's `RegionCard`) sets
  `drillLoc` and renders the real `GamePlanFormat` for that one store — the exact GM view.

Both drills get a "← Back to The Bridge" button, same convention as every other Deck's own
drill-down.

`curated-home.js`'s `storeLevelItems` memo (previously computed only at `patch` altitude, or for
an operator-identified/cascading-scope district account) now also computes at plain `district`
altitude, since The Bridge needs real per-store GM items for both of its own drills AND to pass
through to the embedded `PatchPlanFormat` for its own per-store drill one level further in.

## Default + opt-out mechanics (same convention as Game Plan/The Patch)

- `FORMATS` gained `'bridge'`; `FORMAT_ALTITUDE.bridge = 'district'` — same plain altitude gate
  gameplan/scoreboard/patch already use (not a special case like `'ledger'` needs, since Bridge
  has no operator-identity concept at all).
- `DEFAULT_FORMAT_BY_ALTITUDE.district` changed from `'dataview'` (Checklist) to `'bridge'` — one
  real front door per altitude, for anyone who has never set a preference, same treatment
  store/patch altitude already got. `canFlexScope` (om/do/vp) and an operator-identified
  owner/admin still default to `'ledger'` first (unchanged — that ternary chain in
  `CuratedHomePanel` already ran `ledger` ahead of the plain altitude default, so Bridge only
  ever becomes the default for a plain owner/admin account with no operator identity set — the
  case that previously had nothing but bare Checklist).
- An existing saved format preference is never overridden, same rule every other Deck follows.
  Checklist/Bullets/Narrative stay exactly as reachable as always, one click away via the format
  picker (which now also lists "The Bridge" for any district-altitude account, including a
  VP/DO/OM who defaults to The Ledger but can switch to it).

## Deliberately out of scope for this pass

- **The literal post-login landing route is untouched.** `src/engine/curated-home.js`'s
  `shouldDefaultToCuratedHome()` still excludes `district` altitude on purpose — that was an
  explicit, owner-approved call from the 2026-11-11 fresh-eyes role audit ("AtAGlance stays the
  unchanged default there... closest to what that altitude is already built for"), made before
  The Bridge existed. Now that it does, that reasoning may no longer hold, but reopening a
  previously-decided, dated product call is exactly the kind of judgment call CLAUDE.md's merge
  rules say to flag rather than silently reverse. **Open question for the owner, not resolved
  here:** should a fresh owner/admin/VP login now land directly on The Bridge (inside Curated
  Home) the same way a fresh GM login already lands on Game Plan, instead of At-A-Glance?
- A district-wide single map (all 27 stores, both states, on one SVG) was deliberately NOT built.
  `operator-ledger.js`'s own header comment already identified why: "An operator's footprint is
  NOT one territory... multiple states with real distance... never one shape stretched across a
  gap that doesn't exist on the ground." The same reasoning applies at district scale, probably
  more so (OK stores and the FL panhandle are ~800 road miles apart per the owner's own prior
  correction to the operator mockup) — so The Bridge shows two separate, real regional maps
  (reusing `RegionCard`/`TerritoryMap`) instead of one distorted one.
- Shift Scoreboard-style metric customization was not extended to The Bridge. District altitude
  has no single "shift" to customize around; the tile set here is a fixed, judgment-based
  selection (the table above), not a user-configurable list.
- No new Supabase schema, no new ingestion. Every leg of every number on this screen already
  flowed through an existing engine before this dispatch.
