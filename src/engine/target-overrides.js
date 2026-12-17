// @ts-nocheck
// ── Target Overrides — company/state/patch/store scope cascade (dispatch #132 item 3) ─────
//
// Owner's ask: "For all metrics without a target, let's setup a place in panel to establish
// targets so they write automatically > Give option to set company wide targets or by
// store/patch/state/owner." "owner" here is this app's existing org grouping (MCDOK/Emerald
// Arches — getStoreOrg/constants.js), but the scope tiers the owner actually described map
// 1:1 onto the hierarchy LocationSelector (src/components/PanelControls.js, mode:'progressive')
// already renders: All → State → Patch → Store. Reusing THAT hierarchy (same INV_ORG_COORDS
// state/sup fields the selector's buildLocationHierarchy() reads) rather than inventing a
// parallel "owner" scope concept is the point of this file — a store's state/patch here are
// looked up the identical way the selector groups it, so a patch picked in the Targets editor
// UI is the same patch a store falls under everywhere else in the app.
//
// ARCHITECTURE DECISION (dispatch #132 item 3, stated plainly per the dispatch's own ask):
// overrides live in a NEW table (target_overrides, supabase/schema-target-overrides.sql)
// rather than being written into yearly_targets/monthly_targets rows. Those two tables are
// each a snapshot of an UPLOADED WORKBOOK, one row per (loc, year[, month]) — see
// schema-yearly-targets.sql's own header. A company/state/patch-scoped value has no (loc, year)
// to attach to without either inventing a fake loc per scope tier (which would corrupt the "this
// is literally what the sheet said" provenance yearly-projections.js's district-rollup UI relies
// on) or writing the same value onto every store's row (which loses "this was a district
// default, not this store's own number" the moment it's read back). A dedicated overlay table
// keeps the uploaded-workbook data untouched and makes an override's scope and provenance
// self-describing at read time, matching the dispatch's own recommendation.
//
// PRECEDENCE (highest wins): STORE override > PATCH override > STATE override > COMPANY
// override > monthly_targets > yearly_targets > DEFAULT_TARGETS. An override is a human
// intentionally setting/correcting a number right now, so it wins over a workbook value from
// whenever it was last uploaded — the same reasoning that already makes monthly win over yearly
// in mergedTargetsForLoc (review-engine.js).
//
// SCOPED (card req-1797474900011, 2026-12-17): every override is tied to ONE store/patch/state/company
// AND one year + month. An override for January 2027 has no effect on February 2027 or January 2028.
// A row with no valid year/month (a pre-migration row, or a bad write) is "not applicable" and is
// IGNORED -- it is never read as "all periods". No override can change a bonus target (any field
// whose name contains "bonus"); such rows are ignored on read and refused on write.

import { INV_ORG_COORDS, supervisorOf } from '../constants.js';

export const SCOPE_TYPES = ['company', 'state', 'patch', 'store'];
export const SCOPE_LABELS = { company: 'Company-wide', state: 'State', patch: 'Patch', store: 'Store' };
export const COMPANY_SCOPE_ID = 'ALL';

// A store's own state/patch ids, from the SAME source (INV_ORG_COORDS for state; live
// supervisorOf()/whoRan(), falling back to INV_ORG_COORDS.sup, for patch — dispatch #139) and
// SAME resolution buildLocationHierarchy() in PanelControls.js now uses — so a patch selected
// here is the identical patch LocationSelector's progressive mode shows for that store. Before
// dispatch #139 this read the static INV_ORG_COORDS.sup seed directly, which would have silently
// desynced from the Patch picker the moment buildLocationHierarchy went live: an override set
// for a newly-live patch (e.g. Mary) would resolve here to the old static name and never match.
export function scopeIdsForLoc(loc) {
  const meta = INV_ORG_COORDS?.[String(loc)];
  return { state: meta?.state ?? null, patch: supervisorOf(loc, meta?.sup) };
}

