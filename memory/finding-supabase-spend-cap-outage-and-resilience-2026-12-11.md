---
name: finding-supabase-spend-cap-outage-and-resilience-2026-12-11
description: "2026-12-11 Supabase outage root cause (Pro Plan spend cap, not a platform outage), the single-point-of-failure discussion it triggered, and the self-hosting analysis + verdict (not recommended at current scale)."
metadata:
  type: finding
---

# Supabase spend-cap outage + resilience discussion (2026-12-11)

## What actually happened

Live Ops showed a stale "no data for today" banner. Root-caused in order, each step measured
live, not guessed:

1. `lifelenz-dar-pull.yml`'s `5 * * * *` cron does not actually fire hourly in practice —
   measured over two weeks of real GitHub Actions run history, it fires every 6-12+ hours. Fixed
   separately (v6.065, `computeWindow()` self-heal widening — see that commit, not this file).
2. A manual `workflow_dispatch` backfill (24h lookback) then failed outright: every Supabase
   upsert returned a Cloudflare 522 ("connected to origin, request never finished"), for the
   entire 15-minute job timeout. Confirmed this was NOT a lifelenz-dar-pull-specific bug: the
   exact same local full test suite run that day had 8 unrelated failures (`eom-notification-
   delivery-pull.test.js`, `dispatch-141-retention-rollup.test.js`, `dispatch-215-fob-targets.test.js`)
   all timing out at vitest's 5000ms default on real (unmocked, pre-existing) Supabase calls —
   confirming the problem was Supabase-wide, not this one script.
3. Direct `curl` against the real REST endpoint with the real `SUPABASE_SERVICE_ROLE_KEY`
   reproduced it cleanly: a bare apikey-only request to `/rest/v1/` returned fast (401 in
   ~0.2-0.4s, i.e. the edge/auth layer was fine), but any service-role-authenticated query that
   actually touched a table (`push_subscriptions`, same pattern as the failed `lifelenz_dar`
   writes) timed out completely after 10s with zero response. Reproduced twice.
4. The owner's own Supabase usage dashboard explained it: **"You have exceeded your Pro Plan
   quota in this billing cycle"** with the spend cap ON. Per Supabase's own docs (fetched live,
   `supabase.com/docs/guides/platform/cost-control`): *"Spend cap ON: after exceeding the quota
   for a usage item, further usage of that item is disallowed until the next billing cycle...
   your services will be restricted according to our Fair Use Policy if you consistently exceed
   the quota."* That "restricted" state is exactly what produced hangs/522s rather than a clean
   rejection — the project wasn't "down", it was throttled by its own billing guard.
