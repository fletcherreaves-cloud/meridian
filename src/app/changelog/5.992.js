// @ts-nocheck
export default {version:'5.992', date:'2026-12-08', changes:[
  'Onboarding-tour collision fix (overnight follow-on, implementing Finding 1 of ' +
  'memory/plan-help-docs-ux-structure-2026-12-08.md). App.js mounted TWO unrelated first-run ' +
  'tour components unconditionally: OnboardingTour.js (narrow 4-step spotlight on shell ' +
  'landmarks -- sidebar, Home, scope filter, bell -- anchor-skip-safe, fires via a sessionStorage ' +
  'flag on the real first-sign-in path) and tutorial.js\'s TutorialOverlay (older 9-step ' +
  'full-screen modal naming specific panels by label, fired automatically via a bare ' +
  '`shouldShowTutorial()` localStorage check with no role or anchor awareness). Both could show ' +
  'at once for a brand-new user\'s first sign-in -- nobody designed this as a sequence.',
  'Fix: TutorialOverlay no longer auto-fires. `showTutorial`\'s initial state is now a hardcoded ' +
  '`false` instead of `shouldShowTutorial()`; the import is removed from App.js. TutorialOverlay ' +
  'itself is NOT deleted -- WorkflowGuidePanel\'s "Start Tour" button (Workflow panel) is a real, ' +
  'pre-existing manual replay entry point and still works (resetTutorial() + setShowTutorial(true), ' +
  'the one remaining call site). OnboardingTour is now the sole tour that can fire on its own.',
  'OnboardingTour needed no new canSeePanel/seesPanel gating: its 4 spotlight anchors ' +
  '(sidebar/home/scope-filter/bell) are shell chrome, not permission-gated panel-registry ' +
  'entries -- confirmed none of the four IDs exist in PANEL_BY_ID -- so there is no panel-access ' +
  'step for any role to be denied. Its existing anchor-skip-safe behavior (silently advancing ' +
  'past a missing DOM anchor) already covers the real remaining case.',
  'A Time-Off-only restricted user (dispatch 2026-12-06\'s panel_access_overrides lockdown) was ' +
  'already structurally excluded from BOTH tours before this fix, not just TutorialOverlay: ' +
  'App.js\'s `timeOffOnlyRestricted` early return (MinimalTimeOffShell) happens before either ' +
  'tour\'s render call in source order, so neither is ever mounted for that user. Documented and ' +
  'pinned by a new source-order test rather than left as an unverified assumption.',
  '9 new tests (dispatch-onboarding-tour-collision-fix-2026-12-08.test.js): the auto-fire removal, ' +
  'the one remaining manual-replay call site, the pre-fix collision precondition still holding at ' +
  'the shouldShowTutorial() level (proving this wasn\'t already a dead scenario), the early-return- ' +
  'before-both-tours source ordering, isRestrictedToTimeOffOnly false for every real role template ' +
  'today and true for a real narrow override set, and the anchor/panel-registry disjointness check. ' +
  'Full suite green, build clean. See memory/finding-onboarding-tour-collision-fix-2026-12-08.md.',
]}
