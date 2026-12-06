// @ts-nocheck
export default {version:'5.951', date:'2026-12-06', changes:[
  'Fixed the Time Off panel\'s own --text3 WCAG AA contrast failure: the mockup\'s captured ' +
  '#9A9A9A measured 2.8:1 against [data-timeoff-root]\'s white --bg, below the 4.5:1 body-text ' +
  'floor theme-contrast.test.js already guards for every html[data-theme][data-mode] block -- ' +
  'that test never caught this one because it only scanned that selector pattern, not ' +
  '[data-timeoff-root], which is a standalone block outside the theme-family ladder. Darkened to ' +
  '#707070 (4.95:1), the same value PR #2206\'s Daybreak theme family already uses for its own ' +
  'light mode (copied from here, so the two stay visually identical as documented). ' +
  'theme-contrast.test.js now also scans [data-timeoff-root] directly as its own light-only ' +
  'pseudo-theme, so a future regression on this selector fails the same way one on any real ' +
  'theme family would -- closing the exact guard gap that let this one ship unnoticed.',
]};
