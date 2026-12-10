// @ts-nocheck
export default {version:'6.046', date:'2026-12-10', changes:[
  'Panel effectiveness scorecard (The Pass decision card, "Yes to all" — the owner\'s own ' +
  'UX-coherence ask from the 2026-07 vision doc, named stale in the 2026-12-04 strategic review, ' +
  'never started). Measured BEFORE building anything: app_panel_sessions (v6.045, merged hours ' +
  'earlier) had EXACTLY ZERO real rows in production — a live service-role read returned ' +
  '`content-range: */0`, calibrated against the same credential reading `app_access_log` ' +
  '(`0-0/925`, real rows) and a deliberately-wrong column on the same table (`42703`, not ' +
  '`*/0`), so the zero is this table\'s real state, not a broken probe. Given that, this does ' +
  'NOT ship a scorecard that renders confident-looking numbers from zero data — it ships the ' +
  'engine + UI already wired to classify real sessions the moment they accumulate, deliberately ' +
  'showing "not enough data" today rather than hiding that reality. New pure engine ' +
  'src/engine/panel-effectiveness.js (classifyPanelEffectiveness/buildPanelEffectiveness/' +
  'buildEffectivenessOverview): combines panel-usage.js\'s existing per-panel usage aggregation ' +
  'with panel-registry.js\'s own kind/section metadata into one of 4 named statuses — ' +
  'insufficient-data (<10 lifetime sessions, a first-cut floor), healthy, attention (high bounce ' +
  'rate ≥30% and/or low active-engagement ratio <25% of visible time), or dead-weight (a ' +
  'promoted, live surface — kind:nav or hub-tab — not viewed in 30+ days despite clearing the ' +
  'session floor). Every status carries the concrete named reason(s) that produced it, never a ' +
  'bare label. Deliberately NOT a fabricated 0-100 score — this data can\'t support that ' +
  'precision yet, and inventing one would be scoring from vibes, not measurement. Same standing ' +
  'exclusion as panel-usage.js: never correlates usage with store performance (declined by the ' +
  'owner when this telemetry was first scoped). New "Effectiveness" tab in access-log.js (6th ' +
  'tab alongside Timeline/Panels/Bounces/Cadence/Roles), reusing the SAME already-loaded ' +
  'app_panel_sessions rows — no new data fetch, no new access surface, same admin/owner-only RLS ' +
  'boundary. 7 new tests (6 panel-effectiveness.test.js classification cases, 1 real-component ' +
  'test added to access-log-panel-sessions.test.js per the "would this verification still pass ' +
  'if reverted" rule — it renders the real AccessLogPanel, not just the engine). Full ' +
  'measurement + reasoning: memory/finding-panel-effectiveness-scorecard-2026-12-10.md.',
]}
