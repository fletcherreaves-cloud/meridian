// @ts-nocheck
export default {version:'6.062', date:'2026-12-11', changes:[
  'Extended the Signal Watch/Scanner "givens" classifier to the other two places a promoted '
  + 'custom signal surfaces (owner follow-up: "when promoting they touched 2 more panels... do '
  + 'something similar"): Projections\' signal-influence strip (analytics.js) now filters obvious '
  + 'pairs out the same way the Brief did, and getProjectionInfluence (signal-registry.js) now '
  + 'refuses to compute a projection adjustment from an obvious pair at all -- it would otherwise '
  + 'be a circular prediction (e.g. using guest count to "predict" sales when they\'re the same '
  + 'transaction volume), not just a cosmetic issue. SAGE\'s system prompt (sage.js) now splits '
  + 'promoted-to-sage signals into a CUSTOM SIGNALS block (genuine candidates) and a separate '
  + 'KNOWN/EXPECTED RELATIONSHIPS block, explicitly told never to present the latter as a new '
  + 'finding -- the data stays available to SAGE, it just can\'t pass off a given as a discovery.',
  'Signal Lab\'s own active/promoted signal list now shows a small "📚 given" badge (with the '
  + 'reason on hover/expand) next to any tracked signal classifyObviousPair flags, and the section '
  + 'header breaks down noteworthy vs known at a glance.',
  'Added one real candidate from the earlier Scanner-style sweep: Promo % <-> App % of Sales '
  + '(district, r=0.496 pooled / r=0.32 within-store after removing store-to-store differences) '
  + 'is now tracked in Signal Lab for review -- not yet promoted anywhere, deliberately left for '
  + 'the owner to look at first.',
]};
