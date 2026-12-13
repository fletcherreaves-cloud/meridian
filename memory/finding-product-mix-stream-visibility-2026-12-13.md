# Product Mix "unreliable data stream" — root cause (2026-12-13, Batch 4 / Wren)

## Mandate

Owner's note (Panel Readiness triage, `memory/plan-panel-readiness-triage-2026-12-13.md`
Batch 4): "need to work on reliable data stream." Task: investigate `qsr_product_mix`
freshness, the pull script, and whether it's covered by the standing "watch every new pull"
checklist, then fix the real gap.

## What was measured

1. **The pull itself is not broken — it is correctly paused**, same as every other QSRSoft
   credential-login pull, for QSRSoft Operator Security Notice compliance (2026-11-16,
   `memory/finding-qsrsoft-security-notice-2026-11-16.md`). Confirmed:
   - `.github/workflows/qsrsoft-pmix-pull.yml`'s `schedule:` cron is commented out (same pause
     comment every other paused QSRSoft pull carries); `workflow_dispatch` is intact.
   - Live, service-role REST against production `qsr_product_mix`: `max(date) = 2026-11-15`,
     zero rows from 2026-11-16 onward (`date=gte.2026-11-16` → 0 rows). Calibrated against a
     deliberately wrong column name (`dt` instead of the real `date` column) returning a real
     `42703`, not silent emptiness.
   - `qsrsoft-pmix-pull.yml` ("QSRSoft Product Mix Pull") is correctly ABSENT from
     `.github/workflows/sync-failure-watch.yml`'s watch list — it's one of the 32
     credential-login pulls deliberately removed from that list on 2026-11-16 (a `workflow_run`
     watcher has nothing to watch once the `schedule:` trigger is gone). No gap there.

2. **The real gap: `qsr_product_mix` had ZERO staleness visibility anywhere in the app**,
   despite being a real automated pull, in direct violation of CLAUDE.md's "Adding a new
   automated pull" checklist item 2 ("make its staleness visible per-stream... not pooled").
   - `src/engine/stream-freshness.js`'s `STREAMS` array (the single source every staleness
     surface in the app reads — Stream Health, Data Manager, At-A-Glance's "Loaded Data" strip)
     deliberately EXCLUDED `pmixRows`. The comment justifying that exclusion ("it's lazy-loaded,
     so it's out of STREAMS") was already proven wrong by this same file's own later
     `qsrSalesQtrHour`/`qsrMcp` precedent (added 2026-10-13/2026-11-16): a lazy-loaded stream is
     SAFE to add — `streamFreshness()`'s `Array.isArray` guard already reads "field absent from
     `ds`" as "not loaded this session, no verdict," never a false incident. The exclusion
     reasoning was never revisited after that precedent was established.
   - `src/views/analytics.js`'s Data Manager panel (`extAutoRows`) had NO row for Product Mix
     at all — confirmed by reading the full `extAutoCov`/`extAutoRows` list. So even opening
     Data Manager (the one panel built specifically to show per-stream coverage/staleness)
     told the owner nothing about this stream.
   - The only staleness signal anywhere was a small gray date-range string inside two
     consumer panels' own toolbars (Product Mix Dashboard's "min → max" range,
     `src/views/labor-tools.js`; Pricing Engine's "Through &lt;date&gt;",
     `src/views/pricing-engine.js`) — and both panels' subtitles unconditionally claimed
     "auto-pulled," which was actively misleading once the pull paused on 2026-11-16: an owner
     glancing at either panel would see what looks like live data (the default 30-day cloud
     range renders real, correctly-dated rows) with no indication it's frozen a month in the past.

This matches the owner's "unreliable" framing exactly: the stream is not malfunctioning, but
there was no way to tell that from inside the app without noticing a small date string and
doing the subtraction yourself.

## Fix (Tier A — matches an established, already-proven pattern)

- `src/engine/stream-freshness.js` — added a real `pmix` STREAMS entry
  (`dsField:'pmixRows'`, `paused:true`, `pausedReason:QSR_COMPLIANCE_PAUSE`, `group:'sales'`),
  same shape as every other paused QSRSoft credential-login stream (`fob`/`ebos`/`onHand`/etc).
  Corrected the stale exclusion comment in place so the next reader doesn't re-derive the same
  (already-disproven) reasoning.
- `scripts/lib/scheduled-pull-registry.mjs` — added the matching `pmix` entry
  (`table:'qsr_product_mix'`, `dateCol:'date'`, `workflowFile:'qsrsoft-pmix-pull.yml'`,
  `paused:true`), required in lockstep by `src/__tests__/scheduled-pull-registry.test.js`'s
  bidirectional guard.
- `src/views/analytics.js` — added a real Data Manager row for Product Mix (`extAutoCov`/
  `extAutoRows`/`SRC_INFO`), so it now shows the same ⏸ PAUSED badge every other paused
  QSRSoft stream shows there (driven off the same `PAUSED_DSFIELDS` set, zero new logic).
- `src/views/labor-tools.js`'s `ProductMixPanel` and `src/views/pricing-engine.js`'s
  `PricingEnginePanel` — both now read `streamByKey(ds,'pmix')` and show an explicit
  "⏸ Auto-pull schedule-paused (QSRSoft compliance) — last real data &lt;date&gt;. Not a broken
  stream." banner when paused, and no longer say "auto-pulled" unconditionally in their
  subtitles while paused.

Net effect: Stream Health, Data Manager, and both consumer panels now all agree, from the same
single `STREAMS` entry, on exactly what's true — paused for a known reason, last real data
2026-11-15 — instead of the owner having to infer it from a toolbar date string.

## What was NOT done / flagged

- **Re-enabling the pull itself** is the owner's QSRSoft-compliance call, already made and
  documented (CLAUDE.md's Operator Security Notice section) — not revisited here.
- Did not change `ProductMixPanel`'s or `PricingEnginePanel`'s data logic, lazy-fill
  machinery, or range/date-window behavior — only added the paused-visibility banner. Both
  panels' underlying "show the real data through the last pull date" behavior was already
  correct and is unchanged.

## Files touched

- `src/engine/stream-freshness.js`
- `scripts/lib/scheduled-pull-registry.mjs`
- `src/views/analytics.js`
- `src/views/labor-tools.js`
- `src/views/pricing-engine.js`
