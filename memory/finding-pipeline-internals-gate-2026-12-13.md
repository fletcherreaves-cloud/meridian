# Pipeline-internals visibility sweep (2026-12-13)

## Owner ask (verbatim, live report)

Screenshot of Signals → Live Ops, a store's expanded per-store detail row, rendering:

> "QSRSoft's own DAR pull has been paused since 2026-11-16 — these hours are sourced from
> LifeLenz DAR instead. Product Sales, OEPE, R2P, KVS, Labor %, and TPPH are real; vs Mean, DT
> Parked%, Punch/Need, Gap vs Need/Sched, and 2nd Side Usage aren't tracked by LifeLenz and show
> as "—"."

Two-part instruction:
1. "i want to scour the app and look at from an end user frame of mind. if a warning or comment
   anywhere refers to data pulls and so forth, hide it from all users except admin/developer at
   this time."
2. "Also, any references to owner in these comments, change to developer."

## The gate

New shared helper, `canSeePipelineDetail(userRole, isDeveloper)` in `src/engine/permissions.js`:

```js
export function canSeePipelineDetail(userRole, isDeveloper) {
  return userRole === 'admin' || userRole === 'owner' || !!isDeveloper;
}
```

Matches the existing `userRole==='admin'||userRole==='owner'` convention already used for
`management.js`'s "🗄 Data"/"🔄 Data Pulls" Settings gate, `shift-roster.js`, `security-panel.js`,
`time-off.js`, etc., OR'd with the independent, additive `profiles.is_developer` flag (the same
flag that already gates `App.js`'s `PanelManagerPanel` kill switch, `management.js`'s "🛠 Dev"
tab, and `task-queue.js`'s `dev_notes` field). Deliberately a narrower, string-literal check than
`role.level <= 1` (used in `hasPermission`/`canSeePanel`) so a future non-top-tier role never
silently inherits pipeline-internals visibility through a level comparison.

`userRole`/`isDeveloper` are threaded down from `App.js`'s existing `effectiveRole`/`isDeveloper`
state through each call site below (new props on existing components — no new state anywhere).

## Inventory — what was found and gated (7 instances)

1. **`src/views/signals.js` — `HourlyDetail` (Live Ops per-store hourly table).** The exact
   owner-reported sentence: "QSRSoft's own DAR pull has been paused since 2026-11-16 — these
   hours are sourced from LifeLenz DAR instead. ..." Threaded `userRole`/`isDeveloper` through
   `StoreRow` → `LiveOpsTab` → `src/views/live-ops.js`'s `LiveOpsPanel` → `App.js`'s
   `routePanel==='live-ops'` call site. (`SignalsPanel` no longer hosts `LiveOpsTab` at all —
   relocated out of Signals 2026-12-11 — so only `live-ops.js` needed the new prop.)
2. **`src/views/dt-speedofservice.js` — `DTSpeedOfServicePanel`.** The parallel, near-identical
   fallback-tier banner ("QSRSoft's own DAR pull has been paused since 2026-11-16 (compliance) —
   some hours in this window are sourced from ..."). Same gate, applied directly (no
   sub-component to thread through). `App.js`'s `routePanel==='dt-sos'` call site updated.
3. **`src/views/at-a-glance.js` — Today's Movers strip tooltip.** The `title` attribute named the
   raw table (`qsr_daily_activity_rollup`) and explained the compliance pause. Non-privileged
   viewers now get a plain `"As of <time>"` tooltip instead — the visible caption and the real
   sales/DT figures are unaffected either way. `App.js`'s `AtAGlance` call site updated.
   - **Left deliberately untouched, same tile:** the always-visible (non-tooltip) caption text
     `"· via Sales Ledger + LifeLenz DAR"` next to the date. This is a short, compact "via X"
     attribution rather than a multi-sentence pipeline explanation — closer to the "based on last
     year's sales" business-plain-language end of the spectrum than the "QSRSoft's own DAR pull
     has been paused… sourced from… instead" end. Flagged here rather than unilaterally edited;
     if the owner wants it gated too, it's the same `canSeePipelineDetail` call, applied to that
     span's content instead of its tooltip.
