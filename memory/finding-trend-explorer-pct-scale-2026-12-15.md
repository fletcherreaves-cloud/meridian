# Trend Explorer — pct scale bug + decimal-place fix (2026-12-15)

## Owner report
Screenshot of Trend Explorer (`src/views/trends.js`), store 6972 (Ada-Country Club), Nov 2026 —
KVS Healthy Usage % and DT Park Rate % reading near-zero. Verbatim ask: KVS Healthy should land
35.00%-70.00%, DT Park Rate 0.00%-40.00%, all percents to 2 decimals, all $ metrics to 2 decimals,
Labor % should land 16.00%-30.00%, TPPH to 2 decimals, "make a run through the remainder of the
metrics."

## What was already fixed (verified, not re-done)
- `AUTO_FIRST_KEY_MAP` in `signal-registry.js` already bridges `kvsHealthy`/`parkPct` (and nearly
  every other pct metric) through `metric-source.js`'s full auto-first chain, not a single static
  source — dispatch #229, 2026-09-12. Confirmed still wired correctly by reading
  `extractMetricValues`.
- `parseDailyGlimpse` already emits `null` (not a poisoning `0`) when `parked_pct`/`kvs_healthy`'s
  column is genuinely absent from a Daily Glimpse file — dispatch mass-review-notes-70,
  2026-10-13. Live-confirmed for store 6972, Nov 2026: `daily_glimpse_daily.parked_pct`/
  `kvs_healthy` are `null` for all 30 days, while sibling `oepe` on the same rows is real and
  nonzero (service-role Supabase query) — so the fallback chain's next tier is correctly reached,
  not masked by a false zero.

## Root cause #1 — real data-availability gap for this specific store/month (not a code bug)
Live-measured (service-role), store 6972 (`loc` unpadded `'6972'` in `daily_glimpse_daily`/
`ops_rows`/`fob_rows`, zero-padded `'0006972'` in `qsr_service_stats`/`qsr_daily_activity_rollup`):
- `daily_glimpse_daily`: `parked_pct`/`kvs_healthy` genuinely `null` all of Nov 2026 (dead columns
  in this feed, confirmed above).
- `qsr_service_stats` (opsServiceRows): **max(dt) = 2026-11-16** for this store — frozen by the
  standing QSRSoft-pull compliance pause (CLAUDE.md, 2026-11-16/17). Zero rows for the rest of Nov.
- `qsr_daily_activity_rollup` (qsrActSummaryRows): **max(dt) = 2026-11-17**, same pause. Its
  manual-upload fallback tier, `dar_rows`, has **no kvsHealthy/park columns at all** (only
  `oepe`/`oepe_pk`/`r2p`/`ctp`/`sales`/`gc`/`check_avg` — confirmed by reading a real row).
- `ops_rows` (manual Operations Report Excel upload) — the chain's last-resort tier — **does**
  carry real data for this exact window: `kvsu` 0.91–1.0, `park` 0.08–0.19 for every day in Nov
  2026 (confirmed by direct query). So the chain correctly resolves to this tier.

So for this store/month, the metric-source.js chain is working exactly as designed: it falls
through two now-dead cloud tiers (one a genuine column gap, one a real compliance-pause gap with
no fallback field in the manual DAR upload) and lands on the manual Ops Report, which has the real
number. **This part was never a wiring bug.**

Note: the real `kvsu` for this store runs 91–100%, not the owner's stated 35–70% expectation range
— that's the real, measured value, not a scale artifact (see root cause #2, which is separate).
Flagged for the owner's own read on whether that range assumption needs revisiting, or whether this
store is just unusually high; not something to force-fit.

## Root cause #2 — the actual display bug, and the one that explains the symptom
`trends.js`'s own `fmtValue(v, unit)` rendered `unit:'pct'` with `v.toFixed(1) + '%'` directly, with
**no ×100**. Every pct-unit metric in `signal-registry.js` fed through `parsePct` (the parser's own
convention: normalize to a 0–1 fraction) is stored as a **fraction**, confirmed live across every
family sampled:
- `ops_rows.kvsu` 0.91–1.0, `ops_rows.park` 0.08–0.19 (store 6972, real Nov 2026 rows)
- `fob_rows.base_food_pct` 0.2276, `.condiment` 0.0188, `.pl_food_pct` 0.2679 (real row)
- `sales_ledger_daily.sales_vs_ly_pct` 0.0198/-0.1428/0.109 etc. (real 2026-12-13 rows, 10 stores)
- `smg_fullscale.osat_top2` 0.887, `.accuracy_b2b` 0.958 (real row)

So a real 0.9796 (97.96%) rendered as `"1.0%"`, and a real 0.0784 (7.84%) rendered as `"0.1%"` —
this is exactly the "0.0%"/near-zero-everywhere symptom the owner saw, and it is a **display bug
on top of correctly-resolved data**, not a sourcing bug. This is the real fix this dispatch ships.

### A third, genuinely different wrinkle: not every pct metric uses the fraction convention
Three families store an **already-scaled** percent (e.g. `5.3` meaning 5.3%), confirmed live:
- `qaSalesVsLY` (`qsrActSummaryRows.salesVsLYPct`) — written by `supabase.js`'s `_yoyPct()` as
  `g * 100` directly. Its sibling `slSalesVsLY` (`salesLedgerRows.salesVsLYPct`, same underlying
  concept, different source) **is** a 0–1 fraction (see `sales_ledger_daily` values above) — these
  two "same concept" metrics do NOT share a storage convention.
