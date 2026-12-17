// @ts-nocheck
// ── Colors editor: the yellow cutoffs, in the app (card req-1797474900005, item 6, 2026-12-17) ─────────────
// Owner: "Remember, I want settings in app for this as well." The monthly workbook's Settings tab already
// fills scoring_cutoffs on upload; this lets the official-targets editor see every scored metric's cutoff for
// a month, where it came from, and change it. It lives with the other official-targets editing (Performance
// Review > Customize, next to Targets) and is CONTENT ONLY, like TargetsEditorSection.
//
// Rules this screen keeps:
//   * ONE store: scoring_cutoffs. An edit is a row with source 'app' and updated_by. No second table of values.
//   * ONE gate: canEditTargets (canEditOfficialTargets, decided in App.js). Everyone else sees it read-only.
//     Role never grants this, not even owner or admin; an Admin designates the editor (see panel-ownership.js).
//   * Precedence is unchanged: a stored row (upload or app edit), else the D5 starting band, else no yellow.
//   * A blank input is NO yellow (green or red only). A blank is never zero; type 0 for "any miss is red" .
//   * A later monthly upload wins for the month it is uploaded for; the history shows the overwrite.
//   * Every save is logged by the database (who, when, metric, old, new): scoring_cutoffs_history.
import * as React from 'react';
import { simpleSelectStyle } from '../components/PanelControls.js';
import { Eyebrow, PageTitle, StatusPill, AlertBanner } from '../components/PersonBadge.js';
import { OFFICIAL_TARGETS_REFUSAL } from '../engine/panel-ownership.js';
import { cutoffMapFromRows } from '../engine/scoring-rulebook.js';
import {
  SCORED_METRICS, SOURCE_LABELS, editorRows, unmappedRows, newestMonth, pendingEdits, inputText, formatStored, metricLabel,
} from '../engine/scoring-cutoff-editor.js';
import { loadScoringCutoffs, saveScoringCutoffEdits, loadScoringCutoffHistory } from '../lib/scoring-cutoffs-db.js';
import { announceScoringCutoffs } from '../lib/scoring-cutoffs-events.js';
import { targetsDateNow } from '../engine/targets-by-date.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ymLabel = (y, m) => `${MONTHS[m - 1]} ${y}`;
const SOURCE_TONE = { upload: 'good', app: 'warn', band: 'muted', none: 'muted' };
const GRID = 'minmax(150px,1.3fr) minmax(90px,.7fr) minmax(130px,1fr) minmax(110px,.8fr) minmax(170px,1.2fr)';
const BLANK_WORDS = 'Blank means no yellow: this metric shows only green or red.';

function currentText(r) {
  if (r.source === 'none') return 'None set: green or red only';
  if (r.value == null) return 'Blank: no yellow';
  return formatStored(r.id, r.value);
}

