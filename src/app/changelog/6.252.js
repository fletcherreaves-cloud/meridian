// @ts-nocheck
export default {version:'6.252', date:'2026-12-18', headline:'The data badge no longer stays amber after you upload the data it flagged.', changes:[
  'When the morning check is amber and you then upload the Daily Activity Report or Operations Report it flagged, the top-bar badge turns grey and reads "Re-check pending" instead of "Check data".',
  'The popover keeps the morning findings and adds one line saying what arrived after the check and when, plus that Claude re-checks at 3:30 PM CT or can be asked to re-run.',
  'A red check stays red, hourly LifeLenz updates never count as an upload, and a newer check from Claude always replaces this.',
]};
