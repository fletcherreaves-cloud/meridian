// @ts-nocheck
export default {version:'6.203', date:'2026-12-17', headline:'The workbook Settings tab now reads percent cutoffs at the right size, and stops at the end of its table.', changes:[
  'The Settings tab stores a cutoff typed as a percent (for example half a point) as a percent-formatted cell. The reader took that cell\'s raw value as points, which made every percent cutoff a hundred times too tight. It now reads a percent-formatted cell as points and a plain number (TPPH) as written.',
  'The reader stops at the first blank row under the table, so the numbered instructions further down the tab are no longer read as metrics. Unexplained % is now recognised and scored in points.',
  'Cutoffs from the January 2027 workbook already uploaded are loaded from that stored file; the upload came in before the reader existed.',
]};
