// @ts-nocheck
export default {version:'6.066', date:'2026-12-11', changes:[
  'New: a real Supabase-reachability health check, distinct from the existing per-stream data-'
  + 'freshness checklist. Built from today\'s incident -- a Supabase Pro Plan spend-cap throttle '
  + 'made every service-role query that touched a real table hang 10s+ with zero response, '
  + 'looking exactly like a platform outage from the outside, and nothing anywhere caught it '
  + '(found by hand, mid-investigation, with a manual curl -- see memory/finding-supabase-spend-'
  + 'cap-outage-and-resilience-2026-12-11.md). `scripts/supabase-health-check.mjs` now runs a '
  + 'cheap, bounded-timeout probe (10s cap, matching the measured hang) against `org_config` '
  + 'every 30 minutes (`.github/workflows/supabase-health-check.yml`), classifies it healthy / '
  + 'degraded / unreachable (`src/engine/supabase-health.js`), and records the result to a new '
  + 'singleton `supabase_health_checks` table. Watched by the existing Sync Failure Watch '
  + 'mechanism on an unreachable result -- no second failure-watch path built. Surfaced in the '
  + 'Stream Health panel as its own "Database reachability" banner, deliberately separate from '
  + 'the per-stream freshness rows below it, so "is Supabase itself up" is never confused with '
  + '"is this one data stream fresh." 22 new tests.',
]};
