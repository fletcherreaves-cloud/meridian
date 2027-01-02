# Supervisor recap notes (v6.365)

Owner, 2027-01-01: "yes, build it in" (the December recap notes had been written by hand). End of Month, "Supervisor recap notes" button near the top of the page (also in the Reports menu), owner only
(`ownerPreview`, same gate as the screened food cost report). Drafts only: there is no send path in `supervisor-recap.js` or `supervisor-recap-view.js`, and a test holds that.

- Engine: `buildSupervisorRecaps` in `src/engine/supervisor-recap.js`, pure. It reads `screenStore` (what is different from what the store always does), not the raw variance list.
- Rules carried over from the hand-written notes: three things per store, each item once, cases before dollars, every line says what, what to do and when it is done,
  one true good thing or none, no cash, toys only ever "left to count".
- Two items with the same thing to do share one line. Less than $50 from its usual is not worth a line.
- Last month off the other way by 70 to 140% of this month = a correction, not a loss.
- `findSwaps`: short here and over there by the same cases. With a transfer on file it asks whether the cases ever moved. With none, it asks only when exactly one store in the
  same state fits; two possible stores is a coincidence, not a lead.
- A store with no past months (Lindsay) names its biggest differences and says it is too soon to know what is usual.
- Edits save per supervisor and month in the owner's own `user_settings` row (`eom_recap:<month>:<supervisor>`), so one failed load can only ever touch one note.
- Left to count comes from `openItems` in `eom-levels.js`, now shared by the report, the screened view and these notes.

Checked against December's real numbers and the hand-written notes: same results and targets, same transfer finding, close to the same left-to-count list (a few items were counted after the hand-written notes). The hand-written notes still know more in
places (old and new item numbers that should be one item, a holiday cup count date, two transfers on one day).