4. **`src/views/labor-tools.js` — `LaborAnalyticsPanel`'s "🎯 Planning/Execution" split tab.**
   The `noSchedData` warning named a specific schema file and a pending database migration
   ("...needs a one-time database migration (supabase/schema-qsr-rollup-scheduled-hours.sql)...").
   Gated the whole sentence off entirely for a non-privileged viewer (no replacement sentence —
   the real Combined Gap figure directly below it is unaffected). Threaded through
   `SchedulingHubPanel`'s `common` props object → `App.js`'s `routePanel==='sched-hub'` call site.
5. **`src/components/SwingAlarm.js` — `SwingFreshnessBanner` tooltip.** The visible
   headline/detail ("🧊 Swing Alarm data frozen since …") were already plain restaurant language
   and stay visible to everyone unconditionally. Only the `title` tooltip, which named the raw
   field `qsrActSummaryRows`, is gated — a non-privileged viewer gets the identical "as of"
   explanation with the raw field name left out. `App.js`'s global `SwingAlarm` mount (visible to
   every role, every panel) updated.
6. **`src/views/store-assessments.js` — `StoreAssessmentsPanel`'s load-failure state.** Named the
   raw table (`store_assessments`) and a schema SQL file to run. Rare in practice (only fires if
   the query itself errors), but reachable by any `analytics.store`-permitted role via Test
   Kitchen, so gated for consistency with the rest of this pass. Non-privileged viewers now see
   only "Could not load store assessments" with no raw error/table/file detail.
7. **`src/views/troubleshooting.js` — `TroubleshootingPanel`'s "🛠 Developer" mode.** Found during
   the broader sweep, not from the owner's screenshot. This panel (any user can open it via the
   global Help/Troubleshoot entry point) has an explicit `👤 End User` / `🛠 Developer` toggle, and
   its own header comment documented that the Developer side was **deliberately** left ungated —
   "any user who opens Troubleshooting can switch into it, not just Owner/Admin." The Developer
   content is exactly "data pulls and so forth": `QSRSOFT_TOKEN` rotation rules, GitHub Actions
   workflow filenames, raw table names, `sage-chat/index.ts` internals. The owner's new, live,
   explicit instruction ("hide it from all users except admin/developer at this time")
   supersedes that earlier, now-stale design decision for this one toggle — the toggle button
   itself is hidden for a non-privileged viewer (mode forced to `'user'`; the End User content,
   which is genuinely for everyone, is completely unaffected). `App.js`'s `showTroubleshoot` call
   site updated.

## Part 3 — "owner" → "developer" reword

**Checked every one of the 7 gated strings directly: none of them contain the word "owner" at
all.** Part 3 was conditional on finding `"until the owner can resolve…"`/`"ask the owner to…"`
style phrasing inside the now-gated strings specifically — there was nothing to reword. (A
broader grep for `"the owner"`/`"ask the owner"`/`"until the owner"` across `src/` turned up many
hits, but they were all either code comments (not user-facing, out of scope) or — the handful
that ARE user-facing, e.g. `eom-dashboard.js`'s digest-test-phase toast, `pricing-engine.js`'s
"the owner's legacy pricing workbook", `labor-allocation.js`'s "the owner's close-down/pre-open
standard", `target-overrides.js`'s "Override-only until the owner sets one" — references to the
real business owner/operator setting a target, receiving a test email, or having built a
reference workbook, not an engineering/developer concept, and explicitly excluded by this
dispatch's own instructions ("Do not touch any instance of the word 'owner' that refers to the
actual business owner/operator concept").

## Considered and deliberately left alone

- **`src/views/analytics.js`'s Data Manager content** (`SYNC_LABEL`, "QSRSoft FOB (auto-pulled,
  GitHub Actions)", etc.) and **`src/views/stream-health.js`** (Stream Health panel) — both gated
  by `perm:'data.opsVisibility'`, which `src/engine/permissions.js` sets `true` for VP/DO/OM as
  well as admin/owner (District-altitude-and-above), not just admin/owner. These are dedicated,
  purpose-built pipeline-visibility tools (their whole job, per the permission key's own label,
  is "View data-stream health & trigger org-wide syncs") rather than stray commentary leaking
  into an ordinary operational display — a materially different situation from Live Ops/DT
  Speed of Service/At-A-Glance/Labor Tools, which are GM/AS-visible and were never meant to carry
  pipeline internals at all. **Flagging for the owner's judgment**, since "admin/developer" per
  his own phrasing is narrower than `data.opsVisibility`'s VP/DO/OM floor — if he wants Data
  Manager/Stream Health restricted further too, that's a separate, bigger product-judgment call
  (narrows a permission three roles currently have, on purpose, per the 2026-11/12 RBAC audits
  recorded in CLAUDE.md), not something to decide unilaterally inside this sweep.
