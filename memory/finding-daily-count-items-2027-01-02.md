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

## Proposed test (not approved yet)
Six stores count their five every day for four weeks; the other stores carry on as they are. Compare month-end stat
variance with each store's own last three months. Chance alone moves that gap by up to about 0.26 points with six stores
(9 times in 10), so a pass needs more than that. A smaller change means running a second month, not calling it a win.
