// @ts-nocheck
export default {version:'6.097', date:'2026-12-13', changes:[
  'Panel Readiness Triage Batch 3 -- Price Change Impact + Item Velocity both failed to detect '
  + 'price changes/trends even at a 180-day lookback (owner report). Shared root cause, '
  + 'confirmed by reading both engines directly: neither ever called ensureLazyFill/'
  + 'ensureLazyFillWide on ds.pmixRows, which is a LAZY_FILL_SOURCE that stays EMPTY until some '
  + 'OTHER panel happens to load it first this session, and even then loadPmixRows() defaults '
  + 'to a bounded 40-day window (only ensureLazyFillWide asks for the real ~400-day breadth). '
  + 'priceChangeEvents()\'s own detector needs 14+ observed days flat BEFORE and 14+ flat AFTER '
  + 'a price change to confirm it -- structurally invisible whenever this was the first '
  + 'pmix-reading panel opened, or the real change happened further back than whatever narrow '
  + 'window another panel had already triggered. The UI\'s date-range picker was never the '
  + 'limiter -- the underlying array itself was.',
  'Both panels (src/views/price-change-impact.js, src/views/item-velocity.js) now request the '
  + 'WIDE pmixRows tier on mount and recompute automatically once it resolves -- mirrors '
  + 'pricing-engine.js\'s existing wide-tier wait (ensureLazyFillWide/isLazyFillWideLoaded/'
  + '-Pending/-Error), not a new mechanism. A Run clicked before the wide fetch lands shows '
  + '"Loading full price/product-mix history…" instead of a false empty result, then '
  + 'self-corrects once the real data arrives.',
  'New test: dispatch-price-change-item-velocity-pmix-breadth-2026-12-13.test.js (4 tests) -- '
  + 'renders the REAL panels through the REAL lazy-fill wiring (same harness '
  + 'dispatch-170-signal-lab-wide-breadth.test.js already established for this identical '
  + 'narrow-vs-wide pmixRows problem), with a confirmed price-change event whose "before" flat '
  + 'run only exists in the wide data: undetected on the narrow data alone, detected once the '
  + 'wide fetch resolves. Full writeup: '
  + 'memory/finding-panel-readiness-batch3-persistence-2026-12-13.md.',
]}
