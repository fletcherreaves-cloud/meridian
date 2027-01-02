# Daily food count: what the data says, and how to choose the items (2027-01-02, plan only)

**Owner, 2027-01-02:** stores that regularly count top items generally have lower FOB, and it is the DAILY count that
drives results. The McDonald's habit has always been the top stat items and the items with the biggest potential impact.
He asked Mise and Duet to work out which items a daily count should have. Nothing gets built until he says go.

## Can our data prove the daily habit? No, and it does not disprove it
Count dates rebuilt from `eom_snapshots` (several a day from Aug 1, each item's `lastCounted`), service-level read, 26 stores
(Lindsay left out), month-end close days left out, each store's top ten foods by dollars used.
- No store counts its top ten daily. The usual store does it 3 to 4 days a month before the close. Snapshots thin out after
  2026-11-17, so Aug-Oct is the fair window.
- More counting did not go with lower FOB or stat variance, across stores (rank correlation about 0.1) or inside a store.
- So the habit he describes is untested here, because nobody does it. Duet's replay tested a WEEKLY count as a way to catch
  month-end problems, which is a different question.

## Choosing the items (each month Aug-Dec 2026 picked only from the three months before it)
"Avoidable" = what a store loses on a food above what the middle store loses on that food, as a share of use. Drinks,
bulk condiments and ice cream mix are left out because nobody can count them daily or because every store is short.

| List | Share of avoidable dollars it covered |
|---|---|
| Top 5 by dollars used | 35% |
| 4 fixed + 1 of the store's own | 41% |
| Top 7 by dollars used | 39% |
| 4 fixed + 3 of the store's own | 48% |

- Fixed four: 10:1 beef (00005), quarter patties (00006), McNuggets (00407), fries (00004). Match on the first five digits.
- The store's own: the food with the largest average dollars above the middle store over three full months. Leave out ended promotions.

## Short at nearly every store: a recipe or machine question, not a count
Oct-Dec median loss as a share of use: ice cream mix 33%, tea sweetener 37%, sausage gravy 33%, cold foam 32%, Sprite 23%.
A daily count will not fix these. Check the recipe, the yield and the machine setting first.

## Traps
- `qsr_variance_stat.cls` is lower case through October and capitalized after. Compare in lower case. `dol_diff` < 0 is a loss.
- `qsr_fob` has no sales after 2026-11-29. Use `fob_rows` for November on (fractions, not percents).

## Proposed test, by patch (planning approved 2027-01-02; nothing goes to a store until the owner sends it)
The owner wants it run by whole supervisor patches, and is open to more than one. This replaces the earlier six-store idea.
- **Score:** net loss on the store's own five foods as a share of sales, not total stat variance. Total stat variance is
  two to three times noisier (chance alone moves it 0.18 to 0.25 points, 1 time in 20).
- **Chance alone, five-food score, whole patches against the rest (1 time in 20):** one patch 0.100 points, two 0.091,
  three 0.086, four 0.080.
- **Design (owner's idea, 2027-01-02, same day):** all 20 Oklahoma stores count daily Feb 1 to 28, and the seven Florida
  stores are the comparison. Florida joins later, with Oklahoma's results in hand, because the market and the buy-in are
  different. Any six patches against the other two: chance alone moves the gap 0.086 points (1 time in 20), so a pass is
  Oklahoma improving at least 0.09 points more than Florida. If it falls short, Oklahoma counts through March too.
- **Order:** food count in February, slowest rush in March, so no store starts two habits at once.
- **Weak points:** Florida is small and a different market, so one odd month there can hide a win or make one up. Both
  states have to finish their January and February month-end counts or there is nothing to compare. Lindsay is too new to
  score. Three Oklahoma stores already lose almost nothing on their five.
- The leadership plans themselves (names, dollars, PowerPoint) live in a private artifact, never in this repo.
