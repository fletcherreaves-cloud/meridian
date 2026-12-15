# loadQsrActSummary rollup branch lost the whole post-pause tail — 2026-12-15 (v6.146)

**Symptom (owner screenshot, Performance Trends → 📧 Email Summary):** Nov 2026 Sales -43.40% / GC -43.81%,
near-identical across Combined / Oklahoma / Florida; Dec MTD "—" for Sales + GC + FOB; Sep/Oct normal.

**Measured, not assumed (service-role SQL, 2026-12-15):**
- `qsr_daily_activity_rollup`: max dt 2026-11-17; Nov 2026 = 17 days / $5,048,216; Nov 2025 = 30 days /
  $8,918,764 → 5,048,216 / 8,918,764 − 1 = −43.4%, the exact on-screen figure. Dec 2026 = 0 days.
- `dar_rows`: max date 2026-12-15; 13 of the 13 missing Nov days present; 15 Dec days; 27 locs.

**Root cause:** the 2026-12-14 fix put `withDarAutoFallback` into `loadQsrActSummary`'s hourly-pagination
leg only. That leg runs only when the rollup probe fails. A window that reaches before 11/17 still gets
real rollup rows, so the rollup branch returned `_finalizeQsrAct(out)` past every fallback.
`withDarAutoFallback` is also all-or-nothing (returns tier-1 rows untouched when non-empty), so merely
wrapping the rollup result would not have worked — the missing tail has to be fetched separately.

**Fix:** tail gap-fill in the rollup branch, same pattern `loadDailySales` already uses: fetch only days
after `max(rollup dt)` via `qsr_daily_activity` → `withDarAutoFallback`, accumulate with the shared
`_accumulateQsrActHourlyRows`, append. Skipped when `since` is set (delta path) and when the newest rollup
day is yesterday/today (healthy stream → zero extra requests).

**Not a bug:** Dec MTD FOB "—" — FOB is a monthly manual upload, no December rows exist yet.

**Still open (flagged, not fixed):** the `since` delta path returns `[]` forever while the rollup is
frozen, so incremental refreshes never pick up post-pause days; a full load does. Worth its own look if a
panel using only delta syncs shows stale post-11/17 data.

Test: `src/__tests__/dispatch-qsr-act-summary-rollup-tail-fill-2026-12-15.test.js` (2 of 4 fail pre-fix).
