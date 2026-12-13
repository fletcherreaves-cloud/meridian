// @ts-nocheck
export default {version:'6.091', date:'2026-12-13', changes:[
  'Security Panel UX fixes (owner report, screenshot): the "❓ Legend" panel now defaults to '
  + 'collapsed on every load instead of auto-showing (was remembered via a localStorage dismiss '
  + 'flag, which meant a first-time viewer always saw it open) -- one click away, same as before. '
  + 'The Rule filter row (All / CASH-001-004 etc.) now scrolls horizontally instead of wrapping to '
  + '2-3 lines on a phone -- Min Signals moved to its own row below it so it never scrolls off-'
  + 'screen behind however many rule pills a given domain has. 9 existing tests updated: they had '
  + 'quietly come to depend on the Legend being open by default (its own vocabulary text was the '
  + 'only place "Clear"/"Flagged" literally appeared in the DOM) -- fixed to open the Legend '
  + 'explicitly rather than relying on a default that no longer holds. 173/173 tests passing.',
]}
