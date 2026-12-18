# Finding: a zero-filled in-progress DAR snapshot of a CLOSED day was read as a real day (v6.245, 2026-12-18)

## Symptom (owner, morning of 2026-12-18, phone)
6-8 stores showed behind-last-year / missing-sales alerts, At a Glance showed "Sales sources differ"
at about 18%, and Today's Movers had every store far behind last year.

## Measured cause (read-only, service role)
`dar_rows` for the just-closed business day held all 27 stores x 96 quarter-hour rows, but sales
stopped at 08:30 and the tail was zero-filled. Rows were written by the owner's evening DAR upload
(a full prior day plus an in-progress current day). `qsr_dar_manual` mirrored it. `ops_sales_daily`
and the emailed streams only reached the day before. After the 4am business-day rollover the day was
closed, but the manual tier of `withDarAutoFallback` (and `_pickQsrBasisByStoreDay`, and
`aggregateDarManualDaily`) used it as a complete day: about 9-17% of a normal day per store.
This is the CLAUDE.md trap "`count(hour_slot)==24` does not detect an in-progress day": the hours are
zero-filled, not absent.

## Rule chosen (src/engine/dar-completeness.js)
A CLOSED store-day (dt < current 4am business date) is partial when its last non-zero-sales slot is
>= 120 min earlier than the median last-non-zero slot of that store's prior (up to 7) days in the same
row set. Fewer than 3 prior days: use a remembered per-store baseline from an earlier wider read
(`_closeBaselines` in supabase.js); failing that, an absolute floor that ALSO needs the zero-filled grid
as evidence (last sale before 17:00 and zero rows >= 4h past it), so a sparse fixture/upload is not judged.

Why one last-slot signature and not "sales < 50% of the same-weekday median": a zero-filled tail is the
fingerprint of a truncated snapshot. A sales-ratio test also fires on real collapses (storm, outage, a
bad day) which are exactly what the alerts exist to show, and on low weekdays/holidays. A day that traded
to close can never trip the last-slot test. Known cost: a store that really closes 2h+ early reads as
partial and falls through to the next source (safe direction). A fully zero day is a closed store, not partial.

## Where applied (once, at the loader/fallback layer)
- `_loadManualDarShaped` (dar_rows manual tier, used by every `withDarAutoFallback` caller incl. the
  qsrBasis path behind `ds.qsrActSummaryRows`)
- `withDarAutoFallback` LifeLenz tier and its final merged output (non-qsrBasis readers)
- `_pickQsrBasisByStoreDay` (both legs)
- `aggregateDarManualDaily` (feeds `ds.darManualDailyRows`, the last-resort leg of the sales/gc chains and vs-ly.js)
Partial day -> next source that has it (LifeLenz) -> otherwise absent, so metric-source/vs-ly chains fall
to the next leg and Movers anchors on the last complete day.

Consumers that benefit with no edits: behind-LY / guest-count alerts (`useAttentionFeed` via `matchedVsLY`),
Today's Movers, the "Sales sources differ" badge, Net Sales / GC tiles, Leaderboard, This-Week projection actuals.

## Deliberately NOT changed
- Stored rows (the owner's next upload overwrites the day; re-upload path tested to read whole).
- `ds.darRows` (raw `dar_rows`, ~8 hourly panels read it directly: Hourly Performance etc.). Those show
  hourly shapes honestly with their real slots; not totals. If one of them ever sums it into a day figure
  it should go through the same helper.
- Today's in-progress day.

## Tests
`src/__tests__/dispatch-dar-partial-closed-day-2026-12-18.test.js` (real loader -> real `useAttentionFeed`
-> real `AtAGlance`; 4 of 9 fail with the fix reverted, reproducing the badge, Movers and alert symptoms) and
`src/__tests__/dar-completeness-rule-2026-12-18.test.js` (rule unit tests).
