// @ts-nocheck
// Shared panel controls (issue #126, Spine 1 step 1) — DateRangeControl, LocationSelector,
// ActionMenu(s). Pure addition: nothing in the app imports these yet. Each renderer is a thin
// wrapper around an exported, pure, independently-testable function — this codebase's test
// suite runs under Vitest's `node` environment (no jsdom/testing-library), so component
// rendering itself isn't unit-tested anywhere in src/; the logic that decides WHAT renders is.
//
// Style is copied verbatim from the three reference panels named in the issue
// (MetricCorrelationExplorer / DistrictLensPanel target-pills, store-dash.js's date input),
// not reinvented — that's the entire point of a shared control.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { lastClosedBusinessDay } from '../utils/date.js';
import { supervisorOf, operatorOf } from '../constants.js';
import { loadCustomLocationGroups } from '../lib/supabase.js';
import { Z } from './ModalShell.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);
const inp = (p, ...c) => h('input', p, ...c);

// ═══════════════════════════════════════════════════════════════════════════════
// DateRangeControl
// ═══════════════════════════════════════════════════════════════════════════════

// Full catalog a panel subsets from. Covers every value seen across the 7 hand-rolled
// controls the issue lists (30/60/90, 7/14/30/60/90, 7/28/90, 7/14/28/60, 60/90/180, 7/30/90).
export const DATE_RANGE_PRESETS = [
  { id: '7d', label: '7D', days: 7 },
  { id: '14d', label: '14D', days: 14 },
  { id: '28d', label: '28D', days: 28 },
  { id: '30d', label: '30D', days: 30 },
  { id: '60d', label: '60D', days: 60 },
  { id: '90d', label: '90D', days: 90 },
  { id: '180d', label: '180D', days: 180 },
];

const _dstr = (d) => {
  const x = new Date(d);
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
};

// Month-to-date preset, additive to the trailing-N-days shape above: {id:'mtd', label:'MTD',
// mtd:true} instead of {days:N}. A report opts in by including it in its own `presets` array
// (e.g. targets-vs-actual-report.js's 7/14/21/28/MTD picker) — not added to DATE_RANGE_PRESETS
// itself, so every existing caller of that shared list is unaffected.
export const MTD_PRESET = { id: 'mtd', label: 'MTD', mtd: true };

// Last completed month, whole: {id:'monthend', label:'Last month-end', monthEnd:true} resolves to
// [1st, last day] of the most recent COMPLETE month as of the last closed business day (if that day is
// itself a month-end, that month is complete and is the one returned). Additive and opt-in like
// MTD_PRESET -- not in DATE_RANGE_PRESETS, so no existing caller changes. Added 2026-12-16 for
// Performance Trends' Email Summary, whose range END anchors the month rows (a preliminary monthly email
// wants "the month that just closed").
export const MONTH_END_PRESET = { id: 'monthend', label: 'Last month-end', monthEnd: true };

// Pure: preset id -> {s,e} ISO date strings, trailing N days ending on the last CLOSED
// business day — never a naive "yesterday" (that misses the 4am ABC cutover: between
// midnight and 4am, yesterday's calendar date is still today's still-filling business day)
// and never literal "today" either (this codebase's standing rule, signature #4 — see
// CLAUDE.md's data-integrity notes). Uses the one shared lastClosedBusinessDay() helper
// (utils/date.js, re-exported from engine/swing-feed.js) rather than re-deriving the
// arithmetic — this bug has already recurred five separate times from hand-copies.
//
// A preset with `mtd:true` (MTD_PRESET) resolves to [1st of the current business month, last
// closed business day] instead of a trailing-N-days window — same lastClosedBusinessDay() end
// anchor, just a different start.
export function resolveDatePreset(presetId, presets = DATE_RANGE_PRESETS, today = new Date()) {
  const preset = presets.find((p) => p.id === presetId);
  if (!preset) return null;
  const e = lastClosedBusinessDay(today);
  if (preset.mtd) {
    const s = new Date(e.getFullYear(), e.getMonth(), 1);
    return { id: presetId, s: _dstr(s), e: _dstr(e) };
  }
  if (preset.monthEnd) {
    const eom = new Date(e.getFullYear(), e.getMonth() + 1, 0);
    const end = e.getDate() === eom.getDate() ? e : new Date(e.getFullYear(), e.getMonth(), 0);
    return { id: presetId, s: _dstr(new Date(end.getFullYear(), end.getMonth(), 1)), e: _dstr(end) };
  }
  const s = new Date(e);
  s.setDate(s.getDate() - (preset.days - 1));
  return { id: presetId, s: _dstr(s), e: _dstr(e) };
}

// Pure: is `value` a valid {s,e} pair with s <= e? Used to gate the custom-range apply button.
export function isValidCustomRange(s, e) {
  if (!s || !e) return false;
  const sd = new Date(s), ed = new Date(e);
  if (isNaN(sd) || isNaN(ed)) return false;
  return sd <= ed;
}

const _pillStyle = (active) => ({
  padding: '4px 12px', borderRadius: 'var(--r)',
  border: '.5px solid ' + (active ? 'rgba(245,158,11,.4)' : 'var(--bdr)'),
  background: active ? 'var(--adim)' : 'transparent',
  color: active ? 'var(--amber)' : 'var(--text2)',
  fontSize: '10px', fontWeight: active ? 700 : 400, cursor: 'pointer',
});

// Daybreak solid-fill pill, for LocationSelector's own pill rows only (owner, live, 2026-12-14:
// "location selector work needs the same rigor[,] still wrong here" — a direct screenshot of
// THIS control's "All"/Patch/Operator pills, sitting one screen below the topbar scope filter
// immediately to their right which Daybreak already converted, same day, to a solid fill
// (shell.js's OK/FL/All `CapsuleToggle`, 2026-12-10 topbar pass). Measured side by side: the
// topbar "All" computed to a solid rgb(10,10,10) fill; THIS panel's "All" pill computed to
// `rgba(255,90,31,.1)` background / `rgba(245,158,11,.4)` border — the exact 10%-tint-on-border
// look StatusPill/AlertBanner's own comments call out as what Daybreak replaced everywhere else
// (meridian.css's `--good-fill` comment; PersonBadge.js's AlertBanner header). `_pillStyle` above
// is untouched and still used by DateRangeControl's `variant:'pills'` (lines ~172/175) — that's a
// different control the owner did not flag this round, so converting it is left for its own pass
// rather than widening this one's blast radius past the location selector itself.
// Not `CapsuleToggle`: these pills are independently togglable (several tiers "fully selected" at
// once in `multi` mode), not one mutually-exclusive segmented choice, so a shared single-active
// container doesn't fit — same solid `var(--accent,#f5bc00)` fill + black text the checklist
// variant's own `circleIndicator` already uses for "on" a few lines below, so a selected pill and
// a selected circle now read as the same one filled-gold idiom instead of two different eras.
const _pillStyleSolid = (active) => ({
  padding: '4px 12px', borderRadius: 'var(--r)',
  border: active ? 'none' : '.5px solid var(--bdr)',
  background: active ? 'var(--accent,#f5bc00)' : 'transparent',
  color: active ? '#000' : 'var(--text2)',
  fontSize: '10px', fontWeight: active ? 700 : 400, cursor: 'pointer',
});

const _dateInputStyle = {
  background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)',
  color: 'var(--text)', fontSize: '11px', padding: '4px 8px',
};

// Tier-separator label for LocationSelector's flat pill rows (ticket "location selection renders
// as an undifferentiated wall of pills", 2026-12-13) — same uppercase small-caps treatment the
// `checklist` variant's own state-group header already uses (line ~343 below), reused rather than
// invented so the two variants read as one family. Sits inline at the start of its tier's own
// flex-wrap row, so All/State/Patch/Group/Store read as five labeled rows instead of one
// undifferentiated run of buttons.
const _tierLabel = (text) => span({
  style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', flexShrink: 0 },
}, text);

