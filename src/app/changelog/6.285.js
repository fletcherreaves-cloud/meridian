// @ts-nocheck
export default {version:'6.285', date:'2026-12-20', headline:'Time Off admins get a Record Vacation screen to look someone up, see the vacation days they have left, and record the dates they take.', changes:[
  'Time Off: new admin tab "Record Vacation", next to Users and behind the same admin gate. Search a person by name, pick the year, and the screen shows their Remaining, Granted and Already used vacation days plus every vacation entry on record for that year.',
  'Enter First day and Last day; Days fills in at 5 per full week plus up to 5 leftover days (a full week off is 5 days, a Sat-Sun absence is 2), and the admin can type over it in quarter days. A plain sentence shows what will be recorded and the days remaining after.',
  'Saving uses the same path as the Users tab "Log Partial Day": the entry is created and approved, which takes the days off the balance, writes the audit log, shows it on the Team Calendar and Reports, and notifies the employee. An entry over the remaining days is blocked with a note to add days with Adjust first, and dates that overlap existing vacation get a warning.',
  'Each entry has a Remove button with an on-screen confirm. Removing an approved entry cancels it and the days go back to the balance.',
  'Time Off name searches ignore accents: typing "Zukarr" finds Zükarr. This applies to every name search box in Time Off (Record Vacation, Users, reports, the audit log, merge duplicates and the add-user roster hint), and the accented spelling still works.',
]};
