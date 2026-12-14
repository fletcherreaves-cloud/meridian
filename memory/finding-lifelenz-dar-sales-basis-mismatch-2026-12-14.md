---
title: "lifelenz_dar's sales/transactions run ~20% below true QSRSoft figures -- not a '-0.04% bias', not just incomplete days"
date: 2026-12-14
status: open -- measured and written up; no fix shipped yet, needs an owner decision
---

## What triggered this

Owner flagged that `scripts/refresh-projections-workbook.py`'s comp sales %'s were "way off" for
the DAR-pause weeks (fixed earlier the same day -- see that commit, `f528ca1a`, which added a
completeness guard so a partially-captured LifeLenz day doesn't get treated as a full day's
revenue). Then owner supplied 4 real weekly "Operations Report" exports (ground truth, pulled
straight from QSRSoft corporate, NOT affected by the automated-pull compliance pause) covering
2026-11-11 through 2026-12-08, asking why the numbers don't match. Reconciling those against live
Supabase turned up something bigger than the completeness-guard fix addressed.

## The measurement

Built `/tmp/.../scratchpad/ops-reports/reconcile.py` (not committed -- scratch tool): for each of
the 4 weeks and every store, parse the Ops Report's weekly "Product Sales"/"STW GC" (ground
truth) and compare against what `qsr_daily_activity_rollup` + the `lifelenz_dar` backfill
currently produce for the same week (paginated correctly this time -- first run silently
truncated at Supabase's 1000-row cap and showed the whole Dec 2-8 week as 100% missing, a repeat
of the exact trap already documented elsewhere in this repo; fixed before trusting any numbers).

**The clean test case: week of 2026-12-08.** Every single store that week has ZERO real
`qsr_daily_activity_rollup` rows (DAR pause total since Nov 17) -- it's 100% LifeLenz-sourced,
no completeness exclusions needed to see the real underlying bias. Result, all 27 stores:

```
TOTAL across 27 store-weeks (Dec 2-8): ops_truth=$2,163,319  combo(lifelenz)=$1,721,310
gap = $442,009 (20.4%)
```

Per-store gap ranged 19.5%-24.2% -- tight, not noisy. Same pattern (smaller magnitude, since
fewer days were LifeLenz-only) shows up in the other 3 weeks.

**Store 3708, week of Dec 8, checked both legs:**
- Sales: lifelenz `net_sales` sum = $70,015.51 vs Ops Report `Product Sales` = $90,636.32 -->
  **-22.8%**
- Transactions: lifelenz `transactions` sum = 6,471 vs Ops Report `STW GC` = 8,175 --> **-20.8%**

Sales and guest-count gaps are nearly IDENTICAL. That rules out "net_sales excludes some dollar
category QSRSoft counts" (a pure $-definition difference wouldn't move the transaction count) --
whatever's missing is missing whole transactions, proportionally, not just dollars.

Checked store 3708's Dec 2-8 channel breakdown (McDelivery $11,346 = 12.1% of All Net Sales,
Kiosk $2,717 = 2.9%) looking for a channel LifeLenz simply doesn't see (e.g. it only captures
DT+front-counter, missing delivery/kiosk/mobile). Delivery+Kiosk together land at ~15%, close to
but not a clean match for the ~20-23% gap, and the Ops Report's own channel columns overlap
(DT/In-Store/FC/MOP/Takeout aren't a clean partition), so this *doesn't cleanly confirm* the
channel-subset theory -- flagging it as a plausible but unproven lead, not a conclusion.

Also checked whether this is the completeness-guard's territory in disguise: it isn't. The
guard (today's earlier fix) only excludes days with <75% of a full day's hourly row count; the
~20% gap shows up just as strongly on nominally "full" 18-24-row days as on the flagged
incomplete ones. This is a different, additional problem, not the same one re-surfacing.

## What this means

`scripts/refresh-projections-workbook.py`'s docstring (and by extension anything in this repo
citing it) currently claims: *"LifeLenz's net_sales is the SAME basis as QSRSoft's product_sales
(measured 28-store/1-day: -0.04% diff, essentially exact)."* **That claim does not hold up under
a real multi-week, all-store measurement.** The 1-day/1-store sample it was based on was either
a fluke (caught a day with unusually good LifeLenz coverage) or measured something narrower than
this reconciliation did. The real, repeatable bias is roughly **-20%**, not **-0.04%**.

Net effect: every number in the projections workbook (or anything else) that falls back to
`lifelenz_dar` for the DAR-pause window is running meaningfully light on BOTH legs of any
trailing/comp calculation that uses it as the "current" side -- today's earlier completeness fix
caught the worst days (12-16 rows) but did NOT fix this larger, flatter ~20% shortfall that
applies to every LifeLenz-sourced day, complete-looking or not.

## What wasn't done (deliberately, pending owner input)

- Did not patch `refresh-projections-workbook.py`'s backfill to apply a correction factor --
  "scale net_sales up by ~1.25x" is the kind of blind curve-fit this codebase's own standing
  rules warn against (no understanding of *why* it's short, no confidence it's stable across
  volume/season/store).
- Did not re-litigate the completeness guard shipped earlier today -- it's still correct and
  worth keeping; it just isn't sufficient on its own.
- Did not touch the in-app `ops_report` manual-upload path. Worth flagging: this exact file
  shape (weekly totals, no per-day dates) is the literal thing `opsReportIsDaily`'s guard in
  `src/parsers/index.js` was built to REJECT ("Operations Report guard: refuses period-summary
  uploads... daily rows are the source of truth," per CLAUDE.md). So these 4 files, while they
  make excellent *ground truth for a manual reconciliation*, cannot be uploaded through the
  existing in-app flow to backfill the gap -- that path specifically wants a daily-dated export,
  which the owner would need to pull differently from QSRSoft if a cloud-side backfill from this
  source is wanted.

## RESOLVED same day -- owner confirmed root cause, no further chasing needed

Owner's answer, same session: LifeLenz's "Net Sales" and QSRSoft's "Product (Net) Sales" are
simply two different vendors' own differently-defined metrics -- not a pull bug, not a
completeness defect on top of what today's earlier guard already fixed. **Do not re-diagnose
this as a LifeLenz-side data-quality problem or chase a missing channel/time-window theory** --
the channel-subset lead in the measurement section above is dead, not just unconfirmed.

**What this changes:** `lifelenz_dar` was never a same-basis stand-in for
`qsr_daily_activity_rollup`'s `product_sales`/`transactions` the way
`refresh-projections-workbook.py`'s docstring assumed (that "-0.04% diff, essentially exact"
claim is confirmed wrong, not just stale) -- it's a structurally different number, off by a
real, roughly-consistent ~20% for the DAR-pause window, by vendor definition, not by degree of
pull completeness. Today's earlier completeness guard is still correct and worth keeping (it
protects against a worse, variable-magnitude problem: a half-captured day read as a full one),
but it was never going to close this gap, and shouldn't be extended trying to.

**Not yet decided:** what replaces LifeLenz as the gap-filler for sales/comp purposes during the
DAR pause -- options on the table are (a) a measured ~1.2x correction factor (the kind of blind
curve-fit this repo's standing rules are normally wary of, though less blind now that the cause
is named rather than mysterious), (b) leaving those weeks' sales-comp figures blank/flagged
rather than backfilled at all, or (c) using the owner's own weekly Operations Report exports
(true QSRSoft ground truth, already a routine he runs) as the real backfill source instead of
LifeLenz -- which would need new plumbing, since the in-app `ops_report` parser's
`opsReportIsDaily` guard currently rejects exactly this period-summary shape. Needs an owner
decision before any of this ships.