- `pxMeanStepPct` — `price-events.js`'s `stepPct` is computed as `((newPrice-oldPrice)/oldPrice)*100`.
- The whole `smgVoicePerf` family (`vpDtSat`/`vpIrSat`/`vpQualityB2B`/`vpFriesB2B`/`vpSnackB2B`) —
  live-measured `smg_voice_performance` row: `dt_sat:63`, `fries_b2b:20` (not `0.63`/`0.20`), unlike
  its sibling `smgFullscale` family, which **is** fraction-convention (see `osat_top2` above).

This is exactly the "confusion on formatting" the owner flagged. Blindly multiplying every
`unit:'pct'` value by 100 would have shipped a *second* scale bug on these three families (e.g.
`qaSalesVsLY` showing "530.00%" for a real +5.3% YoY).

## The fix
1. `signal-registry.js`: added `pctAlready: true` to the 6 confirmed already-scaled entries
   (`qaSalesVsLY`, `pxMeanStepPct`, `vpDtSat`, `vpIrSat`, `vpQualityB2B`, `vpFriesB2B`,
   `vpSnackB2B`), each with a comment citing the live measurement. Every other `unit:'pct'` entry
   is left on the default (fraction, ×100 before display).
2. `signal-registry.js`: added and exported `fmtMetricValue(meta, v)` — the single canonical
   formatter, living next to `unit`'s own definition (per this dispatch's own instruction) rather
   than as a third ad hoc copy in `trends.js`:
   - `pct`: `(meta.pctAlready ? v : v*100).toFixed(2) + '%'` — **2 decimals** (was 1, and was
     missing the ×100 entirely for the fraction family).
   - `$`: 2 decimals with thousands separators (was 0 decimals).
   - `sec`: unchanged, 0 decimals — **deliberately not bumped to 2**; see "left for the owner"
     below.
   - everything else (the generic fallback — `trans`/`$/hr`/`hrs`/`guests`/etc.): 2 decimals (was
     1) — this is what fixes TPPH per the owner's explicit ask, applied consistently to the whole
     fallback bucket rather than a one-off TPPH special case.
3. `trends.js`: removed its own local `fmtValue`, imports and calls `fmtMetricValue` at all 3 real
   render sites (the big current-value number, the period table, the day-of-week bar tooltips —
   `DayOfWeekBars` now receives the metric's full `meta`, not just `unit`, since `pctAlready`
   lives on `meta`).

## Duplicate-formatter check (per this dispatch's instruction)
`signals.js` (Signals' own Scanner/MetricSelect, which Trend Explorer explicitly reuses the
correlation engine from) has its own small formatter set (`fmtPct`/`fmtSecs`/`fmtRate`,
`src/views/signals.js:783` area) — but it is **not** a second copy of the same bug: `fmtPct` takes
an *already-scaled* value and just does `.toFixed(2)+'%'`; every one of its ~50+ call sites does
the `*100` scaling itself, inline, right where the raw fraction is read (e.g.
`parkPct: s.dtTransCnt > 0 ? (s.dtCarsHeld / s.dtTransCnt * 100) : null`). That's already correct
and already at 2 decimals — it's the reference behavior that confirmed the fraction convention
and the owner's 2-decimal ask, not a second bug to fix. Consolidating `signals.js`'s ~50+ scattered
call sites onto `fmtMetricValue` would be a much larger, separate refactor (its values are often
pre-derived composite fields, not a 1:1 registry metric lookup) — flagged as a reasonable future
cleanup, not done here per the "don't sweep beyond what's needed" instruction.

## Left for the owner's own call
- **`sec`-unit metrics (OEPE/KVS Time/R2P) were left at 0 decimals**, not bumped to 2. The owner's
  message named percents, $, Labor %, and TPPH explicitly but not seconds; "142.37s" is precision
  nobody will act on vs "142s". If the owner wants 2 decimals here too, it's a one-line change in
  `fmtMetricValue`.
- **Store 6972's real KVS Healthy Usage % (91–100%) runs above the owner's stated 35–70%
  expectation range.** This is the real, measured ops_rows value, not a scale artifact — flagged
  rather than silently accepted or "corrected" to fit the stated range.
- **A real, pre-existing inconsistency surfaced by this audit, not fixed here**: `qaSalesVsLY` and
  `slSalesVsLY` are the same underlying "Sales vs LY %" concept from two different auto-pull
  sources, but are stored on two different scale conventions (`qaSalesVsLY` already-scaled,
  `slSalesVsLY` a fraction). Nothing in the app currently shows them side by side, so there's no
  live display bug from this today — but anyone adding a new consumer of `qaSalesVsLY` needs to
  know it does NOT follow this registry's otherwise-universal fraction convention. Worth an
  owner-level call on whether `_yoyPct()` (`supabase.js`) should be changed to return a fraction
  for consistency — a schema/behavior judgment call, not something to silently normalize here.
- **A longer-term "rule or settings" mechanism**, per the owner's own suggestion: `pctAlready` on
  the registry entry itself, as shipped here, *is* that rule — every future pct metric gets a
  one-line, comment-documented, measured choice instead of an assumed default. No separate
  settings UI is needed; the registry entry is already the single place `unit` and now scale
  convention are declared together.

## Verification
- `src/__tests__/finding-trend-explorer-pct-scale-2026-12-15.test.js` — 14 tests: the exact
  store-6972 KVS Healthy/Park values scaled correctly, a regression guard reproducing the old
  wrong output ("1.0%"), all 6 `pctAlready` overrides verified to NOT double-scale, 20+ fraction
  metrics verified to NOT carry a spurious override, $ / generic-fallback / sec decimal places,
  null/NaN handling, and a source-level guard (same shape as `ratchet-intl-hourcycle.test.js`)
  that `trends.js` actually imports and calls the shared formatter at all 3 sites and never
  reintroduces its own `fmtValue`.
- Full suite + build: see commit/PR body for the exact numbers from this run.
