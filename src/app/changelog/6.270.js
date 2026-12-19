// @ts-nocheck
export default {version:'6.270', date:'2026-12-19', headline:'Time Off approval chains can be set up before people sign in, and nobody approves their own request.', changes:[
  'Teams is back in Time Off Settings. A rule can now name someone who has not signed in yet; it shows as "Starts at first sign-in" and turns on by itself the moment that person first signs in.',
  'Until a rule is live, requests fall through to the next live rule or the org-wide default, so a waiting rule never leaves a request without an approver.',
  'Nobody is routed to approve their own request. A GM on their own store chain skips straight to the next approver.',
  'Coverage Gaps and approver suggestions count only rules that are live.',
  'Job title is editable on a staged person\'s card. A GM title makes them a GM and shows that title\'s benefit guide; their allotments stay as set until changed.',
  'Narrowing Users by state, patch or store keeps supervisors and Office people: they count toward the stores they cover, and Office people with no stores count as Oklahoma.',
  'Staged people with a placeholder or store-inbox email show "Needs a real email" and are left out of invite waves until it is fixed.',
]};
