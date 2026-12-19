// @ts-nocheck
export default {version:'6.273', date:'2026-12-19', headline:'Everyone with a Time Off account shows in Users again, and there is a new OM filter.', changes:[
  'Recently actioned: Clear list failed for dismissals made by a different admin, because the audit log named that admin instead of the person clicking. Hide and unhide are now logged under whoever clicked.',
  'If clearing is refused, the card shows the reason instead of doing nothing.',
  'Users was missing everyone who already had an account. The account list asked for a field signed-in users could not read, so the whole list failed; that field is now readable.',
  'Admin accounts are listed in Time Off like any other employee, and a Time Off super admin can see every account in the organization.',
  'New OM (Ops Manager) filter in Users, matching the operations managers named in the org map.',
  'A Time Off super admin can also edit account roles, stores and titles from Time Off. They cannot make anyone an admin or owner, change their own role, or change an admin or owner account.',
]};
