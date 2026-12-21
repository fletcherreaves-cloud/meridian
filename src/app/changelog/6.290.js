// @ts-nocheck
export default {version:'6.290', date:'2026-12-21', headline:'Time Off shows vacation and PTO as Taken or Scheduled, so preloaded dates read as planned until they arrive.', changes:[
  'Time Off: used days are now split into Taken (the dates have arrived) and Scheduled (approved, still ahead, with the dates). Remaining is unchanged and still means days free to book, so nothing can be booked twice.',
  'Record Vacation: the Already used card is now Taken and Scheduled, with the scheduled dates listed. Recording future dates previews as Scheduled.',
  'My Time Off and the person card show a line under each balance, for example 3.0 taken · 9.0 scheduled (Jul 6 – Jul 16).',
  'Users tab: a small Scheduled note under Vacation and PTO when approved days are still ahead.',
  'Reports: the Balances Detail export (CSV and PDF) has two new columns, Taken and Scheduled.',
]};
