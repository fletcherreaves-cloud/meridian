// @ts-nocheck
export default {version:'6.272', date:'2026-12-19', headline:'Time Off runs in Oklahoma only for now, and staged people get an editable invite email.', changes:[
  'Time Off is Oklahoma only until a new Settings switch turns Florida on. Florida stores are left out of every location picker, store list and "All"; nothing is deleted.',
  'A staged person\'s card has an Invite email box. Changing it moves the invite, and any approval rules waiting on that person move with it. Placeholder and store-inbox addresses are refused.',
  'On Users, PTO and Holiday have their own Adjust button, the same as Vacation.',
  '"Reports to" on a person\'s card shows the store GM, then supervisor, OM and DO from the org chart. Someone who is both supervisor and OM of a store appears at both.',
  'The Eligibility Worksheet splits start date into Org Start Date and Job Title Start Date, filters by invite status (signed in, invited, not invited), and can sort by newest job title start to spot promotions.',
  'Choosing All stores when inviting someone below owner or admin now saves the list of open stores. Before, it saved no stores, so those people saw nothing.',
  'The nightly backup test no longer flakes: a wrong passphrase is checked end to end, and it never opens as a backup.',
  'Sync Exceptions: Recently actioned has a Clear list button that hides dismissals without undoing them, and Show cleared brings them back. Dismissals now show the person\'s name.',
]};
