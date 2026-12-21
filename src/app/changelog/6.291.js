// @ts-nocheck
export default {version:'6.291', date:'2026-12-21', headline:'Sync Exceptions now suggests who each listed person most likely already is, and says why.', changes:[
  'Time Off > Reports > Sync Exceptions: a new Suggested match column names the most likely existing login, staged invite, or (for someone flagged inactive) active LifeLenz record elsewhere, with the reason: same LifeLenz id, same email, same name at the same store, or same name at a different store (marked as a weaker match). Otherwise it says No likely match.',
  'When more than one person matches the same way, the column says so instead of picking one as if it were certain. Placeholder LifeLenz emails and store inboxes do not count as a match.',
  'Suggestions only. Nothing is merged, linked or dismissed from this column; Match to existing user, Dismiss and Invite work as before.',
]};
