// @ts-nocheck
export default {version:'6.027', date:'2026-12-10', changes:[
  'Daybreak visual-design rollout, app top bar pass (src/app/shell.js, src/components/PersonBadge.js, ' +
  'memory/plan-daybreak-rollout-2026-12-09.md). Owner, after the At A Glance 5th pass: "getting ' +
  'closer! dont forget title bar" -- the app-wide shell chrome (AppTopbar/AppSidebar), not AAG. ' +
  'Same "convert what genuinely matches, document what\'s declined and why" discipline as the first ' +
  '4 AAG passes, read against the real mockup markup (Main.dc.html AND Admin.dc.html, the latter ' +
  'confirming the segmented-toggle spec is a constant, not a page-density artifact) rather than a ' +
  'remembered impression of it. ' +
  'Converted: the All/OK/FL location-scope filter (previously 3 independently-bordered, per-button ' +
  'amber-tint pills) now renders through the existing `CapsuleToggle` component (already shipped for ' +
  'Time Off\'s Report-tier/view-mode toggles) -- a genuine, not forced, match: the mockup\'s own ' +
  'segmented toggle (Main.dc.html\'s Desktop/Mobile switch, Admin.dc.html\'s Employee/Admin switch) ' +
  'is exactly this shape (one var(--surf2) outer capsule, no individual button borders, a solid- ' +
  'filled active option), and `CapsuleToggle` already maps that spec onto this app\'s own tokens. ' +
  'Reused the existing component rather than writing a second copy, per the standing "check whether ' +
  'a helper exists before writing one" rule. The data-tour="scope-filter" hook and its wrapping div ' +
  'are unchanged. ' +
  'Also extracted `circleToggleStyle()`, a small shared-chrome helper for the 26x26 circular icon ' +
  'toggle shape NotificationBell, the settings gear, and ProfileMenu\'s avatar button each hand- ' +
  'rolled separately (a prior pass\'s own comment already called these three out as deliberately ' +
  'matching each other) -- a pure style-object merge, byte-identical rendered output, so the three ' +
  'can\'t silently drift apart again. ' +
  'Checked against the mockup and deliberately left alone, with the reason recorded in the code: ' +
  'NotificationBell\'s own chip shape (mockup: 38px rounded-SQUARE, border-radius:10px) -- converting ' +
  'just this one button to a square would undo the 2026-12-08 audit\'s own deliberate result that ' +
  'the bell/gear/profile all match each other as circles, trading a small outside mismatch for a ' +
  'bigger internal one; its unread badge (mockup: a bare 8px dot) -- this app\'s badge renders the ' +
  'real unread count, strictly more informative, not a regression to fix. The bare view-title text ' +
  '(plain amber text, no card/chip) -- a single line sharing a 44px bar with the week label and ' +
  'every right-side action; going two-line (Eyebrow+PageTitle\'s own shape) would either double the ' +
  'bar\'s height or force the title illegibly small, for a label that already reads clearly. The ' +
  'logo/wordmark question -- already shipped, in AppSidebar, not AppTopbar: a 30x30 var(--amber) ' +
  'icon chip next to the "Meridian" wordmark + district name, structurally the same icon-chip + ' +
  'bold-wordmark lockup Admin.dc.html\'s own top bar carries. Left as-is; re-deriving a second one ' +
  'in the top bar would be a duplicate, not a fix. ' +
  'No data-fetching, RBAC/permission gating, or nav wiring touched anywhere -- every edit is a style ' +
  'object or a markup swap to an existing shared component. ' +
  'Verified visually, not just by code review: a scratch Playwright/Chromium harness mounted the ' +
  'real AppSidebar + AppTopbar components (not a re-implementation) at 1440x900 (desktop) and ' +
  '390x844 (phone), both light and dark Daybreak mode. Confirmed directly from the images: the ' +
  'scope filter renders as one rounded capsule with a solid-filled active option in both modes, ' +
  'readable in dark mode (white-fill/dark-text, no washed-out or invisible state); at phone width ' +
  'the right-actions group still scrolls (measured programmatically -- scrolling it to its end ' +
  'brings the Account button fully on-screen, right edge within the 390px viewport) -- the ' +
  '2026-11-10 mobile-reachability fix (`overflowX:\'auto\'`/`minWidth:0` on that group) still holds ' +
  'with the wider capsule control in place. Scratch harness files deleted before committing. ' +
  'npm run build clean, eager-payload budget 786.54 KB of 850 KB (flat vs. v6.026\'s 786.54 KB -- ' +
  'reuses an already-loaded shared component), full vitest suite green (1090 files / 10343 tests).',
]}
