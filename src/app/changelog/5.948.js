// @ts-nocheck
export default {version:'5.948', date:'2026-12-06', changes:[
  'Time Off: fixed an icon mismatch between the panel\'s own mockup-matched brand mark (a ' +
  'calendar glyph, src/views/time-off.js\'s TimeOffBrandMark) and the icon shown everywhere else ' +
  'this panel is referenced -- the registry entry, the route-panel header title, and the sidebar ' +
  '"⚗ TEST KITCHEN" listing were all still the original 🌴 palm-tree placeholder from before the ' +
  'mockup icon was chosen. Swapped to 📅 (panel-registry.js\'s \'time-off\' entry, App.js\'s ' +
  'RoutePanelShell title) to match the calendar glyph everywhere Time Off is surfaced outside its ' +
  'own panel body. Updated shell-nav-snapshot.test.js\'s icon-census ratchet to match.',
]};
