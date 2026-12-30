// @ts-nocheck
// Owner report, 2026-12-30: the invite report's PDF split "Status" and its dates because one long email squeezed every column.
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import { pdfColumnPlan, exportReportPDF } from '../utils/report-export.js';

const measure = (t, size) => t.length * size * 0.17; // a fixed-width stand-in, mm
const sum = a => a.reduce((x, y) => x + y, 0);
const LONG = '01234567-89ab-cdef-0123-456789abcdef@placeholder.example.net';
const headers = ['Name', 'Email', 'Location', 'Role', 'Invited', 'Accepted', 'Last login', 'Status', 'Days since invite', 'Invite sent to'];
const row = (email) => ['Pat Example', email, '1 — Main Street & Park', 'area_supervisor', '2026-12-30', '2026-12-30', '2026-12-30', 'Signed in', '', email];
const plan = (rows, availWidth = 269) => pdfColumnPlan({ headers, rows, availWidth, padding: 3.2, measure });

describe('pdfColumnPlan', () => {
  it('every ordinary word keeps its full width even when one email is very long', () => {
    const rows = [row('pat@example.com'), row(LONG)];
    const { fontSize, widths } = plan(rows);
    expect(sum(widths)).toBeLessThanOrEqual(269.001);
    headers.forEach((hd, i) => {
      const words = [hd, ...rows.map(r => r[i])].flatMap(t => t.split(/\s+/)).filter(w => w !== LONG);
      expect(widths[i]).toBeGreaterThanOrEqual(Math.max(...words.map(w => measure(w, fontSize))) + 3.2);
    });
  });
  it('a short report fills the page at the normal size', () => {
    const p = pdfColumnPlan({ headers: ['Store', 'Pct'], rows: [['A', '2%']], availWidth: 182, padding: 3.2, measure });
    expect(p.fontSize).toBe(8);
    expect(sum(p.widths)).toBeCloseTo(182, 3);
  });
  it('when even the smallest font is too wide, only the widest columns give way and the table still fits', () => {
    const p = plan([row('someone.with.a.long.address@example.com')], 150);
    expect(p.fontSize).toBe(7);
    expect(sum(p.widths)).toBeCloseTo(150, 3);
    expect(p.widths[0]).toBeGreaterThanOrEqual(measure('Example', 7) + 3.2);
  });
});

describe('the PDF itself', () => {
  afterEach(() => { try { fs.unlinkSync('Cols.pdf'); } catch { /* already gone */ } });
  it('prints headers and dates whole, not in pieces', async () => {
    await exportReportPDF({ filename: 'Cols', title: 'T', headers, rows: [row('pat@example.com'), row(LONG)] });
    const pdf = fs.readFileSync('Cols.pdf', 'latin1');
    expect(pdf.split('(2026-12-30) Tj').length - 1).toBe(6);
    for (const t of ['Status', 'Signed in', 'Last login', 'area_supervisor']) expect(pdf).toContain(`(${t}) Tj`);
  });
});
