// @ts-nocheck
export default {version:'6.226', date:'2026-12-17', headline:'Sync Now on the Daily Activity Feed reloads the data for real, and the date picker follows the business day.', changes:[
  'Daily Activity Feed: after Sync Now, the screen said fresh data had loaded even when nothing was re-read, because a 30-minute "fetched recently" timer skipped the reload. Sync Now now always reloads.',
  'The date picker and Sync Now use the business day (4am to 4am) instead of the calendar day, so between midnight and 4am they still show the day being traded.',
]};
