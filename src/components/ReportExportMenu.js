// @ts-nocheck
// ── Shared report export menu (Reports hub, v6.201) ──────────────────────────────────────────
// ONE source for the Print / CSV / Excel / PDF Export menu every one of the 17 hub reports shows
// (Share is RoutePanelShell's own screenshot button, which any route:true screen gets for free).
// Extracted from ReportShell.js, which keeps its criteria bar (date range + LocationSelector +
// Run) and now consumes this exactly as the screens that have their own criteria do -- never a
// second menu. Everything reads through the one data contract report-export.js already defines:
// getExportData() -> { title, subtitle?, headers, rows }, called at CLICK time so an export always
// reflects the filters / scope / range / tab on screen at that moment.
//
// getPrintHTML (optional) keeps a screen's own print layout as what Print AND PDF produce
// (Scorecard's one-pager layouts, Visit Readiness's graded-visit report). With none, Print/PDF
// render the flat table straight off getExportData().
import * as React from 'react';
import { ActionMenu } from './PanelControls.js';
import {
  exportReportCSV, exportReportXLSX, exportReportPDF, exportReportPDFFromHTML, printReportHTML,
} from '../utils/report-export.js';
import { printHtml } from '../utils/print-html.js';

const h = React.createElement;

/** The hook behind the menu. `enabled:false` (e.g. before a Run) yields no items, so the menu hides.
 *  Returns { items, pdfStatus } -- `pdfStatus` is null | 'busy' | 'done' | {error}. */
export function useReportExport({ title, filename, getExportData, getPrintHTML, enabled = true }) {
  const [pdfStatus, setPdfStatus] = React.useState(null);
  const fileOf = () => (typeof filename === 'function' ? filename() : filename) || String(title || 'Report').replace(/[^A-Za-z0-9]/g, '');

  const handlePdf = async () => {
    if (pdfStatus === 'busy') return; // guard a double-click while the first run is still rendering
    setPdfStatus('busy');
    try {
      if (getPrintHTML) await exportReportPDFFromHTML({ filename: fileOf(), html: getPrintHTML() });
      else await exportReportPDF({ filename: fileOf(), ...getExportData() });
      setPdfStatus('done');
      setTimeout(() => setPdfStatus(s => (s === 'done' ? null : s)), 8000);
    } catch (e) {
      setPdfStatus({ error: e?.message || 'PDF export failed' });
    }
  };

  const items = !enabled ? [] : [
    { label: '🖨 Print', onClick: () => (getPrintHTML ? printHtml(getPrintHTML()) : printReportHTML(getExportData())) },
    { label: '⬇ CSV', onClick: () => exportReportCSV({ filename: fileOf(), ...getExportData() }) },
    { label: '⬇ Excel', onClick: () => exportReportXLSX({ filename: fileOf(), sheetName: title, ...getExportData() }) },
    { label: pdfStatus === 'busy' ? 'Generating PDF…' : '⬇ PDF', disabled: pdfStatus === 'busy', onClick: handlePdf },
  ];
  return { items, pdfStatus };
}

/** Full-size PDF status line (ReportShell renders it as its own body row). */
export function pdfStatusLine(pdfStatus, long = true) {
  if (pdfStatus === 'busy') return h('span', { style: { fontSize: '10.5px', color: 'var(--text3)' } }, '⏳ Generating PDF…');
  if (pdfStatus === 'done') {
    return h('span', { style: { fontSize: '10.5px', color: '#10b981' } },
      long ? '✓ PDF ready — check your downloads (if nothing appears, your browser may be blocking repeated downloads from this site; look for an icon in the address bar and choose Allow)' : '✓ PDF ready');
  }
  if (pdfStatus?.error) return h('span', { style: { fontSize: '10.5px', color: 'var(--crit)' } }, `⚠ ${pdfStatus.error}`);
  return null;
}

/** Drop-in header control: `headerExtra: h(ReportExportMenu, { title, filename, getExportData, getPrintHTML })`
 *  on a RoutePanelShell (which supplies Share). Short status text sits beside the menu. */
export function ReportExportMenu({ title, filename, getExportData, getPrintHTML, enabled = true }) {
  const { items, pdfStatus } = useReportExport({ title, filename, getExportData, getPrintHTML, enabled });
  if (!items.length) return null;
  const status = pdfStatusLine(pdfStatus, false);
  return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6 }, 'data-report-export': '1' },
    status, h(ActionMenu, { label: 'Export ▾', items }));
}

/** Adapter for screens that already build an { rows:[{key:value}], columns:[{key,label}], title } spec
 *  (the older ExportDropdown shape) -> the { title, subtitle, headers, rows:[[...]] } contract. */
export function specToExportData({ title, subtitle, rows, columns }) {
  const cols = columns || (rows && rows.length ? Object.keys(rows[0]).map(k => ({ key: k, label: k })) : []);
  return { title, subtitle, headers: cols.map(c => c.label), rows: (rows || []).map(r => cols.map(c => (r[c.key] == null ? '' : r[c.key]))) };
}
