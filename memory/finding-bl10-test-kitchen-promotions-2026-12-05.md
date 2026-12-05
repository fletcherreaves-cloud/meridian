---
name: finding-bl10-test-kitchen-promotions-2026-12-05
description: Promoted Opportunity $ and Form Completions out of Test Kitchen (backlog item bl-10) -- a one-field kind: flip each, plus the two downstream test ratchets that needed matching edits.
metadata:
  type: finding
---

# bl-10: promoting Opportunity $ and Form Completions out of Test Kitchen (2026-12-05)

Owner assigned this from the compiled backlog (`memory/backlog-compiled-2026-12-04.json`, item
bl-10). Source: `memory/finding-realestate-review-2026-11-07.md` (Notes 73 #5, task #112) had
explicitly called out **Opportunity $** and **Form Completions** as proven, non-experimental
panels that should be promoted out of Test Kitchen -- and three sibling panels from that same
report (Projections, Proj vs Actuals, DI Calibration) WERE promoted the same week. These two
simply never got the flip.

## The fix

`src/app/panel-registry.js`: both entries changed `kind:'test-kitchen'` to `kind:'nav'`. Nothing
else touched -- per the standing "promotion is a one-field flip, change nothing else" rule.
`opportunity-dollars` already had `section:'analytics'` set from day one; `forms-completion`
already had `section:'forms'` and `route:true` set from day one. Neither needed any other field.

## Downstream test ratchets (both dynamically derived, caught the drift automatically)

`src/__tests__/shell-nav-snapshot.test.js` has two independent ratchets that assert the real
Test Kitchen census by filtering `PANEL_BY_ID`/`PANELS` for `kind==='test-kitchen'` live -- neither
is a hand-typed list of ids, so the flip alone moved both counts from 17 to 15 by construction.
Only the hardcoded expected COUNT (`toBe(17)` -> `toBe(15)`, two places) and the main `EXPECTED`
nav-text-dump array needed matching edits:
- Removed `'✅','Form Completions'` and `'💰','Opportunity $'` from the `⚗ TEST KITCHEN` portion
  of `EXPECTED`.
- Inserted `'💰','Opportunity $'` into the Analytics section, between `'Market Intelligence'` and
  `'Log Something'` -- matching `opportunity-dollars`' declaration position in
  `panel-registry.js` relative to its new nav-kind neighbors in that section (render order is
  array declaration order, not alphabetical -- confirmed by matching every other Analytics
  nav-kind panel's position against the existing array before editing).
- Inserted `'✅','Form Completions'` at the start of the Forms section, before `'Forms Library'`
  -- same reasoning (`forms-completion` is declared before `forms-library` in the registry).

## Verification

Full suite green, `npm run build` clean, eager payload unaffected by a metadata-only registry
change. No panel code, no new route, no schema -- a pure visibility promotion.
