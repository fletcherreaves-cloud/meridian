// @ts-nocheck
export default {version:'6.021', date:'2026-12-09', changes:[
  'Daybreak visual-design rollout, first panel beyond Time Off: At A Glance ' +
  '(src/views/at-a-glance.js, memory/plan-daybreak-rollout-2026-12-09.md). Read the whole ' +
  '~3900-line file before touching anything, as instructed, and converted what genuinely matched ' +
  'the shared PersonBadge.js idiom rather than force-fitting it everywhere: two hand-rolled ' +
  'status/tone badges -- EOMScoreboardTile\'s "N ready" chip (was its own hardcoded #111/#f5bc00 ' +
  'colors, shape already matched StatusPill almost exactly) and VisitReadinessTile\'s readiness-' +
  'band text (was a plain string with its own crit/watch/good color map duplicating bandColor\'s ' +
  'own tone logic) -- now both render through StatusPill with tone:crit/warn/good. Left everything ' +
  'else alone, on purpose: AtAGlance has no per-person/per-GM rows at all (everything is per-store), ' +
  'so Avatar has nothing to attach to; its ~15 tile section headers are a compact single-line icon+' +
  'bold-label bar, a different, consistently-used idiom from Eyebrow+PageTitle\'s two-line shape, ' +
  'and converting all of them would be the wall-to-wall rewrite this dispatch was explicitly told ' +
  'not to do; the main "At a Glance" hero title has a deliberate scroll-collapse font-size (14px/' +
  '22px) PageTitle does not support and a deliberate amber brand color PageTitle does not carry, so ' +
  'forcing it would cost real, shipped polish for no visual gain; its handful of 2-4 option toggles ' +
  '(Day/Week, Rule-Based/AI, the leaderboard metric tabs) use their own established filled-accent-' +
  'chip idiom, not SegmentedPills/CapsuleToggle\'s exact shape (both of which leave the inactive ' +
  'option unstyled against a shared container, which these do not); and the one real <table> in the ' +
  'file already alternates row stripes and already scrolls horizontally on mobile. Panel-contract ' +
  'pass: already compliant (ModalShell, never a hand-rolled backdrop; no own LocationSelector to ' +
  'fix). Presentation-only -- no data-fetching, metric math, or business logic touched.',
]}
