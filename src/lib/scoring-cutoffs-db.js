// @ts-nocheck
// Scoring-cutoffs table access, kept OUT of lib/supabase.js on purpose: it is reached by dynamic import only
// (App.js startup tier, pipeline.js on a monthly upload) so it stays out of the eager bundle.
import { supabase, getCachedUserId } from './supabase.js';
import { parseRaw } from '../parsers/index.js';
import { parseScoringCutoffsRows } from '../parsers/scoring-cutoffs.js';
import { normalizeCutoff } from '../engine/scoring-rulebook.js';
import { OFFICIAL_TARGETS_REFUSAL } from '../engine/panel-ownership.js';

// The monthly workbook's Settings-tab "Yellow up to" column, one row per (metric, year, month). A null
// yellow_up_to is a BLANK cell and is stored as such (= no yellow). Table: supabase/schema-scoring-cutoffs-2026-12-17.sql
// (not applied until the owner runs it); RLS there puts writes behind can_edit_official_targets().
export async function loadScoringCutoffs() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('scoring_cutoffs').select('metric,year,month,yellow_up_to,source,source_label,updated_at,updated_by');
  if (error || !data) {
    if (error && !(error.message?.includes('relation') || error.code === '42P01')) console.warn('[scoring_cutoffs] load error:', error.message);
    return [];
  }
  return data;
}

export async function saveScoringCutoffs(byMetric, labels, year, month) {
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  const ids = Object.keys(byMetric || {});
  if (!ids.length || !year || !month) return { saved: 0, errors: [] };
  const at = new Date().toISOString();
  // An upload wins for the month it was uploaded for: these rows replace any in-app edit of the same metric and
  // month, and source flips back to 'upload'. The history table's trigger records each overwrite (old value, new
  // value, who). A metric the workbook does not list is not touched, so an app edit of it survives.
  const uid = await getCachedUserId().catch(() => null);
  const rows = ids.map(metric => ({ metric, year, month, yellow_up_to: byMetric[metric] ?? null, source_label: (labels && labels[metric]) || null, source: 'upload', updated_at: at, updated_by: uid || null }));
  const { error } = await supabase.from('scoring_cutoffs').upsert(rows, { onConflict: 'tenant_id,metric,year,month' });
  return error ? { saved: 0, errors: [error.message] } : { saved: rows.length, errors: [] };
}


// The real Settings tab stores "0.25%" as a percent-formatted cell whose value is 0.0025. Read raw, that is
// 0.0025 "points" (100x too tight). A numeric cell whose formatted text ends in % is handed to the reader as
// its points text instead ("0.25%" -> 0.25 points), so normalizeCutoff's points -> fraction step is right.
// A plain number with no % format (TPPH 0.2) passes through as written.
function withPercentCells(aoa, ws) {
  if (!ws || !Array.isArray(aoa)) return aoa;
  const out = aoa.map(r => (Array.isArray(r) ? r.slice() : r));
  for (const addr of Object.keys(ws)) {
    if (addr[0] === '!') continue;
    const cell = ws[addr];
    if (!cell || cell.t !== 'n' || !/%\s*$/.test(String(cell.w || ''))) continue;
    const m = /^([A-Z]+)(\d+)$/.exec(addr);
    if (!m) continue;
    let c = 0;
    for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
    c -= 1;
    const r = (+m[2]) - 1 - rangeTop(ws);
    if (r < 0 || !out[r]) continue;
    out[r][c] = String(Math.round(cell.v * 100 * 1e9) / 1e9) + '%';
  }
  return out;
}
function rangeTop(ws) {
  const m = /^[A-Z]+(\d+)/.exec(String(ws['!ref'] || 'A1'));
  return m ? (+m[1]) - 1 : 0;
}

