# SAGE++ Tier 1 — persisted findings + first analysis tool (2026-12-03)

Owner asked to explore embedding deep, multi-step agentic analysis (the kind a Claude Code
session does — run real engine code against real data, cross-reference external sources, write
up a conclusion) directly inside Meridian, alongside the ability to eventually generate panels
and reports. Full strategic discussion wasn't captured in a memory file (it happened in chat,
not here) — this file covers only the concrete Tier 1 slice that got built the same day.

## The two-tier split (why this is scoped the way it is)

"Deep analysis inside the app" and "build panels/reports from inside the app" are different risk
classes. The first is read-and-reason: it needs data access and tool-calling, nothing more. The
second is write-and-deploy: it needs the power to change the live app's own code. This file is
Tier 1 only — an agentic extension of SAGE that can investigate and persist a finding. Tier 2
(agent-authored panels) was explicitly deferred, staged by risk (declarative spec with no deploy
first; a real PR-gated code change later; never an auto-deployed one) — not built here.

## What shipped

**`supabase/schema-sage-findings.sql`** — new `sage_findings` table. Conventions matched directly
against the live schema (`schema-security-findings.sql`'s tenant_id default + loc column,
`schema-rls-phase2-loc.sql`'s wrapped `(select public.my_locs())` RLS pattern — bare `my_locs()`
measured 590ms/row vs 13.8ms wrapped), not guessed. `confidence` (`measured`/`corroborated`/
`hypothesis`) makes this session's own self-correction discipline from the November tax
reconciliation (memory/finding-november-tax-reconciliation-2026-12-03.md) structural instead of
just a habit — a SAGE-authored finding can't claim more certainty than that investigation ended
up earning after two rounds of correction. Writes are service-role only (sage-chat's own client),
same "no insert/update/delete policy for any role" pattern as `security_findings`; reads are
loc-scoped via `public.my_locs()`. **Run directly against the live database** (owner-authorized,
2026-12-03) via the Supabase Management API's `/v1/projects/{ref}/database/query` endpoint, not
left as a file for manual execution — verified after running: 13 columns present with correct
types, RLS enabled, exactly one policy (`sage_findings: loc-scoped read`).

**`supabase/functions/sage-chat/index.ts`** — new tool `check_delivery_tax_rates`. Imports
`checkOrdersTax` directly from `../../../src/engine/delivery-reconciliation.js` (same
already-deployed relative-import pattern `eom-ledger-baseline.js` uses) — reuses the exact,
already-tested engine code the Delivery Reconciliation panel runs, not a reimplementation. Queries
`uber_eats_order_detail` + `store_tax_rates`, RBAC-scopes output via the existing `applyScope`
helper, and bakes the hard-won epistemic caveat directly into both the tool's description AND its
returned `interpretation_note` field: a `missing_municipal` result is a measured pattern, not a
confirmed error, since neither Meridian nor Uber Eats Manager exposes a per-order delivery
address. This is the one lesson from today's reconciliation work that must never be allowed to
regress once this runs unattended inside SAGE. `save_finding: true` persists a write-up to
`sage_findings` with `confidence: 'corroborated'` (not `'measured'` — the underlying mismatch
counts are measured, but the cause is not), `linked_panel: 'delivery-reconciliation'`.

Threaded `userId` through `scope`/`runTool` (previously only `allowed`/`role`/`tenantId` were
passed) so a saved finding's `created_by` is real, not null.

**`src/views/sage.js`** — `buildSystemPrompt`'s numbered tool list updated to 15 (was 14), with
the same caveat text, so the list that documents tools TO THE MODEL doesn't drift from the real
`TOOLS` array the way this exact list drifted twice before (CLAUDE.md's own SAGE section has two
recorded corrections of this same list going stale).

## Deliberately NOT done yet

- **The `sage-chat` Edge Function has not been redeployed.** The schema change is live (additive,
  inert until used); the code change ships through the normal PR/review pipeline first, per this
  session's own judgment that new SAGE capability deserves a look before it changes what SAGE
  does for a real session right now — not auto-merged like a routine fix.
- **No long-running agent loop.** This tool is a single bounded query + compute + optional write,
  not a multi-step investigation like today's tax reconciliation. A genuine multi-step SAGE
  investigation would need to move off a single request/response — `scripts/sage-run.mjs`'s
  existing hourly GitHub Action runner is the natural precedent for that infrastructure, not
  something built from scratch — but that's future work, not part of this slice.
- **No usage ledger.** Discussed (a `brigade_dispatches`-style table logging tokens/duration per
  dispatch) but not built — a separate piece from this tool.
