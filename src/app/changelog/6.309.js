// @ts-nocheck
export default {version:'6.309', date:'2026-12-22', headline:'The upload summary shows which dates and how many stores each file loaded.', changes:[
  'Daily reports (Daily Activity, Labor Analysis, Operations Report) used to show only a dash in the upload summary. They now show the dates and store count that loaded, such as "Dec 22 · 27 stores", so a file with too few stores stands out.',
  'Only what loaded is counted. If some days have fewer stores than others, it shows the range, such as "1-27 stores a day".',
  'Time Off: the 8am admin summary, the Monday coverage email, invite reminders and approval escalation now start from an on-time timer instead of one that was running hours late.',
]};