// Settings tab of the monthly workbook -> { found, byMetric, labels, unmatched }. Never throws; { found:false } when the
// workbook has no such tab.
export function parseScoringCutoffs(wb) {
  const none = { found: false, headerRow: -1, byMetric: {}, labels: {}, unmatched: [] };
  try {
    const sn = (wb.SheetNames || []).find(n => /^settings$/i.test(String(n).trim()));
    return sn ? parseScoringCutoffsRows(withPercentCells(parseRaw(wb, sn), wb.Sheets[sn])) : none;
  } catch (e) { return none; }
}

// Called by pipeline.js on a monthly upload (already behind the official-targets gate). Fills ds.scoringCutoffs for
// this session and saves the rows. A workbook with no Settings tab does nothing; blank cells are kept as null.
export async function ingestScoringCutoffs(wb, ds, year, month) {
  const sc = parseScoringCutoffs(wb);
  if (!sc.found || !Object.keys(sc.byMetric).length) return sc;
  ds.scoringCutoffs = { ...(ds.scoringCutoffs || {}) };
  for (const id of Object.keys(sc.byMetric)) ds.scoringCutoffs[id] = normalizeCutoff(id, sc.byMetric[id]);
  const r = await saveScoringCutoffs(sc.byMetric, sc.labels, year, month);
  if (r.errors && r.errors.length) console.warn('[pipeline] scoring cutoffs not saved:', r.errors[0]);
  return sc;
}

// ── In-app edits (Colors editor) ────────────────────────────────────────────────────────────────────────
// Same table, source 'app'. `actor.canEdit` must be exactly true: the caller decides it from the one shared gate
// (panel-ownership.js canEditOfficialTargets, same contract as saveTargetOverride); RLS in
// schema-scoring-cutoffs-2026-12-17.sql is the real boundary. edits = [{ metric, value }], value in the stored
// ("points") unit or null for a blank (no yellow). The history row (who, when, old, new) is written by the
// database trigger in schema-scoring-cutoffs-history-2026-12-17.sql, so no save can skip it.
export async function saveScoringCutoffEdits(edits, year, month, actor = null) {
  if (!actor || actor.canEdit !== true) return { saved: 0, errors: [OFFICIAL_TARGETS_REFUSAL] };
  if (!supabase) return { saved: 0, errors: ['Supabase not configured'] };
  const list = (edits || []).filter(e => e && e.metric && (e.value == null || Number.isFinite(+e.value)));
  if (!list.length || !year || !month) return { saved: 0, errors: [] };
  const uid = await getCachedUserId().catch(() => null);
  const at = new Date().toISOString();
  // source_label is left out on purpose: an upsert that omits a column keeps the uploaded label on update.
  const rows = list.map(e => ({ metric: e.metric, year, month, yellow_up_to: e.value == null ? null : +e.value, source: 'app', updated_at: at, updated_by: uid || null }));
  const { error } = await supabase.from('scoring_cutoffs').upsert(rows, { onConflict: 'tenant_id,metric,year,month' });
  return error ? { saved: 0, errors: [error.message] } : { saved: rows.length, errors: [] };
}

// Change history for one month, newest first, with the editor's name joined from profiles. [] when the history
// table is not applied yet (the screen then says so rather than showing an empty log as if nothing changed).
export async function loadScoringCutoffHistory(year, month, limit = 100) {
  if (!supabase) return { rows: [], missing: false };
  const { data, error } = await supabase.from('scoring_cutoffs_history').select('*').eq('year', year).eq('month', month).order('changed_at', { ascending: false }).limit(limit);
  if (error || !data) {
    const missing = !!error && (error.code === '42P01' || error.code === 'PGRST205' || /relation|schema cache|does not exist/i.test(error.message || ''));
    if (error && !missing) console.warn('[scoring_cutoffs_history] load error:', error.message);
    return { rows: [], missing };
  }
  const ids = [...new Set(data.map(r => r.changed_by).filter(Boolean))];
  let names = {};
  if (ids.length) {
    const { data: ps } = await supabase.from('profiles').select('id,name,email').in('id', ids);
    for (const p of ps || []) names[p.id] = p.name || p.email || null;
  }
  return { rows: data.map(r => ({ ...r, changed_by_name: names[r.changed_by] || null })), missing: false };
}
