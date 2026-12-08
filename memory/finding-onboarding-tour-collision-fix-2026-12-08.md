# Onboarding-Tour Collision Fix (2026-12-08)

Overnight follow-on, implementing Finding 1 of
`memory/plan-help-docs-ux-structure-2026-12-08.md` (already committed on `main`). That file did
the diagnosis; this one is the implementation record. Opened as a draft PR for owner review —
not merged by this session.

## What was measured before changing anything

Read `src/app/App.js`, `src/components/OnboardingTour.js`, and `src/views/tutorial.js` in full,
then confirmed the collision directly in `App.js`'s own source rather than taking the plan
file's description on faith:

- `showTutorial`'s initial state was `useState(() => shouldShowTutorial())` —
  `shouldShowTutorial()` (`src/views/tutorial.js`) is a bare `!localStorage.getItem('mf_tutorial_v1')`
  check: true on any browser that has never completed the tutorial, no role check, no anchor
  check.
- `OnboardingTour` (`h(OnboardingTour, null)`, no props, no gating condition in `App.js` at all)
  fires independently off its own `sessionStorage['mf_new_signin_tour_pending']` flag, set by
  `AuthGate.js`'s `NotificationConsentScreen` on the OTP-invite → password-set first-sign-in
  path.
- Both conditions are real and independent: a brand-new employee's first sign-in on a fresh
  browser has `mf_tutorial_v1` unset (→ `TutorialOverlay` fires) **and** just came through the
  consent-screen path (→ `OnboardingTour` fires). Confirmed `shouldShowTutorial()` still returns
  `true` for a fresh browser today (it's exercised directly in the new test file) — this was not
  an already-dead scenario before the fix.
- `OnboardingTour`'s spotlight is `zIndex:9000`; `TutorialOverlay`'s full-screen modal backdrop
  is `zIndex:500`. Confirmed both would be visible simultaneously, `OnboardingTour` on top.
- `TutorialOverlay`'s 9 steps name specific panels by label (Priority Brief, Store Dashboards,
  Food Cost, Guest Voice, Monthly Targets, Performance Reviews, Settings) and tell the user to
  go click them, with no `canSeePanel`/`seesPanel` check anywhere in the component.

## The Time-Off-only angle — checked, and already structurally fine

The plan file flagged this as "not verified against a real locked-down render in this pass,
flagged as worth confirming, not assumed fixed." Confirmed it directly by reading render order
in `App.js`:

