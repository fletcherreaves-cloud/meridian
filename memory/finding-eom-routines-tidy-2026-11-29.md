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

## 4. Data Manager's "↻ Sync" buttons (dar/ebos/secevents) — 🔴 FOUND, DELIBERATELY NOT FIXED

Checking the generic Sync-button mechanism those two fixes reuse (`src/lib/supabase.js`'s
`triggerSync`) surfaced the **same bug, at larger scale**, in the main Data Manager panel
(`analytics.js`'s `doSync(wf)`/`syncBtn(wf)`, used by its own on-demand pull rows): the
`dar`/`ebos`/`secevents` keys still dispatch `qsrsoft-dar-pull.yml`/`qsrsoft-ebos-pull.yml`/
`qsrsoft-security-events-pull.yml` — all three confirmed paused-but-`workflow_dispatch`-live,
same as items 2/3 above. **This one is worse than items 2/3 in one specific way**: the row's
own help text ALREADY claims *"schedule paused (compliance) — **manual sync only**"* when
`PAUSED_DSFIELDS` is true for that stream — the UI is telling the operator this is a safe
manual action while the button still fires the real automated scrape. The `paused` flag it
reads already exists (`stream-freshness.js`'s `STREAMS[].paused`, the same flag CLAUDE.md
documents extensively for `onHand`/`variance`) — only the button's own click-guard never got
wired to it.

**Deliberately NOT fixed tonight — flagged instead, per this repo's own Tier C rule** (owner
offline, no quick confirm possible, and the right remediation differs per stream, unlike items
2/3 which had a single clean precedent to copy):
- `dar` → the already-proven-safe redirect is `lifelenz_dar` (exactly what Signals' button
  already uses) — BUT Data Manager's row also runs an "auto-refresh after sync" freshness-poll
  keyed to `qsr_daily_activity` (`SYNC_FRESHNESS.dar`). Simply swapping the dispatch target
  without checking whether `lifelenz-dar-pull.yml` actually lands rows that poll resolves
  against risks a redirect that dispatches correctly but then silently never detects the
  landed data (looks hung, not broken) — needs verifying `lifelenzDarToDailyActivityShape`'s
  write path before this is a safe copy-paste of the Signals fix, not a reckless one.
- `ebos` / `secevents` — no documented manual-upload or automated compliant alternative exists
  for either (unlike On-Hand/Variance/FOB/Ops). The right fix here is a real product decision
  (build a manual-upload fallback first? disable with a message like FOB/Ops? something else?)
  that deserves the owner's own call, not a guess made overnight.

Queued as a suggested task (`task_...` — see the session's spawn_task call) rather than a
silent fix. **Until that lands, these 3 Data Manager Sync buttons remain live-dangerous in
production** — same caveat as item 2's pending deploy, but for buttons already live right now
(this finding doesn't require a deploy to be exploitable; the exposure already exists in
production as of this writing).

## Verification (items 1-3)

- Full suite: 945 test files passing locally both with and without ambient Supabase env vars
  (CI-equivalent). `npm run build` clean, no payload-budget change (no client-bundle-affecting
  change besides the one EOMDataRefreshButton.js edit, which only removes code).
- Item 1's dense-cron math independently verified against real `count-window.mjs` output
  (Nov 28/29/30 = in-window, Nov 15 = not; CT-hour conversion checked against real `Intl`
  output, not hand-computed).
- Items 2/3 verified by reading the real GitHub Actions API state (`qsrsoft-onhand-pull.yml`
  etc. all confirmed `state: "active"`, i.e. genuinely workflow_dispatch-reachable right now,
  not a theoretical risk).

## What still needs the owner

1. Approve + run the two production steps for item 2 (`supabase functions deploy
   trigger-dar-sync`) — same posture as every other production-credential step this session,
   this agent's permission layer won't do it unattended.
2. Decide the suggested task for item 4 (Data Manager dar/ebos/secevents) — three different
   calls, not one fix.
3. (Carried over, unrelated to tonight, still open from the 2026-11-28 finding file): confirm
   the On-Hand Inventory bookmark's actual class-parameter convention — never independently
   verified, unlike Variance Stat's.
