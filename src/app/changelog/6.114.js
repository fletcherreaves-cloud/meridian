// @ts-nocheck
export default {version:'6.114', date:'2026-12-14', changes:[
  'At A Glance: another real-estate pass on the hero header specifically for phones (owner, live, '
  + 'looking at a phone screenshot the morning after the 2026-12-13 condensing pass: "it still '
  + 'takes up a lot of real estate"). Two CSS-only fixes, no new JS/isMb state -- the title row\'s '
  + 'left (icon+"At a Glance") and right (date-range chip + Export + print) clusters were forced '
  + 'onto one line by `justifyContent:space-between` with no wrap, which on a narrow phone '
  + 'squeezed the title itself into two lines ("At a"/"Glance") to make room; that row now gets '
  + '`flexWrap:wrap` (same convention the comment/toggle row two blocks below it already used for '
  + 'an identical squeeze), so the title stays on one line and the right cluster simply drops to '
  + 'its own line when it doesn\'t fit. The card\'s horizontal padding is now `clamp(12px,4vw,24px)` '
  + 'instead of a flat 24px -- unchanged at desktop/tablet widths (4vw already exceeds 24px past '
  + '~600px, same padding this app has always used there) but genuinely tighter on a phone '
  + '(~15-16px at common widths).',
  'Also shortened the no-name-set greeting hint from "(Add your name in Settings ✎)" to "(Add '
  + 'your name ✎)" -- on a narrow phone that one sentence alone wrapped across 2-3 lines, the '
  + 'single biggest avoidable cost in this header for a signed-in user who hasn\'t set a name yet '
  + '(every future invited user, until they do). The full explanation isn\'t lost -- it\'s still '
  + 'the `title` tooltip on the same element.',
  'Verified on a real phone viewport (iPhone 13, 390×844) against the live dev session pointed at '
  + 'production Supabase, before/after: "At a Glance" renders on one line, the greeting on one '
  + 'line, and "Today\'s Movers" (the first real content below the header) lands roughly 230px '
  + 'higher on screen with no scrolling. Re-checked at 1440×900 — byte-for-byte unchanged rendered '
  + 'layout, confirming the padding/wrap changes are inert at desktop widths, not just untested '
  + 'there. 12 existing at-a-glance header tests (67 assertions) still pass unmodified.',
]}
