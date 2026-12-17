// @ts-nocheck
// Targets upload preview (cards ...001 + ...007, 2026-12-16): shown after a yearly or monthly targets
// workbook is parsed and BEFORE anything is saved. pipeline.js stages the parse
// (src/engine/targets-upload-preview.js); this panel is the only thing that persists it.
//   yearly  -- store x metric table, every blank / unreadable cell named by store and metric.
//   monthly -- compares the file with what is stored: new stores, changed cells, unchanged count, and any
//              value Smart Targets applied that the file would replace (kept unless that box is ticked).
import * as React from 'react';
import { ModalShell, Z } from '../components/ModalShell.js';
import { saveYearlyTargets, loadYearlyTargets, loadMonthlyTargetRowsRaw, saveMonthlyTargetsPlanned } from '../lib/supabase.js';
import { diffMonthly, planMonthlyWrites, diffYearly, planYearlyWrites } from '../engine/targets-upload-preview.js';
import { STORE_NAMES } from '../constants.js';
import { fmtYearlyValue, fmtMonthlyValue } from '../engine/target-format.js';

const h = React.createElement;
const { useState, useEffect } = React;
const nm = (loc) => loc + (STORE_NAMES[loc] ? ' ' + STORE_NAMES[loc] : '');
const btn = (extra) => ({ padding: '7px 16px', borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: '1px solid var(--bdr)', ...extra });
const th = { padding: '4px 8px', fontSize: 10, textAlign: 'right', whiteSpace: 'nowrap', background: 'var(--surf2)', borderBottom: '1px solid var(--bdr)', position: 'sticky', top: 0 };
const td = { padding: '3px 8px', fontSize: 11, textAlign: 'right', fontFamily: 'var(--mono)', whiteSpace: 'nowrap' };

function Footer({ canSave, busy, onSave, onCancel, saveLabel }) {
  return h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
    h('button', { onClick: onCancel, disabled: busy, style: btn({ background: 'var(--surf)', color: 'var(--text)' }) }, canSave ? 'Cancel — save nothing' : 'Close'),
    canSave && h('button', { onClick: onSave, disabled: busy, 'data-testid': 'targets-preview-approve', style: btn({ background: 'var(--amber)', color: '#000', border: 'none' }) }, busy ? 'Saving…' : saveLabel));
}

