# One move a day, step 2: one saved list, speed by rush (2027-01-01)

Owner go 2027-01-01: one saved list behind the cards, one speed pick per store each morning, visible only to him.
The wider plan and his answers: `memory/plan-one-move-redesign-2027-01-01.md` (arrives with the GM Messages change).

## What runs
- `scripts/qsrsoft-mcp-pull.mjs`, after its daily totals are saved, calls `scripts/lib/speed-rush-pull.mjs`. Same job, same
  sign-in: the token changes on every use, so a second job would lock the first one out.
- Two requests to QSRSoft's own connector (Service Time Statistics, `peaks`): by day into `speed_rush_days` (is the week all in?)
  and by week into `speed_rush_weeks` (the numbers the pick uses, so they match the report).
- `src/engine/speed-pick.js` holds the rule (`speed-1`, written out at the top of the file). One row per store per morning goes in
  `one_move_picks`, which refuses changes and deletes. Store answers, later, go in their own table beside it.
- `one_move_settings.enabled = false` stops new picks and hides the list. Nothing is deleted.
- Backfill: run the workflow with `rush_weeks` raised.
- Screen: `src/views/speed-pick-block.js`, at the top of DT Speed of Service, for the developer admin login only.

## Measured
- Why weekly numbers are asked for instead of added up from days: cars matched 486 of 486 store-rush-weeks (Nov 16 to Dec 27),
  but car-weighted seconds were off by more than half a second on 7 of them and by 3.4 on the worst. QSRSoft averages on more
  detail than it shows by day.
- Access acted out as real roles and rolled back before the tables were made: developer reads all four; admin, vp, do, area
  supervisor, gm and office staff read nothing; signed out is refused; nobody signed in can add or delete a pick; the server
  cannot change a saved one.
- Replay for the morning of Jan 1: 24 picks (21 dinner, 1 lunch, 2 breakfast), 2 close to target, 1 store short of four weeks.

## Changed after the reviewer's check (v6.366)
The picks themselves do not change: replayed for Dec 14, 21 and 22 and Jan 1 and 2, 27 of 27 stores gave the same answer each time.
- A day other stores have and this one does not, older than yesterday, is saved as `day-missing` (closed early, or never reported)
  and says so with the day and rush. It is no longer called late. The pick before the gap is remembered.
- The hourly look-back asks for missing rushes only from 4 to 11 AM Central, so a store that closed early is not asked about all day.
- A store short of four weeks shows its worst rush so far beside its name.
- "What grows": slowest third of the same days against the fastest third. On the 24 picks of Jan 1 it is a different part from the
  longest one at 3 stores (38609, 43380, 43701), and halves instead of thirds name the same part 24 of 24 times. It is a pattern,
  not a cause, and the screen says so. Picks saved before this keep their old line, because a saved pick is never changed.

## Done when (agreed with the owner's reviewer)
One full week of 27 stores by 3 rushes matches the report 81 of 81; two normal weeks of picks graded a week later with 8 in 10
still at least 10 seconds over; late numbers show as late; a second login cannot see it on the live site; Time Off passes every
check before and after; the owner has used it and says keep going. Then stop and show him before step 3, the new front page.

## How the picks are graded (owner's decision, 2027-01-02, before any results)

- **Test:** the share of rushes still 10 or more seconds over target the next week, picked against left alone. Both weeks
  counted together: Jan 4-10 and Jan 11-17, 2027. Result posted Monday, Jan 18.
- **Pass:** picked rushes are still slow at least **15 points** more often than the ones left alone.
- **Why 15:** about half the gap in the replay (80% against 51% over 12 normal weeks; picked was higher in 11 of 12).
  It replaces "8 in 10 picks still slow", which a bad week would pass by itself.
- **If it falls short:** fix the picks before anyone besides the owner sees them.
- **Limits:** it shows the picks point at the right rush, not that working on them helps. The two weeks hold mostly the same
  picks, so it is closer to one test than two.
- **Don't reuse it once stores see the picks.** A store that fixes its rush would count against the pick. That stage needs a
  test that asks whether the rush got faster.
- The pick rules stay as they are until the result is posted.
