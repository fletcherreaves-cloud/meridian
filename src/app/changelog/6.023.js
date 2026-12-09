// @ts-nocheck
export default {version:'6.023', date:'2026-12-09', changes:[
  'Daybreak visual-design rollout, Task Queue (src/views/task-queue.js, ' +
  'memory/plan-daybreak-rollout-2026-12-09.md). Read the whole file before touching anything. ' +
  'Converted 2 of the 4 hand-rolled badge components to StatusPill: TierBadge (T1/T2/T3 maps 1:1, ' +
  'losslessly, onto good/warn/crit -- a 3-step severity scale that was always going to fit) and ' +
  'StatusBadge (10 native status strings across the tasks/feature_requests tables, mapped onto ' +
  'StatusPill\'s 4-tone enum the same way time-off.js\'s own STATUS_TONE does -- in_progress/' +
  '\'in-progress\'->warn, done/completed->good, blocked/declined->crit all keep their exact ' +
  'original color; only the two not-yet-started substates, backlog/idea and ready/planned ' +
  '(previously grey vs. blue), collapse into one muted bucket, since StatusPill has no blue tone ' +
  'and inventing one is out of scope). Left TypeBadge and CategoryBadge as their own hand-rolled ' +
  'pills, deliberately: both are categorical TAG badges, not severity indicators -- TypeBadge is a ' +
  'meaningless-to-force binary (is a Feature Request \'warn\' or \'good\'?), and CategoryBadge\'s ' +
  'whole job is fast visual scanning across up to 15 deliberately distinct hues, which 4 tones ' +
  'would mostly flatten to grey-on-grey. Second structural pass (the "did it actually look ' +
  'different" check from the At-A-Glance write-up): converted the Queue/AI Notes tab bar to the ' +
  'shared UnderlineTabs component -- this exact hand-rolled flat-underline idiom was one of the ' +
  '~15 files PersonBadge.js\'s own UnderlineTabs doc comment named as a future conversion target, ' +
  'and it is visibly different (natural-width left-packed tabs instead of two 50/50-stretched ' +
  'ones). The page header was left on RoutePanelShell as-is -- that shared shell (34 other ' +
  'route:true panels) already gives a two-line title+subtitle header; swapping it for Eyebrow/' +
  'PageTitle is a shared-component change, out of this panel\'s blast radius. No Avatar conversion ' +
  '-- this panel has no per-person rows, only an incidental "submitted by" byline on feature ' +
  'requests, not a fit for a 32px person-identity circle. The existing filter-pill bars (type/' +
  'status/category) were checked against SegmentedPills and CapsuleToggle and left alone -- they ' +
  'already match PanelControls.js\'s own established bordered-pill-with-amber-tint idiom, a third, ' +
  'different pattern PersonBadge.js\'s CapsuleToggle doc comment explicitly keeps separate rather ' +
  'than merging. Presentation-only -- no data-fetching, status-transition, or business-rule changes.',
]}