- **`src/views/pull-schedule-settings.js` (`PullScheduleEditor`)** — already gated: it's wired
  into `management.js`'s "🔄 Data Pulls" Settings tab, which is itself
  `userRole==='admin'||userRole==='owner'`-gated (the exact convention this dispatch's new helper
  matches). No change needed.
- **`src/views/dt-speedofservice.js`'s "No DT data found" zero-data message** ("...checked
  qsr_daily_activity, LifeLenz DAR, and the dar_rows manual upload; none have rows here") — names
  two raw table identifiers and fits the dispatch's own criteria, but is a distinct message from
  the gated "sourced from X instead" explanation (a genuine "nothing in any tier" state, not an
  explanation of a partially-populated row), and gating it would touch an existing test
  (`dispatch-dt-speedofservice-fallback-tier-2026-12-10.test.js`'s "names all three sources
  checked" case) for a rarely-hit edge case. Left alone this pass; flagging as a candidate for a
  follow-up if the owner wants full coverage of every table-name mention, not just the DAR-pause
  explanations.
- **`src/views/sage.js`'s "⚠ Supabase not configured" empty-state** and its **`🐞 Log` →
  `buildTroubleshootPrompt()`** output — the Log action is DESIGNED to be technical: it is an
  explicit, opt-in action that generates a ready-to-paste troubleshooting prompt for Claude Code,
  never passively shown. The "Supabase not configured" message only fires when Supabase itself is
  unreachable, at which point essentially nothing else in the app works either (including login),
  so there's no ordinary-user-facing context in which this renders usefully gated vs. ungated.
  Left alone.
- **`src/views/task-queue.js`'s seeded Feature Request descriptions** (e.g. "Daily GitHub Actions
  sync of op supplies purchases via Playwright auth → qsr_ebos_daily table") — historical roadmap
  seed data describing shipped work, visible in the Feature Requests panel to whoever can see it
  (broadly, per CLAUDE.md: "Supabase-backed, pre-seeded with roadmap history"). Technically fits
  the letter of "comment refers to data pulls," but rewriting curated historical roadmap copy is
  a different, larger-blast-radius editorial decision than gating a live warning banner — left
  alone, flagged here rather than touched unilaterally.

## Tests

`src/__tests__/dispatch-pipeline-internals-gate-2026-12-13.test.js` — 17 tests, one per gated
instance (privileged-sees-it / ordinary-role-doesn't / fails-closed-with-no-prop), each rendering
the REAL consumer component (`LiveOpsTab`, `DTSpeedOfServicePanel`, `AtAGlance`, `SwingAlarm`,
`StoreAssessmentsPanel`, `TroubleshootingPanel`) end to end, plus a direct unit test of
`canSeePipelineDetail` itself — per this repo's "would this verification still pass if the wiring
were deleted" standing rule, a test that only called the helper function could pass unchanged
with every one of these 7 call sites left ungated.

Also updated `src/__tests__/dispatch-dt-speedofservice-fallback-tier-2026-12-10.test.js`'s
`renderPanel` helper to pass `userRole:'admin'` by default — that file's own job is asserting the
fallback banner's CONTENT (which tiers it names, which fields are real), which now needs a
privileged viewer to render at all; the gate itself is covered by this dispatch's own new test
file.
