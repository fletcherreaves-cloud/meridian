// @ts-nocheck
// ── Curated Home Phase 1 (memory/plan-overnight-notes-72-2026-11-06.md §2, task #92) ────────────
// Front door onto Morning Brief's already-proven correlation engine (computeMorningBrief(),
// src/features/morning-brief.js), with the two real additions the plan doc scopes for Phase 1:
// (a) role-cascaded VOICE (src/engine/curated-home.js's altitudeForRole()/buildCuratedHomeItems())
// -- same facts, different altitude of language, never a different data scope (RBAC already
// handles that); (b) a genuine per-user FORMAT preference (checklist/bullets/narrative), stored
// once in Supabase user_settings, respected by this panel's own render path.
//
// Deliberately shipped as its OWN panel (not a replacement of the app's literal Command/Home
// view) -- see this PR's own body for why that's a judgment call, not an oversight.
//
// ── Phase 2 (2026-11-07, task #106, owner ask) ──────────────────────────────────────────────
// "more graphical... instantly grabbing a user's attention... charts or graphs and tiles/mini
// tiles... clickable links back to relevant data." Three additions, all layered on the SAME
// `items`/`summary` from buildCuratedHomeItems() -- no new data source, no change to the role-
// voice engine (src/engine/curated-home.js is untouched by this phase):
//   1. A summary header: colored stat tiles (real store counts, never just icons) + a severity
//      distribution bar -- a real chart, not decoration, per the dataviz skill's "pick the form"
//      step (this is a magnitude-by-status read, so a stacked bar is the right form, not a donut
//      or a card wall of icons). Uses flex-width div segments rather than SVG arcs -- simpler,
//      and this codebase already prefers plain divs for a bar-shaped magnitude read (see
//      StatTile's own sibling panels); SVG is reserved for geometry a flex box can't express
//      (trend lines, angles), per the inline-SVG examples already in trends.js/signals.js/etc.
//   2. Checklist and Bullets both render the SAME `ItemCard` tile (icon badge, severity-tinted
//      border, store chips, drill-through link) -- the owner's "tiles/mini tiles" ask, applied to
//      both density levels rather than only one. Narrative stays prose (that's the point of
//      offering it as a third format) but gains a compact row of drill-through chips under the
//      text, so the "clickable links back to relevant data" bonus isn't format-gated.
//   3. `RULE_PANEL`/`RULE_PANEL_LABEL` maps all 12 real MORNING_RULES ids (src/features/
//      morning-brief.js) to a real panel-registry id (src/app/panel-registry.js) -- full
//      coverage, not partial: 5 controls rules (DRAWER_OPENS/REFUND_OVERRING/TRED_SPIKE/
//      GC_SALES_DIVERGE/CASH_OS) -> `security`; FOOD_COST_HIGH -> `fob-analysis`; 5 service
//      rules (STAFFED_SLOW/STAFFED_NO_PARK/TIMER_GAMING/KVS_USAGE_LOW/DAYPART_OEPE) -> `dt-sos`;
//      SMG_OSAT_LOW -> `smg-voice`. Every id checked directly against panel-registry.js, not
//      guessed. `onNav` reuses the exact mechanism At A Glance's own Action Checklist already
//      uses (`onNav(panelId)` -> App.js's `goRoute(id)`) -- App.js now passes the same
//      `onNav:v=>goRoute(v)` wiring into this panel. Fully optional: with no `onNav` prop, every
//      drill-through link simply doesn't render (no dead buttons), so this panel still works
//      standalone (e.g. in a test) without the App.js wiring.
import * as React from 'react';
import { sName, operatorGroups, unpadLoc, INV_ORG_COORDS, STORE_NAMES } from '../constants.js';
import { withAlpha } from '../utils/fmt.js';
import { LocationSelector, buildLocationHierarchy, locationSelectorLocs, useCustomLocationGroups } from '../components/PanelControls.js';
import {
  loadUserSetting, saveUserSetting, loadInvCountSessions, saveRecommendation,
  loadOpenRecommendations, updateRecommendationOutcome,
} from '../lib/supabase.js';
import { sessionsFromLog, classStreak, classSave, CLASSES } from '../engine/count-cycle.js';
import { periodKey } from '../engine/eom-inventory.js';
import { computeMorningBrief, getLatestBriefDate, useBriefDarByLoc } from '../features/morning-brief.js';
import { altitudeForRole, buildCuratedHomeItems, viewAsAllowedLocs } from '../engine/curated-home.js';
import { operatorStores } from '../engine/operator-ledger.js';
import { dKey } from '../utils/date.js';
import { callSageOnce } from '../lib/sage-client.js';
import {
  huddleScopeKey, huddleStorageKey, buildHuddleFacts, huddleSystemPrompt, huddleUserMessage,
  relayCandidatesFor, slugHeadline,
} from '../engine/huddle-narrative.js';
import {
  huddleFlagHistoryKey, snapshotFlagsForHistory, appendFlagHistory, preWarnCandidates, preWarnFactsFor,
} from '../engine/huddle-pre-warn.js';
import { dedupeKeyFor } from '../engine/recommendation-ledger.js';
import { GamePlanFormat, StoreChip } from './game-plan-view.js';
import { RULE_PANEL, RULE_PANEL_LABEL, RULE_PANEL_PARAMS } from '../engine/game-plan.js';
import { ShiftScoreboardFormat } from './shift-scoreboard-view.js';
import { PatchPlanFormat } from './patch-plan-view.js';
import { BridgeFormat } from './bridge-view.js';
import { OperatorLedgerFormat, stateLabel } from './operator-ledger-view.js';
import { freshCountSessionPrompts } from '../engine/spot-check-ruler.js';
import { SpotCheckRulerModal } from './spot-check-ruler-view.js';
import { Eyebrow, PageTitle, CapsuleToggle } from '../components/PersonBadge.js';
import { DataHealthBadge } from '../components/DataHealthBadge.js';

const h = React.createElement;
const div  = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

const FORMAT_KEY = 'curated_home_format';
const FORMAT_LS_KEY = 'mf_curated_home_format';
// Which real operator group (src/constants.js's operatorGroups() keys) this account identifies
// as -- self-service, not a role (owner request 2026-11-08: "Operator" stays a view on top of an
// existing owner/VP/admin account rather than a new RBAC tier needing a DB CHECK-constraint
// change; see memory/plan-operator-ledger-mockup-2026-11-08.md). Same load/save pattern as the
// format preference just below.
const OPERATOR_GROUP_KEY = 'curated_home_operator_group';
const OPERATOR_GROUP_LS_KEY = 'mf_curated_home_operator_group';
// OM/DO/VP cascading scope picker (owner request 2026-11-12) -- a LocationSelector `{level,id}`
// (or `{level:'multi',ids}`) value, separate from OPERATOR_GROUP_* above (that stays the real
// operator's own self-identity; this is "which slice of MY OWN already-visible stores do I want
// my home screen to focus on").
const HOME_SCOPE_KEY = 'curated_home_scope';
const HOME_SCOPE_LS_KEY = 'mf_curated_home_scope';
// 'gameplan'/'patch' (owner request 2026-11-07, following the "Four Decks" mockup exploration)
// are the new FRONT-FACING defaults, one per altitude -- Game Plan is the GM/SM/AM/DM day (no
// meaning for a multi-store pattern), The Patch is the DO/OM/Area Supervisor territory view (no
// meaning for a single store or a whole district). Owner's own framing: "create a new set of
// main overlay. Keep the other intact and make it optional for users, but make this the front
// facing version." Checklist/Bullets/Narrative stay fully intact and reachable at every altitude
// -- never removed, never the thing being replaced, just no longer the first thing a fresh login
// sees. FORMAT_ALTITUDE says which single altitude a format is meaningful at; a format absent
// from this map (Checklist/Bullets/Narrative) is meaningful at every altitude, as before.
// 'ledger' (owner request 2026-11-07/08) is NOT keyed in FORMAT_ALTITUDE like gameplan/patch --
// it's meaningful at 'district' altitude, same as Checklist/Bullets/Narrative, but ALSO needs a
// real operator_group set on this account (an owner/VP/admin with no operator identity gets no
// change in behavior at all). See formatFitsAltitude below for the combined gate.
// Checklist/Bullets/Narrative consolidation (owner request 2026-11-09: "Checklist, Bullets and
// Narrative are all the same except the look... give user preference in how they want to see the
// data... add an in panel view options... That way only the one they chose is visible. Also, can
// drop the word Format at this point as well.") -- these three used to be three separate always-
// visible entries in this same top picker. They're now ONE entry ('dataview') in the top picker,
// labeled dynamically with whichever of the three the user currently has picked; the actual
// Checklist/Bullets/Narrative CHOICE moves to a small in-panel "View" control rendered alongside
// the data itself (see dataViewPicker below), so only the chosen one is ever visible -- never
// three competing buttons for what is, underneath, the identical item list.
// 'bridge' (owner request 2026-11-07, built 2026-12-05 -- the 4th and last "Four Decks" screen)
// is the district/VP/Owner/Admin front door -- district/company-wide rollups and cross-store
// comparisons, same new-default-per-altitude treatment gameplan/patch already got. It is NOT
// the same thing as 'ledger': The Ledger is one self-identified OPERATOR's own footprint (needs
// operatorGroup or canFlexScope to even apply); The Bridge is the whole district every owner/
// VP/admin account already sees, with no operator-identity concept involved at all -- see
// formatFitsAltitude below, where 'bridge' uses the plain FORMAT_ALTITUDE gate every other
// altitude-pinned format uses, same as gameplan/scoreboard/patch, rather than 'ledger''s special
// case.
const FORMATS = [
  { id: 'gameplan', label: 'Game Plan' },
  { id: 'scoreboard', label: 'Shift Scoreboard' },
  { id: 'patch', label: 'The Patch' },
  { id: 'bridge', label: 'The Bridge' },
  { id: 'ledger', label: 'The Ledger' },
  { id: 'dataview', label: 'Checklist' }, // label unused -- overridden dynamically, see formatPicker
];
const FORMAT_ALTITUDE = { gameplan: 'store', scoreboard: 'store', patch: 'patch', bridge: 'district' };
// District altitude now defaults to 'bridge' (was 'dataview'/Checklist) for the same reason
// store/patch altitude default to gameplan/patch -- one real front door per altitude, for
// anyone who has never set a preference. canFlexScope (om/do/vp) and an operatorGroup-identified
// owner/admin still default to 'ledger' first (see defaultFormat below) -- unchanged, since
// those are real, more specific self-service choices this account already made.
const DEFAULT_FORMAT_BY_ALTITUDE = { store: 'gameplan', patch: 'patch', district: 'bridge' };

