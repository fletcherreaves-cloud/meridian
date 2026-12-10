// @ts-nocheck
export default {version:'6.026', date:'2026-12-09', changes:[
  'Daybreak visual-design rollout, At A Glance 5th pass -- full redesign (src/views/at-a-glance.js, ' +
  'src/meridian.css, memory/plan-daybreak-rollout-2026-12-09.md). Owner, after the 4th pass: "can ' +
  'you take a step back on aag and reenvision it based on the mockup... redesign the whole thing ' +
  'from scratch if you need too." Two real structural decisions this pass makes, applied ' +
  'consistently across every top-level card in the file rather than tile-by-tile: ' +
  '1) A new shared radius token, --rc (18px, meridian.css :root, mode-independent like --r/--rl, ' +
  'neither of which this pass touches). The 3rd pass hardcoded 18 locally on one tile ' +
  '(VisitReadinessTile) as a flagged, deliberate inconsistency pending a real decision -- this is ' +
  'that decision. Applied to all 20 top-level cards: the 11 front-door/always-on stat-card tiles, ' +
  'the 9 intel-dashboard section cards (Projections/Sales/Labor/Service/Controls/FOB/Digital/' +
  'District Pulse/Leaderboard), and the Intelligence Summary card. ' +
  '2) A shared cardHead() header renderer (module-level in at-a-glance.js) unifying the 11 front-' +
  'door tiles\' bare-emoji + title/subtitle header (unchanged since before the 2nd pass) with the ' +
  'icon-chip + colored-left-accent idiom the 2nd pass already gave the 9 section headers. ' +
  'tileHead() (the section-header version) now delegates to the same cardHead() instead of hand-' +
  'rolling the identical icon-chip markup a second time -- one render path, so the two tile ' +
  'families can\'t visually drift apart again. This is a real markup restructure, not a recolor: ' +
  'every front-door tile\'s header gained an icon chip (var(--adim) tint), a colored left accent ' +
  'bar (var(--amber)), and the two-line bold-title/muted-subtitle shape, replacing a bare emoji ' +
  'character and a plain div pair. ' +
  'Smaller structural polish applied the same way, tint-as-data preserved per the standing rule: ' +
  'front-door tile grid gap 10->14px (closer to the mockup\'s own KPI-row gap); Store Leaderboard ' +
  'row radius 5->8px and its thin progress bar 3px/2px-radius -> 4px/3px-radius (the green/red ' +
  'top3/bottom3 tint itself is unchanged -- still the real grouping signal); Action Checklist row ' +
  'radius 5->8px (the priority tint is unchanged). Full-width exception/alert banners (Scanner ' +
  'Pulse, Today\'s Movers, the QSRSoft-fallback notice) deliberately stay edge-to-edge, not boxed ' +
  'into the new card radius -- a different, legitimate idiom (full-bleed strip vs. a discrete ' +
  'card), not an oversight. ' +
  'Verified visually, not just by code review: mounted the real AtAGlance component with a mock ' +
  'ds (same shape the unit test fixtures use) in a real browser (Playwright/Chromium) against ' +
  'both light and dark Daybreak mode at desktop (1440px) and phone (390px) width -- the new ' +
  'rounder cards, icon-chip headers, wider grid gap, and the Leaderboard/checklist row tints all ' +
  'render correctly and consistently across all four, with no hardcoded-color regression. 3 tests ' +
  'had a loose `div[style*="surf2"]` ancestor selector that now matches the new header bar one ' +
  'level too shallow instead of the outer card (cardHead()\'s header now also sets ' +
  'background:var(--surf2), and its title text sets overflow:hidden for ellipsis truncation, both ' +
  'coincidentally matching the old selector) -- fixed to select on the outer card\'s own unique ' +
  'fallback hex instead; the scoping/behavior each test actually checks is unaffected and still ' +
  'passes. Presentation only -- no data-fetching, metric math, RBAC scoping, or nav wiring changed. ' +
  'npm run build clean, eager-payload budget 786.54 KB of 850 KB (unchanged from v6.025 -- reuses ' +
  'already-loaded components), full vitest suite green (1090 files / 10343 tests).',
]}
