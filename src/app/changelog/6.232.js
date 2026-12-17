// @ts-nocheck
export default {version:'6.232', date:'2026-12-17', headline:'Home no longer spikes memory while loading, which was crashing the page to white on phones.', changes:[
  'The calendar-event impact calculation re-ran on every data refresh and created over a gigabyte of short-lived data each time. It now uses plain numbers instead of dates, and reuses its result when the underlying data has not changed. Results are identical.',
  'The pattern scanner on Home and the weekly projections no longer start while data is still arriving. They wait until Home has settled, so they no longer stack on top of the loading work.',
]};