// The three data-view styles, now a SEPARATE per-user preference from the top-level format pick
// (same Supabase user_settings + localStorage mirror pattern as FORMAT_KEY/FORMAT_LS_KEY above).
const DATA_VIEW_STYLES = ['checklist', 'bullets', 'narrative'];
const DATA_VIEW_LABELS = { checklist: 'Checklist', bullets: 'Bullets', narrative: 'Narrative' };
const DATA_VIEW_KEY = 'curated_home_data_view';
const DATA_VIEW_LS_KEY = 'mf_curated_home_data_view';

const SEV_COLOR = { RED: '#ef4444', AMBER: '#f59e0b', GREEN: '#10b981' };
const SEV_DOT   = { RED: '!', AMBER: '~', GREEN: '✓' };

// ruleId -> real panel-registry id (src/app/panel-registry.js). Every one of MORNING_RULES' 12
// rule ids (src/features/morning-brief.js) is covered -- checked against the real registry, not
// guessed; see the Phase 2 header comment above for the per-rule reasoning.
// RULE_PANEL/RULE_PANEL_LABEL now live in engine/game-plan.js (owner feedback, 2026-11-11) so
// game-plan-view.js's ActionsCard can reuse the exact same rule->panel mapping for its own
// drill-through links without a circular import (this file already imports GamePlanFormat from
// game-plan-view.js).

// ── Phase 2 shared pieces: summary header + item tile ───────────────────────────────────────

// Daybreak pass (2026-12-10, memory/plan-daybreak-rollout-2026-12-09.md): checked against
// `Eyebrow` and declined. `label` here is severity-COLORED (red/amber/green, matching the dot
// beside it), not `Eyebrow`'s fixed muted `var(--text3)` -- forcing it through `Eyebrow` would
// drop the color cue that's the whole point of this tile (same reasoning the AAG 4th pass used
// for not collapsing a colored stat number into a pill). Also no paired `PageTitle` follows it
// (the big number below is a bare `span`, not styled as a title) -- see the real Eyebrow+PageTitle
// conversion lower in this file (the altitude-view header) for the shape this one is NOT.
//
// Real store counts, not just a colored icon -- CLAUDE.md's "Voice by role" rule requires the
// exact number to stay visible next to any plain-language/graphical framing.
function StatTile({ sev, count, label }) {
  return div({ style: {
    flex: '1 1 110px', minWidth: 100, borderRadius: 10, padding: '10px 14px',
    background: withAlpha(SEV_COLOR[sev], '14'), border: '1px solid ' + withAlpha(SEV_COLOR[sev], '40'),
    display: 'flex', flexDirection: 'column', gap: 2,
  } },
    div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
      span({ style: { width: 7, height: 7, borderRadius: '50%', background: SEV_COLOR[sev], flexShrink: 0 } }),
      span({ style: { fontSize: 10, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: SEV_COLOR[sev] } }, label)),
    span({ style: { fontSize: 26, fontWeight: 800, color: 'var(--text,#111827)', lineHeight: 1.1 } }, String(count)),
  );
}

// A real chart: store-count magnitude by status, as a stacked bar (dataviz skill's mark spec --
// 2px gap between stacked segments, status colors reserved/never reused for identity). Renders
// nothing when every count is zero (no data yet) rather than an empty/misleading bar.
function SeverityBar({ summary }) {
  const segs = [
    { sev: 'RED', n: summary.red || 0 },
    { sev: 'AMBER', n: summary.amber || 0 },
    { sev: 'GREEN', n: summary.green || 0 },
  ].filter(s => s.n > 0);
  const total = segs.reduce((a, s) => a + s.n, 0);
  if (!total) return null;
  return div({ role: 'img', 'aria-label': 'Store status distribution: ' + segs.map(s => s.n + ' ' + s.sev.toLowerCase()).join(', '),
    style: { display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden', gap: 2, marginTop: 10 } },
    segs.map(s => div({ key: s.sev, title: s.sev + ': ' + s.n + ' store' + (s.n !== 1 ? 's' : ''),
      style: { flex: s.n, background: SEV_COLOR[s.sev] } })),
  );
}

function DrillLink({ ruleId, onNav }) {
  const panelId = RULE_PANEL[ruleId];
  if (!panelId || !onNav) return null;
  return h('button', {
    type: 'button',
    onClick: (e) => { e.stopPropagation(); onNav(panelId, RULE_PANEL_PARAMS[ruleId]); },
    style: {
      marginTop: 2, padding: '4px 10px', borderRadius: 999, border: '1px solid var(--bdr,#e5e7eb)',
      background: 'var(--surf2,#f3f4f6)', color: 'var(--text2,#4b5563)', fontSize: 11, fontWeight: 700,
      cursor: 'pointer', alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 4,
    },
  }, 'Go to ' + RULE_PANEL_LABEL[panelId] + ' →');
}

// Daybreak pass (2026-12-10): the store-name chips below were checked against `StatusPill` and
// declined -- they identify a STORE, not a status/severity (no good/warn/crit/muted meaning),
// so `StatusPill`'s tone enum has nothing real to map them onto (same "category tag, not a
// severity" reasoning Task Queue's `TypeBadge`/`CategoryBadge` write-up used). `StatusPill` also
// forces `textTransform:'uppercase'`, which would turn a mixed-case store name like "Durant"
// into "DURANT" for no reason. Left as a plain identity tag. The icon badge just below (a 26px
// rounded-square box holding an emoji/dot) was checked against `Avatar` too -- it's a severity
// glyph, not a person's initials, and this whole panel has no per-person rows for `Avatar` to
// attach to (same finding as At A Glance's and Task Queue's own write-ups: everything here is
// per-store or per-operator-group, never per-person).
//
// One tile, reused by both Checklist and Bullets (the owner's "tiles/mini tiles" ask) -- severity
// color as a left accent + tinted background, icon badge, store chips, optional drill-through.
function ItemCard({ it, onNav, compact }) {
  return div({ key: it.id, className: 'ch-item', style: {
    display: 'flex', flexDirection: 'column', gap: 6, padding: compact ? '10px 12px' : '14px 16px',
    borderRadius: 10, border: '1px solid ' + withAlpha(SEV_COLOR[it.severity], '35'),
    borderLeft: '4px solid ' + SEV_COLOR[it.severity], background: withAlpha(SEV_COLOR[it.severity], '08'),
  } },
    div({ style: { display: 'flex', gap: 10, alignItems: 'flex-start' } },
      div({ style: {
        width: 26, height: 26, borderRadius: 7, flexShrink: 0, display: 'flex', alignItems: 'center',
        justifyContent: 'center', fontSize: 14, background: withAlpha(SEV_COLOR[it.severity], '22'),
      } }, it.icon || SEV_DOT[it.severity]),
      div({ style: { flex: 1, minWidth: 0 } },
        div({ style: { fontWeight: 700, fontSize: 13.5, color: 'var(--text,#111827)' } }, it.headline),
        !compact && div({ style: { fontSize: 12, color: 'var(--text2,#4b5563)', marginTop: 2 } }, it.detail),
      ),
    ),
    div({ style: { display: 'flex', flexWrap: 'wrap', gap: 5 } },
      it.storesAffected.map((s, i) => h(StoreChip, {
        key: s, name: s, loc: it.storesAffectedLocs?.[i], ruleId: it.ruleId, onNav,
        color: 'var(--text3,#6b7280)', bg: 'var(--surf2,#f3f4f6)',
      }))),
    !compact && it.action && div({ style: { fontSize: 11.5, color: 'var(--text3,#6b7280)' } }, it.action),
    h(DrillLink, { ruleId: it.ruleId, onNav }),
  );
}

function EmptyState() {
  return div({ style: { fontSize: 13, color: 'var(--text3,#6b7280)', padding: '20px 0', textAlign: 'center' } }, 'Nothing flagged right now.');
}

// The loading state for `bodyReady===false` (2026-12-05 fix) -- replaces a format's real
// flag-dependent body (never the stable header chrome above it: Huddle banner, format picker,
// scope tag, Count Follow-Up prompt) while this account's cloud/auto streams are still landing.
// Same honest wording convention as performance-reviews.js's own "Still loading live data from
// the cloud" dataReady hint, scoped to what THIS panel reads (the morning-brief correlation
// engine's full input set, not Performance Reviews' KPI sources).
function LoadingBody() {
  return div({
    style: {
      padding: '28px 20px', textAlign: 'center', fontSize: 13, color: 'var(--text3,#6b7280)',
      background: 'var(--surf,#fff)', border: '1px solid var(--bdr,#e5e7eb)', borderRadius: 14,
    },
  }, 'Still loading live data from the cloud — flag counts and store-level detail settle in a moment.');
}

// ── Format renderers ──────────────────────────────────────────────────────────
// All three take the SAME `items` (src/engine/curated-home.js's buildCuratedHomeItems() output)
// -- the facts and the action never change between formats, only how densely/how prose-like
// they're presented. Per CLAUDE.md's "Voice by role" rule: the number and the decision stay
// visible and exact in every one of these, never replaced by the plain-language framing.

function ChecklistFormat({ items, onNav }) {
  if (!items.length) return EmptyState();
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    items.map(it => h(ItemCard, { key: it.id, it, onNav })));
}

function BulletsFormat({ items, onNav }) {
  if (!items.length) return EmptyState();
  return div({ style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 } },
    items.map(it => h(ItemCard, { key: it.id, it, onNav, compact: true })));
}