- `App.js`'s `timeOffOnlyRestricted` branch (`if (timeOffOnlyRestricted) { return
  h(MinimalTimeOffShell, ...) }`) is an early `return` that happens **before** either tour's
  render call in the function body — `h(OnboardingTour, null)` and
  `showTutorial&&h(TutorialOverlay,{...})` both live further down in the normal (non-restricted)
  return value, which a restricted user's render never reaches.
- So a Time-Off-only restricted user was **already** excluded from both tours before this fix,
  not just from `TutorialOverlay`. This is a source-order fact, not a behavioral side effect of
  anything else — pinned by a new test (`dispatch-onboarding-tour-collision-fix-2026-12-08.test.js`)
  that asserts the early return's source index is less than both tours' render-call indices.
- `isRestrictedToTimeOffOnly` is false for every real `DEFAULT_ROLES` template today (reused the
  existing proof from `dispatch-minimal-timeoff-shell-2026-12-06.test.js`'s own assertions,
  re-run here) and does flip true for a real narrow per-user override set, so this isn't a dead
  branch — it's real and currently not live for any existing account.

The real, live bug this dispatch fixes is specifically the **full-access-audience** collision
(GM/supervisor/owner invites hitting both tours at once) — rollout item 2 of the plan file's
Part 1 §3, not item 1 (which was already moot for the restricted audience).

## The fix

1. **Retired `TutorialOverlay`'s automatic first-launch fire, kept the component.**
   `src/app/App.js`: `const [showTutorial, setShowTutorial] = useState(false);` — no longer
   calls `shouldShowTutorial()`. The `shouldShowTutorial` import is removed from App.js
   entirely (it's still exported from `tutorial.js`, just no longer called from App.js).
   `TutorialOverlay` and `resetTutorial` are both still imported and used.
2. **Did not delete `TutorialOverlay`, because a real manual replay entry point exists and
   stays wired**: `WorkflowGuidePanel`'s "Start Tour" button (inside the Workflow panel,
   `section:'help'`) calls `onStartTour`, which `App.js` wires to
   `()=>{setShowWorkflow(false);resetTutorial();setShowTutorial(true);}` — unchanged. This is
   now the **only** place `setShowTutorial(true)` is ever called (checked directly against the
   source, excluding comments). Per the dispatch's own instructions: "Keep TutorialOverlay
   itself in the codebase only if something besides the automatic first-launch path still
   intentionally opens it... if one exists, keep the component and just remove its automatic
   unconditional fire" — exactly this case.
3. **`OnboardingTour` needed no new `canSeePanel`/`seesPanel` wiring.** Checked each of its 4
   spotlight anchors (`sidebar`, `home`, `scope-filter`, `bell`) against `PANEL_BY_ID` — none of
   the four IDs exist in the panel registry at all. They're pure shell chrome (`AppSidebar`'s
   outer container, the Home nav item — always rendered, not gated by `seesPanel` —,
   `AppTopbar`'s scope-filter pills, `NotificationBell`'s wrapper), present for every real,
   non-restricted role. There is no panel-access decision for any of these 4 steps to get
   wrong, so there's nothing concrete to gate by `canSeePanel`. `OnboardingTour`'s existing
   anchor-skip-safe behavior (silently advancing past a step whose DOM anchor isn't present)
   already covers the one real remaining case (a future step, or a future role, where an anchor
   genuinely isn't on screen) — that mechanism was already correct, just, per the plan file's
   own words, "right by accident." This finding makes it explicit *why* it's actually right: the
   anchors are deliberately shell-level, not panel-level, by `OnboardingTour`'s own original
   design (task #107's header comment).
4. **Updated stale comments.** `tutorial.js`'s header no longer claims automatic triggering;
   `App.js` gained comments at `showTutorial`'s declaration and at the `timeOffOnlyRestricted`
   early return explaining why both tours are safe for every real role today.

## Tests added

`src/__tests__/dispatch-onboarding-tour-collision-fix-2026-12-08.test.js`, 9 tests:

- `showTutorial`'s initial state is a literal `false`, not `shouldShowTutorial()`.
- `App.js` no longer imports `shouldShowTutorial` from `tutorial.js`.
- `setShowTutorial(true)` appears exactly once in the real code (comments excluded) — the manual
  Start Tour wiring, with its exact `resetTutorial()` + `setShowTutorial(true)` call chain.
- `shouldShowTutorial()` still returns `true` for a fresh browser — proves the pre-fix collision
  precondition was real, not already impossible, so this fix actually closes a live gap.
- `TutorialOverlay` is still imported and rendered in `App.js` (confirms it was retired, not
  deleted, per the manual-replay-entry-point rule).
- The `timeOffOnlyRestricted` early return's source index is before both tours' render-call
  indices (the "neither tour reaches a restricted user" structural guarantee).
- `isRestrictedToTimeOffOnly` is false for every real `DEFAULT_ROLES` template today.
- `isRestrictedToTimeOffOnly` is true for a real narrow per-user override set (the branch is
  reachable, not dead code).
- None of `OnboardingTour`'s 4 anchor IDs exist in `PANEL_BY_ID` (the "nothing to gate" proof).

Existing coverage re-run and still green, unmodified: `onboarding-tour.test.js`,
`onboarding-tour-anchors.test.js`, `tutorial-topbar-reachable.test.js`,
`dispatch-workflow-guide-role-filter-2026-11-02.test.js` (covers the Start Tour button still
calling `onStartTour`), `dispatch-minimal-timeoff-shell-2026-12-06.test.js`.

## What this does NOT change

- `TutorialOverlay`'s own 9 steps are unchanged — still name specific panels by label, still has
  no internal `canSeePanel` check. This is fine now only because nothing can reach it except a
  deliberate manual click on "Start Tour" inside the Workflow panel, which is itself gated by
  whatever role/panel access already governs reaching the Workflow panel in the first place —
  not a new gap this fix introduces. If `TutorialOverlay`'s content drifts further (per the plan
  file's own citations of two prior drift incidents), that's still open, unrelated to the
  collision this dispatch closes, and not re-scoped here.
- No change to `OnboardingTour.js`'s own step content or anchors.
- No change to the Time-Off lockdown itself (`src/engine/permissions.js`'s
  `timeOffLockdownPanelIds()`/`buildTimeOffOnlyOverrideRows()`) or to Finding 2 of the plan file
  (the help-system access question) — that's explicitly a separate, owner-level product-judgment
  call per the plan file's own Tier-C framing, not something this dispatch decides.

## Verification

`npx vitest run` — full suite green. `npm run build` — clean. Changelog entry added at
`src/app/changelog/5.992.js` (next free version after 5.991 at dispatch start; regenerated
`changelog-latest.js` via `node scripts/gen-changelog-latest.mjs --write`).
