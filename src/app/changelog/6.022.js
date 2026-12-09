// @ts-nocheck
export default {version:'6.022', date:'2026-12-09', changes:[
  'Daybreak visual-design rollout, At A Glance 2nd pass: a REAL redesign, not another ' +
  '1:1 swap (src/views/at-a-glance.js, src/components/PersonBadge.js, ' +
  'memory/plan-daybreak-rollout-2026-12-09.md). v6.021\'s narrow pass converted two status ' +
  'badges to StatusPill and left the hero title and tile headers alone -- reusing the exact ' +
  'same --good/--warn/--crit tokens the hand-rolled badges already used, so it shipped with ' +
  'zero visible difference, which the owner correctly called out from a live screenshot. Told ' +
  'that a real fix meant extending PageTitle and restructuring the tile headers rather than ' +
  'recoloring them, the owner said "i want to do this" -- explicit go-ahead for a real redesign ' +
  'here specifically. PageTitle gained two optional, backward-compatible props (color, size; ' +
  'default unchanged, all 3 existing callers in time-off.js/admin.js/bulk-import.js pass neither ' +
  'and render exactly as before). The hero title now runs through PageTitle, with its existing ' +
  'scroll-collapse (22px/14px, #225) and amber accent driven by the new props instead of a ' +
  'one-off style object. The 9 single-line "icon + bold label + collapse/nav arrow" tile headers ' +
  '(projections/sales/labor/service/controls/fob/digital/radar/leaderboard -- measured 9, not ' +
  'v6.021\'s "~15" estimate; the 7 front-door stat-card tiles and the already-bespoke 2-line ' +
  'Intelligence Summary header are a different idiom, left alone) are restyled through one new ' +
  'shared local render function, tileHead(): an icon chip (var(--adim)), a colored left accent ' +
  'rule (var(--amber)), and a circular nav-arrow chip, all real theme tokens so the difference ' +
  'reads in every theme/color-mode, never a hardcoded white-alpha color. Kept single-row by ' +
  'design (not Eyebrow+PageTitle\'s two-line shape) to protect this dense grid\'s density -- none ' +
  'of these 9 sections has a distinct eyebrow-context string worth a second line. Presentation ' +
  'only -- no data-fetching, metric math, or business logic touched; collapse/nav-arrow click ' +
  'behavior unchanged. npm run build clean, eager-payload budget unchanged (786.29 KB of 850 KB), ' +
  'full vitest suite green.',
]}