function YearlyBody({ staged, onCancel, onDone }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [diff, setDiff] = useState(null);
  const [applyClears, setApplyClears] = useState(false);
  useEffect(() => {
    let live = true;
    loadYearlyTargets(staged.year).then((ex) => { if (live) setDiff(diffYearly(staged.targets, staged.skipped, ex || {})); });
    return () => { live = false; };
  }, [staged]);
  const plan = diff ? planYearlyWrites(diff, applyClears) : {};
  const nWrites = Object.keys(plan).length;
  const save = async () => {
    setBusy(true);
    const r = await saveYearlyTargets(plan, staged.year).catch((e) => ({ saved: 0, errors: [e.message] }));
    setBusy(false);
    if (r.errors && r.errors.length) setMsg('Save failed: ' + r.errors[0]);
    else onDone('Saved ' + r.saved + ' changed stores of ' + staged.year + ' yearly targets.');
  };
  const cells = (list, withTo) => h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 11, maxHeight: '18vh', overflow: 'auto' } },
    ...list.map((c, i) => h('li', { key: i }, nm(c.loc) + ' — ' + c.label + ': ' + (c.from == null ? 'blank' : fmtYearlyValue(c.field, c.from)) + (withTo ? ' → ' + fmtYearlyValue(c.field, c.to) : ' → cleared'))));
  return h(React.Fragment, null,
    h('div', { style: { fontSize: 12, marginBottom: 8 } },
      staged.rows.length + ' stores · ' + staged.columns.length + ' metrics · target year ' + staged.year + ' · ' + staged.skipped.length + ' blank or unreadable cell' + (staged.skipped.length === 1 ? '' : 's') + '. Nothing is saved until you approve.',
      staged.excluded.length ? h('div', { style: { color: 'var(--text3)', fontSize: 11 } }, 'Not loaded (closed): ' + staged.excluded.join(', ')) : null),
    staged.yearWarnings.length ? h('div', { 'data-testid': 'targets-preview-year-warning', style: { fontSize: 11, color: 'var(--amber)', marginBottom: 8 } }, ...staged.yearWarnings.map((w, i) => h('div', { key: i }, 'Warning: ' + w))) : null,
    h('div', { style: { overflow: 'auto', maxHeight: '36vh', border: '1px solid var(--bdr)', borderRadius: 6, marginBottom: 10 }, 'data-testid': 'targets-preview-table' },
      h('table', { style: { borderCollapse: 'collapse', width: '100%' } },
        h('thead', null, h('tr', null, h('th', { style: { ...th, textAlign: 'left', left: 0, zIndex: 2 } }, 'Store'), ...staged.columns.map((c) => h('th', { key: c.field, style: th, title: c.field }, c.label)))),
        h('tbody', null, ...staged.rows.map((r, i) => h('tr', { key: r.loc, style: { background: i % 2 ? 'var(--surf2)' : 'transparent' } },
          h('td', { style: { ...td, textAlign: 'left', fontFamily: 'inherit', position: 'sticky', left: 0, background: 'var(--surf)' } }, nm(r.loc)),
          ...staged.columns.map((c) => h('td', { key: c.field, style: td }, r.values[c.field] == null ? '—' : fmtYearlyValue(c.field, r.values[c.field])))))))),
    staged.skipped.length ? h('div', { 'data-testid': 'targets-preview-skipped', style: { marginBottom: 10 } },
      h('div', { style: { fontWeight: 700, fontSize: 12, marginBottom: 4 } }, 'Blank or unreadable cells (never saved as a value)'),
      h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 11, maxHeight: '14vh', overflow: 'auto' } },
        ...staged.skipped.map((s, i) => h('li', { key: i }, nm(s.loc) + ' — ' + s.label + ': ' + (s.reason === 'blank' ? 'blank' : 'not a number' + (s.raw ? ' ("' + s.raw + '")' : '')))))) : null,
    staged.unmapped.length ? h('div', { style: { fontSize: 11, color: 'var(--amber)', marginBottom: 10 } }, 'Columns not recognised and not loaded: ' + staged.unmapped.join('; ')) : null,
    !diff ? h('div', { style: { fontSize: 12, marginBottom: 10 } }, 'Comparing with what is saved…') : h(React.Fragment, null,
      h('div', { style: { fontSize: 12, marginBottom: 6 } }, diff.changes.length + ' cell' + (diff.changes.length === 1 ? '' : 's') + ' will be written · ' + diff.unchanged + ' already match (not rewritten).'),
      diff.changes.length ? cells(diff.changes, true) : null,
      diff.clears.length ? h('div', { 'data-testid': 'targets-preview-clears', style: { margin: '8px 0', padding: 8, border: '1px solid var(--amber)', borderRadius: 6 } },
        h('div', { style: { fontWeight: 700, fontSize: 12 } }, diff.clears.length + ' saved value' + (diff.clears.length === 1 ? ' is' : 's are') + ' blank in this file and will clear only if you tick the box'),
        cells(diff.clears, false),
        h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, marginTop: 6 } },
          h('input', { type: 'checkbox', checked: applyClears, onChange: (e) => setApplyClears(e.target.checked), 'data-testid': 'targets-preview-apply-clears' }),
          'Clear them. Left unticked, the saved values stay.')) : null,
      !nWrites ? h('div', { style: { fontSize: 12, margin: '8px 0' } }, 'Nothing would change. This file matches what is already saved.') : null),
    msg && h('div', { style: { color: 'var(--red)', fontSize: 12, marginBottom: 8 } }, msg),
    h(Footer, { canSave: nWrites > 0, busy, onSave: save, onCancel, saveLabel: 'Approve and save ' + nWrites + ' store' + (nWrites === 1 ? '' : 's') }));
}

