// @ts-nocheck
export default {version:'6.337', date:'2026-12-30', headline:'Time Off: blackout dates now block, and passwords follow one simple rule', changes:[
  'Blackout dates block. Unless you allow overrides on one, nobody can request, approve or record time off on those dates. The database enforces it too, so it holds from email links and every screen.',
  'Each blackout has an "Allow overrides" choice in Settings, off by default. Turn it on and pick the exact people who can override that one. Employees can then still ask, with a warning, and only the people picked can approve. The Blackout Dates list shows who they are.',
  'An approver looking at a blacked-out request sees who can override it, and can always deny it.',
  'Passwords: at least 8 characters with at least one letter and one number. Nothing else is required, and using the same password again is fine.',
  'Time Off super admins can tap "Require new password" on a person in Users. That person chooses a new password the next time they open the app.',
]};
