// @ts-nocheck
export default {version:'6.177', date:'2026-12-16', headline:'Time Off: remove staged invites one at a time or all at once.', changes:[
  'Time Off, Invite Status: every invite that is staged but not yet accepted now has a Remove button. It asks Remove or Keep on the row first, so a stray click does nothing.',
  'New "Remove all staged, not sent" button clears every invite that has been staged but never emailed, after a one-step confirmation that says nobody has been emailed. Invites already emailed and accepted accounts are never touched by it.',
  'Removing a staged invite discards the role, store access and grant staged for that address. It cannot be undone, but staging the person again restores it. Only owners and admins see the controls, matching who the database lets delete them.',
]};
