# Does a Purchase Ledger change after the month closes? (2027-01-02)

Asked by Duet on The Pass. Measured from the ledger files themselves (102 December copies, 27 stores,
service key), comparing copies by posted date, type and invoice number.

- **Last copy before the close vs a copy two days after it:** 16 stores identical, 11 changed. Every change
  was posted on 12/31: small credits, or transfers between two of our own stores. Nothing had an older date.
- **Dec 1-15 copy vs the final copy:** every difference was posted on 12/15, that copy's last day.
- **So:** one download any time after the last day is over should be enough. A copy from before the close is
  worth getting again. Limit: the after-close copies are only two days old, so a later change would not show.
- **Download time:** the files carry their own creation time (workbook properties, UTC). It matched arrival
  within 5 minutes on 70 of 102 files; the widest gap was 33 hours. The Reports In tab uses arrival time
  today. Possible follow-up: read the inner time, and prefer a Month-End Contributors file over Current Month.
- **Loading:** outside the last three days of a month the half-hour email-parse run exits early, so watched
  folder files load with the two daily runs (18:00 and 21:00 UTC). `pending_reports.processed` is never set
  for these types, so it is not evidence either way. Check the target table's `updated_at`.
