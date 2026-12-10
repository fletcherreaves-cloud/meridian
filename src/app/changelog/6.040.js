// @ts-nocheck
export default {version:'6.040', date:'2026-12-10', changes:[
  'Daybreak solid-fill follow-up — converts the rest of the low-opacity-wash list the prior ' +
  'solid-fill pass (v6.035) flagged in at-a-glance.js, same "neutral surface + solid chip/left- ' +
  'accent-bar" shape, same shipped --good-fill/--warn-fill/--crit-fill/--muted-fill + --on-*-fill ' +
  'tokens (no new tokens needed). Converted: Loaded Data stream-freshness badges (SEV_STYLE — ok ' +
  'now plain neutral, warn/crit real solid fills); the EOM Scoreboard card\'s readyN border tint ' +
  '(now a solid left accent bar) and the Intelligence Summary card\'s inset highlight + gold ' +
  'gradient header (now a solid left accent bar + flat header) plus its declining/labor/MAPE item ' +
  'tags (now real StatusPill calls) and its footer\'s per-store alert chips (found in the same ' +
  'card, converted for consistency); the Labor section\'s AVN/OT cells and the FOB section\'s FOB% ' +
  'hero cell (3-tier whole-cell washes, now neutral + a left accent bar); a generic item.alert row ' +
  'in the FOB waste-components grid; the District Pulse radar\'s overallScore center circle (an ' +
  'SVG fill, same anti-pattern, now a real solid fill with matching on-fill text); the ' +
  'usingQsrFallback banner and the Digital Sales "Strategy note" (matched to the prior pass\'s own ' +
  '".05/.08" alpha hint — both converted to neutral + a solid left accent bar in this file\'s ' +
  'existing digital/auto-sync blue identity hex, also fixing a latent hardcoded-light-blue-text ' +
  'contrast risk in the banner that predates this pass). Own grep pass found one more real site ' +
  'the prior list hadn\'t separately named: MktBadge, the shared OK/FL state-average helper used ' +
  'at 15+ call sites — fixed once, at the helper. FL reuses --good-fill/--on-good-fill verbatim; ' +
  'OK needed a new, measured pairing since blue isn\'t one of the four shipped tones (#3b82f6/ ' +
  'white = 3.68:1, fails 4.5:1 AA; #2563eb/white = 5.17:1, used instead). Deliberately NOT ' +
  'converted, with reasons recorded in memory/plan-daybreak-rollout-2026-12-09.md and in code ' +
  'comments at each site: ItemsRecountedTile\'s own border tint and Digital Sales\' "Digital Mix" ' +
  'hero cell (same blue identity hue, genuinely informational rather than severity-scored, no ' +
  'good/bad direction to map onto the fill ladder); the Store Leaderboard\'s top-3/bottom-3 tint ' +
  'and its org pill (same already-protected component a prior pass intentionally kept); the ' +
  'Section Config Panel\'s selection-state toggle and the District Projections table\'s CTA button/ ' +
  'total-row highlight (different idioms, not severity washes); the Lock Deadlines strip (already ' +
  'evaluated and declined by an earlier pass). White-alpha ratchet (light-mode-white-alpha.test.js) ' +
  'stays at 38 — none of these conversions touched an rgba(255,255,255,X) site; this is a related ' +
  'but distinct colored-wash anti-pattern the ratchet doesn\'t cover. npm run build clean, eager- ' +
  'payload budget 786.62 KB of 850 KB (flat vs the 786.6 KB baseline). Full vitest suite green. ' +
  'Visually verified with a scratch Playwright/Chromium harness pasting the real edited style ' +
  'literals verbatim against the real meridian.css (same technique the prior pass used for its ' +
  'own at-a-glance.js spot-checks) at desktop and phone width, Daybreak light and dark — all nine ' +
  'converted shapes render as solid, legible fills in both modes with no horizontal overflow, ' +
  'reading as one consistent system next to the already-converted StatusPill/Action-Checklist/ ' +
  'banner examples from v6.035.',
]}
