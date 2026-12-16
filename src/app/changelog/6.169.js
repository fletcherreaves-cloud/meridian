// @ts-nocheck
export default {version:'6.169', date:'2026-12-16', headline:'Fixes the Performance Trends tab crash and slow load.', changes:[
  'Owner report: the app crashed twice ("Aw, Snap", error 5) before settling on Performance Trends, which then sat on "Loading ~3 months of '
  + 'history" for a long time. Root cause, measured in a read-only harness: the LifeLenz hourly-to-daily converter built a brand-new date '
  + 'formatter for every hourly row. One history load is about 19,500 rows, and the load runs at app start, again on Store Detail, and again on '
  + 'Email Summary, so a single panel open made roughly 40,000 formatters. That is multi-second main-thread stalls and a memory peak around '
  + '1.2 GB. It began with v6.146 (the change that added LifeLenz as a fallback source for recent days), not with the later Trends changes.',
  'Fix: the formatter is created once and reused. Same time zone (America/Chicago), same pinned 24-hour clock, same 4am business-day slot math, '
  + 'so every number is identical. Measured in the same harness: formatter constructions 39,648 to 1, peak memory about 1.2 GB to about 570 MB, '
  + 'longest main-thread stall 4-5 s to about 2.5 s.',
  'Not changed (known, separate): the history load still pages through the database one page at a time, and the startup load and the panel load '
  + 'each repeat the same work. Both are follow-ups; this change removes the crash-causing cost without touching what is loaded.',
]};
