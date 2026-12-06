// @ts-nocheck
export default {version:'5.945', date:'2026-12-06', changes:[
  'Promoted the Time Off panel\'s mockup visual language (PR #2194, owner decision 2026-12-06) ' +
  'into a genuine 5th app-wide theme family, "Daybreak" -- clean white/near-black + warm orange ' +
  'accent, selectable in Settings -> Theme alongside Command Center/Golden Standard/Dual Brand/ ' +
  'Refined Dark. Light mode\'s tokens are copied verbatim from the real [data-timeoff-root] block ' +
  'in meridian.css (never re-invented); dark mode is a new derivation following the same ' +
  'light-to-dark inversion shape the other 4 families already use (near-black bg, a lightened ' +
  'surface ladder, light text, accent brightened #FF5A1F -> #FF7A45 for AA contrast on a dark ' +
  'surface).',
  'Set as the DEFAULT theme (DEF_SETTINGS.theme in constants.js), per the owner\'s explicit ' +
  '"if you think best, add this as primary and default theme view... up to you." Deliberately ' +
  'low-blast-radius: App.js merges `{...DEF_SETTINGS,...saved}`, so this only changes what a ' +
  'brand-new account or a device that has never opened Settings -> Appearance sees -- every ' +
  'existing user\'s own already-saved `theme`/`colorMode` is untouched and keeps rendering ' +
  'exactly as before. index.html\'s static pre-hydration data-theme attribute updated to match, ' +
  'for the same new-session-only first-paint case.',
  '[data-timeoff-root] itself (src/meridian.css, src/views/time-off.js) is UNCHANGED -- Time Off ' +
  'keeps forcing its own light palette on its own subtree regardless of whatever theme/colorMode ' +
  'a signed-in user has picked (Daybreak included), exactly as PR #2194 shipped it. The two token ' +
  'sets are intentionally identical in light mode (one copied from the other, not merged into one ' +
  'rule) so Time Off never goes dark just because a user picks Daybreak + dark mode elsewhere in ' +
  'the app.',
  'Visual gut-check: ran the dev server, dismissed the onboarding tour, and screenshotted the At ' +
  'A Glance home panel and the Settings -> Theme picker itself under Daybreak in both light and ' +
  'dark mode (plus Command Center light for comparison) -- all four legible, consistent pill/ ' +
  'badge/card styling, no contrast regressions spotted.',
  'theme-contrast.test.js (the WCAG AA ratchet scanning every real html[data-theme][data-mode] ' +
  'block) caught a real problem on first run: --text3 copied verbatim from [data-timeoff-root] ' +
  'measures only 2.8:1 on white / 3.9:1 on the new dark bg, both below the 4.5:1 floor every other ' +
  'family already clears -- that guard never caught it in Time Off itself because it only scans ' +
  'data-theme blocks, not [data-timeoff-root]. Daybreak\'s own --text3 darkened to #707070 (light, ' +
  '4.95:1) / lightened to #868686 (dark, 5.06:1); every other token is the real mockup value, ' +
  'unchanged. [data-timeoff-root] itself is NOT touched by this fix -- Time Off keeps rendering ' +
  'the original, still-under-floor value exactly as PR #2194 shipped it; this is flagged, not ' +
  'silently fixed there too, since that is a separate call (narrower scope than this dispatch).',
  'npm run build clean, eager payload 752.0 KB gzip (budget 850 KB). Pre-existing suites touching ' +
  'theme ids (theme-contrast, light-mode-white-alpha, intelligence-brief-light-mode-contrast, ' +
  'time-off visual-polish/minimal-shell dispatch tests) re-run and pass -- none of them enumerate ' +
  'the theme-id list by name, so none needed structural updating, only the one token value above.',
  'Flagged, not resolved: CLAUDE.md\'s "UI Conventions" section still describes "4 theme families ' +
  '(golden/command/dualbrand/refined) x 2 modes" -- an interactive pass should update that count ' +
  'and add Daybreak\'s own paragraph, per this file\'s own rule that an unattended change never ' +
  'edits CLAUDE.md directly.',
]};
