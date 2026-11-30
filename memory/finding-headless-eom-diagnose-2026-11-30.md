---
name: finding-headless-eom-diagnose-2026-11-30
description: "Owner asked (traveling, 2026-11-30): 'Are you able to do that yourself or do I have to pull DATA for you?' after being asked to paste 🔬 Diagnose reports from the app. Built scripts/eom-diagnose.mjs — a headless Node runner that reproduces the EOM Dashboard's 🔬 Diagnose report for any store using the EXACT SAME engine code the UI calls, verified byte-for-byte against two real reports the owner had already pasted."
metadata:
  type: finding
---

# Headless EOM Diagnose runner (2026-11-30)

## What it is

`scripts/eom-diagnose.mjs` — `node scripts/eom-diagnose.mjs --loc=03708 --period=2026-11
[--asof=YYYY-MM-DD] [--threshold=50]` prints the full "🔬 Diagnose" report markdown for any
store, without opening the app. Lets an agent session (or the owner via CLI) check any store's
EOM status directly.

## Why this is safe (not a reimplementation — the real engine, real data)

- **Imports the actual engine functions** from `src/engine/eom-diagnosis.js`
  (`runDiagnosis`/`formatDiagnosisReport`/`fobComponentDeltas`/`DEFAULT_CHECKS`),
  `eom-inventory.js` (`fobSnapshotByStore`/`diagnoseIncompleteCount`), `eom-parsers.js`
  (`flagUnmatchedTransfers`), `fountain-yield.js` (`fountainShortTotal`/`fountainBaseline`) —
  confirmed zero browser/React/Vite dependency anywhere in this dependency chain (no `window.`,
  `document.`, `localStorage`, `fetch(`, or `supabase` reference outside comments — several of
  these files' own header comments already say "Pure + unit-tested — no I/O, no React").
  **Same business logic as the live app, byte-identical.**
- **`src/lib/supabase.js` is NOT imported** — it uses `import.meta.env.VITE_SUPABASE_URL`
  (Vite-only; `undefined` under plain Node, so every loader would silently return `[]`/`null`).
  Instead, the script re-implements each loader's data-fetch layer directly against a plain
  `createClient()` (same pattern `scripts/qsrsoft-email-parse.mjs` already uses), with field
  mappings (snake_case→camelCase) copied line-by-line from the real loaders in
  `src/lib/supabase.js` (`loadQsrFob`/`loadQsrOnHand`/`loadQsrVarianceStat`/`loadQsrWaste`/
  `loadQsrTransfers`/`loadQsrRawItemDetail`/`loadQsrRawItemInfo`/`loadSelfServeTowerLocs`/
  `loadMonthlyTargets`/`loadEomCountExceptions`), not reimplemented from scratch.

## One real bug caught and fixed during verification

`fobSnapshotByStore()` keys its returned object by `String(r.loc)` **verbatim** — since
`qsr_fob` stores `loc` zero-padded (`loadQsrFob` deliberately never strips it — 4+ call sites
in the real app rely on the padded form, per that loader's own comment), the lookup into
`fobSnapshotByStore(fobRows, period)` must use the **padded** loc, not unpadded. First draft of
this script looked it up unpadded and got an empty `{}` back every time, silently dropping the
entire FOB header/narrative with no error (the report still rendered — `formatDiagnosisReport`
just omits the FOB line when `fob.pct == null`, by design, for the honest-null case). Caught by
diffing against store 03708's real output, which should have shown a FOB header and didn't.

## Verification (not assumed — diffed against real output)

Ran against the exact two stores the owner had already pasted real Diagnose output for earlier
the same session:
- **Ardmore-Broadway (03708)**: diffed the script's output against the owner's pasted text.
  **Byte-for-byte identical** except for the one known, deliberate gap below.
- **Lindsay (44689, the new location with no sales data yet)**: diffed the same way — identical,
  including correctly OMITTING the FOB header (honest null, not a crash), matching the live app's
  behavior for a store with no `qsr_fob.prod_sales_amt`.

## Known, deliberate gap

**The "💵 Cash Controls" section is NOT reproduced** (`controls: null`, passed explicitly).
`diagOptsFor`'s real `controls` resolves through `src/engine/metric-source.js`'s auto-first
`METRIC_SOURCES` chains across several OTHER cloud streams (Glimpse/cash-sheet/sales-ledger),
a separate, heavier dependency chain than the EOM-table read this script does today. Every other
section (count completeness, FOB dollar narrative + driver analysis, item-level variance,
second-look signals, systemic patterns, soft-drink/fountain rollup, decision guide, count
integrity, reference tables, severity buckets) is reproduced in full. Adding Cash Controls is a
real, scoped follow-on if it's ever needed — not attempted here.

## Real findings surfaced immediately (same session, same day)

Ran it against the two FOB%-outlier stores flagged earlier in the day (0035064 highest at 6.53%,
0038609 lowest at 2.48%) — two genuinely different stories, not noise:
- **Holdenville (0035064)**: Food/Condiment count is **100% complete, in the final window** —
  the high FOB% is real, driven by Stat Variance (+0.95pp, $6,338) and Condiments (+0.04pp,
  $4,108), not a count-completeness artifact.
- **Freeport (0038609)**: 150 Food/Condiment items ($20,441 on hand) were counted on **11/12**,
  ~18 days stale, not in the final EOM window. Its apparently-low 2.48% is very likely a
  count-timing artifact, not genuine performance — true FOB% is unknown until those get
  recounted. Owner confirmed both numbers as "accurate as of last night's pulls" *before* this
  deeper per-item breakdown ran — that confirmation was at the FOB%-summary level; this finer
  per-item detail (which store's number is "real" vs "needs a recount first") is new information
  from this script, not yet owner-confirmed at this level of detail.

## Verification run (this file's own changes)

`npm run build` clean, payload budget unaffected (script lives outside `src/`, never imported by
the app — confirmed 724.17 KB / 850 KB eager budget unchanged). Full suite: see commit body.