function when(iso) {
  const d = new Date(iso);
  return Number.isNaN(+d) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function histValue(metric, v, absent) {
  if (absent) return 'none';
  return v == null ? 'blank (no yellow)' : formatStored(metric, v);
}

export function ScoringCutoffsSection({ canEditTargets = false }) {
  const { useState, useEffect, useMemo, useCallback } = React;
  const canEdit = canEditTargets === true;
  const [stored, setStored] = useState(null);          // all stored rows, null = loading
  const [year, setYear] = useState(null);
  const [month, setMonth] = useState(null);
  const [typed, setTyped] = useState({});               // { metric: text } -- only metrics the person touched
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);                 // { tone, text }
  const [hist, setHist] = useState({ rows: [], missing: false });

  const reload = useCallback(async () => {
    const rows = await loadScoringCutoffs().catch(() => []);
    setStored(rows);
    return rows;
  }, []);
  useEffect(() => { reload(); }, [reload]);

  // Default month: the newest month with stored cutoffs (what the app is grading with); else the business month.
  useEffect(() => {
    if (stored == null || year != null) return;
    const n = newestMonth(stored);
    if (n) { setYear(n.year); setMonth(n.month); return; }
    const now = targetsDateNow();
    setYear(+now.slice(0, 4)); setMonth(+now.slice(5, 7));
  }, [stored, year]);

  useEffect(() => {
    if (year == null) return;
    let live = true;
    loadScoringCutoffHistory(year, month).then(r => { if (live) setHist(r); }).catch(() => {});
    return () => { live = false; };
  }, [year, month, stored]);

  const rows = useMemo(() => (year == null ? [] : editorRows(stored || [], year, month)), [stored, year, month]);
  const extra = useMemo(() => (year == null ? [] : unmappedRows(stored || [], year, month)), [stored, year, month]);
  const { edits, errors } = useMemo(() => pendingEdits(rows, typed), [rows, typed]);
  const newest = useMemo(() => newestMonth(stored || []), [stored]);
  const monthHasRows = rows.some(r => r.hasRow);
  const hasErrors = Object.keys(errors).length > 0;

  const pickPeriod = (y, m) => { setYear(y); setMonth(m); setTyped({}); setMsg(null); };

  const save = async () => {
    if (!canEdit) { setMsg({ tone: 'crit', text: OFFICIAL_TARGETS_REFUSAL }); return; }
    if (hasErrors || !edits.length) return;
    setBusy(true);
    const r = await saveScoringCutoffEdits(edits, year, month, { canEdit });
    if (r.errors && r.errors.length) { setBusy(false); setMsg({ tone: 'crit', text: 'Save failed: ' + r.errors[0] }); return; }
    const fresh = await reload();
    // Tell the running app, so tiles and the Patch Heatmap re-color without a reload.
    announceScoringCutoffs(cutoffMapFromRows(fresh));
    setBusy(false); setTyped({});
    setMsg({ tone: 'good', text: `Saved ${r.saved} cutoff${r.saved === 1 ? '' : 's'} for ${ymLabel(year, month)}.` });
  };

  if (stored == null || year == null) return div({ style: { padding: 16, fontSize: 12, color: 'var(--text3)' } }, 'Loading cutoffs...');

  const years = [...new Set([year - 1, year, year + 1, ...(stored || []).map(r => +r.year)])].sort();
  const stripe = i => (i % 2 ? 'var(--surf2)' : 'transparent');

  return div({ style: { padding: 4, display: 'flex', flexDirection: 'column', gap: 14 } },
    div(null, h(Eyebrow, null, 'Scoring'), h(PageTitle, { size: 18 }, 'Colors and yellow cutoffs')),
    div({ style: { fontSize: 11, color: 'var(--text2)', lineHeight: 1.6, padding: '8px 12px', background: 'var(--surf2)', borderRadius: 'var(--r)', border: '.5px solid var(--bdr)' } },
      'Green is at target or better. Yellow is a miss up to the cutoff you set here. Red is anything worse. ',
      'The cutoff is how far past target a store can be and still show yellow. ',
      'Leave a cutoff blank and that metric shows only green or red. A blank is never zero; type 0 and any miss at all is red.'),
    !canEdit && h(AlertBanner, { tone: 'info', label: 'Read only' }, OFFICIAL_TARGETS_REFUSAL + '. You can see every cutoff and the change history.'),
    // period
    div({ style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
      span({ style: { fontSize: 10, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.04em' } }, 'Month'),
      h('select', { 'aria-label': 'Cutoff month', value: month, onChange: e => pickPeriod(year, +e.target.value), style: simpleSelectStyle },
        ...MONTHS.map((n, i) => h('option', { key: n, value: i + 1 }, n))),
      h('select', { 'aria-label': 'Cutoff year', value: year, onChange: e => pickPeriod(+e.target.value, month), style: simpleSelectStyle },
        ...years.map(y => h('option', { key: y, value: y }, y))),
      newest && span({ style: { fontSize: 10, color: 'var(--text3)' } }, `The app grades with the newest month that has cutoffs: ${ymLabel(newest.year, newest.month)}.`)),
    (!monthHasRows && newest && (newest.year * 100 + newest.month) < (year * 100 + month)) && h(AlertBanner, { tone: 'warn', label: 'Heads up' },
      `${ymLabel(year, month)} has no stored cutoffs yet. Once you save one here it becomes the newest month, and every metric you do not set falls back to its starting band or to no yellow. Upload that month's workbook, or set every metric you want.`),
    (monthHasRows && newest && (newest.year * 100 + newest.month) > (year * 100 + month)) && h(AlertBanner, { tone: 'info', label: 'Not in use' },
      `A newer month (${ymLabel(newest.year, newest.month)}) has cutoffs, so edits to ${ymLabel(year, month)} do not change any color today.`),
    msg && h(AlertBanner, { tone: msg.tone === 'crit' ? 'crit' : 'good', label: msg.tone === 'crit' ? 'Not saved' : 'Saved' }, msg.text),
    // table
    div({ style: { border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', overflowX: 'auto' } },
      div({ style: { minWidth: 720 } },
        div({ style: { display: 'grid', gridTemplateColumns: GRID, gap: 8, padding: '6px 12px', background: 'var(--surf3)' } },
          ...['Metric', 'Unit', 'Current cutoff', 'Source', 'New cutoff'].map(t => h(Eyebrow, { key: t }, t))),
        ...rows.map((r, i) => {
          const shown = typed[r.id] !== undefined ? typed[r.id] : inputText(r.value);
          const blank = String(shown).trim() === '';
          const dirty = edits.some(e => e.metric === r.id);
          return div({ key: r.id, 'data-metric': r.id, style: { display: 'grid', gridTemplateColumns: GRID, gap: 8, padding: '8px 12px', alignItems: 'center', background: stripe(i), fontSize: 12 } },
            span({ style: { fontWeight: 700, color: 'var(--text)' } }, r.label),
            span({ style: { color: 'var(--text3)', fontSize: 11 } }, r.unit),
            span({ 'data-role': 'current', style: { color: 'var(--text2)', fontFamily: 'var(--mono)', fontSize: 11 } }, currentText(r)),
            div(null, h(StatusPill, { label: SOURCE_LABELS[r.source], tone: SOURCE_TONE[r.source], title: r.row && r.row.updated_at ? 'Last changed ' + when(r.row.updated_at) : undefined })),
            div(null,
              h('input', {
                type: 'text', inputMode: 'decimal', 'aria-label': `Yellow up to for ${r.label}`, disabled: !canEdit || busy, value: shown,
                placeholder: 'blank = no yellow',
                onChange: e => { const v = e.target.value; setTyped(t => ({ ...t, [r.id]: v })); setMsg(null); },
                style: { ...simpleSelectStyle, width: '100%', boxSizing: 'border-box', fontFamily: 'var(--mono)', borderColor: errors[r.id] ? 'var(--crit)' : dirty ? 'var(--warn)' : 'var(--bdr)' },
              }),
              errors[r.id] && div({ role: 'alert', style: { fontSize: 10, color: 'var(--crit)', marginTop: 3 } }, errors[r.id]),
              (!errors[r.id] && blank) && div({ 'data-role': 'blank-note', style: { fontSize: 10, color: 'var(--text3)', marginTop: 3 } }, BLANK_WORDS)));
        }))),
    extra.length > 0 && div({ style: { fontSize: 11, color: 'var(--text3)' } },
      'Uploaded but not matched to a scored metric (shown for reference, not colored): ',
      extra.map(x => `${x.source_label || x.metric} ${x.yellow_up_to == null ? '(blank)' : x.yellow_up_to}`).join(', ') + '.'),
    // save bar
    canEdit && div({ style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
      h('button', {
        onClick: save, disabled: busy || hasErrors || !edits.length,
        style: { padding: '7px 16px', borderRadius: 'var(--r)', border: 'none', background: 'var(--accent)', color: '#000', fontWeight: 700, fontSize: 12, cursor: (busy || hasErrors || !edits.length) ? 'default' : 'pointer', opacity: (busy || hasErrors || !edits.length) ? 0.5 : 1 },
      }, busy ? 'Saving...' : edits.length ? `Save ${edits.length} change${edits.length === 1 ? '' : 's'}` : 'Save changes'),
      edits.length > 0 && h('button', { onClick: () => setTyped({}), style: { padding: '7px 12px', borderRadius: 'var(--r)', border: '.5px solid var(--bdr)', background: 'none', color: 'var(--text2)', fontSize: 12, cursor: 'pointer' } }, 'Discard'),
      span({ style: { fontSize: 10, color: 'var(--text3)' } }, 'A monthly upload for this month replaces an in-app edit of the same metric. The history below shows it.')),
    // history
    div({ style: { display: 'flex', flexDirection: 'column', gap: 6 } },
      h(Eyebrow, null, `Change history, ${ymLabel(year, month)}`),
      hist.missing
        ? div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'The change-history table is not in the database yet (supabase/schema-scoring-cutoffs-history-2026-12-17.sql), so edits are not being logged.')
        : hist.rows.length === 0
          ? div({ style: { fontSize: 11, color: 'var(--text3)' } }, 'No changes recorded for this month.')
          : div({ style: { border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', overflowX: 'auto' } },
              div({ style: { minWidth: 640 } },
                ...hist.rows.map((x, i) => div({ key: x.id || i, 'data-role': 'history-row', style: { display: 'grid', gridTemplateColumns: '120px 1.2fr 1.4fr 1fr 90px', gap: 8, padding: '6px 12px', fontSize: 11, background: stripe(i), alignItems: 'center' } },
                  span({ style: { color: 'var(--text3)' } }, when(x.changed_at)),
                  span({ style: { fontWeight: 700 } }, metricLabel(x.metric)),
                  span({ style: { fontFamily: 'var(--mono)' } }, `${histValue(x.metric, x.old_value, x.op === 'insert')} to ${histValue(x.metric, x.new_value, x.op === 'delete')}`),
                  span({ style: { color: 'var(--text2)' } }, x.changed_by_name || 'Unknown'),
                  h(StatusPill, x.op === 'delete' ? { label: 'Removed', tone: 'crit' } : x.new_source === 'app' ? { label: 'App edit', tone: 'warn' } : { label: 'Upload', tone: 'good' })))))));
}
