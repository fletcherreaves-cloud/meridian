// @ts-nocheck
export default {version:'6.147', date:'2026-12-15', changes:[
  'Compact, fully-visible location picker (LocationSelector variant:"checklist"). Owner screenshot of '
  + 'the Daily Performance Scorecard: "still multiple panels like this for selector. not good at all". '
  + 'Root cause: the checklist rendered every Patch / Operator / Group / Store as its own full-width row '
  + 'with a large circle, inside a fixed maxHeight:280 / overflowY:auto box. The 7-8 row PATCH tier plus '
  + 'its header alone filled that box, so Operator, Group and every individual Store sat below the fold '
  + 'with no visible scroll cue -- it read as truncated/broken.',
  'Now: Patch / Operator / Group members are wrapping chip toggles (same solid-gold-when-on idiom as the '
  + 'All / Clear pills, built from the existing _pillStyleSolid + theme tokens), and individual stores '
  + 'are an auto-fill multi-column grid (repeat(auto-fill,minmax(min(150px,100%),1fr))) of small '
  + 'checkbox items, grouped under state headers with counts. The inner scroll box is gone entirely, so '
  + 'no section can ever be pushed out of view by another; at 400px width the stores flow into 2 columns '
  + 'with no horizontal page scroll. "+ Add group...", All, Clear and "N selected" are unchanged.',
  'Behavior contract unchanged: toggleLocs, role:"checkbox", aria-checked ("fully selected" for a tier), '
  + 'and data-kind (store|patch|operator|group) are all kept, plus new data-section / data-grid hooks and '
  + 'keyboard support (tabIndex 0, Enter/Space toggles). Shared component fix, so every checklist caller '
  + '(34 call sites in 26 view files, plus ReportShell\'s locationMulti opt-in) gets it at once.',
  '10 new tests in dispatch-location-selector-checklist-2026-12-08.test.js (all tier sections present, no '
  + 'clipping/scroll/max-height ancestor, stores in an auto-fill grid, patch chip toggles its members, '
  + 'aria-checked only when fully selected, keyboard); 6 of the 10 fail against the pre-fix component.',
]};