const overrideKey = (scopeType, scopeId) => `${scopeType}:${scopeType === 'company' ? COMPANY_SCOPE_ID : String(scopeId ?? '')}`;

// ── Scoping + bonus guard (card req-1797474900011) ────────────────────────────────────────────
// Bonus targets (bonus labor, bonus FOB, bonus OEPE Open-to-11pm, and the monthly bonus FOB
// threshold) are what managers earn money from; they come ONLY from the yearly file. Matching on the
// name keeps this closed for any bonus field added later (fails closed).
export const isBonusTargetField = (field) => /bonus/i.test(String(field == null ? '' : field));
export const BONUS_OVERRIDE_REFUSAL = 'Bonus targets come only from the yearly targets file and cannot be overridden';

// Only the fields the Targets editor registry lists (target-override-fields.js) can be overridden --
// a row for any other field (a typo, a hand-written DB row) is ignored on read and refused on write, so
// the screens that show the marker are exactly the screens that read those fields.
export const OVERRIDABLE_FIELD_NAMES = ['tMcdWait', 'tDigAppGCRD', 'tMcdGCRD', 'tHeadcount', 'tShiftLeaders', 'tFOBTarget', 'tTotalProfitTarget', 'tComplaintsTarget', 'tEPB2BTarget', 'tFSAuditsTarget', 'tFSEcoSureTarget', 'tFSTabletTarget', 'tShiftVerifTarget', 'tRetentionTarget', 'tEAPTarget', 'tAvgCheck', 'tRedAPct', 'tRedBPct', 'tPosOverPct', 'tCashOSPct', 'tDrawer', 'tPromoPct'];
export const isOverridableField = (field) => !isBonusTargetField(field) && OVERRIDABLE_FIELD_NAMES.includes(field);

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const validYM = (y, m) => Number.isInteger(y) && y >= 2000 && y <= 2100 && Number.isInteger(m) && m >= 1 && m <= 12;
export const overridePeriodKey = (year, month) => `${Number(year)}-${Number(month)}`; // month NOT padded (allMonthlyTargets convention)
export const overridePeriodLabel = (year, month) => `${MONTH_ABBR[Number(month) - 1] || '?'} ${year}`;

// Period of a lookup: {year, month} | 'YYYY-MM-DD' | 'YYYY-M' -> {year, month} | null.
export function overridePeriod(p) {
  if (p == null) return null;
  if (typeof p === 'object') { const y = Number(p.year), m = Number(p.month); return validYM(y, m) ? { year: y, month: m } : null; }
  const mt = /^(\d{4})-(\d{1,2})/.exec(String(p));
  if (!mt) return null;
  const y = Number(mt[1]), m = Number(mt[2]);
  return validYM(y, m) ? { year: y, month: m } : null;
}

// Write-side check shared by the save function and the editor. `ok:false` carries a user-facing reason.
export function validateOverrideInput({ scope_type, field, year, month }) {
  if (!SCOPE_TYPES.includes(scope_type)) return { ok: false, error: `invalid scope_type: ${scope_type}` };
  if (isBonusTargetField(field)) return { ok: false, error: BONUS_OVERRIDE_REFUSAL };
  if (!isOverridableField(field)) return { ok: false, error: `${field} is not an overridable target` };
  if (!validYM(Number(year), Number(month))) return { ok: false, error: 'An override needs one specific year and month' };
  return { ok: true, error: null };
}

