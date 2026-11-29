---
name: finding-eom-routines-tidy-2026-11-29
description: "Owner, end of session (2026-11-29): 'process more frequently on 3 days of eom like before, or give me an option in app to refresh it' for the new local-watcher-fed On-Hand/Variance pipeline, then (going offline) 'feel free to work on anything else you can. especially tidying up our eom routines for the dashboard... let me know if i need to chime in.' Built the two concrete asks, then found and fixed a real, live compliance exposure on the directly-adjacent EOM Dashboard refresh button while reviewing that area, and found (but deliberately did NOT fix unattended) a larger version of the same bug class in the main Data Manager panel."
metadata:
  type: finding
---

# EOM routines tidy-up (2026-11-29, overnight pass)

## 1. EOM-window acceleration for the local-watcher pipeline — ✅ BUILT

`scripts/qsrsoft-email-parse.mjs` (the Storage → Supabase parse step the local-watcher/manual
On-Hand/Variance uploads feed, see `finding-onhand-variance-manual-upload-2026-11-28.md`) ran
only on its original 1pm/4pm CDT schedule. The owner asked for the SAME acceleration
`qsrsoft-onhand-pull.mjs`'s now-paused automated pull used to apply during the last 3 days of
the month (`scripts/lib/count-window.mjs`'s `inCountWindow()`/`inCtBusinessHours()`, 8a-10p CT).
This script has zero QSRSoft access (Storage-only), so accelerating it is fully compliant.

- `.github/workflows/qsrsoft-email-parse.yml`: added an unrestricted `*/30 * * * *` cron
  alongside the two existing baseline ticks — same "fire broadly, gate in-script" pattern
  `qsrsoft-onhand-pull.yml` used for its own (now-paused) EOM acceleration, so no DST-sensitive
  hour math belongs in the YAML. `github.event.schedule` is passed through as `SCHEDULE_CRON`.
- `scripts/qsrsoft-email-parse.mjs`: new exported `shouldRunNow(env, now)` — the two pre-existing
  baseline cron ticks and any manual/workflow_dispatch/local run ALWAYS proceed, unaffected;
  only the new dense tick is gated on `inCountWindow()` + CT business hours, using the literal
  firing cron string (not DST-sensitive hour-matching) to tell dense ticks apart from baseline
  ones.
- 5 new tests (`dispatch-eom-dense-cron-gate-2026-11-29.test.js`).

## 2. EOM Dashboard "↻ On-Hand"/"↻ Variance" buttons — ✅ FIXED (real, live compliance bug)

While answering the owner's "give me an option in app to refresh it" ask, found that this
option ALREADY EXISTED — `eom-dashboard.js`'s "↻ On-Hand"/"↻ Variance" buttons
(`doPull('onhand'|'variance', ...)`) — but was live-dangerous: `supabase/functions/
trigger-dar-sync/index.ts`'s `WORKFLOWS.onhand`/`WORKFLOWS.variance` entries dispatched
`qsrsoft-onhand-pull.yml`/`qsrsoft-variance-pull.yml` directly with `force:'1'`. Both are
QSRSoft credential-login scrapers, schedule-paused since 2026-11-16 for compliance (CLAUDE.md's
QSRSoft Operator Security Notice) but **still `state: "active"` on GitHub with
`workflow_dispatch` deliberately left enabled** for manual/emergency runs (confirmed live via
the GitHub API, not assumed) — meaning this button, untouched, would have run the real
prohibited scrape on a click. Same bug class the `lifelenz_dar` fix already closed for Signals'
"⟳ Sync Now" button (`dispatch-liveops-sync-now-lifelenz-dar-2026-11-21.test.js`) — just not
caught here yet.

**Fixed, server-side only, zero client code change**: repointed both registry entries to
`qsrsoft-email-parse.yml` (`{days:'3', debug:'0'}`) — the owner's own new compliant pipeline
for this exact data (item 1 above / the 2026-11-28 finding file). `eom-dashboard.js`'s
`doPull('onhand', ...)`/`doPull('variance', ...)` calls are unchanged; only the Edge Function's
mapping of that key to a workflow file changed. 3 new tests
(`dispatch-eom-onhand-variance-sync-button-2026-11-29.test.js`) — source-text checks against
the Edge Function file (Deno, outside Vitest's execution coverage), confirming the registry no
longer names either paused workflow and that the declared inputs match
`qsrsoft-email-parse.yml`'s real `workflow_dispatch.inputs`.

**Not yet deployed** — like the 2026-11-28 pipeline, this needs `supabase functions deploy
trigger-dar-sync` run with the owner's go-ahead (this session's own permission layer correctly
won't run a production Supabase deploy unattended). Until that deploy happens, the button is
STILL live-dangerous in production — this is a code fix pending a deploy, not a shipped fix.

## 3. EOM Dashboard "🔄 Refresh EOM Data" button (FOB + Ops) — ✅ FIXED (same bug class)

Checking the directly-adjacent button on the same page (`EOMDataRefreshButton.js`, used on
`eom-dashboard.js`) found the identical bug: `triggerSync('fob', {})` / `triggerSync('ops', {})`
dispatch `qsrsoft-pull.yml`/`qsrsoft-ops-pull.yml` (confirmed both import `getFreshToken()` /
read `QSRSOFT_USERNAME`/`QSRSOFT_PASSWORD` — genuinely in-scope for the pause), both paused but
still `workflow_dispatch`-live. Unlike On-Hand/Variance, **FOB and Operations Report have no
automated compliant stand-in yet** — CLAUDE.md's own External Data Sources table already lists
both as "📤 Manual" (Excel upload) during this pause, so there was nothing new to build.

**Fixed by disabling the dispatch**, not inventing a redirect: the button still renders (same
label, same place) but clicking it now shows "Paused for QSRSoft compliance — upload the FOB
and Operations Report Excel exports in Data Manager instead" rather than calling `triggerSync`
at all. `eom-data-refresh-button.test.js` rewritten from scratch (the old version asserted the
now-removed live-dispatch behavior; the new version would fail if someone reverted this).
Re-enable by pointing `run` back at `triggerSync('fob'/'ops', {})` once a compliant stand-in
exists for FOB/Ops — do not just uncomment without one.

**No deploy needed for this one** — it's pure client code, ships on the next build/deploy of
the app itself (Vercel), not a Supabase Edge Function.

## 4. Data Manager's "↻ Sync" buttons (dar/ebos/fob/secevents) — ✅ FIXED same morning (2026-11-29)

Checking the generic Sync-button mechanism items 2/3 reuse (`src/lib/supabase.js`'s
`triggerSync`) surfaced the **same bug, at larger scale**, in the main Data Manager panel
(`analytics.js`'s `doSync(wf)`/`syncBtn(wf)`, used by its own on-demand pull rows): the
`dar`/`ebos`/`fob`/`secevents` keys all still dispatched `qsrsoft-dar-pull.yml`/
`qsrsoft-ebos-pull.yml`/`qsrsoft-pull.yml`/`qsrsoft-security-events-pull.yml` — confirmed
paused-but-`workflow_dispatch`-live, same as items 2/3 (note: `fob` here is Data Manager's OWN
row, a **separate** call site from `EOMDataRefreshButton.js`'s `fob`/`ops` dispatch fixed in
item 3 last night — fixing that component did NOT fix this one). **Worse than items 2/3 in one
specific way**: the row's own help text ALREADY claims *"schedule paused (compliance) —
**manual sync only**"* when `PAUSED_DSFIELDS` is true for that stream (`stream-freshness.js`'s
`STREAMS[].paused`) — the UI was telling the operator this is a safe manual action while the
button still fired the real automated scrape.

**Originally flagged (not fixed) overnight per Tier C — investigated and fixed this morning
once the owner was back online.** The `dar` redirect specifically turned out to need more care
than a copy of the Signals `lifelenz_dar` fix: traced all three tables involved and they are
**three different tables, not one**:
- `WORKFLOWS.dar`'s dispatch → `qsrsoft-dar-pull.yml` → writes `qsr_daily_activity`.
- `SYNC_FRESHNESS.dar`'s freshness-poll → also watches `qsr_daily_activity`.
- `STREAM_RELOADERS.dar`'s post-poll reload (`onStreamSynced`) → calls `loadDarRows()` → reads
  `dar_rows`, a **third, unrelated table** (looks like a separate legacy/manual-upload-fed
  stream behind the same "DAR" name — a real, pre-existing naming collision, not something this
  pass caused or needed to resolve).

Redirecting only the dispatch to `lifelenz_dar` (which writes yet a fourth table) would have
traded "dispatches a prohibited scrape" for "polls a table that can never move again, watches
forever" — worse in a different way, not a fix. `loadDailyActivity()`'s own read path (used by
Live Ops/Morning Brief/Curated Home, NOT by this button) already has a transparent, automatic
LifeLenz-DAR fallback live today — so the honest, correct message for this button is that the
fallback already exists elsewhere automatically, not that this specific button can trigger one.

**Fixed the same way as item 3**: disabled all four (`syncBtn(wf, disabledMsg)` — a
`disabledMsg` arg short-circuits the real dispatch/poll entirely when the row's own
`PAUSED_DSFIELDS` check is true), each with its own honest message — `fob` points to the
manual-upload fallback (same wording as item 3); `dar` names the automatic LifeLenz fallback;
`ebos`/`secevents` are plainly told no replacement exists yet. `lifelenz` itself (never paused)
is completely untouched and still dispatches for real.

New test file `dispatch-eom-data-manager-sync-disabled-2026-11-29.test.js` (12 tests) plus a
rework of the pre-existing `dispatch-auto-refresh-after-sync-2026-11-09.test.js`, whose
dar/ebos/fob/secevents sub-tests exercised the now-disabled live-dispatch path through those
exact streams — repointed to `lifelenz` (the only stream still live) where the test's intent
was "does the polling mechanism work" and not "does this specific stream sync", with one test
repurposed to directly assert a disabled button never starts a poll or interferes with a real
one running alongside it.

**No deploy needed** — pure client code, ships on the next Vercel build like item 3.

## Verification (items 1-4)

- Full suite: 946 test files / 8,627 tests passing, both with ambient Supabase env vars and
  without (CI-equivalent). `npm run build` clean, no payload-budget change.
- Item 1's dense-cron math independently verified against real `count-window.mjs` output
  (Nov 28/29/30 = in-window, Nov 15 = not; CT-hour conversion checked against real `Intl`
  output, not hand-computed).
- Items 2/3/4 verified by reading the real GitHub Actions API state (`qsrsoft-onhand-pull.yml`
  etc. all confirmed `state: "active"`, i.e. genuinely workflow_dispatch-reachable right now,
  not a theoretical risk).
- Item 2's deploy: ✅ DONE (2026-11-29 morning, owner-approved). Re-deployed `trigger-dar-sync`
  myself after noticing the owner's own earlier deploy attempt left the function's bundle hash
  unchanged (version bumped to 22 but `ezbr_sha256` matched the pre-fix value) — redeployed from
  the verified-correct checkout, version 23, new hash confirmed. **Measure the hash, not just
  the version number, when verifying a Supabase function deploy** — a version bump alone isn't
  proof the content changed.

## What still needs the owner

1. (Carried over, unrelated to this file, still open from the 2026-11-28 finding file): confirm
   the On-Hand Inventory bookmark's actual class-parameter convention — never independently
   verified, unlike Variance Stat's.

All four EOM-routines compliance bugs (items 2/3/4) are now fixed, tested, and either deployed
(item 2) or awaiting the next ordinary app build (items 3/4, pure client code). Nothing else
from this file is still blocked on the owner.
