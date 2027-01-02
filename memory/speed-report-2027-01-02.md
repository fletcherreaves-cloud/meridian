# Speed report (RISE trial), v6.374

Owner go 2027-01-02. His login only, behind its own switch (`user_settings` key `speed_report`, off until he turns it on from the front page). Stop at a preview; the next report waits until he has used this one for ten workdays.

- Screen `src/views/speed-report.js`, numbers `src/engine/speed-report.js`, reads `src/lib/speed-report-data.js`. All new files. The only edit to an existing screen is `src/views/front-page.js` (link, switch, exports). It also uses the shared Location button as is. Time Off loads none of the new files.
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

On the first day 5 of 81 squares read better, 4 worse, 69 not clear, 3 no history. Nine of 78 is about what ordinary swing gives by itself, so a pass is a reason to look again in four weeks. It is not proof, and the words say so: "Moved more than usual next to the other stores... It could still be chance, so check the next four weeks."

## Three map views and the Location button (owner ask 2027-01-02)
One function, `square()` in the engine, feeds every square. The map opens on Against target, which did not change, and the sort order is the same in all three.
- **Own trend**: the same change Evaluate uses. 78 of 81 squares; Lindsay has none. A square gets a color and the word slower or faster only past the first column above (10 of 78 on the first day). Evaluate uses the second column, so the two can differ: Holdenville dinner is 38 faster, unmarked on the map, and better than usual next to the other stores.
- **Last year**: plain seconds in one color, no verdict, because the limits were measured on own trend only. 75 of 81; Lindsay and Ponce de Leon have none.
- No earlier weeks says "Too new", never zero. If the earlier weeks fail to load, squares show a dash and the page says so, so no store is called new by mistake.
- Switching the map also switches "Compare it with" to match, so the square and the reason show the same number.
- Location is the shared button, `mode: 'store'`. One store shows its three rushes and its one row in Every number. The headline, and "the other stores", still mean every store.

## People short or extra
`lifelenz_dar.total_hours_ideal_variation` is people who worked less LifeLenz's ideal, per hour. Below zero is short. Checked against Duet's separate read for three stores, Tue to Thu: the same to a tenth. Hours flagged `missing_actuals` are left out. It starts 2026-11-16, so it has no trend. It goes with slow rushes, which is not proof of a cause.
