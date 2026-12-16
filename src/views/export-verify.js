// @ts-nocheck
// Verify against export (Data Manager). Owner-approved 2026-12-16: "it is paramount to me that these
// numbers match." Upload an Operations Report (daily grain) and see, BEFORE anything is written, which
// stored store-days differ from it. Apply makes the app match the export and hands back a rollback file.
import * as React from 'react';
import * as XLSX from 'xlsx';
import { parseOpsData, parseCtrlData, parseOpsSalesData, opsReportIsDaily, ensureParsersXLSXReady } from '../parsers/index.js';
import { loadCtrlRows, loadOpsRows, loadOpsSalesDaily, saveCtrlRows, saveOpsRows, saveOpsSalesRows, uploadReportFile } from '../lib/supabase.js';
import { diffExportAgainstStored, exportSpan, withinSpan, verdictLine, rowsToApply, dateKey } from '../engine/export-verify.js';
import { sName } from '../constants.js';

const h = React.createElement;
const div = (p, ...c) => h('div', p, ...c);
const span = (p, ...c) => h('span', p, ...c);
const btn = (p, ...c) => h('button', p, ...c);

const TABLES = [
  { table: 'ctrl_rows', label: 'Controls (cash, T-Red, promo, labor)', parse: parseCtrlData, load: loadCtrlRows, save: saveCtrlRows },
  { table: 'ops_rows', label: 'Service times', parse: parseOpsData, load: loadOpsRows, save: saveOpsRows },
  { table: 'ops_sales_daily', label: 'Sales', parse: parseOpsSalesData, load: loadOpsSalesDaily, save: saveOpsSalesRows },
];

// Both sides to plain ISO strings so the engine never compares a UTC-noon parser date to a local-midnight loader date.
const isoOut = r => ({ ...r, date: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10) });
const isoStored = r => ({ ...r, date: dateKey(r.date) });
const fmt = v => v == null ? '—' : (Math.abs(v) >= 100 ? v.toFixed(2) : String(Math.round(v * 10000) / 10000));

function downloadJson(name, data) {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch (e) { console.warn('[export-verify] download failed', e); }
}

