// @ts-nocheck
export default {version:'5.960', date:'2026-12-06', changes:[
  'Time Off > Admin > Users & Balances > "+ Add User Manually": the Owner role option is now ' +
  'labeled "Owner / Operator" instead of "Owner / Developer" (owner ask: two different meanings ' +
  'of "owner" need to stay distinct -- this modal is the one invite path for someone who never ' +
  'appears in a LifeLenz/QSRSoft roster, most likely a real business owner/operator, not Fletcher ' +
  'the app\'s literal owner/developer). The value sent to profiles.role is unchanged.',
  '"App access" renamed "Account Access Type" (label only -- the real panel-access lockdown ' +
  'mechanism underneath is unchanged). New, separate "Time Off Admin" toggle actually grants ' +
  'Time Off Admin status on invite now (answering the owner\'s own question: "would this be ' +
  'judged based on role selection? -- no, it never was, and there was no way to set it at invite ' +
  'time either"). Independent of Account Access Type -- either can be combined with either.',
  'Store / scope on that same form now uses the multi-select location picker (same one visit-' +
  'readiness.js already ships) instead of a single hierarchical pick, so an arbitrary combination ' +
  'of stores that doesn\'t line up with any existing State/Patch grouping can be assigned directly.',
  'Team Calendar: an approved request renders as a solid filled pill (unchanged); a pending one ' +
  'now renders as a dashed outline in the same bucket color, so status reads at a glance on the ' +
  'grid itself, not just after opening the day. Added an Approved/Pending legend pair.',
  'Person drill-down modal: the header used to show a bare "—" for anyone with no Time Off ' +
  'account yet (role is null there), even though their real LifeLenz job title was on hand the ' +
  'whole time -- now falls back to it. Added a Job title / Location / Reports to info line (the ' +
  'reporting chain via the same staff_assignments-backed whoOversees() oversight check every ' +
  'Approvals/oversight gate already uses). Reworded "Account & sync (admin only)" to "LifeLenz ' +
  'Roster Sync" with its own explicit "Visible to admins only" line, answering the owner\'s own ' +
  '"what does that mean" -- the old label said neither what it held nor why.',
]}