// Narrative re-imagined (owner request 2026-11-08: "clean up the narrative view... make it
// easier to read"). What was wrong: every item of a given severity got concatenated with
// `.join(' ')` into ONE run-on paragraph -- 5 red flags read as a single wall of text with no
// visual break between unrelated stores/issues, severity had no color cue at all in this format
// (unlike Checklist/Bullets' ItemCard), and the action -- the actual "what to do" -- was buried
// mid-sentence with no visual distinction from the diagnostic detail around it. Same underlying
// facts as the other two formats (CLAUDE.md's "Voice by role" rule: the number and the decision
// both stay visible, never replaced), re-laid-out as one short block per item instead of one
// blob per severity tier:
//   [severity dot]  Headline   ·  Store A, Store B
//                    Detail sentence, same prose tone as before.
//                    → Action, in the item's own severity color so it's the visual lead, not
//                      the last clause of a run-on sentence.
// Still genuinely "Narrative" (flowing text, not a tile/card -- that's Checklist/Bullets' job),
// still fully data-driven (never hardcodes wording for a specific rule/category).
const NARR_SEV_RANK = { RED: 0, AMBER: 1, GREEN: 2 };
function NarrativeFormat({ items, summary, onNav }) {
  if (!items.length) {
    return div({ style: { fontSize: 13.5, color: 'var(--text2,#4b5563)', lineHeight: 1.7 } },
      'Nothing worth a call today — all clear across the board.');
  }
  const ordered = [...items].sort((a, b) => (NARR_SEV_RANK[a.severity] ?? 9) - (NARR_SEV_RANK[b.severity] ?? 9));
  const distinctRuleIds = [...new Set(items.map(i => i.ruleId))].filter(r => RULE_PANEL[r]);
  return div({ style: { display: 'flex', flexDirection: 'column', gap: 16 } },
    ordered.map((it, i) => div({ key: it.id || i, style: { display: 'flex', gap: 10, alignItems: 'flex-start' } },
      span({ style: { width: 7, height: 7, borderRadius: '50%', background: SEV_COLOR[it.severity],
        flexShrink: 0, marginTop: 6 } }),
      div({ style: { flex: 1, minWidth: 0 } },
        h('p', { style: { margin: 0, fontSize: 13.5, lineHeight: 1.65 } },
          h('strong', { style: { color: 'var(--text,#111827)', fontWeight: 700 } }, it.headline),
          it.storesAffected?.length && span({ style: { color: 'var(--text3,#6b7280)', fontWeight: 600 } },
            '  ·  ' + it.storesAffected.join(', ')),
        ),
        it.detail && h('p', { style: { margin: '3px 0 0', fontSize: 13, color: 'var(--text2,#4b5563)', lineHeight: 1.65 } },
          it.detail),
        it.action && h('p', { style: { margin: '5px 0 0', fontSize: 12.5, color: SEV_COLOR[it.severity], fontWeight: 600, lineHeight: 1.5 } },
          '→ ' + it.action),
      ),
    )),
    distinctRuleIds.length > 0 && div({
      style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4, paddingTop: 12, borderTop: '1px solid var(--bdr,#e5e7eb)' },
    }, distinctRuleIds.map(r => h(DrillLink, { key: r, ruleId: r, onNav }))),
  );
}

const RENDERERS = { checklist: ChecklistFormat, bullets: BulletsFormat, narrative: NarrativeFormat };

// ── Panel ──────────────────────────────────────────────────────────────────────
// `onNav` (Phase 2, optional): App.js passes `v=>goRoute(v)` -- the exact mechanism At A
// Glance's own Action Checklist uses for its "Go to Dialed-In →" links. With no `onNav`, every
// drill-through link in this panel simply doesn't render -- no dead buttons.
// Same red/amber/green/noData/totalFlags formula computeMorningBrief() itself uses
// (src/features/morning-brief.js) -- re-derived here for a scoped SUBSET of stores, since
// brief.summary is always computed over the full `ds` the caller's RLS already returned (correct
// for a real GM/DO, whose own ds is already scoped that narrowly; wrong for an admin/owner
// simulating one via viewAsScope, whose own ds covers everything).
function summarizeStores(stores) {
  return {
    red: stores.filter(s => s.severity === 'RED').length,
    amber: stores.filter(s => s.severity === 'AMBER').length,
    green: stores.filter(s => s.severity === 'GREEN').length,
    noData: stores.filter(s => s.severity === 'NODATA').length,
    totalFlags: stores.reduce((a, s) => a + (s.flags?.length || 0), 0),
  };
}

// The Huddle -- Phase 1 (owner request 2026-11-08). One click-to-generate AI narrative line,
// cached per (scope, business day) in user_settings -- see src/engine/huddle-narrative.js for
// why it's click-triggered rather than auto-fired, and why the cache key is shaped the way it is.
// Renders identically across every format (gameplan/patch/ledger/checklist/bullets/narrative);
// each render branch below just passes the right `stores` subset for its own altitude/scope.
// Task #125/#128 (memory/plan-huddle-phase2-2026-11-08.md "Memory"/"The Save") -- the 3 classes
// that actually matter to a GM-facing count-cycle note (Non-Product has no owner-stated weekly/
// mid-month rule attached to it, same scope every count-cycle UI surface already uses).
const HUDDLE_CYCLE_CLASSES = CLASSES.filter(c => c !== 'Non-Product');

// Task #125/#128 §3/§4 (memory/plan-huddle-pre-warn-relay-2026-12-10.md) -- which altitude's
// own huddle-note generation hands relay items DOWN to; 'store' is the leaf (a GM's own note
// never relays further down). The ladder itself is huddleScopeKey's altitude already, reused
// here rather than re-derived.
const ALTITUDE_NEXT_DOWN = { district: 'patch', patch: 'store' };
// How long an un-acted-on relay item keeps surfacing before it's simply no longer shown.
// Owner answer (dec-huddle-phase2-2026-12-05, Q "relay-item expiry"): "It can expire after it
// is no longer valid" -- persists until invalid, NOT consumed on first view (so no mutation on
// render, only on an explicit "✓ Mark handled" or this time floor). The Phase 2 doc's own worked
// example is "worth raising this week" (one week); 14 days gives a full extra week of grace on
// top of that for an Area Supervisor who doesn't open every huddle note daily, the same kind of
// "the day floats, give it a cycle plus grace" reasoning count-cycle.js's WEEKLY_DUE_DAYS already
// uses for its own 7-day cadence (not the same constant -- a different domain -- just the same
// shape of reasoning).
const RELAY_EXPIRY_DAYS = 14;

// Streak/save highlights across a set of stores, from each store's own session history
// (sessionsFromLog() output). A streak under 2 isn't a pattern yet (classSave's own minStreak
// default agrees) -- one bad week is noise, not something to put in front of a GM or DO. Saves
// sort first (a win is always worth leading with), then the longest-running streaks.
function countCycleHighlightsFor(stores, sessionsByLoc) {
  const out = [];
  for (const s of (stores || [])) {
    const sessions = (sessionsByLoc || {})[s.loc] || [];
    if (!sessions.length) continue;
    for (const cls of HUDDLE_CYCLE_CLASSES) {
      const save = classSave(sessions, cls);
      if (save) { out.push({ store: s.name, loc: s.loc, cls, kind: 'save', ...save }); continue; }
      const streak = classStreak(sessions, cls);
      if (streak && streak.streak >= 2) out.push({ store: s.name, loc: s.loc, cls, kind: 'streak', ...streak });
    }
  }
  return out.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'save' ? -1 : 1;
    return (b.streak || b.priorStreak || 0) - (a.streak || a.priorStreak || 0);
  });
}

