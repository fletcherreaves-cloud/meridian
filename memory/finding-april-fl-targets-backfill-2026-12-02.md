# April 2026 FL target gap — partial backfill (2026-12-02)

## What was missing

Building a full-year Product-Sales report (Jan–Nov, Combined/OK/FL + store-by-store) surfaced
that `monthly_targets` had **zero rows for all 7 Florida stores in April 2026** — not a wrong
value, no row at all. April's "Combined"/"FL" figures were silently just the 20 OK stores.

## Fix — sales_proj only, same methodology as the Jan–Mar reconstruction

Reused `memory/finding-jan-mar-2026-reconstruction-2026-10-02.md`'s exact, owner-approved,
leak-free methodology: `forecastDay(loc, date, ds, {mode:'Back Test'}, null, DEFAULT_TARGETS[loc],
'monthly', 'simple')` (the repo's own measured-best trailing model), summed daily across April,
via a one-off repo-root script (`_tmp_backfill_april_fl.mjs`, deleted after use per this repo's
convention) that reused `forecast-rolling-capture.mjs`'s own already-proven `ds`-building recipe
verbatim (same `labor_rows`/`qsr_daily_activity_rollup` loaders, same `supplementLaborWithSched`/
`bIdx`/`bLocIdx`).

**Scope: `sales_proj` ONLY.** The other 16 `monthly_targets` fields (labor %, 8 FOB/paper %
fields, tpph_target, etc.) for these 7 stores/April were **not** reconstructed — computing them
correctly needs a genuinely daily `qsr_fob` pull (not the period-snapshot shape
`fobSnapshotByStore` consumes) plus the tier-2 template-derivation step the Jan–Mar work did, and
attempting all of that unsupervised, late, with no one available to sanity-check it before it sat
in production looking authoritative, was more risk than this specific gap warranted. **These 16
fields remain genuinely NULL/missing for these 7 stores in April — a real, open gap, not
silently papered over.**

## 6 of 7 stores inserted; Ponce de Leon (43701) excluded

Sanity-checked each reconstructed value against that same store's own real March/May
`sales_proj` (should sit smoothly between two real, already-approved neighbors):

| loc | name | Mar (real) | Apr (reconstructed) | May (real) |
|---|---|---|---|---|
| 6178 | Chipley-St Rd 77 | 386,426 | 378,382 | 366,608 |
| 6838 | Defuniak Springs | 354,785 | 363,213 | 387,556 |
| 10034 | Bonifay | 362,250 | 379,524 | 398,147 |
| 35242 | Cottondale | 302,024 | 298,186 | 326,394 |
| 37566 | Mossy Head | 354,125 | 352,309 | 341,657 |
| 38609 | Freeport | 349,109 | 372,771 | 391,651 |
| 43701 | Ponce de Leon | *(none — excluded from Jan–Mar too)* | **235,588 — rejected** | 184,027.9465 |

All 6 inserted stores trend smoothly between their real neighbors — consistent, plausible. **43701
(Ponce de Leon) was excluded**: it opened 2026-03-13, so by April it has only ~6 weeks of real
trading history — thin for the 'simple' model's trailing windows (T3M especially) and thin for
`fetchLY`'s year-ago lookup, which this store categorically lacks. Its reconstructed value
($235,588) diverges sharply from its own real May target ($184,027.9465, a ~22% difference) where
every other store's reconstruction sat smoothly between real neighbors — the same divergence
pattern the original Jan–Mar work treated as the signal to exclude a too-new store rather than
force a number. Applied the identical precedent here: **April remains genuinely missing for Ponce
de Leon**, not fabricated.

## Inserted

```
loc=6178,6838,10034,35242,37566,38609 · year=2026 · month=4
sales_proj = 378382 / 363213 / 379524 / 298186 / 352309 / 372771 respectively
data_source = 'reconstructed_leak_free_2026-12-02'
```

Verified via direct read immediately after the upsert — all 6 rows present with the correct
`data_source` flag (so the existing UI reconstructed-data banner picks them up the same way it
already does for Jan–Mar).

## Still open

- Ponce de Leon's April `sales_proj` — needs either a real uploaded target or a willingness to
  accept a lower-confidence reconstructed number despite the sanity-check divergence.
- The other 16 `monthly_targets` fields for all 7 FL stores in April (labor %, FOB/paper % family,
  tpph_target, op_supply_target, etc.) — never attempted this pass.
- The owner's own forward-looking note from this session, worth a real discussion next time:
  *"We should try and learn from that and apply to our forecast model if at all possible"* —
  referring to the Lindsay/18213→44689 finding (a mid-month store-code transition silently
  dropping a store's sales from a naive rollup). Not yet scoped into any concrete forecast-engine
  change.
