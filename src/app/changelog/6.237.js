// @ts-nocheck
export default {version:'6.235', date:'2026-12-17', headline:'A new or cleared device no longer re-reads weeks of stored reports after loading, which used a lot of memory.', changes:[
  'After sign-in, the app used to read up to 100 emailed or watched reports plus up to 50 manual uploads from the last month on any device that had not seen them, even though the server already reads those same report types into the database. It now skips server-read report types older than a day and a half, and still reads everything newer and every type the server does not read.',
  'Background report reading now yields between files so a large workbook cannot freeze the screen.',
]};
