// @ts-nocheck
export default {version:'5.911', date:'2026-12-05', changes:[
  'Promoted Opportunity $ and Form Completions out of Test Kitchen (kind:\'test-kitchen\' -> ' +
  'kind:\'nav\'), per the backlog compiled 2026-12-04 -- a 2026-11-07 real-estate review had ' +
  'explicitly called both out as proven, non-experimental panels, and three sibling panels from ' +
  'the same report (Projections, Proj vs Actuals, DI Calibration) WERE promoted that same week. ' +
  'These two simply never got the one-line kind: flip. A pure one-field flip per the standing ' +
  '"promotion is a one-field flip, change nothing else" rule -- no other field touched.',
  'Updated the two Test Kitchen census ratchets in shell-nav-snapshot.test.js (17 -> 15 panels) ' +
  'and moved both labels into their real section rendering (Opportunity $ under Analytics, ' +
  'Form Completions under Forms) in the nav-snapshot EXPECTED array -- both tests are dynamically ' +
  'derived from panel-registry.js\'s kind field, so the census count updates by construction; only ' +
  'the hardcoded expected numbers/arrays needed a matching edit.',
]};
