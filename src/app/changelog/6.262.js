// @ts-nocheck
export default {version:'6.262', date:'2026-12-19', headline:'Time Off data gets its own encrypted nightly copy, kept for a month, plus a restore drill that proves a copy can be brought back.', changes:[
  'A nightly job copies every Time Off table, plus panel access overrides, pending invites and the profile fields Time Off uses, into one encrypted file in a private storage bucket. The newest 30 copies are kept and older ones are deleted.',
  'The copy is encrypted with a passphrase only the owner holds. If the passphrase is missing the job fails instead of writing anything unencrypted. Nothing is stored on GitHub and the job log shows only table names and row counts.',
  'Profiles are copied with only the fields Time Off needs. Time Off PINs, phone numbers and anything outside Time Off are left out.',
  'A restore drill (run by hand or from GitHub) downloads the newest copy, decrypts it, restores it into a separate scratch area, checks every table against live by row count and checksum, then removes the scratch area. It never writes to the live tables.',
  'This sits alongside the database host\'s own daily backups, which restore the whole database at once and are kept for 7 days. This copy can bring back Time Off on its own, reaches back 30 days, and opens with standard tools.',
]};