function HuddleNarrative({ stores, altitude, scopeKey, dateKey }) {
  const storageKey = huddleStorageKey(scopeKey, dateKey);
  const [state, setState] = React.useState({ text: null, loading: false, error: null });
  const loadedKeyRef = React.useRef(null);

  React.useEffect(() => {
    if (loadedKeyRef.current === storageKey) return;
    loadedKeyRef.current = storageKey;
    setState({ text: null, loading: false, error: null });
    loadUserSetting(storageKey).then(v => {
      if (v?.text) setState({ text: v.text, loading: false, error: null });
    }).catch(() => {});
  }, [storageKey]);

  // Count-cycle session history for this exact set of stores (current + prior period, so a
  // near-boundary pattern isn't missed) -- loaded once per store-set change, independent of the
  // narrative cache above, since it's needed whenever `generate` runs, not just on a cache miss.
  const [cycleSessionsByLoc, setCycleSessionsByLoc] = React.useState(null);
  const locsKey = (stores || []).map(s => s.loc).sort().join(',');
  React.useEffect(() => {
    if (!locsKey) { setCycleSessionsByLoc({}); return; }
    const now = periodKey(new Date());
    const prior = periodKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
    Promise.all([loadInvCountSessions({ period: now }), loadInvCountSessions({ period: prior })])
      .then(([a, b]) => setCycleSessionsByLoc(sessionsFromLog([...(a || []), ...(b || [])]).sessions))
      .catch(() => setCycleSessionsByLoc({}));
  }, [locsKey]);

  // Task #125/#128 §4 (Cross-Role Relay) -- open, unexpired relay items targeted at THIS
  // scope's own stores, surfaced below the AI note with a "✓ Mark handled" action. Populated by
  // `generate()` (loaded lazily, not on mount -- see that function's own comment for why), so
  // this starts empty and stays empty until the first click of a session, same "click, don't
  // auto-fire" posture the rest of this component already has.
  const [relayItems, setRelayItems] = React.useState([]);
  const markHandled = (dedupeKey) => {
    setRelayItems(items => items.filter(r => r.dedupe_key !== dedupeKey)); // optimistic
    updateRecommendationOutcome(dedupeKey, { status: 'accepted' }).catch(() => {});
  };

  const generate = async () => {
    setState(s => ({ ...s, loading: true, error: null }));
    try {
      const countCycleHighlights = countCycleHighlightsFor(stores, cycleSessionsByLoc);
      // "The Save" (task #125 §2) -- log each detected recovery to the Recommendation Ledger,
      // source:'huddle', so the already-live grading infrastructure (task #84) has a record of
      // it. Idempotent: the dedupe_key is keyed on the exact recovery date, so re-detecting the
      // SAME save on a later render upserts the same row rather than creating a duplicate, and a
      // later, different save for the same store/class gets its own row. Fire-and-forget --
      // never blocks or fails the narrative itself.
      for (const hl of countCycleHighlights) {
        if (hl.kind !== 'save') continue;
        saveRecommendation({
          dedupe_key: `huddle:${hl.loc}:${hl.cls}:${hl.recoveredDate}`,
          source: 'huddle', loc: hl.loc, model_version: 'count-cycle-save-v1',
          recommendation_text: `${hl.cls} count coverage at ${hl.store} recovered to ${hl.recoveredPct}% on ${hl.recoveredDate}, after ${hl.priorStreak} consecutive under-${hl.threshold}% attempts.`,
          context: { cls: hl.cls, priorStreak: hl.priorStreak, threshold: hl.threshold, recoveredPct: hl.recoveredPct, kind: 'count_cycle_save' },
          status: 'graded', graded_at: new Date().toISOString(),
        }).catch(() => {});
      }

      // Pre-Warn (task #125 §3) -- read this scope's own rolling flag history, detect today's-
      // weekday patterns, shape them into facts. Own try/catch (not the outer one): a missing
      // history row, a brand-new scope with nothing recorded yet, or a test harness that doesn't
      // mock loadUserSetting for this key must never prevent the narrative itself from
      // generating -- Pre-Warn is additive, never load-bearing for the core feature.
      let preWarnFacts = [];
      let historyToSave = null;
      try {
        const histKey = huddleFlagHistoryKey(scopeKey);
        const existing = (await loadUserSetting(histKey))?.days || [];
        const snapshot = snapshotFlagsForHistory(stores, dateKey);
        historyToSave = appendFlagHistory(existing, snapshot);
        preWarnFacts = preWarnFactsFor(preWarnCandidates(historyToSave, { today: dateKey }));
      } catch {}

      // Cross-Role Relay (task #125 §4) -- open, unexpired relay items loc-scoped to THIS set
      // of stores. Loc-scoping is deliberate and is the whole mechanism: whichever Area
      // Supervisor's own `stores` prop happens to include a given loc is who picks up a relay
      // item for it, with no separate patch/supervisor-assignment lookup needed.
      let relayOpen = [];
      try {
        const locs = (stores || []).map(s => s.loc).filter(Boolean);
        if (locs.length) {
          const rows = await loadOpenRecommendations(locs, 'huddle_relay');
          const cutoff = Date.now() - RELAY_EXPIRY_DAYS * 864e5;
          relayOpen = (rows || []).filter(r => r.status === 'open' && new Date(r.created_at).getTime() >= cutoff);
        }
      } catch {}
      const relayFacts = relayOpen.map(r => r.recommendation_text).filter(Boolean);

      const facts = buildHuddleFacts(stores, altitude, countCycleHighlights, { preWarnFacts, relayFacts });
      const text = await callSageOnce(
        [{ role: 'user', content: huddleUserMessage(facts) }],
        huddleSystemPrompt(altitude),
      );
      const clean = (text || '').trim() || 'No narrative generated.';
      setState({ text: clean, loading: false, error: null });
      saveUserSetting(storageKey, { text: clean, generatedAt: new Date().toISOString() }).catch(() => {});
      setRelayItems(relayOpen);
      if (historyToSave) saveUserSetting(huddleFlagHistoryKey(scopeKey), { days: historyToSave }).catch(() => {});

      // Relay items created by THIS altitude's own generation, for the altitude below --
      // fire-and-forget, after the note itself is safely generated/rendered. dedupe_key is
      // scoped to today's date + store + headline slug, so regenerating later the SAME day
      // upserts the same row (no dup) while a genuinely new day's version of the same risk gets
      // its own fresh row (and its own fresh 14-day expiry) rather than perpetually reusing one.
      const nextDown = ALTITUDE_NEXT_DOWN[altitude];
      if (nextDown) {
        for (const c of relayCandidatesFor(stores, countCycleHighlights, altitude)) {
          saveRecommendation({
            dedupe_key: dedupeKeyFor('huddle_relay', c.loc, slugHeadline(c.headline), dateKey),
            source: 'huddle_relay', loc: c.loc, model_version: 'huddle-relay-v1',
            recommendation_text: c.text, context: { fromAltitude: altitude, toAltitude: nextDown, kind: c.kind },
            status: 'open',
          }).catch(() => {});
        }
      }
    } catch (e) {
      setState({ text: null, loading: false, error: 'AI narrative unavailable: ' + (e?.message || 'unknown error') });
    }
  };

  // Re-imagined alongside Narrative (owner request 2026-11-08) -- this sits above every format
  // as the one AI-synthesized line of the whole page, so it gets real visual weight (a left
  // accent in the brand gold, not just a flat grey box) and plain, non-italic text at a size/
  // color that reads as the lead, not a caption. Structure/state machine unchanged.
  return div(null,
    div({
      style: {
        display: 'flex', alignItems: 'flex-start', gap: 10, background: 'var(--surf2,#f3f4f6)',
        borderTop: '1px solid var(--bdr,#e5e7eb)', borderRight: '1px solid var(--bdr,#e5e7eb)',
        borderBottom: '1px solid var(--bdr,#e5e7eb)', borderLeft: '3px solid var(--gold,#f5bc00)',
        borderRadius: 10, padding: '13px 16px', marginBottom: relayItems.length ? 6 : 14,
      },
    },
      span({ style: { fontSize: 18, lineHeight: 1 } }, '🗣️'),
      div({ style: { flex: 1, minWidth: 0 } },
        state.text
          ? React.createElement(React.Fragment, null,
              span({ style: { fontSize: '13.5px', color: 'var(--text,#111827)', lineHeight: 1.6 } }, state.text),
              // AI-disclosure ask (2026-12-14) -- one short AI-written line on a home-screen
              // tile, so a hover affordance rather than a full disclaimer sentence inline (same
              // InfoIcon-style precedent forecast.js's own "?" badges use elsewhere in the app).
              span({
                title: 'Written by AI from today’s real flags and trends — AI can make mistakes, so verify before acting.',
                style: { fontSize: 10, color: 'var(--text3,#6b7280)', marginLeft: 6, cursor: 'default' },
              }, 'ⓘ'))
          : state.error
          ? span({ style: { fontSize: '12.5px', color: 'var(--crit,#dc2626)' } }, state.error)
          : span({ style: { fontSize: '12.5px', color: 'var(--text3,#6b7280)' } }, 'No huddle note yet for today.'),
      ),
      h('button', {
        type: 'button', onClick: generate, disabled: state.loading,
        title: state.text ? 'Regenerate today’s huddle note' : 'Generate today’s huddle note',
        style: {
          flexShrink: 0, fontSize: 11, fontWeight: 700, padding: '5px 10px', borderRadius: 999,
          border: '1px solid var(--bdr2,#d1d5db)', background: 'var(--surf,#fff)',
          color: 'var(--text2,#4b5563)', cursor: state.loading ? 'default' : 'pointer',
        },
      }, state.loading ? '…' : (state.text ? '↻ Redo' : '✨ Huddle')),
    ),
    // Task #125/#128 §4 (Cross-Role Relay) -- the real relay items this note's own facts
    // included, each with its own "✓ Mark handled" close-the-loop action. Renders nothing when
    // there's nothing relayed (the common case for most scopes, most days).
    relayItems.length > 0 && div({ style: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 } },
      relayItems.map(r => div({
        key: r.dedupe_key,
        style: {
          display: 'flex', alignItems: 'center', gap: 10, background: 'var(--surf,#fff)',
          border: '1px solid var(--bdr,#e5e7eb)', borderRadius: 8, padding: '7px 12px',
        },
      },
        span({ style: { fontSize: 14, lineHeight: 1 } }, r.context?.kind === 'win' ? '🎉' : '📨'),
        span({ style: { flex: 1, minWidth: 0, fontSize: 12, color: 'var(--text2,#4b5563)' } }, r.recommendation_text),
        h('button', {
          type: 'button', onClick: () => markHandled(r.dedupe_key),
          title: 'Mark this relay item handled',
          style: {
            flexShrink: 0, fontSize: 10.5, fontWeight: 700, padding: '3px 9px', borderRadius: 999,
            border: '1px solid var(--bdr2,#d1d5db)', background: 'var(--surf2,#f3f4f6)',
            color: 'var(--text2,#4b5563)', cursor: 'pointer',
          },
        }, '✓ Mark handled'),
      )),
    ),
  );
}

