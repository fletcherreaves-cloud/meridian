// @ts-nocheck
export default {version:'6.240', date:'2026-12-17', headline:'Signing out now clears the data Meridian saved on that computer.', changes:[
  'Signing out wipes the saved data cache on that device, the offline snapshot and every sync marker, so the next person on a shared computer never starts from the last person\'s data.',
  'Your look and layout stay: theme, light or dark mode, panel layout, remembered tabs and usage counting are not touched, and the sign-in itself is cleared by the sign-out as before.',
  'The saved snapshot is now stamped with the user it belongs to. If a different person signs in (the sign-out never ran, an expired session or a closed tab), the old data is discarded and loaded fresh from the cloud.',
  'The same person reopening on their own device keeps the fast path. The first open after a clear is slower, by design.',
]};
