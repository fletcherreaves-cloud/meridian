// @ts-nocheck
export default {version:'6.013', date:'2026-12-09', changes:[
  'Fixed Time Off Users & Balances table on mobile -- names were showing as a single letter ' +
  '("A...") even after an earlier same-day fix. Measured the real cause by rendering the actual ' +
  'row markup+CSS in a headless browser at phone width: a proportional (fr) grid column can\'t ' +
  'shrink below the full un-wrapped width of its own content, so the Status column\'s pill/' +
  'last-login text was always claiming real estate meant for Name, no matter what share Name\'s ' +
  'column was given. Switched the mobile layout to fixed pixel columns sized to what each one ' +
  'actually needs instead of trying to split limited width proportionally -- verified with a ' +
  'second screenshot before shipping. See memory/finding-timeoff-users-mobile-name-column-2026-12-09.md.',
]}
