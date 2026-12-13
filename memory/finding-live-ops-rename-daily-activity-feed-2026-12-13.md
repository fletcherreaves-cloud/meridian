# Live Ops → Daily Activity Feed rename (owner ask, 2026-12-13)

Owner, live, same message as a DAR-pull-lag report that morning: *"For consistency with users,
let's rename Live Ops to Daily Activity Feed."* Label-only ask — same precedent as the
2026-12-09 "Guest Voice" rename (was "SMG VOICE"): change only user-visible display strings,
leave every internal identifier, the registry `id`, route, and permission untouched.

## What changed (v6.087)

- `src/app/panel-registry.js` — the `live-ops` entry's `label:'Live Ops'` → `label:'Daily Activity Feed'`.
  `id:'live-ops'`, `perm:'analytics.store'`, `kind:'nav'`, `section:'daily'`, `route:true` all unchanged.
- `src/app/App.js` — the `routePanel==='live-ops'` case's `RoutePanelShell` `title:'⚡ Live Ops'` →
  `title:'⚡ Daily Activity Feed'`. This is the panel's only header text — `src/views/live-ops.js`
  renders no header of its own, so this one string covers the whole panel's visible title.
- `src/views/signals.js` — `liveOpsExportSpec()`'s CSV title/filename and `liveOpsPrintHtml()`'s
  print-report title, both user-facing text the functions produce (function names themselves
  unchanged, per the label-only scope). Also dropped a stale `"Signals — "` prefix on the export
  title and renamed the downloaded filename from `signals-liveops-*` to `daily-activity-feed-*`
  for consistency, since that prefix was already wrong after the 2026-12-11 relocation out of
  Signals and the filename is user-visible (downloaded), not an internal contract.
- `src/engine/forecast.js` — three Knowledge Base article mentions: the Panel Index's DAILY-section
  bullet, and the Signals guide article's `summary` + `detail` fields (two separate mentions in
  `detail`: the "Live Ops moved out" sub-heading and a later "a Live Ops number looks persistently
  off" sentence). Each keeps a parenthetical noting the prior name ("[formerly Live Ops]" /
  "relabeled from 'Live Ops' 2026-12-13") so the 2026-12-11 relocation history still reads
  correctly for anyone who remembers the old name.

## Tests updated (string assertions only, not behavior)

- `src/__tests__/shell-nav-snapshot.test.js` — the order-sensitive `EXPECTED` nav snapshot array
  (swapped in place, same position) and the order-insensitive `HIDDEN_WHEN_DENIED['analytics.store']`
  array (position doesn't matter there — the test `.sort()`s both sides before comparing).
- `src/__tests__/dispatch-live-ops-relocation-2026-12-11.test.js` — `expect(p.label).toBe(...)`.
- `src/__tests__/dispatch-rbac-5tier-preset-2026-12-06.test.js` — two `.includes('Live Ops')`
  substring checks (asserting the tab is *absent* from Signals — these were already guaranteed
  to pass regardless of the string, since Live Ops was fully relocated out of Signals on
  2026-12-11, but were updated for consistency/correctness rather than left checking a string
  that can no longer appear anywhere in the app for an unrelated reason).
- `src/__tests__/dispatch-kb-signals-guide-correction-2026-11-06.test.js` — the KB-text assertion
  for the "Live Ops moved out" sub-heading, now "Daily Activity Feed moved out".

## Deliberately left alone

Every comment, changelog entry (`src/app/changelog/4.939.js` through `6.086.js`), and
test-description string mentioning "Live Ops" is a historical decision record describing what
was true at the time it was written (the 2026-11-06 KB correction, the 2026-12-02 fallback-banner
fix, the 2026-12-11 relocation, etc.) — none of these render to an end user, and rewriting them
would falsify the historical record for no benefit, exactly the standing precedent from the
Guest Voice rename (internal `smg*`-prefixed identifiers were left in place there too). Also
left alone: every internal identifier (`live-ops` registry id, `LiveOpsTab`/`LiveOpsPanel`
component names, `liveOpsExportSpec`/`liveOpsPrintHtml` function names, `liveops` tab-id
references in now-historical comments, `src/views/live-ops.js`'s own file name and its
header comment quoting the owner's 2026-12-11 relocation decision verbatim).

## Verification

Full suite (1135 files / 10949 tests) passes. `npm run build` clean, eager payload 805.32 KB
gzip (budget 850 KB, 44.68 KB headroom) — no regression, this change touches no code paths that
affect bundle composition beyond trivial string-literal length.
