// @ts-nocheck
export default {version:'6.035', date:'2026-12-10', changes:[
  'Daybreak solid-fill severity pass — owner go-ahead on a side-by-side "Pastel vs Pop" mockup ' +
  'comparison (real Meridian tokens, not invented): "Pop, all day. Looks great." Two changes. ' +
  '(1) `StatusPill` (src/components/PersonBadge.js), the highest-leverage fix: was colored text ' +
  'on a neutral var(--surf3) background everywhere (Time Off, Task Queue, At A Glance, bulk ' +
  'import, admin — 10+ real call sites); now a real solid-filled chip. Text color is chosen per- ' +
  'tone for genuine contrast, not one color for all four, and each fill is a NEW fixed, theme- ' +
  'independent token (meridian.css: --good-fill/--warn-fill/--muted-fill, alongside the existing ' +
  '--crit-fill) rather than the theme\'s own --good/--warn/--text3 directly — measured first and ' +
  'confirmed necessary: Daybreak\'s own light mode (now the DEFAULT theme) darkens --good/--warn ' +
  'for text/border use in a way that fails WCAG AA (3.31:1 / 3.70:1) as a fill background with the ' +
  'existing --on-good-fill/--on-gold-fill dark text, a real latent bug the "Today vs Bolder" ' +
  '2026-11-09 fill pair never hit because Daybreak wasn\'t the default theme yet when it shipped. ' +
  'Measured clean in all 4 fills: #06231a-on-good-fill 6.55:1, #1a1200-on-warn-fill 8.65:1, white- ' +
  'on-crit-fill 4.70:1 (pre-existing), white-on-muted-fill 4.76:1 — none theme-dependent, so none ' +
  'can fail in a theme/mode this measurement didn\'t cover. (2) Whole-row/banner low-opacity washes ' +
  'in tonight\'s already-touched Daybreak files converted to the mockup\'s "neutral row + solid ' +
  'chip/bar" shape: at-a-glance.js\'s Action Checklist rows (was a per-priority tinted card; now an ' +
  'always-neutral var(--surf2) row + a small solid severity chip using the same new fill tokens), ' +
  'its Scanner Pulse and Today\'s Movers banners (were full-width low-opacity gradient washes; now ' +
  'var(--surf2) + a solid left accent bar), and shift-scoreboard-view.js\'s FlagBadge (was a full- ' +
  'box 10%-amber wash; same conversion). Deliberately NOT swept: every other low-opacity wash in ' +
  'at-a-glance.js outside these three named spots (Loaded Data stream badges, EOM Scoreboard tile, ' +
  'Labor/FOB section row tints, generic item.alert rows, etc.) and the Store Leaderboard top-3/ ' +
  'bottom-3 tint (already evaluated and intentionally kept by an earlier pass — the tint is real ' +
  'grouping information, not decoration) — flagged as follow-up in ' +
  'memory/plan-daybreak-rollout-2026-12-09.md, not fixed here; curated-home/game-plan-view/patch- ' +
  'plan-view/bridge-view/operator-ledger-view carried no matching wash pattern (checked directly, ' +
  'nothing to convert). npm run build clean, eager-payload budget 786.6 KB of 850 KB (flat vs the ' +
  'prior baseline). Full vitest suite green (1091 files / 10348 tests, no test asserted on ' +
  'StatusPill\'s old surf3 background so none needed updating). Visually verified with a scratch ' +
  'Playwright/Chromium harness: StatusPill\'s real component mounted across all 5 theme families × ' +
  '2 modes (10 real html[data-theme][data-mode] combinations — CLAUDE.md\'s own "4 theme families" ' +
  'count is stale and does not yet count Daybreak\'s 2026-12-06 promotion to a real 5th family) at ' +
  '1440×900 and 390×844; confirmed directly from the 20 images that every tone\'s text stays fully ' +
  'legible, including Daybreak light where the bug above would otherwise have shipped, with no ' +
  'wrap/overflow at phone width. The at-a-glance.js/shift-scoreboard-view.js conversions were ' +
  'checked in Daybreak light+dark via a thin harness pasting the real edited style literals ' +
  'verbatim (not a full AtAGlance mount, which needs a large ds fixture to reach these branches) — ' +
  'confirmed the neutral row + solid chip/bar reads correctly in both modes.',
]}
