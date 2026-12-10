// @ts-nocheck
export default {version:'6.032', date:'2026-12-10', changes:[
  'Daybreak visual-design rollout — "Four Decks" home screens (src/views/curated-home.js and the ' +
  '5 format components it dispatches to: game-plan-view.js, patch-plan-view.js, bridge-view.js, ' +
  'operator-ledger-view.js, shift-scoreboard-view.js). Opportunistic pass, not a redesign: 2 ' +
  'genuine Eyebrow+PageTitle conversions found and shipped (curated-home.js\'s own generic ' +
  'Checklist/Bullets/Narrative header, shift-scoreboard-view.js\'s card header) — both are the ' +
  'exact small-uppercase-label-then-big-bold-title pairing every real Eyebrow call site in the ' +
  'codebase already uses, verified by grep before converting. No Avatar conversions anywhere in ' +
  'this file-family — confirmed every row is per-store or per-operator-group (a business entity, ' +
  'not a person), never per-person. One structural decision flagged for the owner rather than ' +
  'made unilaterally: curated-home.js\'s format/data-view pickers structurally match ' +
  'CapsuleToggle (shared neutral pill, only the active option filled) but fill their active chip ' +
  'with the app\'s real gold brand accent, not CapsuleToggle\'s hardcoded black/white — converting ' +
  'would silently swap the brand color with no owner go-ahead. Everything else checked (per-row ' +
  'severity dots with no label to pill, static color legends, a persisted-state checkbox toggle ' +
  'vs. IconButton\'s one-shot circular action, severity-colored stat labels, clamp()-sized <h2> ' +
  'hero cards, ~15 standalone section labels with no paired title) declined with the specific ' +
  'reason recorded as a code comment at each site, not just in memory/plan-daybreak-rollout-' +
  '2026-12-09.md. Panel contract already compliant (route:true, ModalShell-based modal, no wide ' +
  'tables) — nothing to fix there. Presentation only; no data-fetching, RBAC scoping, or nav ' +
  'wiring touched. Visually verified with a scratch Playwright harness mounting the real ' +
  'CuratedHomePanel and ShiftScoreboardFormat at desktop/phone widths, light/dark mode. npm run ' +
  'build clean, eager-payload budget 786.52 KB of 850 KB (flat vs v6.030\'s 786.54 KB — these ' +
  'conversions reuse components the entry chunk already loads). Full vitest suite green ' +
  '(1091 files / 10348 tests).',
]}
