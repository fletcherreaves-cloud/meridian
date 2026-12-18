# Data health badge: "Re-check pending" (2026-12-18)

Owner ("yes, do both"): the badge should stop showing amber once the data the morning check flagged has been uploaded.

Rule (pure, `src/engine/data-health-badge.js`, `computeBadge({ds, rows, now, uploads})`): today's row is yellow (never red) AND the app's own freshness check is green AND an upload stream relevant to a warned check (stores/sales/feeds/speed) has an arrival stamp after `row.checked_at` -> muted "Re-check pending" (status `recheck`). Popover keeps the morning findings and adds what arrived (stream names, latest time CT) plus "Claude re-checks at 3:30 PM CT, or ask it to re-run."

A newer claude_data_health row always wins: the rule reads only the row's own `checked_at`, so the 3:30 PM re-run upsert (checked_at past the upload) restores normal behavior with no override.

Arrival stamps: ds has no per-stream arrival timestamp for these feeds (dar_rows' loader drops updated_at; the ops_sales_daily mapper keeps none), so `loadUploadArrivals()` (supabase.js) reads newest `updated_at` of dar_rows, ops_sales_daily, ops_rows, ctrl_rows (all have the column; measured 2026-12-18 ~20:04 UTC, the owner's upload). Only issued while today's row is yellow, on the badge's existing lazy 10-minute refresh. Hourly LifeLenz is deliberately excluded.

Caveat: a table's max(updated_at) moves on ANY upsert, so a re-upload of an older date also counts as "arrived". Acceptable for a muted (not green) state. Not verified live in a browser.