// Shared style for an ordinary "pick one from a short list" hand-rolled native <select> —
// a status filter, a metric picker, a weeks-back/months-back picker, etc. (Notes 73 #2,
// 2026-11-07 UI-consistency audit, `memory/finding-ui-consistency-audit-2026-11-07.md`): 113
// such call sites across 37 files existed with no shared style, each hand-rolling its own inline
// `style` object, with three near-identical-but-not-quite clusters and one file (event-impact.js)
// that disagreed with ITSELF between two selects 29 lines apart. This was already
// `PanelControls.js`'s own private `_selectStyle` (used internally by `DateRangeControl`'s
// `variant:'dropdown'` and by `LocationSelector`'s dropdown variant) — promoted to an export per
// that audit's plan, not redesigned: same literal values, so every existing internal caller
// (`_selectStyle` below) is byte-identical. Convert hand-rolled selects to this opportunistically,
// same standing rule as the close-button/date-picker/LocationSelector panel contract — see that
// finding file for the full call-site inventory and the ones intentionally left alone (dense
// per-row table-cell selects, which are a legitimately smaller, different context, not a style
// bug to converge).
export const simpleSelectStyle = {
  background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)',
  color: 'var(--text)', fontSize: '11px', padding: '4px 8px',
};
const _selectStyle = simpleSelectStyle;

// value: {id, s, e} — id is a preset id, or 'custom' with explicit s/e.
// onChange receives the same shape. `presets` lets each panel pick its own subset (owner
// decision: shared list, per-panel default — see issue #126).
// variant: 'pills' (default, unchanged) — a pill per preset, same look every existing consumer
// already has. 'dropdown' (owner ask, 2026-10-17: "condense the date selections... to drop
// downs... much cleaner look") — the identical preset list + custom range, condensed into one
// <select>, the same pattern record-day.js's window-days picker and several other older panels
// already use (see PanelControls.js's own header comment: style is copied from reference
// panels, not invented) — collapses N pill buttons down to one control.
export function DateRangeControl({ presets = DATE_RANGE_PRESETS, value, onChange, allowCustom = true, variant = 'pills' }) {
  const [customOpen, setCustomOpen] = React.useState(value?.id === 'custom');
  const [customS, setCustomS] = React.useState(value?.s || '');
  const [customE, setCustomE] = React.useState(value?.e || '');

  const pickPreset = (id) => {
    setCustomOpen(false);
    const resolved = resolveDatePreset(id, presets);
    if (resolved) onChange?.(resolved);
  };
  const applyCustom = () => {
    if (!isValidCustomRange(customS, customE)) return;
    onChange?.({ id: 'custom', s: customS, e: customE });
  };

  if (variant === 'dropdown') {
    return div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      h('select', {
        value: value?.id === 'custom' ? 'custom' : (value?.id || presets[0]?.id || ''),
        onChange: (e) => { if (e.target.value === 'custom') { setCustomOpen(true); } else { pickPreset(e.target.value); } },
        style: _selectStyle,
      },
        ...presets.map((p) => h('option', { key: p.id, value: p.id }, p.label)),
        allowCustom && h('option', { value: 'custom' }, 'Custom…')),
      allowCustom && customOpen && div({ style: { display: 'flex', alignItems: 'center', gap: 4 } },
        inp({ type: 'date', value: customS, onChange: (e) => setCustomS(e.target.value), style: _dateInputStyle }),
        span({ style: { fontSize: '10px', color: 'var(--text3)' } }, '–'),
        inp({ type: 'date', value: customE, onChange: (e) => setCustomE(e.target.value), style: _dateInputStyle }),
        btn({
          className: 'btn btn-sm', disabled: !isValidCustomRange(customS, customE), onClick: applyCustom,
        }, 'Apply'),
      ),
    );
  }

  return div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
    ...presets.map((p) => btn({
      key: p.id, style: _pillStyle(value?.id === p.id), onClick: () => pickPreset(p.id),
    }, p.label)),
    allowCustom && btn({
      style: _pillStyle(value?.id === 'custom'),
      onClick: () => setCustomOpen((o) => !o),
    }, 'Custom…'),
    allowCustom && customOpen && div({ style: { display: 'flex', alignItems: 'center', gap: 4 } },
      inp({ type: 'date', value: customS, onChange: (e) => setCustomS(e.target.value), style: _dateInputStyle }),
      span({ style: { fontSize: '10px', color: 'var(--text3)' } }, '–'),
      inp({ type: 'date', value: customE, onChange: (e) => setCustomE(e.target.value), style: _dateInputStyle }),
      btn({
        className: 'btn btn-sm', disabled: !isValidCustomRange(customS, customE), onClick: applyCustom,
      }, 'Apply'),
    ),
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// DayStepper -- single-day picker with previous/next arrows (owner ask 2026-12-17: "adding
// arrows to left and right of picker to easily advance date as well as selecting from dropdown").
// The sibling of DateRangeControl for DAILY-scope panels: same token styling, the native
// calendar dropdown kept for jumping to any date, a one-day step either side, and a Today jump.
// Purely controlled: `onChange(iso)` is the only output, so the owner panel's existing
// date-change handler/loader stays the single place a load is triggered (no double loads).
// ═══════════════════════════════════════════════════════════════════════════════

// Pure: shift an ISO 'YYYY-MM-DD' by n days (local noon anchor, so DST never skips/repeats a day).
export function shiftIsoDay(iso, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return iso;
  const d = new Date(+m[1], +m[2] - 1, +m[3], 12);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const _stepBtnStyle = (disabled) => ({
  background: 'var(--surf)', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)',
  color: disabled ? 'var(--text3)' : 'var(--text)', fontSize: '12px', fontWeight: 700,
  padding: '4px 9px', lineHeight: 1, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.45 : 1,
});

