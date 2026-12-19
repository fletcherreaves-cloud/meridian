# Finding: Home Movers / "Sales sources differ" read a stale CACHED tail, not a wrong LY (v6.246, 2026-12-18)

## Report
Owner 8:34 AM CT on 6.245: Movers "as of Dec 16 - updated 6:01 PM" with Holdenville -32.18%, Cottondale -29.45%,
Chipley -28.61%, "25 of 25 comparable stores behind LY", badge "Sales sources differ 17.99%". Operations Report
says the day was +7.8% vs LY in total with 4 stores negative.

## Hypothesis tested first (coordinator): wrong LY leg. REFUTED.
Side by side for Dec 16 (Wednesday), measured read-only (Management API):
| store | this yr (ops product_sales) | LY (ops product_sales_ly) | LY from qsr_daily_activity_rollup | pct |
| Holdenville 35064 | 6,547.85 | 7,852.27 | 2025-12-17 (364d, Wed) = 7,852.27 | -16.6% |
| Cottondale 35242 | 7,545.29 | 8,861.77 | 2025-12-17 = 8,861.77 | -14.9% |
| Chipley 6178 | 9,691.96 | 11,968.92 | 2025-12-17 = 11,968.92 | -19.0% |
dar_rows this year equals ops product_sales (6,547.85 for 35064). The LY the app's shadow reads (rollup, date-364,
same weekday, product basis) equals ops product_sales_ly to the cent; sales_ledger_daily's all_net_sales_ly is 0 for
the day (ignored, > 0 test) and its own sales_vs_ly_pct (-16.4%) agrees. A fresh matchedVsLY gives the ops answer.
No wrong source, no date-basis slip, no product-vs-all-net mix, no doubled LY.

## What the owner's numbers imply
Back-solving the Movers figures: this-year Dec 16 on screen = LY x (1 - pct) = ~5,325 / ~6,252 / ~8,545, i.e. ~81-88% of the
true day. Cumulative dar_rows sales through ~19:00 for those stores: 5,212-5,477 / ~6,370 (19:15) / ~8,749 (19:15) -- i.e.
the screen held Dec 16 as it stood at ~7 PM that evening. The 17.99% badge is DAR (stale tail) vs ledger (delta-refreshed,
updated 6:01 PM) -- two different snapshots of the same day, not two measures. (a) The badge compares the dashboard range
(Dec 16 here), DAR product vs ledger all-net; on fresh data they agree within ~1%.

## Root cause (b): the cache never re-reads fallback-tier days
App.js `_stQsrsoftActSummary` delta-syncs `qsr_daily_activity_rollup` on `refreshed_at`. That table is frozen since
2026-11-17 so the delta is always empty -> `if (since && !delta.length) return` keeps the OPFS-cached rows. Every post-freeze
day comes from dar_rows / lifelenz_dar (no refreshed_at). A day cached while in progress stays frozen until the cache is
>5 days behind (`qsrActCacheBehind`). 6.245's partial-day guard only runs on a fresh read, so it could not heal the cache.
Also persisted across builds (OPFS snapshot + localStorage watermark), which is why a new build alone did not fix the phone.

## Fix
`_qsrActTailRecheck` (supabase.js): delta empty AND rollup newest day < today -> compare stamp (max updated_at of dar_rows |
lifelenz_dar) with `tailSeen` (localStorage `mf_qsr_act_tail_watermark`, committed only after the snapshot saves, like the
main watermark). Changed/never seen -> re-read the last 8 days through withDarAutoFallback(qsrBasis) and return rows with
`replaceFrom`; `mergeQsrActSummaryDelta` drops cached rows from that date on before merging (so a day now partial/absent
disappears). First load after deploy has no stamp -> heals the owner's phone. Healthy rollup or unchanged stamp: only the stamp
reads (3 tiny requests).

## Not changed
LY resolution (verified correct). Movers' source order (settled-report-first is a Trends-only exception, per CLAUDE.md).
Other delta-synced fallback-fed streams (glimpse/cash/ledger are emailed, refresh by updated_at, unaffected).

## Tests
`src/__tests__/dispatch-stale-act-tail-recheck-2026-12-18.test.js`: stale vs re-checked cache through the real AtAGlance;
replace-window merge; unchanged stamp = no re-read; healthy rollup = no re-read; partial day removed; LY leg 364-day Wed->Wed.
