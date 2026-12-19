// @ts-nocheck
export default {version:'6.261', date:'2026-12-19', headline:'Time Off only accounts now open straight into Time Off without loading any of the store data.', changes:[
  'A Time Off only sign-in no longer starts the operational data load at all: no store sales, labor or controls streams, no saved data snapshot, no report or file downloads. Only what Time Off needs is requested: the profile and access rules, notifications, and the Time Off tables.',
  'The Time Off screen, the notification bell, Help and sign-out are unchanged, and usage logging still starts right away. Full-access users start exactly as before.',
  'Measured on a phone profile with a real Time Off only account: about 30 requests and well under 1 MB at startup (was hundreds of requests and tens of MB), and Time Off appears about 0.7 s sooner.',
]};