// value/max/min are ISO date strings. `max` is the newest selectable day (the next arrow
// disables there); the caller decides what "today" means.
export function DayStepper({ value, onChange, max, min, todayLabel = 'Today' }) {
  const atMax = !!max && value >= max;
  const atMin = !!min && value <= min;
  const go = (n) => {
    const nx = shiftIsoDay(value, n);
    if ((max && nx > max) || (min && nx < min)) return;
    onChange?.(nx);
  };
  return div({ className: 'day-stepper', style: { display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' } },
    btn({ type: 'button', 'aria-label': 'Previous day', title: 'Previous day', disabled: atMin, onClick: () => go(-1), style: _stepBtnStyle(atMin) }, '\u25C0'),
    inp({ type: 'date', value, max, min, 'aria-label': 'Select date',
      onChange: (e) => { if (e.target.value) onChange?.(e.target.value); },
      style: { ..._dateInputStyle, cursor: 'pointer' } }),
    btn({ type: 'button', 'aria-label': 'Next day', title: 'Next day', disabled: atMax, onClick: () => go(1), style: _stepBtnStyle(atMax) }, '\u25B6'),
    max && value !== max && btn({ type: 'button', title: 'Jump to the newest day', onClick: () => onChange?.(max), style: { ..._stepBtnStyle(false), fontWeight: 600, fontSize: '11px' } }, todayLabel),
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// LocationSelector
// ═══════════════════════════════════════════════════════════════════════════════

// Pure: {stores, storeNames} -> {states:[{id,label,locs}], patches:[{id,label,locs}]}, both
// sorted, locs sorted numerically within each group. `stores` items need only a `loc`; state
// comes from INV_ORG_COORDS (same source AtAGlance/analytics.js already use for the OK/FL
// split), so a store missing from that map is simply excluded from the State/Patch tiers (still
// reachable via "All" and the flat store list) rather than crashing the selector.
// Patch (dispatch #139 — "Mary missing in Crew Schedule"): resolved LIVE via constants.js's
// supervisorOf() (whoRan(), the same effective-dated, Settings-editable source every
// already-correct panel reads), falling back to invOrgCoords[loc].sup only for a loc the live
// timeline doesn't cover — NOT read straight off invOrgCoords[loc].sup, which is a static seed
// that never moves when Settings reassigns a store. This is the single shared entry point every
// LocationSelector consumer (Crew Schedule Lookup and 8+ other panels) builds its Patch tier
// from, so fixing it here reaches all of them at once.
// `customGroups` (owner req, 2026-11-01): [{id,name,locs}] saved ad hoc groups ("a selected
// group of restaurants of user choice" — src/engine/location-groups.js owns the CRUD, this just
// exposes them as a 4th tier alongside State/Patch, filtered to locs that are actually in
// `stores` so a group referencing a now-removed/renamed store doesn't surface a dangling id.
// Optional and additive — every existing caller that doesn't pass it gets byte-identical
// behavior (tree.groups is simply []).
// Operator tier (task: location-selector rollout, 2026-12-14 — owner ask: "add all the patches
// and operator groups and any other grouping we have"). Sourced from constants.js's LIVE
// operatorOf() (same live-or-seed resolver admin.js/analytics.js/store-dash.js already read for
// the 'operator' grouping mode in location-groups.js's buildGroupSections) — never a static
// re-derivation. Unlike State/Patch above, Operator doesn't depend on invOrgCoords having a
// `meta` entry for the loc at all (operatorGroups() is its own flat map keyed by loc, nothing to
// do with INV_ORG_COORDS), so it's computed outside the `if (!meta) return` early-exit that
// State/Patch are gated behind — a store missing from invOrgCoords can still have a real
// operator and shouldn't lose that tier just because it has no state/patch meta.
export function buildLocationHierarchy(stores, invOrgCoords, storeNames, customGroups) {
  const locs = (stores || [])
    .map((s) => String(s.loc))
    .filter((l) => /^\d+$/.test(l))
    .sort((a, b) => Number(a) - Number(b));
  const locSet = new Set(locs);

  const byState = {};
  const byPatch = {};
  const byOperator = {};
  locs.forEach((l) => {
    const op = operatorOf(l);
    if (op) (byOperator[op] ||= []).push(l);
    const meta = invOrgCoords?.[l];
    if (!meta) return;
    (byState[meta.state] ||= []).push(l);
    const sup = supervisorOf(l, meta.sup);
    if (sup) (byPatch[sup] ||= []).push(l);
  });

  const states = Object.keys(byState).sort().map((id) => ({ id, label: id, locs: byState[id] }));
  const patches = Object.keys(byPatch).sort().map((id) => ({ id, label: id, locs: byPatch[id] }));
  const operators = Object.keys(byOperator).sort().map((id) => ({ id, label: id, locs: byOperator[id] }));
  const groups = (customGroups || [])
    .map((g) => ({ id: g.id, label: g.name, locs: (g.locs || []).filter((l) => locSet.has(String(l))) }))
    .filter((g) => g.locs.length);

  return { locs, states, patches, operators, groups, storeLabel: (l) => (storeNames?.[l] ? l + ' — ' + storeNames[l] : l) };
}

// Shared customGroups loader (task: location-selector rollout, 2026-12-14) — every call site
// that wants custom groups available in its LocationSelector was about to copy-paste the same
// useState+useEffect+loadCustomLocationGroups() triplet store-dash.js/store-analytics.js already
// had independently. One hook, one place to fix if the load semantics ever change. Read-only —
// a caller that also needs to EDIT groups (the two Enterprise Overview pencil/trash entry points,
// the Settings manager) still owns its own addLocationGroup/saveCustomLocationGroups wiring;
// this only covers the "make groups selectable here" half every other panel needs.
export function useCustomLocationGroups() {
  const [groups, setGroups] = React.useState([]);
  React.useEffect(() => { loadCustomLocationGroups().then(setGroups).catch(() => {}); }, []);
  return groups;
}

// Pure: a LocationSelector {level,id} value <-> the single flat string an HTML <select> option
// needs. Exported so the encoding is independently testable without rendering the component
// (this file's own convention — see its header comment on why nothing here gets rendered in
// tests). 'all' round-trips to itself; state/patch/store carry their id after a ':'.
export function locationSelectorOptionValue(value) {
  if (!value || value.level === 'all') return 'all';
  return `${value.level}:${value.id}`;
}
export function parseLocationSelectorOptionValue(raw) {
  if (!raw || raw === 'all') return { level: 'all', id: null };
  const i = raw.indexOf(':');
  return i < 0 ? { level: 'all', id: null } : { level: raw.slice(0, i), id: raw.slice(i + 1) };
}

// ── Collapsed (popover) presentation for the multi-select checklist (2026-12-15) ─────────────
// Owner, live, on Performance Trends: "the location picker should definitely not be fully
// visible. needs to be a dropdown." The checklist variant renders EVERY tier (patch chips,
// operator chips, a checkbox per store) inline -- fine inside a form/modal that is itself about
// choosing stores, a half-screen wall when it sits in a report's header. `collapsed:true` keeps
// the exact same checklist body but hosts it in ONE trigger button + a popover, so the closed
// state is a single control that states the current scope. Opt-in per call site; every existing
// call site that does not pass it renders byte-identically to before.
//
// Full state names for the closed label / State chips. Only a code -> name lookup: WHICH states
// exist still comes from buildLocationHierarchy (invOrgCoords[loc].state), never from this map.
const US_STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut',
  DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan',
  MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota',
  TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming',
};
export const locationStateName = (code) => US_STATE_NAMES[code] || code;

const _sameLocSet = (a, b) => a.length === b.length && a.length > 0 && a.every((l) => b.includes(l));

// Pure: the one-line description of a LocationSelector scope, for a collapsed trigger button AND
// for any export/print header that needs to say what the report is scoped to ("All stores",
// "Oklahoma (21 stores)", "Patch: Amanda Estrada", "3 stores"). Handles the multi shape the
// checklist emits (an explicit id list is recognised as a whole state / patch / operator / group
// only when it equals that tier's loc set exactly) plus the single-pick levels.
export function locationScopeLabel(value, tree) {
  const n = (k) => k + (k === 1 ? ' store' : ' stores');
  if (!value || value.level === 'all') return 'All stores';
  if (value.level === 'state') {
    const locs = (tree.states.find((s) => s.id === value.id) || {}).locs || [];
    return `${locationStateName(value.id)} (${n(locs.length)})`;
  }
  if (value.level === 'patch') return 'Patch: ' + value.id;
  if (value.level === 'operator') return 'Operator: ' + value.id;
  if (value.level === 'group') return 'Group: ' + ((tree.groups || []).find((g) => g.id === value.id)?.label || value.id);
  if (value.level === 'store') return value.id ? tree.storeLabel(value.id) : 'No stores';
  const ids = (value.ids || []).filter((id) => tree.locs.includes(id));
  if (!ids.length) return 'No stores';
  if (_sameLocSet(ids, tree.locs)) return 'All stores';
  const st = tree.states.find((s) => _sameLocSet(ids, s.locs));
  if (st) return `${locationStateName(st.id)} (${n(st.locs.length)})`;
  const pt = tree.patches.find((p) => _sameLocSet(ids, p.locs));
  if (pt) return 'Patch: ' + pt.label;
  const op = (tree.operators || []).find((o) => _sameLocSet(ids, o.locs));
  if (op) return 'Operator: ' + op.label;
  const gr = (tree.groups || []).find((g) => _sameLocSet(ids, g.locs));
  if (gr) return 'Group: ' + gr.label;
  if (ids.length === 1) return tree.storeLabel(ids[0]);
  return n(ids.length);
}

// The trigger button + popover. The popover is portaled to document.body and `position:fixed` from
// the trigger's real screen coordinates for the same reason ActionMenu (below) is: a header row
// that scrolls/clips (WebKit coerces overflow) must not be able to clip it. Unlike ActionMenu it
// holds a scrollable body of its own, so scrolling INSIDE it must not close it -- the popover
// re-measures (rather than closes) on window scroll/resize and clamps itself to the viewport:
// width <= viewport - 16, left clamped on-screen, height capped to the space below the trigger
// (or above it when that is clearly roomier) with its own overflow-y scroll. Closes on an outside
// press (mouse or touch), Escape (focus returns to the trigger) and its own Done button.
// closeKey: a single-pick list closes itself once the pick changes; the multi checklist leaves it out and stays open until Done.
function LocationPopover({ label, title, children, closeKey }) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => { if (closeKey !== undefined) setOpen(false); }, [closeKey]);
  const [pos, setPos] = React.useState(null);
  const trigRef = React.useRef(null);
  const popRef = React.useRef(null);

  const measure = React.useCallback(() => {
    if (!trigRef.current) return;
    const r = trigRef.current.getBoundingClientRect();
    const vw = window.innerWidth || 360, vh = window.innerHeight || 640;
    const width = Math.min(560, vw - 16);
    const left = Math.max(8, Math.min(r.left, vw - width - 8));
    const below = vh - r.bottom - 12, above = r.top - 12;
    const flip = below < 260 && above > below;
    const room = Math.max(160, flip ? above : below);
    setPos({ left, width, maxHeight: Math.min(room, 560), ...(flip ? { bottom: vh - r.top + 4 } : { top: r.bottom + 4 }) });
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (trigRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); trigRef.current?.focus?.(); } };
    const onMove = (e) => { if (e?.target && popRef.current?.contains?.(e.target)) return; measure(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('touchstart', onDoc, { passive: true });
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, { capture: true, passive: true });
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('touchstart', onDoc);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, { capture: true });
    };
  }, [open, measure]);

  // Keyboard: on open, focus moves to the first focusable control inside the popover (the dialog
  // container itself if there is none), and Tab / Shift+Tab cycle within it until it closes --
  // the popover is aria-modal, so focus must not wander back into the page behind it. Escape and
  // Done (and the outside-press path) hand focus back to the trigger.
  const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
  const hasPop = open && !!pos;
  React.useEffect(() => {
    if (!hasPop || !popRef.current) return;
    const first = popRef.current.querySelector(FOCUSABLE);
    (first || popRef.current).focus?.();
  }, [hasPop]);
  const onPopKeyDown = (e) => {
    if (e.key !== 'Tab' || !popRef.current) return;
    const items = [...popRef.current.querySelectorAll(FOCUSABLE)];
    if (!items.length) { e.preventDefault(); popRef.current.focus?.(); return; }
    const firstEl = items[0], lastEl = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === firstEl || active === popRef.current || !popRef.current.contains(active))) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && (active === lastEl || !popRef.current.contains(active))) { e.preventDefault(); firstEl.focus(); }
  };

  const toggle = () => { if (!open) measure(); setOpen((o) => !o); };

  return div({ style: { display: 'inline-block', minWidth: 0, maxWidth: '100%' }, 'data-location-picker': 'collapsed' },
    btn({
      ref: trigRef, type: 'button', className: 'btn btn-sm', onClick: toggle, title,
      'aria-haspopup': 'dialog', 'aria-expanded': open, 'data-location-trigger': 'true',
      style: { display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%', minHeight: 30 },
    },
      span({ style: { fontSize: 9, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em', flexShrink: 0 } }, 'Location'),
      span({ style: { fontSize: 11, fontWeight: 700, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, label),
      span({ style: { fontSize: 9, color: 'var(--text3)', flexShrink: 0 } }, open ? '▲' : '▼'),
    ),
    open && pos && createPortal(
      div({
        ref: popRef, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Choose locations', 'data-location-popover': 'true',
        tabIndex: -1, onKeyDown: onPopKeyDown,
        style: {
          position: 'fixed', zIndex: Z.modal + 50, boxSizing: 'border-box',
          left: pos.left, width: pos.width, maxHeight: pos.maxHeight, top: pos.top, bottom: pos.bottom,
          outline: 'none', overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch',
          background: 'var(--surf)', border: '.5px solid var(--bdr2)', borderRadius: 'var(--rl)',
          boxShadow: '0 8px 28px rgba(0,0,0,.35)', padding: 10,
          display: 'flex', flexDirection: 'column', gap: 8,
        },
      },
        children,
        div({ style: { display: 'flex', justifyContent: 'flex-end' } },
          btn({ type: 'button', className: 'btn btn-sm', 'data-location-done': 'true', onClick: () => { setOpen(false); trigRef.current?.focus?.(); } }, 'Done')),
      ),
      document.body,
    ),
  );
}

// value: {level:'all'|'state'|'patch'|'store', id} — id is null for 'all', else the state/patch/
// store id. onChange receives the same shape.
// mode: 'full' (All → State → Patch → Store, per feedback-selector-ui-standard.md), 'store'
// (a simple store-only picker — "genuinely single-store panels get a simple store picker,"
// issue #126) so a control that never does anything doesn't get shown where it can't change
// what's on screen, or 'progressive' (dispatch #104 — same All→State→Patch→Store hierarchy and
// pill styling as 'full', staying inside the documented pill-style standard, but revealed one
// tier at a time instead of all 30+ pills flat/simultaneous: States show first, picking a State
// reveals its Patches, picking a Patch reveals its Stores).
// variant: 'pills' (default, unchanged) or 'dropdown' (owner ask, 2026-10-17 — see
// DateRangeControl's matching comment). A single <select> with the same All → State → Patch →
// Store hierarchy via <optgroup> sections, rather than every pill flat/simultaneous. Applies to
// 'full' and 'store' modes; 'progressive' already condenses one tier at a time and keeps its
// pill rendering regardless of `variant` (no caller currently combines the two, and a cascading-
// select version of 'progressive' is a separate, bigger change, not a two-line add).
// multi: true (owner ask, 2026-11-02 — "multi-select any combination of locations for
// reporting and viewing") turns the control into an arbitrary-subset picker instead of the
// single-pick hierarchy above. Orthogonal to `mode`/`variant` — it overrides rendering before
// either is consulted, but still reads the same `tree` (and so still respects `mode:'store'` by
// hiding the State/Patch bulk-toggle row, since a store-only panel's hierarchy has no state/patch
// tiers worth toggling in bulk).
// value: {level:'all', id:null} (everything, unchanged meaning) | {level:'multi', ids:[...]} — an
// EXPLICIT list of loc strings, length 0 included. Deliberately never collapses an empty `ids` back
// to 'all' (those are different things for a report: "nothing in scope" vs "every store") — the
// caller decides what an empty selection means for its own filtering, same as it already must for
// value===null today.
// onChange receives the same shape. Bulk toggles (State/Patch pills, or clicking an individual
// store) all go through one toggle function so "is this group fully selected" and "what happens on
// click" can never drift apart.
// collapsed: true (2026-12-15, owner: "the location picker should definitely not be fully visible.
// needs to be a dropdown") -- works with multi:true + variant:'checklist', and since 2027-01-01 with the
// single-pick full pills (the other fully spread-out list), which closes on a pick. Renders one
// trigger button stating the current scope (locationScopeLabel) and hosts the SAME checklist body
// in a popover, with whole-state quick picks (All -> State -> Patch -> Operator -> Group -> Store)
// at the top of it. Default false: every existing call site is unchanged.
export function LocationSelector({ stores, invOrgCoords, storeNames, customGroups, value, onChange, mode = 'full', variant = 'pills', multi = false, collapsed = false, pickOne = false }) {
  const tree = React.useMemo(
    () => buildLocationHierarchy(stores, invOrgCoords, storeNames, customGroups),
    [stores, invOrgCoords, storeNames, customGroups],
  );
  const pick = (level, id) => onChange?.({ level, id });

  if (multi) {
    const ids = value?.level === 'multi' ? (value.ids || []) : [];
    const isAll = value?.level === 'all';
    const toggleLocs = (locs) => {
      const allIn = locs.every((l) => ids.includes(l));
      const next = allIn ? ids.filter((l) => !locs.includes(l)) : [...new Set([...ids, ...locs])];
      onChange?.({ level: 'multi', ids: next });
    };

    // 'checklist' (owner ask, live, 2026-12-08: "change the location picker to the one i like
    // please" -- a per-store row with a selection CIRCLE next to it, replacing the plain native
    // <select multiple> listbox the 'dropdown' variant falls back to for an individual-store
    // picker). Keeps the SAME quick-add group select + All/Clear/count toolbar the 'dropdown'
    // variant already has (that part was never the complaint) -- only the per-store list itself
    // changes from a native listbox to a clickable row with a round indicator, filled when
    // selected. `mode==='store'` renders a flat list; `mode==='full'` groups rows by state (same
    // grouping the dropdown variant's <optgroup>s already use).
    //
    // 2026-12-14 (owner's own correction of the location-selector request, read as the
    // controlling spec over his first message): "make sure they BOTH have the circle selection
    // options beside each store OR GROUP" -- the quick-add select above stays exactly as it was
    // (that part he said is fine), but Patch/Operator/Group each ALSO get their own section of
    // circle rows now, same visual language as the per-store row below (round indicator, filled
    // when the whole tier's member locs are all selected, click toggles the whole set via the
    // same toggleLocs() a quick-add pick already used -- same "is this group fully selected"
    // predicate the single-pick pills branch's own tier rows use further down this file:
    // `g.locs.every(l=>ids.includes(l))`). Only for mode!=='store' (a store-only picker's tree
    // has nothing in these tiers worth a circle row for, same gate the quick-add select already
    // used).
    // 2026-12-15: the round-indicator ROWS described above were replaced by chips (tiers) + a
    // checkbox grid (stores) -- behavior/attrs unchanged, see the COMPACT LAYOUT note below.
    if (variant === 'checklist') {
      const quickAdd = (e) => {
        const raw = e.target.value;
        e.target.value = '';
        if (!raw) return;
        const i = raw.indexOf(':');
        const level = raw.slice(0, i), id = raw.slice(i + 1);
        const group = level === 'state' ? tree.states.find((s) => s.id === id)
          : level === 'patch' ? tree.patches.find((p) => p.id === id)
          : level === 'operator' ? (tree.operators || []).find((o) => o.id === id)
          : (tree.groups || []).find((g) => g.id === id);
        if (group) toggleLocs(group.locs);
      };
      // COMPACT LAYOUT (owner, live, 2026-12-15, screenshot of the Daily Performance Scorecard:
      // "still multiple panels like this for selector. not good at all"). The 2026-12-08/12-14
      // render put every Patch/Operator/Group/Store on its own line with a big circle, inside a
      // fixed `maxHeight:280; overflowY:auto` box. The 8-row PATCH tier + its header alone filled
      // that box, so Operator, Group and every Store sat below the fold with no visible scroll
      // cue -- it read as truncated/broken, and it was a tall sparse column next to an empty page.
      // Now: (1) Patch/Operator/Group are wrapping CHIP toggles (same solid-gold-when-on idiom as
      // the All/Clear pills above), (2) Stores are an auto-fill multi-column grid of small
      // checkbox items, (3) NO inner scroll box at all -- every section is always laid out in
      // normal flow, so one section can never push another out of view. A modal/panel that hosts
      // this already scrolls itself. Every row keeps role:'checkbox' + aria-checked + data-kind
      // ('store'|'patch'|'operator'|'group') exactly as before so existing consumers/tests work.
      const onKey = (fn) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } };
      // Square checkbox box with a CSS-drawn tick (no glyph, so textContent stays just the label).
      const checkBox = (on) => span({ 'aria-hidden': 'true', style: {
        width: 14, height: 14, borderRadius: 3, flexShrink: 0, boxSizing: 'border-box',
        border: '1.5px solid ' + (on ? 'var(--accent,#f5bc00)' : 'var(--bdr2)'),
        background: on ? 'var(--accent,#f5bc00)' : 'transparent',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      } }, on ? span({ style: {
        width: 4, height: 8, marginTop: -2, borderRight: '2px solid #000', borderBottom: '2px solid #000', transform: 'rotate(45deg)',
      } }) : null);
      const row = (l) => {
        const on = ids.includes(l);
        const label = tree.storeLabel(l);
        return div({
          key: l, onClick: () => toggleLocs([l]), onKeyDown: onKey(() => toggleLocs([l])),
          role: 'checkbox', 'aria-checked': on, tabIndex: 0, title: label, 'data-kind': 'store',
          style: {
            display: 'flex', alignItems: 'center', gap: 6, padding: '4px 8px', borderRadius: 'var(--r)', cursor: 'pointer',
            fontSize: 11.5, lineHeight: 1.2, color: 'var(--text)', minWidth: 0, boxSizing: 'border-box',
            border: '.5px solid ' + (on ? 'var(--accent,#f5bc00)' : 'var(--bdr)'),
            background: on ? 'var(--surf2)' : 'transparent',
          },
        },
          checkBox(on),
          // Up to two lines (a long "3708 — Ardmore-Broadway" label used to clip to "Ardmore-Bro…"
          // at the grid's ~150px column); `title` carries the full text beyond that.
          span({ style: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minWidth: 0, wordBreak: 'break-word' } }, label),
        );
      };
      // A chip for a whole Patch/Operator/Group member -- toggles every loc in it at once and
      // reflects "fully selected", not "one loc selected" (same predicate as the pills branch's
      // tier rows: `g.locs.every(l=>ids.includes(l))`). `data-kind` lets a test (or reader) tell
      // "one store" from "a whole tier" without relying on label text; real seeded Patch/Operator
      // data exists for every real store loc, so a bare `[role="checkbox"]` count is never just
      // the stores.
      const tierRow = (g, keyPrefix, kind) => {
        const on = g.locs.length > 0 && g.locs.every((l) => ids.includes(l));
        const label = (kind === 'group' ? '🔧 ' : '') + g.label + ' (' + g.locs.length + ')';
        return div({
          key: keyPrefix + g.id, onClick: () => toggleLocs(g.locs), onKeyDown: onKey(() => toggleLocs(g.locs)),
          role: 'checkbox', 'aria-checked': on, tabIndex: 0, 'data-kind': kind,
          style: { ..._pillStyleSolid(on), display: 'inline-flex', alignItems: 'center', userSelect: 'none', maxWidth: '100%', boxSizing: 'border-box' },
        }, label);
      };
      const tierLabel = (text, extra) => div({ style: { fontSize: 10, fontWeight: 700, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.03em', ...(extra || {}) } }, text);
      const tierSection = (label, items, keyPrefix, kind) => (items && items.length)
        ? div({ key: 'tier-' + keyPrefix, 'data-section': kind, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            tierLabel(label),
            div({ style: { display: 'flex', flexWrap: 'wrap', gap: 6 } }, items.map((g) => tierRow(g, keyPrefix, kind))))
        : null;
      const storeGrid = (locs) => div({
        'data-grid': 'stores',
        style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(min(150px,100%),1fr))', gap: 4 },
      }, locs.map(row));
      const hasTiers = mode !== 'store' && ((tree.patches.length || 0) + (tree.operators?.length || 0) + (tree.groups?.length || 0) > 0);
      // State quick picks (collapsed popover only -- the inline checklist already groups its store
      // grid under State headers and its Add-group select carries the states). Exclusive: a state
      // chip sets the scope to exactly that state's stores; pressing the active one returns to All.
      const stateSection = (collapsed && mode !== 'store' && tree.states.length)
        ? div({ key: 'tier-state', 'data-section': 'state', style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            tierLabel('State'),
            div({ role: 'radiogroup', 'aria-label': 'State', style: { display: 'flex', flexWrap: 'wrap', gap: 6 } }, tree.states.map((st) => {
              const on = !isAll && _sameLocSet(ids.filter((l) => tree.locs.includes(l)), st.locs);
              return div({
                key: 'stq-' + st.id, role: 'radio', 'aria-checked': on, tabIndex: 0, 'data-kind': 'state',
                onClick: () => onChange?.(on ? { level: 'all', id: null } : { level: 'multi', ids: [...st.locs] }),
                onKeyDown: onKey(() => onChange?.(on ? { level: 'all', id: null } : { level: 'multi', ids: [...st.locs] })),
                style: { ..._pillStyleSolid(on), display: 'inline-flex', alignItems: 'center', userSelect: 'none', maxWidth: '100%', boxSizing: 'border-box' },
              }, locationStateName(st.id) + ' (' + st.locs.length + ')');
            })))
        : null;
      const checklistEl = div({ style: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, maxWidth: '100%' } },
        div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          mode !== 'store' && (tree.states.length || tree.patches.length || tree.operators?.length || tree.groups?.length)
            ? h('select', { value: '', onChange: quickAdd, title: 'Add/remove a whole group at once', style: _selectStyle },
                h('option', { value: '' }, '+ Add group…'),
                tree.states.length ? h('optgroup', { label: 'By State' },
                  ...tree.states.map((s) => h('option', { key: 'qst-' + s.id, value: `state:${s.id}` }, collapsed ? locationStateName(s.id) : s.label))) : null,
                tree.patches.length ? h('optgroup', { label: 'By Patch' },
                  ...tree.patches.map((p) => h('option', { key: 'qpt-' + p.id, value: `patch:${p.id}` }, p.label))) : null,
                tree.operators?.length ? h('optgroup', { label: 'By Operator' },
                  ...tree.operators.map((o) => h('option', { key: 'qop-' + o.id, value: `operator:${o.id}` }, o.label))) : null,
                tree.groups?.length ? h('optgroup', { label: 'Groups' },
                  ...tree.groups.map((g) => h('option', { key: 'qgr-' + g.id, value: `group:${g.id}` }, '🔧 ' + g.label))) : null,
              )
            : null,
          btn({ style: _pillStyleSolid(isAll), onClick: () => onChange?.({ level: 'all', id: null }) }, 'All'),
          btn({ style: _pillStyleSolid(!isAll && !ids.length), onClick: () => onChange?.({ level: 'multi', ids: [] }) }, 'Clear'),
          span({ style: { fontSize: 10, color: 'var(--text3)' } }, isAll ? 'All stores' : `${ids.length} selected`),
        ),
        // No maxHeight / overflow here on purpose -- see the layout comment above.
        div({ 'data-checklist-body': 'true', style: { display: 'flex', flexDirection: 'column', gap: 10, border: '.5px solid var(--bdr)', borderRadius: 8, padding: 8, minWidth: 0 } },
          stateSection,
          hasTiers ? tierSection('Patch', tree.patches, 'pt-', 'patch') : null,
          hasTiers ? tierSection('Operator', tree.operators, 'op-', 'operator') : null,
          hasTiers ? tierSection('Group', tree.groups, 'gr-', 'group') : null,
          mode === 'store'
            ? storeGrid(tree.locs)
            : div({ 'data-section': 'store', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                hasTiers ? tierLabel('Store') : null,
                tree.states.map((s) => div({ key: 'g-' + s.id, 'data-state': s.id, style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                  tierLabel(s.label + ' (' + s.locs.length + ')', { color: 'var(--text2)' }),
                  storeGrid(s.locs),
                ))),
        ),
      );
      return collapsed
        ? h(LocationPopover, { label: locationScopeLabel(value, tree), title: 'Locations in scope: ' + locationScopeLabel(value, tree) }, checklistEl)
        : checklistEl;
    }

    if (variant === 'dropdown') {
      // A "quick add" <select> alongside the store checklist -- the dropdown variant exists for
      // compactness, so losing the one-click whole-state/whole-patch pick that the single-select
      // dropdown has (every tier flattened into one <select>) would be a real regression for a
      // caller that chose dropdown specifically to avoid a wall of pills. Picking an entry here
      // bulk-toggles that group through the same toggleLocs used by the pills variant, then resets
      // back to its placeholder -- it's an action, not a persistent selection of its own.
      const quickAdd = (e) => {
        const raw = e.target.value;
        e.target.value = '';
        if (!raw) return;
        const i = raw.indexOf(':');
        const level = raw.slice(0, i), id = raw.slice(i + 1);
        const group = level === 'state' ? tree.states.find((s) => s.id === id)
          : level === 'patch' ? tree.patches.find((p) => p.id === id)
          : level === 'operator' ? (tree.operators || []).find((o) => o.id === id)
          : (tree.groups || []).find((g) => g.id === id);
        if (group) toggleLocs(group.locs);
      };
      return div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        h('select', {
          multiple: true, value: ids,
          onChange: (e) => onChange?.({ level: 'multi', ids: [...e.target.selectedOptions].map((o) => o.value) }),
          style: { ..._selectStyle, minHeight: 72, minWidth: 160 },
        },
          mode === 'store'
            ? tree.locs.map((l) => h('option', { key: l, value: l }, tree.storeLabel(l)))
            : tree.states.map((s) => h('optgroup', { key: 'st-' + s.id, label: s.label },
                ...s.locs.map((l) => h('option', { key: l, value: l }, tree.storeLabel(l))))),
        ),
        mode !== 'store' && (tree.states.length || tree.patches.length || tree.operators?.length || tree.groups?.length)
          ? h('select', { value: '', onChange: quickAdd, title: 'Add/remove a whole group at once', style: _selectStyle },
              h('option', { value: '' }, '+ Add group…'),
              tree.states.length ? h('optgroup', { label: 'By State' },
                ...tree.states.map((s) => h('option', { key: 'qst-' + s.id, value: `state:${s.id}` }, s.label))) : null,
              tree.patches.length ? h('optgroup', { label: 'By Patch' },
                ...tree.patches.map((p) => h('option', { key: 'qpt-' + p.id, value: `patch:${p.id}` }, p.label))) : null,
              tree.operators?.length ? h('optgroup', { label: 'By Operator' },
                ...tree.operators.map((o) => h('option', { key: 'qop-' + o.id, value: `operator:${o.id}` }, o.label))) : null,
              tree.groups?.length ? h('optgroup', { label: 'Groups' },
                ...tree.groups.map((g) => h('option', { key: 'qgr-' + g.id, value: `group:${g.id}` }, '🔧 ' + g.label))) : null,
            )
          : null,
        btn({ style: _pillStyleSolid(isAll), onClick: () => onChange?.({ level: 'all', id: null }) }, 'All'),
        btn({ style: _pillStyleSolid(!isAll && !ids.length), onClick: () => onChange?.({ level: 'multi', ids: [] }) }, 'Clear'),
        span({ style: { fontSize: 10, color: 'var(--text3)' } }, isAll ? 'All stores' : `${ids.length} selected`),
      );
    }

    // Same tier-labeling as the single-pick pills branch below (see its comment) — no live
    // caller hits multi:true with the default variant today (every multi:true call site passes
    // variant:'dropdown' or 'checklist' explicitly), but it's the same shared flat-pill shape the
    // ticket flagged, so it gets the same fix rather than drifting from its sibling branch.
    return div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        btn({ style: _pillStyleSolid(isAll), onClick: () => onChange?.({ level: 'all', id: null }) }, 'All Locations'),
        btn({ style: _pillStyleSolid(!isAll && !ids.length), onClick: () => onChange?.({ level: 'multi', ids: [] }) }, 'None'),
      ),
      mode !== 'store' && tree.states.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        _tierLabel('State'),
        ...tree.states.map((s) => btn({
          key: 'st-' + s.id, style: _pillStyleSolid(s.locs.every((l) => ids.includes(l))), onClick: () => toggleLocs(s.locs),
        }, s.label)),
      ) : null,
      mode !== 'store' && tree.patches.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        _tierLabel('Patch'),
        ...tree.patches.map((p) => btn({
          key: 'pt-' + p.id, style: _pillStyleSolid(p.locs.every((l) => ids.includes(l))), onClick: () => toggleLocs(p.locs),
        }, p.label)),
      ) : null,
      mode !== 'store' && (tree.operators || []).length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        _tierLabel('Operator'),
        ...(tree.operators || []).map((o) => btn({
          key: 'op-' + o.id, style: _pillStyleSolid(o.locs.every((l) => ids.includes(l))), onClick: () => toggleLocs(o.locs),
        }, o.label)),
      ) : null,
      mode !== 'store' && (tree.groups || []).length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        _tierLabel('Group'),
        ...(tree.groups || []).map((g) => btn({
          key: 'gr-' + g.id, style: _pillStyleSolid(g.locs.every((l) => ids.includes(l))), onClick: () => toggleLocs(g.locs),
        }, '🔧 ' + g.label)),
      ) : null,
      tree.locs.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        _tierLabel('Store'),
        ...tree.locs.map((l) => btn({
          key: 'lc-' + l, style: _pillStyleSolid(ids.includes(l)), onClick: () => toggleLocs([l]),
        }, tree.storeLabel(l))),
      ) : null,
    );
  }

  if (variant === 'dropdown' && mode === 'store' && !collapsed) {
    return h('select', {
      value: locationSelectorOptionValue(value), onChange: (e) => onChange?.(parseLocationSelectorOptionValue(e.target.value)), style: _selectStyle,
    },
      h('option', { value: 'all' }, 'All Locations'),
      ...tree.locs.map((l) => h('option', { key: l, value: `store:${l}` }, tree.storeLabel(l))));
  }

  if (variant === 'dropdown' && mode === 'full' && !collapsed) {
    return h('select', {
      value: locationSelectorOptionValue(value), onChange: (e) => onChange?.(parseLocationSelectorOptionValue(e.target.value)), style: _selectStyle,
    },
      h('option', { value: 'all' }, 'All Locations'),
      tree.states.length ? h('optgroup', { label: 'By State' },
        ...tree.states.map((s) => h('option', { key: 'st-' + s.id, value: `state:${s.id}` }, s.label))) : null,
      tree.patches.length ? h('optgroup', { label: 'By Patch' },
        ...tree.patches.map((p) => h('option', { key: 'pt-' + p.id, value: `patch:${p.id}` }, p.label))) : null,
      // Operator tier (2026-12-14 — same reasoning as the Groups optgroup just below: the
      // pill-mode render further down already has an Operator row, so leaving this native-select
      // branch without one would be the same silent-gap bug the 2026-11-02 Groups fix closed.
      tree.operators?.length ? h('optgroup', { label: 'By Operator' },
        ...tree.operators.map((o) => h('option', { key: 'op-' + o.id, value: `operator:${o.id}` }, o.label))) : null,
      // Custom saved groups (2026-11-01 — see buildLocationHierarchy's own comment). Missing
      // from this branch until now: the pill-mode render below already includes a group pill
      // per tree.groups, so a panel converted to variant:'dropdown' while also passing
      // customGroups would have silently lost group access with no error — caught during the
      // 2026-11-02 LocationSelector dropdown rollout, before any live caller combined the two.
      tree.groups?.length ? h('optgroup', { label: 'Groups' },
        ...tree.groups.map((g) => h('option', { key: 'gr-' + g.id, value: `group:${g.id}` }, '🔧 ' + g.label))) : null,
      ...tree.states.map((s) => h('optgroup', { key: 'stores-' + s.id, label: s.label + ' Stores' },
        ...s.locs.map((l) => h('option', { key: 'lc-' + l, value: `store:${l}` }, tree.storeLabel(l))))),
    );
  }

  // One-button form of every single-pick mode. The pop-up closes on a pick, so the drill-down mode shows
  // its State / Patch / Store choices together instead of one row at a time; it offers only the levels it
  // always has (no Operator or Group), because the screens using it only know those. `pickOne`: the screen
  // needs exactly one store, so there is no "All Locations", and an empty pick reads "Choose a store".
  const popover = (body) => {
    const label = pickOne && !(value?.level === 'store' && value.id) ? 'Choose a store' : locationScopeLabel(value, tree);
    return h(LocationPopover, { label, title: 'Location in scope: ' + label, closeKey: `${value?.level}:${value?.id}` }, body);
  };

  if (mode === 'store') {
    const storePills = div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      !pickOne && btn({ style: _pillStyleSolid(value?.level === 'all'), onClick: () => pick('all', null) }, 'All Locations'),
      ...tree.locs.map((l) => btn({
        key: l, style: _pillStyleSolid(value?.level === 'store' && value?.id === l), onClick: () => pick('store', l),
      }, tree.storeLabel(l))),
    );
    return collapsed ? popover(storePills) : storePills;
  }

  if (mode === 'progressive' && !collapsed) {
    // Which State/Patch tier is "open" right now, derived from the current value so a store or
    // patch selection still shows its own ancestors expanded (a breadcrumb, not a vanishing
    // trail) rather than only ever showing the tier matching value.level exactly.
    const activeStateId = value?.level === 'state' ? value.id
      : value?.level === 'patch' ? (invOrgCoords?.[(tree.patches.find((p) => p.id === value.id)?.locs || [])[0]]?.state ?? null)
      : value?.level === 'store' ? (invOrgCoords?.[value.id]?.state ?? null)
      : null;
    // Resolved from `tree.patches` (not a direct invOrgCoords[loc].sup read) so this always
    // agrees with the Patch tier actually rendered above it — single source of truth, dispatch
    // #139 (a raw static read here would silently disagree with tree.patches once that tier
    // went live).
    const activePatchId = value?.level === 'patch' ? value.id
      : value?.level === 'store' ? (tree.patches.find((p) => p.locs.includes(value.id))?.id ?? null)
      : null;
    const statePatches = activeStateId
      ? tree.patches.filter((p) => invOrgCoords?.[p.locs[0]]?.state === activeStateId) : [];
    // Stores show once a Patch is picked. If the selected State has no patch data at all (a
    // gap in invOrgCoords, not the common case), there's no Patch tier to wait on, so its
    // Stores show directly rather than becoming unreachable.
    const scopedLocs = activePatchId
      ? (tree.patches.find((p) => p.id === activePatchId)?.locs || [])
      : (activeStateId && !statePatches.length) ? (tree.states.find((s) => s.id === activeStateId)?.locs || [])
      : [];
    return div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
      div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        btn({ style: _pillStyleSolid(value?.level === 'all'), onClick: () => pick('all', null) }, 'All Locations'),
        ...tree.states.map((s) => btn({
          key: 'st-' + s.id, style: _pillStyleSolid(activeStateId === s.id), onClick: () => pick('state', s.id),
        }, s.label)),
      ),
      statePatches.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        ...statePatches.map((p) => btn({
          key: 'pt-' + p.id, style: _pillStyleSolid(activePatchId === p.id), onClick: () => pick('patch', p.id),
        }, p.label)),
      ) : null,
      scopedLocs.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
        ...scopedLocs.map((l) => btn({
          key: 'lc-' + l, style: _pillStyleSolid(value?.level === 'store' && value?.id === l), onClick: () => pick('store', l),
        }, tree.storeLabel(l))),
      ) : null,
    );
  }

  // Default mode:'full' + variant:'pills' (single-pick). Was one flat flex-wrap div holding
  // All Locations + every state + every patch + every custom group + every store pill with no
  // visual break between tiers — read as an undifferentiated wall once a caller had patches/
  // groups on top of states+stores (owner screenshot of above-store-onepager.js, "fixlocation
  // selection", 2026-12-13; this is currently the ONLY live call site hitting this exact branch —
  // mode:'full', variant default, multi default — per memory/finding-location-selector-sweep-
  // 2026-12-05.md's own measurement, so this fix is also effectively scoped to that one caller
  // today, and carries forward for free to any future caller of the same shape). Each tier now
  // gets its own flex-wrap row with a small uppercase label (_tierLabel, same treatment the
  // `checklist` variant's state-group header already uses) — rows that have nothing to show
  // (no patches, no groups) are simply omitted rather than rendering an empty labeled row.
  const fullPills = div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
    div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      btn({ style: _pillStyleSolid(value?.level === 'all'), onClick: () => pick('all', null) }, 'All Locations'),
    ),
    tree.states.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      _tierLabel('State'),
      ...tree.states.map((s) => btn({
        key: 'st-' + s.id, style: _pillStyleSolid(value?.level === 'state' && value?.id === s.id), onClick: () => pick('state', s.id),
      }, s.label)),
    ) : null,
    tree.patches.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      _tierLabel('Patch'),
      ...tree.patches.map((p) => btn({
        key: 'pt-' + p.id, style: _pillStyleSolid(value?.level === 'patch' && value?.id === p.id), onClick: () => pick('patch', p.id),
      }, p.label)),
    ) : null,
    mode !== 'progressive' && (tree.operators || []).length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      _tierLabel('Operator'),
      ...tree.operators.map((o) => btn({
        key: 'op-' + o.id, style: _pillStyleSolid(value?.level === 'operator' && value?.id === o.id), onClick: () => pick('operator', o.id),
      }, o.label)),
    ) : null,
    mode !== 'progressive' && (tree.groups || []).length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      _tierLabel('Group'),
      ...tree.groups.map((g) => btn({
        key: 'gr-' + g.id, style: _pillStyleSolid(value?.level === 'group' && value?.id === g.id), onClick: () => pick('group', g.id),
      }, '🔧 ' + g.label)),
    ) : null,
    tree.locs.length ? div({ style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
      _tierLabel('Store'),
      ...tree.locs.map((l) => btn({
        key: 'lc-' + l, style: _pillStyleSolid(value?.level === 'store' && value?.id === l), onClick: () => pick('store', l),
      }, tree.storeLabel(l))),
    ) : null,
  );
  return collapsed ? popover(fullPills) : fullPills;
}