5. Owner disabled the spend cap. Projected overage for the rest of the Dec 11-30 cycle: **$9.47**
   (Supabase's own number, not an estimate) — in the same ballpark as the estimate given live
   before that screenshot arrived (reasoned from the $0.125/GB disk-overage rate and every other
   covered metric sitting at single-digit % of quota).
6. Restriction did not lift instantly — both Supabase pages warn usage/restriction state "may
   take up to 1 hour to refresh" after a billing change. Re-tested via the same direct curl
   several minutes after disabling the cap; still timing out at that point — consistent with
   the documented refresh delay, not a sign the fix didn't work. Re-measure before assuming this
   note's outcome if revisiting.

**Bottom line: this was a self-inflicted, now-preventable billing-guard throttle, not a true
Supabase infrastructure outage.** The fix going forward (separate task, dispatched to Wren) is a
billing alert so this is caught before the cap bites again, plus a genuine Supabase-reachability
health check distinct from the existing data-freshness monitoring (`stream-freshness.js` tracks
whether *data* is stale, not whether the *backend itself* is reachable).

## Billing alert — no Management API path exists

Checked live (not assumed) whether `scripts/`-level automation could configure a Supabase usage/
spend alert via the Management API (`api.supabase.com`), same way schema/DDL work runs via that
API per CLAUDE.md's standing authorization. **Confirmed there is no such endpoint.** Fetched the
real API reference (`supabase.com/docs/reference/api/introduction`) and the live OpenAPI spec
(`api.supabase.com/api/v1-json`): the Organizations section only has member/role/project listing
and entitlements; the Billing section only has project add-ons (apply/list/remove); usage
endpoints are read-only. **This has to be set up by hand in the Supabase dashboard** (Settings →
Billing, same area as the spend cap toggle) — there is nothing to automate here from this
session's tooling.

## The single-point-of-failure discussion (owner's question, verbatim)

> "learning from this is that if supabase is down or unreachable, we are dead in the water on
> the app. Are we comfortable with our setup for release to other users? should we be
> considering different options?"

Answer given, for the record:

- Auth, every read, every write, every automated pull all go through one Supabase project with
  **no fallback**. `src/db/index.js`'s Dexie/OPFS cache is explicitly documented (CLAUDE.md) as
  "fallback only, not source of truth" — it exists to avoid re-uploading files on a device
  switch, not to keep the app usable during a real outage. A genuine Supabase infra outage (rare,
  but real, and not unique to Supabase — every single-backend architecture has this exposure)
  means every user is locked out, full stop, no degraded/offline mode.
- At 27 stores + one operator, that's an acceptable risk level for a tool only the owner relies
  on day to day. **The stakes change with the plan already in motion: onboarding 250+ real
  employees and a second trusted operator** (the same reason CLAUDE.md gives for the Vercel Pro
  upgrade) — at that point a Time Off request, a shift decision, or a GM pulling up Live Ops
  mid-rush becomes someone else's workday, not just the owner's own dashboard. Worth closing this
  gap before wider rollout, not after.
- Recommended path, cheapest to most involved: (1) a billing alert (manual, dashboard-only, see
  above) so this specific failure mode can't recur silently; (2) a genuine Supabase-reachability
  health check, distinct from existing data-freshness monitoring — dispatched to Wren the same
  day this was raised; (3) extend the existing Dexie/OPFS cache to serve **read-only** views
  during a real outage (incremental, reuses what's already there, turns "dead in the water" into
  "stale but visible") — not yet built, a candidate for later, not urgent; (4) true multi-region/
  multi-provider redundancy — NOT recommended, disproportionate to this scale.

## Self-hosting the database — considered and declined for now

Owner asked what self-hosting would look like "in its entirety." Answer given, for the record,
in case this is revisited later:

- Meridian's auth (magic-link/GoTrue), RLS-enforcing REST layer (PostgREST), Realtime, Storage,
  and Edge Functions are all Supabase-managed services, not just raw Postgres — self-hosting "the
  database" alone would require ripping out and rebuilding all of those. The only option that
  keeps the app's code essentially unchanged is self-hosting the **entire** open-source Supabase
  stack (`supabase/supabase` on GitHub — Postgres, GoTrue, PostgREST, Realtime, Storage, Kong,
  optionally Studio) on owner-provisioned infrastructure.
- What that would actually transfer onto the owner, who is the sole developer/operator with no
  ops team: OS/container patching, Postgres version upgrades, backups AND tested restores (no
  managed PITR button), monitoring/alerting for the exact failure category that triggered this
  whole discussion (now with zero vendor safety net under it), TLS/security hardening, and
  scaling — all DIY. Self-hosting on its own does **not** remove single-point-of-failure risk;
  it just relocates the point of failure from Supabase's infrastructure to the owner's own, and
  true redundancy (replicas, automated failover) is an entirely separate build on top of that.
- Cost: raw compute would likely be cheaper than Supabase Pro + overages at this data volume
  (ballpark $40-80/month VPS), but the dominant cost is the owner's own time, not the server bill
  — every infra incident becomes a solo-operator 2am problem with no support ticket to file.
- **Verdict: not recommended at current scale.** The actual goal (reliability/redundancy) is
  better and far more cheaply served by Supabase's own read-replica/HA add-ons (available at the
  Team tier) or the monitoring+alerting layer above, not by taking on 100% of database operations
  personally. Self-hosting would make sense if there were a dedicated ops capacity or the
  Supabase bill itself became the dominant cost driver — neither is true today. Revisit if either
  of those change, not as a reaction to this one incident.
