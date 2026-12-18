// @ts-nocheck
export default {version:'6.245', date:'2026-12-18', headline:'A day that is only a half-finished upload no longer shows up as a real closed day with false low-sales alerts.', changes:[
  'Found on the morning of 2026-12-18: the evening DAR upload carried a full prior day plus an in-progress current day. Every store had all 96 quarter-hour rows for the in-progress day, but sales stopped at 08:30 and the rest was zero-filled. Once the 4am business day rolled over, that snapshot was read as a finished day: roughly a tenth of a normal day for every store.',
  'That fed the behind-last-year alerts (6 to 8 stores), Today\'s Movers (every store far behind last year) and the "Sales sources differ" badge on At a Glance.',
  'New shared check (src/engine/dar-completeness.js): a closed store-day is partial when its last non-zero sales slot is 2 or more hours earlier than the median close of that store\'s own prior 7 days. With no history it requires the zero-filled grid as evidence and a last sale before 17:00, so a sparse upload is never misjudged. A day that traded to its normal close is never partial, however low its sales were. Today\'s in-progress day is never judged.',
  'Applied once at the loader/fallback layer (the manual DAR tier, the LifeLenz tier, the QSRSoft-basis picker and the manual daily rollup), so every consumer benefits. A partial day falls through to the next source that has it (LifeLenz); if none does, the day is simply absent and the tiles show the last complete day.',
  'Stored data is untouched. The next DAR upload overwrites the day and it reads whole again (tested).',
  'Tests: zero-filled-tail fixtures through the real loader, the real attention feed and the real At a Glance render; they fail without the change.',
]};
