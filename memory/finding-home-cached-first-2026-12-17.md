# Home cached-first + combined startup reads -- 2026-12-17 (Osei, PR 2 of the Home work)

## What shipped
- engine/home-cache.js: ONE per-device stamp (localStorage `mf_home_cache_v2` = {userId, asOf, scope}) because the OPFS snapshot is one file per device, not per user. Honoured only when stamp.userId is the current user; a different user being identified (claimHomeCache) drops it at once, since opfsSave runs from every signed-in user's startup stages and the snapshot changes owner before that user settles. Chosen over writing the user id into the OPFS payload: one localStorage key vs. the worker file format + every restore path.
  PRE-EXISTING, not fixed here: the shared OPFS file ('meridian-data.json') is never cleared on sign-out.
  (older text:) Written when a Home load fully settles
  (done, not stalled). Read only for the SAME user + role + store-scope signature, <= 36 h old. Else: outline.
- at-a-glance.js gateAagTile: for sales/labor/digital/controls (the tiles whose whole input is in the OPFS snapshot: qsrActSummaryRows, laborRows,
  salesLedgerRows, glimpseRows, ctrlRows, opsRows) paint from the restored ds with "As of <time>, updating" while the tile's own gate is closed; wrapper and
  label vanish when the gate opens (App passes cachedAsOf=null at coreReady). Every other tile keeps a greyed placeholder (no per-tile "Loading..." text).
  A tile whose own slice is empty, an empty store list, or no valid stamp => outline, never a figure.
- App.js frontDoorGate: My Store Today / My Patch read ds with no gates; they now show cached + label, or the outline, until coreReady.
- HomeOutline replaces the bare "Loading Meridian..." in AuthGate and App's identity gate (greyed tiles + one status line).
- Combined reads: AuthGate parks the profile + panel_access_overrides it already read (lib/gate-handoff.js; one-shot, same user, <30 s, same role-id set);
  App takes them. lib/org-config-batch.js coalesces org_config reads within 20 ms into one `.in('key', ...)` (permissions.js, review-engine.js, loadOrgConfig).

## Measured (GM test login through real RLS, harness load2.mjs: 2 loads per context; vite restarted after every edit -- a stale transform cache hid edits twice)
- org_config requests per load: 7 -> 4 (the remaining 4: the existing 4-key `loadOrgConfigs` batch, and 3 others outside the coalescer's callers).
- Requests before settle: ~99-115 -> 95-111 on pass 2 (the file is the PR 1 baseline; audit/ingest deferrals were already in).
- AuthGate handoff saves profiles + panel_access_overrides (2 requests, 2 sequential round trips) on a real host; NOT measurable here: localhost bypasses AuthGate.
- Cached paint: with +600 ms per request (phone-like) the label appeared at 3.4 s and the first figure at 3.3 s on the second open; live at 3.9 s. On a fast
  link identity resolves at about the same moment as T1, so the cached window is ~0.
- NOT met: "real figures within 2 s on a second open". The floor is the identity gate (auth.getUser -> profiles -> overrides, three sequential round trips)
  that must resolve before ANY role-specific paint; painting before it would reopen the role flash it exists to prevent. The handoff removes two of those
  round trips in production; a local-session identity (user id from the stored session, role from the stamp) is the next lever and is a security call.
- OPFS note: a second-open ds only exists if opfsSave ran with qsrAct/glimpse/etc. -- it does (6.9 MB meridian-data.json after one load), via the "no
  legacy labor/ops/ctrl" branch of performFullIDBRestore, which seeds those streams.

## 2026-12-18 merge with main (6.253)
Merged origin/main (6.250) into this branch. Conflicts were import lines and four `ds` -> `ds:dsView` call sites (View as scoping); kept both sides. New: `dropOpenDaySummaryRows` (startup-tiers.js) is applied where `performFullIDBRestore` seeds `qsrActSummaryRows`, because cached-first now paints the restored ds before any live fetch and a snapshot from a build older than v6.246/#2586 can hold a partial open-day row that Movers would anchor on (test: dispatch-cached-first-open-day-2026-12-18). The combined startup reads (profile/overrides handoff, org_config batch) do not touch `_qsrActTailRecheck`, the tail watermark commit, or the OPFS write queue; unchanged. Changelog renumbered 6.225 -> 6.253.
