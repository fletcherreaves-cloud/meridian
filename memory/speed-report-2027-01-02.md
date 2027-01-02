# Speed report (RISE trial), v6.374

Owner go 2027-01-02. His login only, behind its own switch (`user_settings` key `speed_report`, off until he turns it on from the front page). Stop at a preview; the next report waits until he has used this one for ten workdays.

- Screen `src/views/speed-report.js`, numbers `src/engine/speed-report.js`, reads `src/lib/speed-report-data.js`. All new files. The only edit to an existing screen is `src/views/front-page.js` (link, switch, exports). Time Off loads none of them.
- One measure: order to food, parked cars out, averaged by car; the picks' own weeks and targets. 78 of 78 saved store/rush numbers match today's picks; the other three are Lindsay, whose pick saves no numbers until it has four weeks. It uses the same three weeks the pick names.
- It never makes a pick. "Matters most" is the front page's first store. The suggested move points back to the store's own pick.

## Earlier weeks
`speed_rush_history`: 4,458 rows, weeks of 2025-10-06 to 2026-11-09, loaded once through the approved QSRSoft connector (Service Time Statistics, peaks, weekly). The picks and their grading never read it, and a test guards that. Check before loading: the same five calls also returned Nov 16 to Dec 21, and all 486 rows equal `speed_rush_weeks` on all seven fields. Ponce de Leon starts 2026-03-09, Lindsay 2026-11-16.

## When a change counts as real
Four normal weeks against the four before, rolled through Oct 2025 to Dec 2026, 333 store-stretches per rush. Nine in ten stay under:

| | store against itself | that change against the other stores' |
|---|---|---|
| Breakfast | 25 s | 22 s |
| Lunch | 31 s | 27 s |
| Dinner | 40 s | 38 s |

On the first day 5 of 81 squares read better, 4 worse, 69 not clear, 3 no history.

## People short or extra
`lifelenz_dar.total_hours_ideal_variation` is people who worked less LifeLenz's ideal, per hour. Below zero is short. Checked against Duet's separate read for three stores, Tue to Thu: the same to a tenth. Hours flagged `missing_actuals` are left out. It starts 2026-11-16, so it has no trend. It goes with slow rushes, which is not proof of a cause.
