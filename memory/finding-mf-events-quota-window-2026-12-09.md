# `mf_events` QuotaExceededError — fixed with a bounded window, not a deletion

**Flagged by the owner 2026-12-09** alongside the qsr-act-summary slow-load fix:

> A QuotaExceededError on mf_events in localStorage — fails silently (caught), doesn't block
> anything, but the app's own comments suggest this local cache is already superseded by the
> cloud org_events table, so it might just be safe to delete rather than patch.

Owner's call: "delete on first is fine."

## Course-correction — the "safe to delete" read was wrong

That suggestion came from a shallow read of one App.js comment ("cloud-first replacement for
localStorage mf_events") while writing up the qsr-act-summary finding. On actually reading the
full `_stOrgEventsHydration` effect and the surrounding `syncUserEventsToCloud` comment block,
this turned out to be false: **`mf_events` is not dead/superseded code — it's an actively-used,
actively-synced two-way local cache.**

- `EventCalendar` add/edit/delete, Auto-Tag-Holidays, the Scanner's quick-tag, and
  upload-triggered auto-tagging all write to `mf_events` directly.
- `syncUserEventsToCloud` (App.js) diffs before/after snapshots of `mf_events` and pushes deltas
  **up** to the cloud `org_events` table.
- `_stOrgEventsHydration` (App.js) pulls `org_events` **down** into this same local map,
  non-destructively — it only fills empty day slots or refreshes previously `orgSourced`
  entries; it never overwrites a hand-entered event.

Deleting the write would have silently broken all of the above (no persistence of hand-tagged
events, no sync to cloud, hydration with nothing to merge into). So the literal "delete" ask was
not followed — a windowed fix was built instead, and this file documents that deviation per the
house rule that every correction gets said out loud.

## The real bug

`loadOrgEvents()` (`src/lib/supabase.js`) fetches **every** `org_events` row that has ever
existed, with no date filter — confirmed the only call site in the codebase. A district-wide
event fans out into one entry per store per day it covers, so the local day-map built from it
(`orgEventsToDayMap`) and written into `mf_events` grows without bound as the org logs more
events over time. Eventually a write exceeds the browser's localStorage quota and throws —
caught, so nothing crashes, but the hydration silently stops working past that point.

## The fix

New pure, exported helper `mergeOrgEventsIntoLocalDayMap(cur, cloudMap, {windowStartKey,
windowEndKey})` in `src/engine/events-import.js`:

- Merges cloud day-map entries into the local cache **only within the given date window**.
- Never clobbers a hand-entered event (checks `existing.orgSourced` before overwriting).
- **Prunes** previously-cached `orgSourced` entries that have aged outside the window — this is
  what actually bounds the cache's long-run size, not just the add side.
- Never prunes a hand-entered event, even if it's outside the window.
- Pure — returns a new object, never mutates `cur`.

`src/app/App.js`'s `_stOrgEventsHydration` effect now calls this with a window of **trailing
~18 months / leading ~12 months** instead of merging the full unbounded cloud map directly into
`mf_events`.

**Deliberately left untouched:** `ds.orgEventRows` — the full, unbounded in-memory array set in
the same effect, which Signals' "Logged Events" correlation (`signal-registry.js`) reads. This is
the analytical/backfill-depth path CLAUDE.md's "data depth is never the limiter" rule protects;
the quota bug is specifically in the UI-facing `localStorage` day-map, which has never needed
years of history to answer "what's tagged for store X on date Y" for the Event Calendar grid and
daily review packs.

Tests: `src/__tests__/dispatch-mf-events-quota-window-2026-12-09.test.js` — 8 cases covering
add/drop-outside-window/never-clobber-hand-entered/refresh/prune-aged-out/never-prune-hand-entered/
purity/multi-store district-wide fan-out.