// `dataReady` (2026-12-05 fix, defaulted true so any existing render path/test that doesn't
// pass it -- including the visual-regression test's clipped screenshot -- keeps working
// unchanged, same convention performance-reviews.js's own `dataReady` prop already uses).
// App.js threads its `curatedHomeReady` state here -- originally `cloudStreamsReady` alone (the
// same signal Performance Reviews' KPITab gates its own auto-fill button on, true once T2, the
// full auto/cloud stream load, has landed in `ds`), widened the same day
// (memory/finding-curated-home-residual-race-fix-2026-12-05.md) to also AND in the standalone
// loadLaborRows() Supabase merge, T3 (fobRows/opsRows/ctrlRows), and the peaksSvcRows lazy-fill
// -- three more streams `assembleBriefStoreData` (features/morning-brief.js) reads that T2 alone
// doesn't cover. This component only ever sees one boolean either way; nothing below changed.
//
// Root cause this closes (memory/finding-visual-regression-2026-12-05.md's "determinism
// finding", memory/finding-curated-home-race-fix-2026-12-05.md): this panel's district-wide
// flag scan (computeMorningBrief -> buildCuratedHomeItems, below) reads the labor/controls/ops/
// SMG-FullScale cloud streams DIRECTLY (via assembleBriefStoreData in features/morning-brief.js),
// not through metric-source.js's auto-first helpers -- so whatever SUBSET of those streams has
// finished loading at the moment this component first renders is exactly what the flag scan
// sees, and that subset differs run to run depending on network timing. The scan itself is a
// pure function of its input rows, not random; the input rows themselves were the moving part.
// `bodyReady` (below) gates the rendered body on `dataReady` alone, deliberately NOT
// `!!ds?.loaded && dataReady` (performance-reviews.js's KPITab literal gate) -- see `bodyReady`'s
// own comment for why that extra half doesn't apply here and would break this panel's own
// pre-existing test suite.
function CuratedHomePanelBody({ ds, settings, role, darRows, onNav, userName, viewAsScope, dataReady = true }) {
  const [briefDate] = React.useState(() => getLatestBriefDate(ds));
  const darByLoc = useBriefDarByLoc(briefDate, darRows);
  const brief = React.useMemo(() => computeMorningBrief(ds, briefDate, darByLoc, undefined, undefined, role), [ds, briefDate, darByLoc, role]);

  const altitude = altitudeForRole(role);

  // Cascading scope flexibility (owner request 2026-11-12): "A OM, DO or VP should have the
  // flexibility to see any group of operators or state or stores they wish to see" -- these
  // three roles get a real, persisted scope picker on The Ledger instead of being pinned to one
  // fixed view. Deliberately NOT area_supervisor (their patch-altitude home stays The Patch,
  // unaffected) and NOT owner/admin (their existing operatorGroup self-identity flow for Ledger,
  // used when an actual owner wants to preview an operator's real view, is untouched).
  const canFlexScope = role === 'om' || role === 'do' || role === 'vp';

  // View As Role sandbox scoping (owner request 2026-11-08): an admin/owner simulating a GM
  // sees ALL stores in their own unrestricted `ds` -- picking one deterministically (rather than
  // storeItems()'s arbitrary "first with data") needs narrowing down to just that store; same
  // idea for a simulated DO/OM/AS narrowed to one real supervisor's patch. A real GM/DO's own
  // `ds` is already RLS-scoped this narrowly, so `viewAsScope` is simply absent/no-op there --
  // this never changes behavior for a real, non-simulated login.
  const scopedBrief = React.useMemo(() => {
    if (!brief.stores?.length) return brief;
    // Shared with At A Glance + SwingAlarm's own scoping (src/engine/curated-home.js) -- same
    // semantics, one implementation, since this used to be re-derived inline here only.
    const allowedLocs = viewAsAllowedLocs(altitude, viewAsScope, ds?.assignmentRows);
    if (!allowedLocs) return brief;
    const scopedStores = brief.stores.filter(s => allowedLocs.has(unpadLoc(s.loc)));
    return { ...brief, stores: scopedStores, summary: summarizeStores(scopedStores) };
  }, [brief, altitude, viewAsScope, ds?.assignmentRows]);

  const { items, summary } = React.useMemo(() => buildCuratedHomeItems(scopedBrief, role), [scopedBrief, role]);

  // The GM/SM/AM/DM's own store -- the SAME hasData filter storeItems() already applies, so
  // this always resolves to whichever store(s) this caller's RLS-scoped `ds` actually covers (or,
  // under the View As Role sandbox, whichever one store viewAsScope narrowed scopedBrief to).
  const myStore = altitude === 'store' ? (scopedBrief.stores || []).find(s => s.hasData) : null;

  // Which real operator group (if any) this account identifies as -- self-service, loaded the
  // same local-first/cloud-confirm way as the format preference below. `null` (the common case
  // for every owner/VP/admin account that isn't one of the real operators) changes nothing
  // about this panel's default behavior at all.
  const [operatorGroup, setOperatorGroupState] = React.useState(() => {
    try {
      const v = localStorage.getItem(OPERATOR_GROUP_LS_KEY);
      if (v && operatorGroups()[v]) return v;
    } catch {}
    return null;
  });
  React.useEffect(() => {
    let live = true;
    loadUserSetting(OPERATOR_GROUP_KEY).then(v => {
      if (live && v && operatorGroups()[v]) setOperatorGroupState(v);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  const setOperatorGroup = (v) => {
    setOperatorGroupState(v || null);
    try { v ? localStorage.setItem(OPERATOR_GROUP_LS_KEY, v) : localStorage.removeItem(OPERATOR_GROUP_LS_KEY); } catch {}
    saveUserSetting(OPERATOR_GROUP_KEY, v || null).catch(() => {});
  };

  // The Patch/The Ledger/The Bridge (owner requests 2026-11-07/08, Bridge 2026-12-05) all need
  // PER-STORE items for their drill-down into a specific store's own Game Plan (and, for The
  // Bridge, into a specific PATCH's own real The Patch, which itself needs the same per-store
  // items one level further down) -- buildCuratedHomeItems() at patch/district altitude
  // deliberately collapses those into multi-store pattern items, so this forces the SAME
  // store-altitude grouping buildCuratedHomeItems() already uses for a GM, independent of the
  // viewer's own role, computed only when it's actually needed.
  const storeLevelItems = React.useMemo(
    () => (altitude === 'patch' || altitude === 'district' || operatorGroup || canFlexScope
      ? buildCuratedHomeItems(scopedBrief, 'gm').items : null),
    [scopedBrief, altitude, operatorGroup, canFlexScope]);

  // Gates every format's actual flag-dependent BODY (GamePlanFormat/ShiftScoreboardFormat/
  // PatchPlanFormat/BridgeFormat/OperatorLedgerFormat, and the generic Checklist/Bullets/
  // Narrative renderer below) -- never the stable header chrome above it (Huddle banner, format
  // picker, scope tag, Count Follow-Up prompt), which the visual-regression suite's clipped
  // screenshot depends on staying unaffected by this. See this component's own header comment.
  //
  // Deliberately `dataReady` ALONE, not `!!ds?.loaded && dataReady` (performance-reviews.js's
  // KPITab literal gate, which the assignment that produced this fix pointed at as the
  // precedent to verify, not copy blind). Checked both halves before deciding:
  //   - `ds?.loaded` flips true off the local IDB restore alone (App.js), well BEFORE
  //     `cloudStreamsReady`/`dataReady` ever can -- by the time a lazy-loaded panel like this
  //     one has even finished fetching its own chunk and mounted, `ds.loaded` is already true
  //     in every real session. It adds no protection against the actual race this fix closes
  //     (T2 cloud streams landing), and `computeMorningBrief` already defaults a null/undefined
  //     `ds` to `{}` internally (see its own comment), so there's no crash risk this component
  //     needs a separate `ds?.loaded` guard for, unlike `performance-reviews.js`'s KPITab (whose
  //     OWN crash history is why ITS gate checks `ds?.loaded` first).
  //   - Every one of this panel's own pre-existing tests (curated-home-panel.test.js,
  //     curated-home-game-plan.test.js, curated-home-bridge.test.js, etc. -- 40+ tests) mounts
  //     with a plain `ds: {}` fixture and asserts the real flagged body renders immediately,
  //     with no `loaded` field and no awareness of this prop at all. Gating on `ds?.loaded` as
  //     well would read every one of those as "not ready" and break them -- the opposite of
  //     this fix's own explicit backward-compat requirement ("any existing render path/test
  //     that doesn't pass `dataReady` keeps working unchanged").
  const bodyReady = dataReady;

  // Cascading scope flexibility, continued -- the picker itself. Reuses the SAME LocationSelector
  // every other panel in this app uses (full All -> State -> Patch -> Store hierarchy, plus
  // multi-select for an arbitrary set). Default (`homeScope` unset, `{level:'all'}`) is every
  // store this account's own RLS-scoped `ds` already covers -- the SAME real assignment it
  // always showed, never narrower, never wider. Same local-first/cloud-confirm persistence
  // pattern as operatorGroup/format above.
  // 2026-12-14 (location-selector rollout) -- this used to fake "any group of operators" by
  // passing operatorGroups() in AS `customGroups` (so it rendered under the Group tier,
  // level:'group'), because buildLocationHierarchy had no real Operator tier yet. It does now
  // (sourced the same live operatorOf() way, as its own `operators` tier) -- so this passes the
  // REAL customGroups (ad hoc saved sets, e.g. "MRG Restaurants") instead and gets operator
  // grouping for free from the tier that now exists for it, rather than overloading Group to
  // mean two different things depending on which picker you're looking at.
  const customGroups = useCustomLocationGroups();
  const homeScopeTree = React.useMemo(
    () => buildLocationHierarchy(canFlexScope ? (scopedBrief.stores || []) : [], INV_ORG_COORDS, STORE_NAMES, customGroups),
    [canFlexScope, scopedBrief, customGroups]);
  const [homeScope, setHomeScopeState] = React.useState(() => {
    try {
      const raw = localStorage.getItem(HOME_SCOPE_LS_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { level: 'all', id: null };
  });
  React.useEffect(() => {
    if (!canFlexScope) return;
    let live = true;
    loadUserSetting(HOME_SCOPE_KEY).then(v => {
      if (live && v && typeof v === 'object' && v.level) setHomeScopeState(v);
    }).catch(() => {});
    return () => { live = false; };
  }, [canFlexScope]);
  const setHomeScope = (v) => {
    setHomeScopeState(v);
    try { localStorage.setItem(HOME_SCOPE_LS_KEY, JSON.stringify(v)); } catch {}
    saveUserSetting(HOME_SCOPE_KEY, v).catch(() => {});
  };
  const homeScopeLocs = React.useMemo(() => locationSelectorLocs(homeScope, homeScopeTree), [homeScope, homeScopeTree]);
  const flexScopedStores = React.useMemo(() => {
    if (!canFlexScope || !homeScope || homeScope.level === 'all') return scopedBrief.stores || [];
    const allowed = new Set(homeScopeLocs);
    return (scopedBrief.stores || []).filter(s => allowed.has(unpadLoc(s.loc)));
  }, [canFlexScope, homeScope, homeScopeLocs, scopedBrief]);
  // A short, honest label for the current selection -- "All [N] Stores" by default (states the
  // real count, never just the word "all"), else the real state/patch/operator name or a plain
  // "{n} stores" for a multi-pick, so the header always says exactly what's on screen.
  function homeScopeLabel(value, tree, storeCount) {
    if (!value || value.level === 'all') return `All ${storeCount} Store${storeCount === 1 ? '' : 's'}`;
    if (value.level === 'state') return stateLabel(value.id);
    if (value.level === 'patch') return (tree.patches.find(p => p.id === value.id) || {}).label || value.id;
    if (value.level === 'group') return (tree.groups || []).find(g => g.id === value.id)?.name || value.id;
    if (value.level === 'store') return sName(value.id) || value.id;
    if (value.level === 'multi') {
      const ids = value.ids || [];
      // The "add a whole group at once" quick-add (LocationSelector's own dropdown+multi variant)
      // bulk-toggles a state/patch/group's locs INTO the multi ids list rather than ever emitting
      // a single-level {level:'state'/'patch'/'group'} value -- that's what makes "pick Oklahoma,
      // then add one more Florida store" representable at all. Detecting an exact match against
      // a real group's own loc set here is what keeps "picked the whole state of Oklahoma" reading
      // as "Oklahoma" instead of a bare, less legible "9 Stores" count.
      const idSet = new Set(ids);
      const sameSet = (locs) => locs.length === idSet.size && locs.every(l => idSet.has(l));
      const matchState = tree.states.find(s => sameSet(s.locs));
      if (matchState) return stateLabel(matchState.id);
      const matchPatch = tree.patches.find(p => sameSet(p.locs));
      if (matchPatch) return matchPatch.label;
      const matchGroup = (tree.groups || []).find(g => sameSet(g.locs));
      if (matchGroup) return matchGroup.name;
      return `${ids.length} Store${ids.length === 1 ? '' : 's'}`;
    }
    return `All ${storeCount} Store${storeCount === 1 ? '' : 's'}`;
  }

  // Default format (owner request 2026-11-07, extended 2026-11-08 for The Ledger): one real
  // front door per altitude, for anyone who has never set a preference. An existing saved
  // preference is NEVER overridden (same "don't retroactively change existing users' settings"
  // convention this app already uses for the notification-consent screen/onboarding tour) --
  // Checklist/Bullets/Narrative stay exactly as reachable as they always were, just not the
  // first thing a FRESH login sees. A format tied to one altitude (FORMAT_ALTITUDE) never
  // becomes the fallback at a different one. The Ledger additionally requires operatorGroup to
  // be set -- an owner/VP/admin account with no operator identity gets the SAME 'dataview'
  // (Checklist, by default) it always has, never a surprise new front door it never asked for.
  const defaultFormat = canFlexScope ? 'ledger'
    : (altitude === 'district' && operatorGroup) ? 'ledger'
    : (DEFAULT_FORMAT_BY_ALTITUDE[altitude] || 'dataview');
  const formatFitsAltitude = (id) => {
    if (id === 'ledger') return canFlexScope || (altitude === 'district' && !!operatorGroup);
    return !FORMAT_ALTITUDE[id] || FORMAT_ALTITUDE[id] === altitude;
  };
  // A saved format value from BEFORE this consolidation is one of the three data-view style ids
  // directly (a user who had explicitly picked Checklist/Bullets/Narrative) -- migrated losslessly
  // below into format='dataview' + that same style, rather than falling back to a default and
  // silently discarding an existing preference.
  const [format, setFormat] = React.useState(() => {
    try {
      const v = localStorage.getItem(FORMAT_LS_KEY);
      if (DATA_VIEW_STYLES.includes(v)) return 'dataview';
      if (FORMATS.some(f => f.id === v) && formatFitsAltitude(v)) return v;
    } catch {}
    return defaultFormat;
  });
  const [dataViewStyle, setDataViewStyle] = React.useState(() => {
    try {
      const v = localStorage.getItem(FORMAT_LS_KEY);
      if (DATA_VIEW_STYLES.includes(v)) return v;
      const dv = localStorage.getItem(DATA_VIEW_LS_KEY);
      if (DATA_VIEW_STYLES.includes(dv)) return dv;
    } catch {}
    return 'checklist';
  });
  React.useEffect(() => {
    let live = true;
    loadUserSetting(FORMAT_KEY).then(v => {
      if (!live) return;
      if (DATA_VIEW_STYLES.includes(v)) { setFormat('dataview'); setDataViewStyle(v); }
      else if (FORMATS.some(f => f.id === v) && formatFitsAltitude(v)) setFormat(v);
    }).catch(() => {});
    loadUserSetting(DATA_VIEW_KEY).then(v => {
      if (live && DATA_VIEW_STYLES.includes(v)) setDataViewStyle(v);
    }).catch(() => {});
    return () => { live = false; };
  }, [altitude, operatorGroup]);
  const pickFormat = (id) => {
    setFormat(id);
    try { localStorage.setItem(FORMAT_LS_KEY, id); } catch {}
    saveUserSetting(FORMAT_KEY, id).catch(() => {});
  };
  const pickDataViewStyle = (id) => {
    setDataViewStyle(id);
    setFormat('dataview');
    try {
      localStorage.setItem(DATA_VIEW_LS_KEY, id);
      localStorage.setItem(FORMAT_LS_KEY, 'dataview');
    } catch {}
    saveUserSetting(DATA_VIEW_KEY, id).catch(() => {});
    saveUserSetting(FORMAT_KEY, 'dataview').catch(() => {});
  };

  // Owner bug report (2026-11-11, live): switching View As Role from a store-altitude role to
  // Area Supervisor kept rendering Game Plan (with no loc, since myStore is store-altitude-only)
  // -- "Your Week So Far" then permanently read "not enough closed days", which the owner first
  // (reasonably) suspected was a day-of-week artifact. It wasn't: `format` is state that survives
  // a View As Role altitude change without remounting (no mount-time recompute), and the loader
  // effect above only OVERWRITES it with a freshly-loaded preference that fits the new altitude --
  // it never resets a stale one that doesn't. `effectiveFormat` re-derives the right answer on
  // every render instead of trusting stale state, so an altitude change self-corrects immediately
  // without waiting on (or depending on) that network round trip.
  const effectiveFormat = formatFitsAltitude(format) ? format : defaultFormat;
  const visibleFormats = FORMATS.filter(f => formatFitsAltitude(f.id));
  // Daybreak pass (2026-12-10) -- RESOLVED per owner go-ahead ("add an optional color prop").
  // `formatPicker`/`dataViewPicker` are the exact `CapsuleToggle` shape (shared neutral pill,
  // borderless inactive options, only the active one filled); the only blocker was color --
  // this app's real McDonald's-gold brand accent (`var(--gold,#f5bc00)`), not `CapsuleToggle`'s
  // hardcoded black/white. `CapsuleToggle` now takes optional `activeBg`/`activeFg` for exactly
  // this case (see its own doc comment in PersonBadge.js) -- converted here with the gold pair,
  // keeping the brand-color selection cue every other "what's selected" indicator in this file
  // (`scopeTag`'s amber border) already uses.
  const formatPicker = h(CapsuleToggle, {
    options: visibleFormats.map(f => ({ id: f.id, label: f.id === 'dataview' ? DATA_VIEW_LABELS[dataViewStyle] : f.label })),
    value: effectiveFormat, onChange: pickFormat,
    activeBg: 'var(--gold,#f5bc00)', activeFg: '#1a1200',
  });
  // In-panel "View" control (owner request 2026-11-09) -- only the owner's CURRENT choice of
  // Checklist/Bullets/Narrative is ever on screen at once; this is how they change which one.
  // Deliberately small/secondary styling vs. formatPicker above -- this is a sub-choice within the
  // single "dataview" entry, not a peer of Game Plan/The Patch/The Ledger. The "View" label stays
  // a plain sibling span -- CapsuleToggle has no prefix-label slot of its own.
  const dataViewPicker = div({ style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6, marginBottom: 10 } },
    span({ style: { fontSize: 10, color: 'var(--text3,#6b7280)', fontWeight: 600 } }, 'View'),
    h(CapsuleToggle, {
      options: DATA_VIEW_STYLES.map(id => ({ id, label: DATA_VIEW_LABELS[id] })),
      value: dataViewStyle, onChange: pickDataViewStyle,
      activeBg: 'var(--gold,#f5bc00)', activeFg: '#1a1200',
    }),
  );

  // Self-service "which operator are you" picker (owner request 2026-11-08) -- visible only at
  // district altitude, where The Ledger could ever apply. Deliberately always offered (not
  // hidden once set) so an account can change or clear it later; the real 4 names come straight
  // from operatorGroups(), never hardcoded, so this stays correct if the org config changes.
  const operatorPicker = altitude === 'district' && div({ style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text3,#6b7280)' } },
    span(null, 'Operator:'),
    h('select', {
      value: operatorGroup || '', onChange: (e) => setOperatorGroup(e.target.value || null),
      style: { fontSize: 11, padding: '3px 6px', borderRadius: 6, border: '1px solid var(--bdr,#e5e7eb)', background: 'var(--surf,#fff)', color: 'var(--text2,#4b5563)' },
    },
      h('option', { value: '' }, '— not set —'),
      ...Object.keys(operatorGroups()).map(op => h('option', { key: op, value: op }, op)),
    ),
  );

  // Cascading scope picker (OM/DO/VP) -- the real control. Dropdown variant (compact, matches
  // this header row's other controls) + multi:true so "add more when desired" means picking any
  // combination of individual stores, not just one whole tier at a time.
  const homeScopePicker = canFlexScope && div({ style: { display: 'flex', alignItems: 'center', gap: 6 } },
    span({ style: { fontSize: 11, color: 'var(--text3,#6b7280)' } }, 'Viewing:'),
    h(LocationSelector, {
      stores: scopedBrief.stores, invOrgCoords: INV_ORG_COORDS, storeNames: STORE_NAMES,
      customGroups, value: homeScope, onChange: setHomeScope,
      variant: 'checklist', multi: true,
    }),
  );

  // View As Role sandbox scope tag (owner request 2026-11-08: "a way for me to select what
  // patch or operator or store to mimic... Tag @ would be awesome") -- a visible "@<name>" badge
  // confirming exactly which real store/patch this view has been narrowed to, alongside the
  // global ViewAsBanner (shell.js) that already names the simulated ROLE. Renders nothing when
  // viewAsScope isn't set (every real, non-simulated login).
  // Daybreak pass (2026-12-10): checked against `StatusPill` and declined -- this tag identifies
  // WHICH store/patch is being simulated (an identity badge), not a good/warn/crit/muted state,
  // so there's no tone to map it onto. Same "category tag, not a severity" reasoning as the
  // ItemCard store chips above.
  const scopeTag = viewAsScope && (altitude === 'store' || altitude === 'patch') && span({
    style: { fontSize: 11, fontWeight: 700, color: 'var(--amber,#f5bc00)', background: 'var(--surf2,#f3f4f6)',
      border: '1px solid var(--amber,#f5bc00)', borderRadius: 999, padding: '3px 10px' },
  }, '@ ' + (Array.isArray(viewAsScope) ? (viewAsScope.length === 1 ? sName(viewAsScope[0]) : viewAsScope.length + ' stores') : altitude === 'store' ? sName(viewAsScope) : viewAsScope));

  // The Huddle (owner request 2026-11-08, Phase 1) -- scope/date key for the cached AI
  // narrative; see src/engine/huddle-narrative.js. ✅ CORRECTED 2026-11-09 (owner bug report —
  // View-As-Role on Durant showed a district-wide note naming other OK stores): the ROOT CAUSE
  // was huddleScope colliding with a stale cache key. operatorGroup is a STICKY cross-session
  // setting (any district-altitude viewer, including an Owner who clicked the picker once, can
  // leave it set) — with the old 'operator:X' always winning, simulating Durant via View-As-Role
  // still resolved to the SAME cache key ('operator:X') a prior district-altitude session had
  // already generated and cached a real multi-store note under, so the stale note loaded instead
  // of a fresh Durant-specific one ever being requested. Fixed at the source in
  // huddleScopeKey() — store/patch simulation now wins the key, so simulating a store always
  // gets its own cache slot. huddleStores gets the same precedence below, defense in depth for
  // the regenerate path: even though scopedBrief.stores is already narrowed to the simulated
  // scope by this point, this stops a leftover operatorGroup from FURTHER narrowing a multi-
  // store PATCH simulation down to just its overlap with an unrelated operator's roster.
  const huddleScope = huddleScopeKey(altitude, viewAsScope, operatorGroup);
  const huddleDateKey = dKey(briefDate);
  const huddleSimulating = (altitude === 'store' || altitude === 'patch') && viewAsScope;
  const huddleStores = (!huddleSimulating && operatorGroup)
    ? operatorStores(scopedBrief.stores, operatorGroup)
    : (!huddleSimulating && canFlexScope) ? flexScopedStores
    : scopedBrief.stores;

  // Task #129 — the Spot-Check Ruler prompt, "timed to prompt it in a timely manner" (owner,
  // 2026-11-08): fires when one of this view's stores just logged a fresh, qualifying count
  // session. Same inv_count_sessions source + current+prior-period window HuddleNarrative's own
  // cycleSessionsByLoc effect already loads for Memory/Save (count-cycle.js's sessionsFromLog) —
  // no new data source, loaded once here instead of duplicated inside every format branch.
  const rulerLocsKey = (huddleStores || []).map(s => s.loc).sort().join(',');
  const [rulerSessionsByLoc, setRulerSessionsByLoc] = React.useState(null);
  // periodKey() coerces any date-ish value (Date, string, ...) to 'YYYY-MM' — never read
  // briefDate.getFullYear()/.getMonth() directly, since some callers (and this panel's own
  // tests) pass it as a plain string, same tolerance dKey(briefDate) elsewhere in this file
  // already relies on.
  React.useEffect(() => {
    if (!rulerLocsKey) { setRulerSessionsByLoc({}); return; }
    const now = periodKey(briefDate);
    const [y, m] = now.split('-').map(Number);
    const prior = periodKey(new Date(y, m - 2, 1));
    Promise.all([loadInvCountSessions({ period: now }), loadInvCountSessions({ period: prior })])
      .then(([a, b]) => setRulerSessionsByLoc(sessionsFromLog([...(a || []), ...(b || [])]).sessions))
      .catch(() => setRulerSessionsByLoc({}));
  }, [rulerLocsKey, briefDate]);
  const rulerAsOf = React.useMemo(() => {
    const d = briefDate instanceof Date ? briefDate : new Date(briefDate);
    return isNaN(d) ? new Date() : d;
  }, [briefDate]);
  const rulerPrompts = React.useMemo(
    () => freshCountSessionPrompts(rulerSessionsByLoc || {}, huddleStores, { asOf: rulerAsOf }),
    [rulerSessionsByLoc, huddleStores, rulerAsOf]);
  const [rulerOpenFor, setRulerOpenFor] = React.useState(null); // the prompt entry whose worksheet is open, or null

  // Rendered alongside HuddleNarrative at every format's own call site below (same duplication
  // pattern this file already uses for that component across its 5 return branches) — a compact
  // banner naming which store(s) just completed a qualifying count, each opening that store's
  // real worksheet (SpotCheckRulerModal) on click. Renders nothing when there's nothing fresh.
  const renderRulerPrompt = () => (rulerPrompts.length
    ? div({
        key: 'scr-prompt', style: {
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: 'var(--surf2,#f3f4f6)',
          border: '1px solid var(--bdr,#e5e7eb)', borderLeft: '3px solid var(--gold,#f5bc00)',
          borderRadius: 10, padding: '10px 14px', marginBottom: 10,
        },
      },
        span({ style: { fontSize: 16, lineHeight: 1 } }, '📋'),
        div({ style: { flex: 1, minWidth: 0, fontSize: 12.5, color: 'var(--text,#111827)' } },
          rulerPrompts.length === 1
            ? `${rulerPrompts[0].storeName} just logged a qualifying ${rulerPrompts[0].periodType === 'eom' ? 'EOM' : 'weekly'} count — run the Count Follow-Up while it's fresh.`
            : `${rulerPrompts.length} stores just logged a qualifying count — run the Count Follow-Up while it's fresh.`),
        rulerPrompts.slice(0, 5).map(p => h('button', {
          key: p.loc, className: 'btn btn-sm', onClick: () => setRulerOpenFor(p),
          style: { fontSize: 11, padding: '4px 10px' },
        }, rulerPrompts.length === 1 ? 'Open Follow-Up' : p.storeName)),
      )
    : null);
  const rulerModal = rulerOpenFor ? h(SpotCheckRulerModal, {
    loc: rulerOpenFor.loc, storeName: rulerOpenFor.storeName,
    periodType: rulerOpenFor.periodType, countDate: rulerOpenFor.countDate,
    onClose: () => setRulerOpenFor(null),
  }) : null;

  // Game Plan / The Patch / The Ledger are each their OWN full screen, not a renderer slotted
  // into the generic stat-tiles/severity-bar/card shell every other format shares -- they're the
  // things the owner asked to make "the front facing version," not a peer inside the old one.
  // The format picker stays visible (small, top-right) so switching back to Checklist/Bullets/
  // Narrative is always one click, per "keep the other intact and make it optional for users."
  // Mobile fix (owner report 2026-12-14, screenshot of the Bridge format on a phone): the
  // scopeTag/operatorPicker/formatPicker control row below had NO flexWrap, unlike 'ledger''s own
  // identical row (which already got this fix 2026-12-07, per CapsuleToggle's own comment) -- on
  // a narrow viewport the operatorPicker's own content width (an operator's full name) pushed the
  // whole row past the screen edge, causing the page itself to scroll sideways with a visible
  // rubber-band bounce ("buttons are static, and they extend off the mobile screen"). flexWrap
  // lets the controls drop onto their own line(s) instead of overflowing the page -- same fix,
  // applied to all five of this function's control rows (gameplan/scoreboard/patch/bridge and the
  // generic checklist/bullets/narrative fallback), not just the one in the screenshot.
  if (effectiveFormat === 'gameplan') {
    return div({ style: { padding: '16px', maxWidth: 860, margin: '0 auto' } },
      h(HuddleNarrative, { stores: huddleStores, altitude, scopeKey: huddleScope, dateKey: huddleDateKey }),
      renderRulerPrompt(), rulerModal,
      div({ style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' } }, scopeTag, operatorPicker, formatPicker),
      bodyReady ? h(GamePlanFormat, {
        ds, loc: myStore?.loc, storeName: myStore?.name, items, summary, userName, onNav,
        onShowEverything: () => pickFormat('dataview'),
      }) : h(LoadingBody),
    );
  }
  if (effectiveFormat === 'scoreboard') {
    return div({ style: { padding: '16px', maxWidth: 860, margin: '0 auto' } },
      h(HuddleNarrative, { stores: huddleStores, altitude, scopeKey: huddleScope, dateKey: huddleDateKey }),
      renderRulerPrompt(), rulerModal,
      div({ style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' } }, scopeTag, operatorPicker, formatPicker),
      bodyReady ? h(ShiftScoreboardFormat, { ds, loc: myStore?.loc, storeName: myStore?.name }) : h(LoadingBody),
    );
  }
  if (effectiveFormat === 'patch') {
    return div({ style: { padding: '16px', maxWidth: 860, margin: '0 auto' } },
      h(HuddleNarrative, { stores: huddleStores, altitude, scopeKey: huddleScope, dateKey: huddleDateKey }),
      renderRulerPrompt(), rulerModal,
      div({ style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' } }, scopeTag, operatorPicker, formatPicker),
      bodyReady ? h(PatchPlanFormat, { ds, stores: scopedBrief.stores, items: storeLevelItems, userName, onNav }) : h(LoadingBody),
    );
  }
  if (effectiveFormat === 'bridge') {
    return div({ style: { padding: '16px', maxWidth: 900, margin: '0 auto' } },
      h(HuddleNarrative, { stores: huddleStores, altitude, scopeKey: huddleScope, dateKey: huddleDateKey }),
      renderRulerPrompt(), rulerModal,
      div({ style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' } }, scopeTag, operatorPicker, formatPicker),
      bodyReady ? h(BridgeFormat, {
        ds, stores: scopedBrief.stores, items, gmItems: storeLevelItems, userName, onNav,
        onShowEverything: () => pickFormat('dataview'),
      }) : h(LoadingBody),
    );
  }
  if (effectiveFormat === 'ledger') {
    const ledgerStores = canFlexScope ? flexScopedStores : scopedBrief.stores;
    const ledgerScopeLabel = canFlexScope ? homeScopeLabel(homeScope, homeScopeTree, (scopedBrief.stores || []).length) : null;
    return div({ style: { padding: '16px', maxWidth: 860, margin: '0 auto' } },
      h(HuddleNarrative, { stores: huddleStores, altitude, scopeKey: huddleScope, dateKey: huddleDateKey }),
      renderRulerPrompt(), rulerModal,
      div({ style: { display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' } },
        scopeTag, operatorPicker, homeScopePicker, formatPicker),
      bodyReady ? h(OperatorLedgerFormat, { ds, stores: ledgerStores, allStores: scopedBrief.stores, items: storeLevelItems, userName, operatorGroup, scopeLabel: ledgerScopeLabel, onNav }) : h(LoadingBody),
    );
  }

  const Renderer = RENDERERS[dataViewStyle] || ChecklistFormat;
  const altitudeLabel = altitude === 'store' ? 'Store' : altitude === 'patch' ? 'Patch' : 'District';

  return div({ style: { padding: '16px', maxWidth: 860, margin: '0 auto' } },
    h(HuddleNarrative, { stores: huddleStores, altitude, scopeKey: huddleScope, dateKey: huddleDateKey }),
    renderRulerPrompt(), rulerModal,
    div({ style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 16 } },
      div(null,
        // Daybreak pass (2026-12-10) -- a genuine 1:1 match, converted. This is a small uppercase
        // context line directly above a big bold title: the exact pairing every real `Eyebrow`
        // call site in the codebase uses (verified by grepping every `h(Eyebrow` site before
        // converting, not assumed -- every one of them is immediately followed by `h(PageTitle`).
        // Nowhere else in this file-family has that same paired shape: the Game Plan/Patch/
        // Bridge/Ledger headers below put the big bold title FIRST and a plain (non-uppercase)
        // descriptive sentence second -- inverted order, not this shape, correctly left alone
        // (see each format file's own header for that reasoning). `size:20`/explicit `color` keep
        // this card's own existing sizing/color -- the same backward-compatible props the AAG
        // hero-title conversion (2026-12-09) added to `PageTitle` for exactly this reason.
        h(Eyebrow, null, altitudeLabel + ' view'),
        h(PageTitle, { size: 20, color: 'var(--text,#111827)' }, 'Today’s focus'),
        div({ style: { fontSize: 12, color: 'var(--text3,#6b7280)', marginTop: 3 } },
          bodyReady
            ? summary.totalFlags + ' flag' + (summary.totalFlags !== 1 ? 's' : '') + ' · ' + items.length + ' item' + (items.length !== 1 ? 's' : '') + ' at ' + altitudeLabel.toLowerCase() + ' altitude'
            : 'Loading…'),
      ),
      div({ style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } }, scopeTag, operatorPicker, formatPicker),
    ),
    bodyReady ? div(null,
      div({ style: { display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 4 } },
        h(StatTile, { sev: 'RED', count: summary.red || 0, label: 'Red stores' }),
        h(StatTile, { sev: 'AMBER', count: summary.amber || 0, label: 'Amber stores' }),
        h(StatTile, { sev: 'GREEN', count: summary.green || 0, label: 'Green stores' }),
      ),
      h(SeverityBar, { summary }),
      div({ style: { background: 'var(--surf,#fff)', border: '1px solid var(--bdr,#e5e7eb)', borderRadius: 14, padding: dataViewStyle === 'checklist' ? '14px 20px' : '20px 22px', marginTop: 16 } },
        dataViewPicker,
        h(Renderer, { items, summary, onNav }),
      ),
    ) : h(LoadingBody),
  );
}

// Home header strip (card req-1797373938001): the data health badge sits above whichever Home
// format renders, so every format (checklist, game plan, patch, bridge, ledger...) carries it.
export function CuratedHomePanel(props) {
  return React.createElement(React.Fragment, null,
    React.createElement('div', { 'data-home-health': true, style: { display: 'flex', justifyContent: 'flex-end', padding: '10px 16px 0', maxWidth: 860, margin: '0 auto' } },
      React.createElement(DataHealthBadge, { ds: props.ds, role: props.role, onNav: props.onNav })),
    React.createElement(CuratedHomePanelBody, props));
}
