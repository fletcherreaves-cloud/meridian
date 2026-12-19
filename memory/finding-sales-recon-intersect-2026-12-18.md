# Finding: "Sales sources differ 52%" was a lag artifact, not a disagreement (v6.248, 2026-12-18)

Owner screenshot after 6.247: badge "Sales sources differ 52.40%". Measured: sales_ledger_daily max date = 2026-12-16
(27 locs, ~$294.8K, no Dec 17 yet); window "This Week" Dec 16-22; qsrActSummaryRows covers Dec 16 + Dec 17 (~$619K).
`salesRecon` (at-a-glance.js) summed each source over effectiveDateRange independently -> 2 days vs 1 day = ~52%.

Fix: key each source by `loc|date`, keep only pairs both have (>0), sum DAR product sales and ledger all-net over exactly
those pairs, labor reference over the same pairs. Empty intersection -> count<2 -> no pill, print card "insufficient sources"
(print card reads the same object, untouched). Tooltip states the number of store-days and the date span. Deps are the row
array refs, not `.length` (same freeze class as worstAuto/dataAge: equal-length replaced rows did not recompute).

Rejected: capping the window at the ledger's newest date (hides which days were compared and still sums unmatched stores).
Test: src/__tests__/dispatch-sales-recon-intersect-2026-12-18.test.js (3 of 4 fail without the fix).