// rows: flat array as loaded from Supabase target_overrides -- [{id, scope_type, scope_id, field, value,
// year, month, updated_at, updated_by}, ...]. Indexes once per load so per-loc resolution doesn't
// re-scan the table. Returns { [field]: { 'YYYY-M': { 'store:3708': entry, ... } } } where entry =
// { value, id, year, month, scope_type, scope_id, updated_at, updated_by }. Rows with no valid
// year/month, a bonus field, or a non-numeric value are dropped (never "all periods").
export function indexTargetOverrides(rows) {
  const idx = {};
  for (const r of (rows || [])) {
    if (!r || !r.field || r.value == null || !SCOPE_TYPES.includes(r.scope_type)) continue;
    if (!isOverridableField(r.field)) continue;
    const year = Number(r.year), month = Number(r.month);
    if (r.year == null || r.month == null || !validYM(year, month)) continue;
    ((idx[r.field] ||= {})[overridePeriodKey(year, month)] ||= {})[overrideKey(r.scope_type, r.scope_id)] = {
      value: r.value, id: r.id ?? null, year, month, scope_type: r.scope_type, scope_id: r.scope_id,
      updated_at: r.updated_at ?? null, updated_by: r.updated_by ?? null,
    };
  }
  return idx;
}

// Resolve ONE field's override for one loc in ONE period, by precedence store > patch > state >
// company. No period (or a bonus field) = no override. Returns { value, source, meta }.
export function resolveOverrideWithSource(overridesIndex, field, loc, period) {
  const none = { value: null, source: null, meta: null };
  const per = overridePeriod(period);
  if (!per || !isOverridableField(field)) return none;
  const byKey = overridesIndex && overridesIndex[field] && overridesIndex[field][overridePeriodKey(per.year, per.month)];
  if (!byKey) return none;
  const { state, patch } = scopeIdsForLoc(loc);
  const tiers = [];
  if (loc != null) tiers.push(['store', overrideKey('store', loc)]);
  if (patch != null) tiers.push(['patch', overrideKey('patch', patch)]);
  if (state != null) tiers.push(['state', overrideKey('state', state)]);
  tiers.push(['company', overrideKey('company')]);
  for (const [source, key] of tiers) {
    const e = byKey[key];
    if (e && e.value != null) return { value: e.value, source, meta: e };
  }
  return none;
}

export function resolveOverride(overridesIndex, field, loc, period) {
  return resolveOverrideWithSource(overridesIndex, field, loc, period).value;
}

// Overlay every override in force for (loc, period) onto an already-resolved targets object. A store
// or month with no override is completely unaffected. Names what it changed in `_overrides`
// ({ [field]: { scope, year, month, scope_id, updated_at, updated_by, sheetValue } }) so every screen
// that grades with the value can show the same marker.
export function applyTargetOverrides(baseTargets, overridesIndex, loc, period) {
  if (!overridesIndex || !overridePeriod(period)) return baseTargets;
  const fields = Object.keys(overridesIndex);
  if (!fields.length) return baseTargets;
  const out = { ...baseTargets };
  let used = null;
  for (const field of fields) {
    const r = resolveOverrideWithSource(overridesIndex, field, loc, period);
    if (r.value == null) continue;
    (used ||= {})[field] = overrideInfo(r, baseTargets ? baseTargets[field] : null);
    out[field] = r.value;
  }
  if (used) out._overrides = used;
  return out;
}

// The marker payload for one applied override (the one shape every screen reads).
export function overrideInfo(resolved, sheetValue = null) {
  const m = resolved.meta || {};
  return { scope: resolved.source, scope_id: m.scope_id ?? null, year: m.year ?? null, month: m.month ?? null,
    updated_at: m.updated_at ?? null, updated_by: m.updated_by ?? null, value: resolved.value, sheetValue: sheetValue ?? null };
}

// One-line text for the marker: "Override: Store 3708, Jan 2027, set 12/17/2026".
export function overrideLabel(info, storeLabel) {
  if (!info) return '';
  const who = info.scope === 'company' ? 'Company-wide' : `${SCOPE_LABELS[info.scope] || info.scope} ${storeLabel || info.scope_id || ''}`.trim();
  const when = info.updated_at ? `, set ${String(info.updated_at).slice(0, 10)}` : '';
  return `Override: ${who}, ${overridePeriodLabel(info.year, info.month)}${when}`;
}

