# PARKED: Claude integrations (insights panel, store notes, deploy record, SAGE notes). Owner, 2026-12-17

**Status: parked, not cancelled.** Owner, verbatim: "yes let's just make sure it's parked somewhere that it will
resurface when the time is right." This was his answer to: go on the data health badge and the About split, later on
the rest.

**Parked cards (The Pass):**
- req-1797367200001 — Claude's scheduled findings inside Meridian (insights panel, `claude_insights`).
- req-1797373938003 — weekly store notes on each store's page (`claude_store_notes`).
- req-1797373938005 — record Claude's check after each production deploy.
- req-1797373938002 parts A to C — SAGE tool `query_claude_notes`, the `claude_questions` hand-off queue and the
  Follow-ups tab. (Part D, SAGE for Area Supervisor / OM / DO / VP, is live work and NOT parked. GM and below stay
  off; the owner said a later expansion can come "if needed".)

**Why parked.** Every one of these reads rows that Claude's own scheduled checks write into Meridian. As of
2026-12-17 no `claude_*` table exists (measured: `information_schema.tables` returned none) and nothing writes daily,
so the screens would sit empty.

**RESURFACE WHEN:** `claude_data_health` (built for the badge card, req-1797373938001) holds a row on **14 of the last
14 business days**. That shows Claude's daily check is reliable enough to build on.

**How it resurfaces:**
1. In the app: the badge work adds an admin-only line to Stream Health that counts those days and names these cards
   as ready to pick up once the count reaches 14 of 14.
2. On The Pass: the cards carry status `parked` with the same trigger written on them.
3. Here: this file is indexed in MEMORY.md.

When it fires, re-read each card before building. They were written on Dec 15 against v6.14x, and the app has moved
since (role bundles live, scoring rulebook, Reports hub).
