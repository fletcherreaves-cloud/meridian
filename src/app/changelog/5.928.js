// @ts-nocheck
export default {version:'5.928', date:'2026-12-06', changes:[
  'Time Off: finished buttoning up the whole build to the new visual-design language across every ' +
  'remaining screen -- My Time Off, Approvals, Sync Exceptions, Approval Routing, Blackout Dates, ' +
  'and Grant & Carryover (only Admin Users + Approvals\' avatars had this from the earlier pass).',
  'My Time Off: a segmented Vacation/PTO toggle showing each bucket\'s live available-days count, ' +
  'a "Current balance -> If approved" preview that updates as you pick dates, and a numbered ' +
  'approval-chain stepper (You, then each real approver in order, by name/role) so you see who ' +
  'will review a request before you send it -- same resolveApprovalChain() the submit path uses, ' +
  'just read ahead of time. "My requests" rows now use the shared StatusPill + a date chip.',
  'Approvals: a Pending approvals / Off this week KPI row (both real counts off data already ' +
  'loaded, no new query), check/x icon-buttons, and a blackout-conflict treatment -- a pending ' +
  'request whose dates fall in an active blackout window gets a warn-tone card, names whoever ' +
  'else is off the same dates (visible to the approver only, per this panel\'s existing privacy ' +
  'design), and offers "Override & Approve" when the viewer\'s role meets the window\'s own ' +
  'requires-level, or a plain explanation when it doesn\'t.',
  'Sync Exceptions: eyebrow+title header with a real "Last compared" timestamp (the change log\'s ' +
  'own most recent detectedAt, or "today" in snapshot mode -- never a fabricated time), each ' +
  'section as a bordered card with a count pill and a real Name/Store/Why-listed grid-table.',
  'Approval Routing: the scope selector is now the shared SegmentedPills component, and each ' +
  'store/person/org chain renders as numbered circles connected by a line (Avatar + name + role + ' +
  'escalation window per step) instead of a flat text list -- Mass Edit stays out of scope (would ' +
  'need new batch-write UI; saveTimeOffApprovalRoutingRow already supports one row at a time).',
  'Blackout Dates: card wrapper + a real Dates/Scope/Reason/Requires grid-table (StatusPill for ' +
  'the override-level column) in place of the old plain-text list; Grant & Carryover: now exposes ' +
  'the grant-date (month+day) and new-hire-proration fields src/lib/supabase.js\'s ' +
  'loadTimeOffPolicies/saveTimeOffPolicies already round-tripped but the form never surfaced, plus ' +
  'the carryover-cap input and a SegmentedPills carryover-rule/proration picker.',
  'New shared components in src/components/PersonBadge.js: SegmentedPills, StepCircle, DateChip, ' +
  'IconButton -- reused across all of the above rather than re-derived per screen.',
  'Found and fixed a real pre-existing bug while doing this: this file\'s own Banner component was ' +
  'written as a genuine React component (destructuring `children` off its props object), but every ' +
  'call site in the file invokes it the same (props, ...children) way card()/div() use -- so ' +
  '`children` was always undefined and EVERY banner in this panel (including ones shipped before ' +
  'this pass) rendered as an empty colored box with no message. Measured directly in a running dev ' +
  'server. Fixed the function signature to support both calling conventions; regression test added.',
]};
