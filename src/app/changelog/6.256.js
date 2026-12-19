// @ts-nocheck
export default {version:'6.256', date:'2026-12-19', headline:'Signing out now wipes everything Meridian saved on that phone or computer, so the next person starts clean.', changes:[
  'Signing out clears the saved data on that device: the offline snapshot, every sync marker, and the saved-session copy. Anything still being saved at the moment you sign out is cancelled, not finished afterwards, so nothing of yours can reappear for the next person.',
  'The same wipe runs for the Time Off-only app, when an admin forces a fresh sign-in, and when a session expires. The next person also starts with no leftover loaded data in memory, so each panel fetches their own.',
  'A file shared into Meridian from another app and not yet opened is removed on sign-out. Per-person choices (Time Off notification settings, pinned and recent reports, feature-request votes) are cleared too. Theme, layout and other look-and-feel settings stay.',
  'The saved snapshot is stamped with the user it belongs to. If a different person signs in (the sign-out never ran), the old data is discarded and loaded fresh from the cloud. The same person reopening on their own device keeps the fast path.',
]};
