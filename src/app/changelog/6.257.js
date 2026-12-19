// @ts-nocheck
export default {version:'6.257', date:'2026-12-19', headline:'Time Off-only accounts stay Time Off-only, even when new screens are added later.', changes:[
  'A Time Off-only person is now marked with one restriction that does not depend on a list of screens. They see the Time Off panel and nothing else, including screens added after the restriction was set. Before, a screen added later could quietly give them the full app.',
  'The existing per-screen rules are still written alongside it, so nothing changes for accounts already set up. Admin and owner accounts are never restricted.',
  'Inviting someone as Time Off only now saves the restriction on the server before any sign-in link is sent, instead of a moment after from the inviter\'s browser, so a first sign-in cannot land on the full app. This part needs the invite service to be redeployed.',
  'Admin > Users shows a person as locked to Time Off only when they carry the new restriction.',
]};