function MonthlyBody({ staged, onCancel, onDone }) {
  const [diff, setDiff] = useState(null);
  const [replaceSmart, setReplaceSmart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    let live = true;
    loadMonthlyTargetRowsRaw(staged.year, staged.month).then((ex) => { if (live) setDiff(diffMonthly(staged.targets, ex)); });
    return () => { live = false; };
  }, [staged]);
  if (!diff) return h('div', { style: { padding: 16, fontSize: 12 } }, 'Comparing with what is saved…');
  const writes = planMonthlyWrites(diff, replaceSmart);
  const save = async () => {
    setBusy(true);
    const r = await saveMonthlyTargetsPlanned(writes, staged.year, staged.month).catch((e) => ({ saved: 0, errors: [e.message] }));
    setBusy(false);
    if (r.errors && r.errors.length) setMsg('Save failed: ' + r.errors[0]);
    else onDone('Saved ' + r.saved + ' changed stores for ' + staged.year + '-' + staged.month + '.');
  };
  const list = (cells) => h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 11, maxHeight: '22vh', overflow: 'auto' } },
    ...cells.map((c, i) => h('li', { key: i }, nm(c.loc) + ' — ' + c.label + ': ' + (c.from == null ? 'blank' : fmtMonthlyValue(c.col, c.from)) + ' → ' + fmtMonthlyValue(c.col, c.to))));
  return h(React.Fragment, null,
    h('div', { style: { fontSize: 12, marginBottom: 8 } },
      Object.keys(staged.targets).length + ' stores in the file · ' + diff.changes.length + ' cell' + (diff.changes.length === 1 ? '' : 's') + ' will change · ' + diff.unchanged + ' already match.' + (diff.newStores.length ? ' New stores for this month: ' + diff.newStores.length + '.' : '') + ' Nothing is saved until you approve.'),
    diff.changes.length ? h('div', { style: { marginBottom: 10 } }, h('div', { style: { fontWeight: 700, fontSize: 12 } }, 'Will be written'), list(diff.changes)) : null,
    diff.smartReplacements.length ? h('div', { 'data-testid': 'targets-preview-smart', style: { marginBottom: 10, padding: 8, border: '1px solid var(--amber)', borderRadius: 6 } },
      h('div', { style: { fontWeight: 700, fontSize: 12 } }, diff.smartReplacements.length + ' value' + (diff.smartReplacements.length === 1 ? '' : 's') + ' applied from Smart Targets would be replaced by this file'),
      list(diff.smartReplacements),
      h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, marginTop: 6 } },
        h('input', { type: 'checkbox', checked: replaceSmart, onChange: (e) => setReplaceSmart(e.target.checked), 'data-testid': 'targets-preview-replace-smart' }),
        'Replace them. Left unticked, they are kept as they are.')) : null,
    !writes.length ? h('div', { style: { fontSize: 12, marginBottom: 10 } }, 'Nothing would change. This file matches what is already saved.') : null,
    msg && h('div', { style: { color: 'var(--red)', fontSize: 12, marginBottom: 8 } }, msg),
    h(Footer, { canSave: writes.length > 0, busy, onSave: save, onCancel, saveLabel: 'Approve and save ' + writes.length + ' store' + (writes.length === 1 ? '' : 's') }));
}

export function TargetsUploadPreview({ staged, onCancel, onDone }) {
  const yearly = staged.kind === 'yearly';
  return h(ModalShell, {
    title: yearly ? 'Review ' + staged.year + ' yearly targets' : 'Review monthly targets · ' + staged.year + '-' + String(staged.month).padStart(2, '0'),
    subtitle: staged.filename || '', onClose: onCancel, maxWidth: 1100, zIndex: Z.nested,
    bodyStyle: { padding: '12px 16px' },
  }, yearly ? h(YearlyBody, { staged, onCancel, onDone }) : h(MonthlyBody, { staged, onCancel, onDone }));
}
export default TargetsUploadPreview;
