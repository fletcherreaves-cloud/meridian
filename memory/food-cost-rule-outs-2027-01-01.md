# Food cost rule-outs and the district list (stage 1), 2027-01-01

Owner go: "Start stage 1" (2026-12-31). Engine `src/engine/food-cost-screen.js`, view `src/views/food-cost-screen-view.js`,
wired in `src/views/eom-dashboard.js` behind the `ownerPreview` prop (App.js passes `isDeveloper`, off while View-As is on).

## What it does
1. **Rule-outs.** Before the full report calls out an item of $100 or more, it compares it with the same store's prior three months.
   Old and new item numbers are joined on the first five digits. Tested in this order:
   - Not counted yet, or fewer than three past months on file: "not sure yet".
   - Short $25+ at 18+ stores in 6 of the last 7 months, or $50+ the same way in two of the three months. Both also need all three
     months to run the same way as this one and to be within $100 of the store's own average: set aside.
   - Soft drinks that net out near the store's usual: set aside together.
   - Last month off the other way by at least half as much: a question that asks for a recount.
   - All three months the same way ($50+ in two) and now $100+ nearer to right than usual: set aside as closer to right.
   - Anything else: a question, never a cause. Every set-aside item keeps its reason.
2. **District list.** "Short almost everywhere" in the Scans menu. Grouped by how many stores run the item right (within 10% of
   expected use over the window). A store needs three months on file to be counted. Dollars are book numbers, not proven loss.

Only the owner sees either one. Glance, Start here, Patterns, store messages, shared links, recaps and everyone else's full report
do not use the screen; with no screen passed, `runDiagnosis` and `formatDiagnosisReport` give what they gave before.

## Measured (service key, `qsr_variance_stat`, read-only)
Replay of August to November, each month graded against the next one:

| Group | First version | With the three fixes |
|---|---|---|
| Every flag of $100+ | 2,592, same way 70.6%, reversed 5.4% | same |
| Set aside | 1,673, 85.3%, 1.4% | 1,713, 86.5%, 1.0% |
| Kept as a question | 736, 50%, 9.1% | 789, 41.4%, 13.4% |
| Of those, asks for a recount | none | 122, 16.4%, 32.8% |

The agreed bar was 80% or better and 2% or less. By month the reversed share is now 0.5, 1.1, 1.3, 1.0 (it was 1.0, 1.1, 2.2, 1.3).

**The three fixes came out of a second reviewer's replay of the first version, on the same months they were tested on.** They will
look good there by construction. January 2027 is the fair test.
1. A count that swings back after last month is a recount question. The first version set it aside as "correcting itself", and a
   third of those swung again.
2. An item running its usual way but $100+ closer to right is set aside. 106 graded, none reversed.
3. "Runs this way" needs all three months the same way, not two of three.

December: the middle store goes from 23 flagged items to 6 questions (5 in the first version, 167 in all, 25 of them recounts).
**An earlier estimate of 3 was wrong**: it dropped every item that is short everywhere, even at a store far past its own usual.
Most left: 18 (5985). Two stores are all "not sure yet": 6178 (not counted yet) and 44689 (under three months of history).
All 646 December items matched the variance table to the cent, and no item of $100 or more was missing from the page.

District list for December: 36 items, 17 / 13 / 6 (none or one store right / some / most).

## Not built (not part of this go)
Saved case list, follow-up dates, "I recounted this" buttons, a weekly item, telling a store an item is short everywhere, any AI
step, cash, anything outside food cost.
