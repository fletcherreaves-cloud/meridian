# 2027 yearly targets: first load (2026-12-16)

The owner uploaded the corrected 2027 targets workbook through the app on 2026-12-16 and approved
the preview (v6.189's reader, #2515). `yearly_targets` now holds 27 rows for `year = 2027`,
`source = 'upload'`, `updated_by` = the owner's profile. Measured right after approval with the
Management API: 27 stores, 1,317 non-empty target cells (the exact count the preview promised),
store 18213 (closed) not loaded, 2026 rows untouched. The workbook itself and its values are never
committed: the repo is public.

## Blank McDelivery targets are correct, not missing data

Stores **43380 (Tishomingo-Main & Refuge)** and **43701 (Ponce de Leon)** have no McDelivery
GC/R/D, Wait Time or Star Rating target. Owner, 2026-12-16: those stores are **not on the delivery
platforms**. The blanks are deliberate, are saved as NULL (never 0), and must not be reported as a
gap, a parse failure or a missing upload. This matches
`memory/finding-ok-fl-tax-remittance-responsibility-2026-12-04.md`, where both stores had no
November DoorDash rows. If either store goes onto a platform later, the owner adds its targets then.

## Related clean-up the same day

- 21 junk `monthly_targets` rows for 2026 months 5-7 were deleted with the owner's OK. They came from
  the old monthly reader reading address street numbers as store numbers (1291, 2010, 2370, 2510,
  2920, 16392, 17750), each holding only a 0 unexplained-variance. May, June and July 2026 now have
  27 stores each. The monthly reader skips address rows as of v6.189.
- Only the person an admin names in charge of targets can write official targets (v6.186 app gate,
  `supabase/schema-targets-editor-rls-2026-12-16.sql` for the database).

## Open follow-up

The upload preview prints raw values (percent fields as decimals, total-day values unrounded).
Display only; logged on The Pass as req-1797483600001.