export function ExportVerifyPanel() {
  const [busy, setBusy] = React.useState('');
  const [err, setErr] = React.useState('');
  const [res, setRes] = React.useState(null); // {fileName, span, results, exportRows, storedByTable}
  const [confirm, setConfirm] = React.useState(false);
  const [applied, setApplied] = React.useState(null);

  const onFile = async (file) => {
    if (!file) return;
    setErr(''); setRes(null); setApplied(null); setConfirm(false); setBusy('Reading the export…');
    try {
      await ensureParsersXLSXReady();
      const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
      if (!opsReportIsDaily(wb)) { setErr('That export is a period summary (no Business Date column). Export the Operations Report by day and try again.'); setBusy(''); return; }
      const exportRows = {}, storedByTable = {}, results = [];
      let span = null;
      for (const t of TABLES) {
        exportRows[t.table] = (t.parse(wb) || []).map(isoOut);
        const s = exportSpan(exportRows[t.table]);
        if (s && (!span || s.from < span.from)) span = { from: s.from, to: span ? span.to : s.to };
        if (s && span && s.to > span.to) span.to = s.to;
      }
      if (!span) { setErr('No store-days found in that file. Is it an Operations Report?'); setBusy(''); return; }
      setBusy('Comparing to what the app has stored…');
      const daysBack = Math.ceil((Date.now() - new Date(span.from + 'T00:00:00').getTime()) / 86400000) + 5;
      for (const t of TABLES) {
        if (!exportRows[t.table].length) continue;
        const stored = withinSpan((await t.load(daysBack) || []).map(isoStored), span);
        storedByTable[t.table] = stored;
        results.push({ ...diffExportAgainstStored(t.table, exportRows[t.table], stored), label: t.label });
      }
      setRes({ fileName: file.name, file, span, results, exportRows, storedByTable });
    } catch (e) { setErr('Could not verify: ' + (e?.message || e)); }
    setBusy('');
  };

  const apply = async () => {
    if (!res) return;
    setBusy('Applying the export…'); setErr('');
    try {
      const pick = rowsToApply(res.exportRows, res.results);
      const before = {}, report = [];
      for (const t of TABLES) {
        const rows = pick(t.table);
        if (!rows.length) continue;
        const keys = new Set(rows.map(r => `${r.loc}|${r.date}`));
        before[t.table] = (res.storedByTable[t.table] || []).filter(r => keys.has(`${String(r.loc).replace(/^0+/, '')}|${r.date}`) || keys.has(`${r.loc}|${r.date}`));
        downloadJson(`before-values-${t.table}-${new Date().toISOString().slice(0, 10)}.json`, before[t.table]);
        const out = await t.save(rows);
        report.push(`${t.label}: ${out?.saved ?? 0} store-day(s) written${out?.errors?.length ? `, ${out.errors.length} error(s)` : ''}`);
      }
      // The server-side email parser re-reads every Operations Report filed in the last 4 days, every 30 minutes, and
      // re-saves them in upload order. A correction written to the rows alone is overwritten by the newest OLDER file
      // within the hour (measured 2026-12-16: 5985's Dec 13 cash over/short went back to -$4,030 at 21:03 after a repair).
      // Filing this export as the newest Operations Report is what makes the correction stay, exactly as a normal upload does.
      const filed = res.file ? await uploadReportFile(res.file, 'ops_report') : null;
      report.push(filed ? 'Filed this export as the newest Operations Report, so the 30-minute re-read keeps these values.' : 'WARNING: could not file this export. The values may be overwritten by the next re-read of an older report. Upload the file through Upload Files to make them stay.');
      setApplied(report.length ? report : ['Nothing needed writing.']);
      setConfirm(false);
    } catch (e) { setErr('Apply failed: ' + (e?.message || e)); }
    setBusy('');
  };

  const totalBad = res ? res.results.reduce((a, r) => a + r.mismatches.length + r.missingInStored.length, 0) : 0;
  const worst = res ? res.results.flatMap(r => r.mismatches.map(m => ({ ...m, table: r.table })))
    .sort((a, b) => Math.abs(b.delta ?? 1e9) - Math.abs(a.delta ?? 1e9)).slice(0, 25) : [];

  return div({ style: { border: '.5px solid var(--bdr2)', borderRadius: 'var(--r)', background: 'var(--surf2)', padding: 14, marginBottom: 12 } },
    div({ style: { fontSize: '12px', fontWeight: 800, color: 'var(--text)', marginBottom: 4 } }, 'Verify against export'),
    div({ style: { fontSize: '10px', color: 'var(--text3)', lineHeight: 1.6, marginBottom: 10 } },
      'Upload an Operations Report exported by day. Nothing is written until you press Apply. Last-year columns are not compared (each export picks its own last-year basis). Do this once a month, or any time a number looks off.'),
    h('input', { id: 'export-verify-file', type: 'file', accept: '.xlsx,.xls', disabled: !!busy, onChange: e => { onFile(e.target.files && e.target.files[0]); e.target.value = ''; }, style: { fontSize: '10px', color: 'var(--text2)' } }),
    busy && div({ style: { marginTop: 8, fontSize: '10px', color: 'var(--text3)' } }, busy),
    err && div({ style: { marginTop: 8, fontSize: '10px', color: '#ef4444' } }, err),
    res && div({ style: { marginTop: 12 } },
      div({ style: { fontSize: '11px', fontWeight: 700, color: totalBad ? '#f59e0b' : '#10b981', marginBottom: 6 } }, verdictLine(res.results)),
      div({ style: { fontSize: '9px', color: 'var(--text3)', marginBottom: 8 } }, `${res.fileName} · ${res.span.from} to ${res.span.to}`),
      div({ style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
        ...res.results.map(r => div({ key: r.table, style: { fontSize: '9px', padding: '4px 8px', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)', color: 'var(--text2)' } },
          `${r.label}: ${r.matched}/${r.compared} match${r.missingInStored.length ? ` · ${r.missingInStored.length} not stored` : ''}`))),
      worst.length > 0 && div({ style: { overflowX: 'auto', maxHeight: 260, overflowY: 'auto', border: '.5px solid var(--bdr)', borderRadius: 'var(--r)' } },
        h('table', { style: { width: '100%', minWidth: 520, borderCollapse: 'collapse', fontSize: '9px' } },
          h('thead', null, h('tr', null, ...['Store', 'Date', 'Field', 'Export', 'Stored'].map(c => h('th', { key: c, style: { textAlign: c === 'Store' || c === 'Date' || c === 'Field' ? 'left' : 'right', padding: '4px 8px', color: 'var(--text3)', position: 'sticky', top: 0, background: 'var(--surf2)' } }, c)))),
          h('tbody', null, ...worst.map((m, i) => h('tr', { key: i, style: { background: i % 2 ? 'var(--surf)' : 'transparent' } },
            h('td', { style: { padding: '3px 8px', color: 'var(--text)' } }, sName ? (sName(m.loc) || m.loc) : m.loc),
            h('td', { style: { padding: '3px 8px', color: 'var(--text2)' } }, m.date),
            h('td', { style: { padding: '3px 8px', color: 'var(--text2)' } }, m.field),
            h('td', { style: { padding: '3px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'var(--text)' } }, fmt(m.exportValue)),
            h('td', { style: { padding: '3px 8px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#ef4444' } }, fmt(m.storedValue))))))),
      totalBad > worst.length && div({ style: { fontSize: '9px', color: 'var(--text3)', marginTop: 4 } }, `Showing the 25 largest of ${totalBad} differences.`),
      totalBad > 0 && !applied && div({ style: { marginTop: 10, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        !confirm
          ? btn({ className: 'btn btn-sm btn-a', disabled: !!busy, onClick: () => setConfirm(true) }, 'Apply export to the app')
          : [
            span({ key: 'q', style: { fontSize: '10px', color: 'var(--text2)' } }, 'This overwrites those store-days with the export and files it as the newest Operations Report. A before-values file downloads first.'),
            btn({ key: 'y', className: 'btn btn-sm btn-a', disabled: !!busy, onClick: apply }, 'Yes, apply'),
            btn({ key: 'n', className: 'btn btn-sm', onClick: () => setConfirm(false) }, 'Cancel'),
          ]),
      applied && div({ style: { marginTop: 10, fontSize: '10px', color: '#10b981', lineHeight: 1.7 } }, ...applied.map((l, i) => div({ key: i }, '✓ ' + l)),
        div({ style: { color: 'var(--text3)' } }, 'Re-upload the same file to confirm everything now matches.'))));
}
