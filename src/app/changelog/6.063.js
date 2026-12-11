// @ts-nocheck
export default {version:'6.063', date:'2026-12-11', changes:[
  '"Apply Auto Grants" (Time Off > Users & Balances) now previews before it writes -- owner ask: '
  + '"we could even put it in practice mode live and try that for this year to next" ahead of the '
  + 'real 2026->2027 year-end rollover. Clicking the button computes the exact same per-bucket '
  + 'auto-grant result (same autoGrantForRosterRow + applyAutoGrant guard, just with a dryRun flag '
  + 'so nothing is written) and shows a "Review Auto Grants" modal: who would get a grant, how '
  + 'many days per bucket, and how many people have no change (already set manually, unmapped job '
  + 'code, no hire date, or not yet eligible) -- before a single row is touched. The modal\'s own '
  + '"Apply N Grants" button is the one and only thing that actually writes, firing the real bulk '
  + 'apply unchanged. Because the preview reuses the real apply path with no separate prediction '
  + 'logic, there is no way for what the preview shows to drift from what the real apply would do.',
  'This also doubles as the live rehearsal for every future year-end rollover (2027->2028 and '
  + 'on) -- the underlying engine already has no hardcoded years anywhere (every date defaults '
  + 'from the current year or an explicit asOfYear), so the practice-mode button works the same '
  + 'way on any year without further changes.',
]};
