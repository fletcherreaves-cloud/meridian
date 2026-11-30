---
name: finding-qsrsoft-mcp-panel-wiring-2026-11-30
description: "Follow-on to recovering the dead QSRSoft Native MCP Server OAuth connection (memory/finding-qsrsoft-mcp-token-recovery-2026-11-30.md): wires qsr_mcp_time_slice_summary/qsr_mcp_service_time_stats into real loaders, a watermark delta-sync eager-load stage, and three METRIC_SOURCES chains (oepe/kvst/r2p), after a live diff against daily_glimpse_daily to establish trust first (CLAUDE.md's 'measure it, don't reason about it' / 'diff the two computations before trusting either' standing rules). Deliberately scoped down from the full MCP surface -- park/kvsHealthy and the Movers strip's vs-LY math are explicitly NOT touched this pass."
metadata:
  type: finding
---

# QSRSoft Native MCP Server — panel wiring (2026-11-30)

## Why this pass, and why scoped down

Scoping "wire the MCP data into real panels" (the original owner request this session) surfaced
the dead OAuth connection first (see the token-recovery finding) — this file picks up where that
one left off, now that both `qsr_mcp_time_slice_summary`/`qsr_mcp_service_time_stats` have live,
continuously-updating data (Nov 10–29 coverage confirmed after a `days_back=20` backfill closed
the Nov 16–25 outage gap).

Before wiring anything into a live metric chain, diffed MCP's numbers against an independent
already-trusted source — `daily_glimpse_daily` — for Nov 28–29 (53 matched store-days, locs
normalized via `String(parseInt(loc,10))` on both sides since one table pads and the other
doesn't):

- **`all_net_sales`: exact match, 0.000% aggregate diff.** High confidence the pull and the
  underlying report are correct.
- **`oepe` field-naming trap, found by the diff, not assumed:** `daily_glimpse_daily.oepe` matched
  MCP's `oepe_no_park` column, NOT MCP's own `oepe` column. MCP's `oepe` is actually the WITH-park
  value (what Meridian calls `oepeWithPark` elsewhere) — a vendor naming choice that inverts this
  app's own convention (Meridian's `oepe` metric is *defined* as no-park, see the DAR-derived oepe
  comment in `metric-source.js`). Same trap class as the DT-GCs-vs-DT-GC precedent the original MCP
  finding memo warned about. Wiring `oepe` → `oepe` blind would have silently inflated every
  OEPE reading by the parked-car time.
- **`kvst` is a genuinely new capability, not a reconciliation:** `daily_glimpse_daily.kvst` is
  always null in every row checked — MCP's `kvs_time_per_tran` is the first real source for this
  field, so there was nothing to diff it against. Flagged as lower-confidence in the
  `metric-source.js` comment for that reason.
- **`r2p`:** MCP's own field is already named plainly `r2p` — no naming trap on this one.

## What shipped

1. **Loaders** (`src/lib/supabase.js`): `loadQsrMcpTimeSliceSummary` / `loadQsrMcpServiceTimeStats`,
   following `loadLifeLenzDar`'s exact convention — loc unpadded (`String(parseInt(r.loc,10))`),
   snake_case → camelCase field mapping, `since`-gated delta fetch on `updated_at`. **Both also add
   a `.date` field** (`new Date(r.dt + 'T00:00:00')`) alongside the raw `dt` string — required
   because `metric-source.js`'s per-source row index (`_srcIdx`/`_srcDates`) strictly requires
   `r.date`, with no fallback to `.dt`. Caught live, not by inspection alone: a first pass without
   it would have made these rows silently invisible to every `METRIC_SOURCES` chain despite loading
   correctly — the same gap `lifelenzDarDailyRows`' own rows already have (that one emits only
   `dt`, no `date`), discovered as a side effect of this work. **Left `lifelenzDarDailyRows`
   unfixed** — fixing a different, already-shipped feature is out of scope for this pass; flagging
   it here so it isn't mistaken for "already covered" by this fix.
2. **Eager-load stage** (`src/app/App.js`): `_stQsrMcp`, registered in the T2 tier alongside
   `_stHmeDt`. Watermark delta-sync (two independent watermarks,
   `QSR_MCP_TIME_SLICE_WATERMARK_KEY`/`QSR_MCP_SERVICE_TIME_STATS_WATERMARK_KEY`), merged via the
   new `mergeQsrMcpDelta` (keyed on `loc|dt`, same shape as `mergeLifelenzPayrollReadinessDelta`).
   Populates `ds.qsrMcpTimeSliceRows` — **must keep this exact name**, it's the `dsField` the
   `stream-freshness.js` `qsrMcp` STREAMS entry (added in PR #2087) already watches — and
   `ds.qsrMcpServiceTimeStatsRows`.
3. **`METRIC_SOURCES` chains** (`src/engine/metric-source.js`) — appended to `srcs` only, `derive`
   untouched:
   - `oepe`: `['qsrMcpServiceTimeStatsRows', 'oepeNoPark']`
   - `kvst`: `['qsrMcpServiceTimeStatsRows', 'kvsTimePerTran']`
   - `r2p`: `['qsrMcpServiceTimeStatsRows', 'r2p']`

   All three ranked **right after `qsrActSummaryRows`** (the DAR-derived source) — same
   sanctioned-cloud confidence tier, and a real backstop for the window the credential-login DAR
   pull is paused for compliance (see the QSRSoft Operator Security Notice section, CLAUDE.md),
   ahead of `opsServiceRows`/`lifelenzDarDailyRows`'s rougher approximations. MCP is
   completed-days-only (no intraday equivalent), so it naturally yields to `qsrActSummaryRows` for
   today whenever that pull is live — verified directly with a unit test
   (`metricDaily` prefers a live DAR row over the MCP fallback for the same day).

## Deliberately NOT done this pass

- **`park` / `kvsHealthy` chains** — not wired. MCP's time-slice report has no parked-pct field at
  the needed grain and no healthy-use-pct field was diff-validated; wiring either without the same
  diff discipline risks repeating the exact `oepe` naming trap this pass just caught.
- **Movers strip's vs-LY math** — MCP has no LY/comp fields by design (the schema file's own
  header: "*CompAmt (vs-LY delta) fields are intentionally NOT pulled — Meridian computes its own
  vs-LY via vs-ly.js"). Restoring Movers' vs-LY needs a dedicated design pass through `vs-ly.js`,
  not a drop-in `srcs` entry — out of scope here.
- **`lifelenzDarDailyRows`'s own missing `.date` field** — a pre-existing, unrelated gap found as a
  side effect (see point 1 above). Not fixed in this pass; noted so a future session doesn't assume
  it already works because this file mentions it.

## Tests

- `src/__tests__/finding-qsrsoft-mcp-loaders-2026-11-30.test.js` — field-mapping + loc-unpadding +
  `.date` presence for both new loaders.
- `src/__tests__/finding-qsrsoft-mcp-panel-wiring-2026-11-30.test.js` — `mergeQsrMcpDelta` (same
  5-case shape every prior watermark pilot's test uses), the three `METRIC_SOURCES` chain
  assertions (field names, DAR-before-MCP ordering), and two `metricDaily` integration checks:
  MCP resolves `oepeNoPark` (not the WITH-park `oepe`) when DAR has nothing for the day, and DAR
  still wins over MCP when both have a row for the same day.
- `src/__tests__/metric-source-order.test.js` — `qsrMcpServiceTimeStatsRows` added to `KNOWN_AUTO`.