// Pure: given a LocationSelector value + hierarchy, which locs are in scope? Kept out of the
// component so a panel migrating in step 2 can compute its filtered store list without also
// re-deriving this switch.
export function locationSelectorLocs(value, tree) {
  if (!value || value.level === 'all') return tree.locs;
  if (value.level === 'state') return (tree.states.find((s) => s.id === value.id) || {}).locs || [];
  if (value.level === 'patch') return (tree.patches.find((p) => p.id === value.id) || {}).locs || [];
  if (value.level === 'operator') return (tree.operators || []).find((o) => o.id === value.id)?.locs || [];
  if (value.level === 'group') return (tree.groups || []).find((g) => g.id === value.id)?.locs || [];
  if (value.level === 'store') return value.id ? [value.id] : [];
  // multi (2026-11-02) — an explicit, arbitrary loc list from the `multi:true` picker. Filtered
  // against tree.locs so a stale id (a removed/renamed store lingering in saved state) doesn't
  // leak a loc nothing else in the app currently knows about — same defensiveness `group` already
  // has for the same reason.
  if (value.level === 'multi') return (value.ids || []).filter((id) => tree.locs.includes(id));
  return tree.locs;
}

// ═══════════════════════════════════════════════════════════════════════════════
// ActionMenu / ActionMenus — grouped dropdowns (Inventory Control pilot: 14 buttons -> 3 menus)
// ═══════════════════════════════════════════════════════════════════════════════

