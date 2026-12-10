// @ts-nocheck
export default {version:'6.033', date:'2026-12-10', changes:[
  'Resolved the gold-accent decision v6.032\'s Four Decks Daybreak pass flagged for the owner: ' +
  'CapsuleToggle now takes optional activeBg/activeFg props (default unchanged -- every pre-' +
  'existing call site in time-off.js/shell.js is unaffected), so curated-home.js\'s format/view ' +
  'pickers convert onto the shared component while keeping the app\'s real McDonald\'s-gold brand ' +
  'accent (var(--gold,#f5bc00)) as the active-selection color, instead of CapsuleToggle\'s ' +
  'hardcoded black/white. Both hand-rolled gold-pill button groups in curated-home.js replaced ' +
  'with h(CapsuleToggle, {..., activeBg, activeFg}). ' +
  'Full vitest suite green (1091 files / 10348 tests), npm run build clean, eager-payload ' +
  'budget unchanged at 786.56 KB of 850 KB.',
]}
