// @ts-nocheck
export default {version:'5.933', date:'2026-12-06', changes:[
  'Minimal single-purpose shell for a Time-Off-only restricted user. The owner wants a user ' +
  'restricted (via panel_access_overrides, 2026-12-06) down to exactly the Time Off panel to see ' +
  'a dedicated, mockup-styled standalone app -- not the full power-user shell with everything ' +
  'else hidden/grayed out. panel-registry.js gains a pure, exported ' +
  'isRestrictedToTimeOffOnly(sees) -- true only when EVERY panel in PANELS (every kind: nav, ' +
  'optional, test-kitchen, hub-tab, internal alike, not just the nav-rendered subset) is hidden ' +
  'except time-off. Checking every panel matters: several registry panels carry perm:null ' +
  '(about/workflow/sage/kb/task-queue/etc.) and are never gated by a role template alone, so a ' +
  'caller that only scanned nav-section panels could wrongly call someone "restricted" while a ' +
  'dozen other panels stay reachable by button or URL.',
  'New src/app/shell-minimal.js: MinimalTimeOffShell -- a small rounded icon tile (calendar glyph, ' +
  'mockup-matched) + "TIME OFF" wordmark on the left, the real NotificationBell (src/app/shell.js, ' +
  'same perm(\'analytics.store\') gate it already has -- hides itself with nothing to show) and an ' +
  'avatar circle on the right. No location pills, no date range, no SAGE shortcut, no search, no ' +
  'sidebar -- Time Off\'s own internal tabs are this person\'s whole navigation by definition of ' +
  'being restricted to one panel. Every color is a real theme token (var(--text)/var(--bg)/' +
  'var(--surf)/var(--bdr)/var(--amber)/...), never the mockup\'s own literal hex -- including the ' +
  'icon tile itself, whose fill/glyph (var(--text)/var(--bg)) deliberately inverts with the theme ' +
  'instead of a hardcoded black-tile-white-icon pair that would vanish in dark mode.',
  'Avatar hook for a parallel dispatch: MinimalAvatarMenu takes an onOpenProfile callback -- a ' +
  'second, still-in-flight dispatch is building a dedicated Profile/Settings screen inside ' +
  'src/views/time-off.js reached from this same avatar circle. That screen isn\'t on `main` yet, ' +
  'so App.js passes no callback today; MinimalAvatarMenu falls back to a small local Sign-Out-only ' +
  'dropdown (reusing the real SignOutBtn, src/components/AuthGate.js) in the meantime. Wiring the ' +
  'real screen in once both PRs merge is a one-prop change, not a rewrite.',
  'App.js wiring: seesPanel (the composed canSeePanel gate, dispatch 2026-12-06) now also feeds ' +
  'timeOffOnlyRestricted = isRestrictedToTimeOffOnly(seesPanel); a new early-return branch, checked ' +
  'after every hook is declared (same hook-safety reasoning as the existing ?quickupload=1 early ' +
  'return), renders MinimalTimeOffShell wrapping TimeOffPanel directly -- no RoutePanelShell chrome ' +
  '(nothing to go "back" to) -- instead of the real AppSidebar+AppTopbar. Does not touch the ' +
  'Time Off panel\'s own internal time_off_admins authority tier -- that stays entirely its own ' +
  'concern, unaffected by which top-level chrome wraps it.',
  'The non-negotiable property: with panel_access_overrides at zero live rows (true for every real ' +
  'user today), this branch must never fire. New test file ' +
  'dispatch-minimal-timeoff-shell-2026-12-06.test.js (23 tests) proves isRestrictedToTimeOffOnly is ' +
  'false for every one of DEFAULT_ROLES\' real role templates against the real canSeePanel/PANELS ' +
  'with overrides empty/undefined, plus the predicate\'s own pure-function behavior and a real ' +
  'ReactDOMServer render of MinimalTimeOffShell (header text, no AppTopbar-only controls leaking ' +
  'in, NotificationBell\'s own gate still applying, the onOpenProfile hook actually wired to the ' +
  'avatar button). Separately confirmed live: a throwaway Vite-served harness screenshotted the ' +
  'real MinimalTimeOffShell at desktop/mobile widths in light+dark mode (zero console errors ' +
  'besides the expected favicon 404), and a stash-and-restore pass screenshotted the real, ' +
  'unrestricted app shell before and after this change on the real dev server -- pixel-identical. ' +
  'Harness deleted before push; git status confirmed clean.',
  'Full suite 1002 files / 9223 tests passing. Build clean; eager payload 751.01 KB gzipped ' +
  '(751.01 vs 750.29 KB before this change, +0.72 KB -- within the 850 KB budget, 98.99 KB ' +
  'headroom remains). shell-minimal.js is intentionally small and statically imported (top-level ' +
  'chrome, not a lazy panel) -- it reuses NotificationBell and SignOutBtn rather than adding new ' +
  'eager weight for notifications or sign-out.',
]};
