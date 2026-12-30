# EOM FOB % blank and stale (2026-12-30)

Owner report on EOM day: Food-Cost Diagnosis showed dollars with no FOB %, "as of 2026-12-14".

- **Cause 1, blank %.** Every `qsr_fob` row since 2026-11-29 is a FOB Contributors upload: dollar legs and base food, `prod_sales_amt` NULL on all stores.
- **Cause 2, stale.** Contributors files exist only for Nov 29, Nov 30, Dec 14 and (some stores) Dec 30. The Operations Report FOB sheet (`fob_rows`) was current through Dec 29 for 27 of 27 stores and nothing on the EOM screens read it.
- **Sales base.** Month-to-date `ops_sales_daily.product_sales` reproduces the report's own FOB % within 0.01 pt for 27 of 27 stores (Nov 30). Service role, read only.
- **Fix.** `src/engine/fob-current.js` `currentFobRows(ds, rows)`, used by the EOM dashboard's period snapshots and the store Food Cost page. Rules are in the file header. A missing sales day leaves the % blank instead of inflating it.
- **Not a mismatch.** A store can read above the morning's Operations Report FOB % when a count posted after that report (one store: about $600 of stat variance on Dec 30).
- **T-Reds.** `tRedB*` = before total, `tRedA*` = after total. The diagnosis line had them swapped; a test fixture had locked the swap in. Their % (and discount %) now divide by `cashSalesBase`, because `netSalesAmt` stopped with the retired cash pull on 2026-11-17.
- **Nov check.** 27 of 27 stores within 0.01 pt after days before a store opened count as covered.
- **Left alone.** The day-by-day FOB trace and recount analysis in the EOM dashboard still read raw `qsr_fob` rows (they difference consecutive days). `eom-supervisor`, `labor-tools`, `analytics` actuals already prefer `fob_rows`; `eom-share-view` reads its own payload. Check each when next touched.
