# Food cost rule-outs and the district list (stage 1), 2027-01-01

Owner go: "Start stage 1" (2026-12-31). Engine `src/engine/food-cost-screen.js`, view `src/views/food-cost-screen-view.js`,
wired in `src/views/eom-dashboard.js` behind the `ownerPreview` prop (App.js passes `isDeveloper`, off while View-As is on).

## What it does
1. **Rule-outs.** Before the full report calls out an item of $100 or more, it compares it with the same store's prior three months.
   Old and new item numbers are joined on the first five digits. Within $100 of its own usual, same direction: set aside. Last month
   off the other way: set aside as a count correcting itself. Short $25+ at 18+ stores in 6 of the last 7 months: set aside and on
   the district list, unless this store is $100+ off its own usual. Missing or half-loaded history, or an item still to count: "not
   sure yet". Everything left is a question, never a cause. Every set-aside item keeps its reason.
2. **District list.** "Short almost everywhere" in the Scans menu. Grouped by how many stores run the item right (within 10% of
   expected use over the window). A store needs three months on file to be counted. Dollars are book numbers, not proven loss.

Only the owner sees either one. Glance, Start here, Patterns, store messages, shared links, recaps and everyone else's full report
do not use the screen; with no screen passed, `runDiagnosis` and `formatDiagnosisReport` give what they gave before.

## Measured (service key, `qsr_variance_stat`, read-only)
Replay of August to November, each month graded against the next one:

| Group | Items | Same way next month | Reversed |
|---|---|---|---|
| Every flag of $100+ | 2,592 | 70.6% | 5.4% |
| "Nothing to recount" (own usual + everywhere) | 1,673 | 85.3% | 1.4% |
| Kept as a question | 736 | 50% | 9.1% |

The agreed bar was 80% or better and 2% or less. By month the reversed share was 1.0, 1.1, 2.2, 1.3: October alone is over the bar.

December: the middle store goes from 23 flagged items to 5 questions. **An earlier estimate of 3 was wrong**: it dropped
every item that is short everywhere, even at a store far past its own usual, which the agreed rule keeps. Most left: 17 (5985).
Two stores are all "not sure yet": 6178 (not counted yet) and 44689 (under three months of history).
All 646 December items matched the variance table to the cent, and no item of $100 or more was missing from the page.

District list for December: 36 items, 17 / 13 / 6 (none or one store right / some / most).

## Not built (not part of this go)
Saved case list, follow-up dates, "I recounted this" buttons, a weekly item, telling a store an item is short everywhere, any AI
step, cash, anything outside food cost.