// Pure: drop groups with no items so a caller can pass a group behind a feature flag / RBAC
// check without the menu bar showing an empty dropdown.
export function nonEmptyActionGroups(groups) {
  return (groups || []).filter((g) => g && Array.isArray(g.items) && g.items.some(Boolean));
}

const _menuStyle = {
  position: 'fixed',
  // Above the modal's own body content (Z.modal=300) so the dropdown isn't clipped/hidden
  // behind sibling content in the same band, but below Z.nested=400 so a genuinely nested
  // modal still stacks above an open action menu. Matches ExportDropdown's own menu
  // (store-dash.js), which predates the Z map and hard-codes the same 350 value.
  zIndex: Z.modal + 50,
  background: 'var(--surf)', border: '.5px solid var(--bdr2)', borderRadius: 'var(--rl)',
  boxShadow: '0 8px 28px rgba(0,0,0,.35)', overflow: 'hidden', minWidth: 180,
};
const _itemStyle = {
  display: 'block', width: '100%', textAlign: 'left', padding: '7px 14px',
  background: 'none', border: 'none', fontSize: '11px', cursor: 'pointer', color: 'var(--text)',
  borderBottom: '.5px solid var(--bdr)',
};

// A single grouped dropdown, e.g. {label:'Reports', items:[{label:'Summary', onClick}, ...]}.
// Outside-click-to-close mirrors ExportDropdown (store-dash.js) — same interaction, same code
// shape, so the two feel identical when they sit side by side in a panel's action band.
//
// Task #119 (owner screenshot, Mac + iPhone) — the dropdown rendered as an absolutely-
// positioned descendant of the toggle button, which itself lives inside PanelChrome's
// `overflowX:'auto'` action row (see PanelChrome.js's own overflowY:'visible' comment). Per the
// CSS Overflow spec, when one axis is a scrolling value, UAs MAY coerce the other axis's
// `visible` to `auto` too; Chrome/Firefox don't enforce that coercion here, so the menu escaped
// the row and rendered fine, but WebKit (Safari — same engine on Mac and iPhone) does enforce
// it and clipped the dropdown into the scroll row's own tiny box, which read as the menu "not
// opening" even though `open` had flipped true. Fix: render the open menu through a portal to
// `document.body`, positioned from the toggle button's real screen coordinates — it is then a
// sibling of every scrollable ancestor, not a descendant, so no ancestor's overflow (on any
// engine) can clip it. Closing on scroll/resize (rather than re-measuring) keeps this simple and
// matches the menu's own short-lived, click-then-pick lifecycle.
export function ActionMenu({ label, items }) {
  const [open, setOpen] = React.useState(false);
  const [coords, setCoords] = React.useState(null);
  const ref = React.useRef(null);
  const menuRef = React.useRef(null);

  React.useEffect(() => {
    const onDoc = (e) => {
      if (ref.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  React.useEffect(() => {
    if (!open) return;
    // Scrolling/resizing while the menu is open would make `coords` stale (the portal is no
    // longer anchored to anything) — closing is simpler and safer than re-measuring on every
    // scroll tick, and matches how briefly this menu is actually open in practice.
    const close = () => setOpen(false);
    window.addEventListener('scroll', close, { capture: true, passive: true });
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, { capture: true });
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const shown = (items || []).filter(Boolean);
  if (!shown.length) return null;

  const toggle = () => {
    if (!open && ref.current) {
      const r = ref.current.getBoundingClientRect();
      setCoords({ top: r.bottom + 4, left: r.left, minWidth: Math.max(180, r.width) });
    }
    setOpen((o) => !o);
  };

  return div({ ref, style: { display: 'inline-block' } },
    btn({
      className: 'btn btn-sm', style: { display: 'flex', alignItems: 'center', gap: 4 },
      onClick: toggle,
    }, label, span({ style: { fontSize: '9px', color: 'var(--text3)' } }, ' ' + (open ? '▲' : '▼'))),
    open && coords && createPortal(
      div({ ref: menuRef, style: { ..._menuStyle, top: coords.top, left: coords.left, minWidth: coords.minWidth } },
        ...shown.map((it, i) => btn({
          key: it.label + i,
          style: { ..._itemStyle, ...(i === shown.length - 1 ? { borderBottom: 'none' } : null) },
          disabled: it.disabled, title: it.title, onClick: () => { setOpen(false); it.onClick?.(); },
        }, it.label)),
      ),
      document.body,
    ),
  );
}

// groups: [{label, items:[{label,onClick,disabled}]}] — renders one ActionMenu per non-empty
// group, left to right, matching the issue's worked example (Reports▾ / Scans▾ / Pulls▾).
export function ActionMenus({ groups }) {
  const shown = nonEmptyActionGroups(groups);
  if (!shown.length) return null;
  return div({ style: { display: 'flex', gap: 6 } },
    ...shown.map((g) => h(ActionMenu, { key: g.label, label: g.label, items: g.items })),
  );
}
