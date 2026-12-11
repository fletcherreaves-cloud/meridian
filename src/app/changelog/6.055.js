// @ts-nocheck
export default {version:'6.055', date:'2026-12-10', changes:[
  'Bullseye: added a "Gauges" view alongside the original "Scatter" distribution-gestalt view ' +
  '(owner ask, after reviewing an interactive mockup of three alternatives). Scatter stays the ' +
  'default. Gauges is a second, opt-in layout -- a small instrument-cluster speedometer gauge ' +
  'per store, reusing the exact same signedPct/band math (TOL/MAX_GOOD/MIN_BAD) and sector ' +
  'grouping the scatter view already uses, so switching views never changes a store\'s verdict. ' +
  'Each gauge is its own small-multiple with its own label slot, so it scales by grid rather ' +
  'than by shared circumference -- the real problem a sibling "darts" scatter mockup hit at ' +
  'district-wide (27-store) scope, validated in a standalone prototype before building it in.',
]};
