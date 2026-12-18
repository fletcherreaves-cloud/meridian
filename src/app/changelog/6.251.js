// @ts-nocheck
export default {version:'6.251', date:'2026-12-18', headline:'The waste export by time now loads, so waste shows the day, the time and who entered it.', changes:[
  'The QSRSoft Waste export grouped by time (one row per entry: when, who submitted, raw, completed or promo, source, dollars) drops in the watched folder or Data Manager and lands in its own table, one store per file. A re-upload replaces the days it covers; a newer report for an overlapping range wins.',
  'The EOM Waste Analysis window gains a compact card for the selected stores and month: waste dollars by day split raw, completed and promo, entries and dollars by who submitted, and entries by where they were entered.',
  'Entries made before 4am count on the previous business day, matching how QSRSoft files them. The file own day and total rows are used as a self-check on every parse.',
]};
