// @ts-nocheck
// Parsers for the manual month-end inventory-detail exports (card req-1797520000001). Lives in its OWN module, not
// inventory-parse.js: that file is statically imported by the eager entry (pipeline.js / parsers/index.js), and
// these parsers are only needed by the cron handler, so keeping them here keeps ~2 KB gzip out of the eager bundle
// (budget is at the line). Same header-needle helpers as inventory-parse.js.
import { loadXLSX } from '../lib/xlsx-lazy.js';
import { _cellRowsNoUtils, _findHeaderRowByNeedles } from './inventory-parse.js';

let XLSX = null;
export async function ensureManualInventoryXLSXReady() {
  if (!XLSX) XLSX = await loadXLSX();
  return XLSX;
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// Month-end inventory DETAIL manual exports (card req-1797520000001, 2026-12-17). The retired
// QSRSoft login pulls fed qsr_transfers / qsr_waste / qsr_raw_item_detail and all three froze at
// 2026-11-14. These are the owner's own manual exports of the same QSRSoft screens, one store at
// a time: Transfer Report, Raw Waste & Promo Detail, Completed Waste Detail, and Raw Item (one
// item's event history). Store number + date range come from the FILENAME ("03708_..._<start>_to_<end>").
// Nothing here ever invents a per-day date for the two waste exports: they are PERIOD TOTALS.
// Cells are mapped by column POSITION from the header row (the export drops empty cells).
// ═══════════════════════════════════════════════════════════════════════════════════════════════
import { businessDate } from '../utils/date.js';

const _pad2 = n => String(n).padStart(2, '0');

// Store number = leading digits of the filename (else the title row); range = first/last ISO date in the filename.
function _locAndRange(titleText, filename) {
  const fn = String(filename || '').split(/[\\/]/).pop();
  const locM = fn.match(/^(\d{4,7})/) || String(titleText || '').match(/^(\d{4,7})/);
  const dates = [...`${fn}`.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)].map(m => `${m[1]}-${m[2]}-${m[3]}`);
  const t = dates.length ? dates : [...String(titleText || '').matchAll(/(\d{4})-(\d{2})-(\d{2})/g)].map(m => `${m[1]}-${m[2]}-${m[3]}`);
  return {
    loc: locM ? String(parseInt(locM[1], 10)) : null,
    periodStart: t.length ? t[0] : null,
    periodEnd: t.length ? t[t.length - 1] : null,
  };
}

// "1,351.00" / "-$124.58" / "21,998.00 Each" / 452 -> number; '', '--', junk -> null (never 0).
function _qty(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (!s || s === '--') return null;
  const m = s.replace(/[$,]/g, '').match(/^-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

// "12/14/2026 16:18:49" or "12/17/2026 | 04:07:17" -> { date:'YYYY-MM-DD', time:'HH:MM:SS', iso:'YYYY-MM-DDTHH:MM:SS', busn:'YYYY-MM-DD' }
// busn = the 4:00am business day via the shared businessDate() helper (never re-derived inline).
function _stamp(v) {
  const m = String(v == null ? '' : v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[\s|]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  const [, mo, d, y, h, mi, s] = m;
  const date = `${y}-${_pad2(mo)}-${_pad2(d)}`, time = `${_pad2(h)}:${mi}:${_pad2(s || 0)}`;
  const busn = businessDate(new Date(+y, +mo - 1, +d, +h, +mi, +(s || 0)));
  return { date, time, iso: `${date}T${time}`, busn };
}

// ── Transfer Report ───────────────────────────────────────────────────────────────────────────
const TRANSFERS_NEEDLES = ['date entered', 'date approved', 'transfer type'];
export function detectTransfersWorkbook(wb) {
  const ws = wb && wb.SheetNames && wb.SheetNames.length ? wb.Sheets[wb.SheetNames[0]] : null;
  return !!ws && _findHeaderRowByNeedles(_cellRowsNoUtils(ws), TRANSFERS_NEEDLES) >= 0;
}
// One row per transfer LINE. The export has no transfer id: lines of one transfer share
// (enteredAt, dir, counterparty), which is how the loader groups them. lineSeq disambiguates a
// genuinely repeated (enteredAt,dir,counterparty,wrin) line inside one file.
export function parseTransfers(wb, filename) {
  const sh = wb.SheetNames[0]; if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, TRANSFERS_NEEDLES); if (hi < 0) return [];
  const { loc, periodStart, periodEnd } = _locAndRange(raw[0] && raw[0][0], filename);
  if (!loc) return [];
  const h = (raw[hi] || []).map(x => String(x || '').trim().toLowerCase());
  const C = n => h.indexOf(n);
  const c = { ent: C('date entered'), app: C('date approved'), other: C('other store number'), mgr: C('manager'), dir: C('transfer type'),
    appr: C('approval type'), cls: C('class'), wrin: C('wrin'), desc: C('description'), cs: C('case'), inn: C('inner'), lo: C('loose'), tot: C('total'), cost: C('cost') };
  const rows = []; const seq = {};
  let reportTotal = null;
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    if (String(r[c.ent] || '').trim().toLowerCase() === 'total') { reportTotal = { units: _qty(r[c.tot]), cost: _qty(r[c.cost]) }; continue; }
    const ent = _stamp(r[c.ent]); if (!ent || !r[c.wrin]) continue;
    const app = _stamp(r[c.app]);
    const dir = String(r[c.dir] || '').trim();
    const cp = String(r[c.other] || '').trim();
    const k = `${ent.iso}|${dir}|${cp}|${r[c.wrin]}`;
    seq[k] = (seq[k] || 0) + 1;
    rows.push({
      loc, enteredAt: ent.iso, approvedAt: app ? app.iso : null, busnDt: ent.busn, period: ent.busn.slice(0, 7),
      counterparty: cp, manager: String(r[c.mgr] || '').trim() || null, dir, approvalType: String(r[c.appr] || '').trim() || null,
      cls: String(r[c.cls] || '').trim() || null, wrin: String(r[c.wrin]).trim(), descr: String(r[c.desc] || '').trim() || null,
      cases: _qty(r[c.cs]), inners: _qty(r[c.inn]), loose: _qty(r[c.lo]), units: _qty(r[c.tot]), cost: _qty(r[c.cost]),
      lineSeq: seq[k], periodStart, periodEnd,
    });
  }
  rows.reportTotal = reportTotal;
  return rows;
}

// ── Waste detail (Raw Waste & Promo / Completed Waste) — PERIOD TOTALS, no per-row dates ────────
const RAW_WASTE_NEEDLES = ['wrin', 'unit cost', 'waste units', 'promo units'];
const COMP_WASTE_NEEDLES = ['menu item number', 'unit cost', 'waste units'];
export function detectRawWasteWorkbook(wb) {
  const ws = wb && wb.SheetNames && wb.SheetNames.length ? wb.Sheets[wb.SheetNames[0]] : null;
  return !!ws && _findHeaderRowByNeedles(_cellRowsNoUtils(ws), RAW_WASTE_NEEDLES) >= 0;
}
export function detectCompletedWasteWorkbook(wb) {
  const ws = wb && wb.SheetNames && wb.SheetNames.length ? wb.Sheets[wb.SheetNames[0]] : null;
  return !!ws && _findHeaderRowByNeedles(_cellRowsNoUtils(ws), COMP_WASTE_NEEDLES) >= 0;
}
// One row per (item, unit cost) — the export's own grain; rows are NOT merged across unit costs (cost stays exact,
// dollar-weighted). Only a literally repeated (item, unit cost) pair inside one file is summed. rows.reportTotals =
// the file's own Grand Totals row, for reconciliation.
export function parseWasteDetail(wb, filename) {
  const sh = wb.SheetNames[0]; if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  let kind = 'raw', hi = _findHeaderRowByNeedles(raw, RAW_WASTE_NEEDLES);
  if (hi < 0) { kind = 'completed'; hi = _findHeaderRowByNeedles(raw, COMP_WASTE_NEEDLES); }
  if (hi < 0) return [];
  const { loc, periodStart, periodEnd } = _locAndRange(raw[0] && raw[0][0], filename);
  if (!loc || !periodStart || !periodEnd) return [];
  const h = (raw[hi] || []).map(x => String(x || '').trim().toLowerCase());
  const C = n => h.indexOf(n);
  const c = { key: kind === 'raw' ? C('wrin') : C('menu item number'), desc: kind === 'raw' ? C('description') : C('menu item name'),
    uc: C('unit cost'), wu: C('waste units'), wc: C('waste cost'), pu: C('promo units'), pc: C('promo cost') };
  const map = new Map(); let reportTotals = null;
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    const key = String(r[c.key] == null ? '' : r[c.key]).trim();
    if (key.toLowerCase() === 'grand totals') { reportTotals = { wasteUnits: _qty(r[c.wu]), wasteCost: _qty(r[c.wc]), promoUnits: c.pu >= 0 ? _qty(r[c.pu]) : null, promoCost: c.pc >= 0 ? _qty(r[c.pc]) : null }; continue; }
    if (!key) continue;
    const uc = _qty(r[c.uc]);
    const k = `${key}|${uc}`;
    const prev = map.get(k);
    const add = { wasteUnits: _qty(r[c.wu]) || 0, wasteCost: _qty(r[c.wc]) || 0, promoUnits: c.pu >= 0 ? (_qty(r[c.pu]) || 0) : 0, promoCost: c.pc >= 0 ? (_qty(r[c.pc]) || 0) : 0 };
    if (prev) { for (const f of Object.keys(add)) prev[f] += add[f]; continue; }
    map.set(k, { loc, kind, periodStart, periodEnd, itemKey: key, descr: String(r[c.desc] || '').trim() || null, unitCost: uc, ...add });
  }
  const rows = [...map.values()];
  rows.reportTotals = reportTotals;
  return rows;
}

// ── Raw Item (ONE item's event history, one store at a time) ────────────────────────────────
const RAW_ITEM_NEEDLES = ['event created', 'event type', 'on hand'];
export function detectRawItemWorkbook(wb) {
  const ws = wb && wb.SheetNames && wb.SheetNames.length ? wb.Sheets[wb.SheetNames[0]] : null;
  return !!ws && _findHeaderRowByNeedles(_cellRowsNoUtils(ws), RAW_ITEM_NEEDLES) >= 0;
}
const _MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
function _dayHeader(s) { // "Thursday, December 17, 2026" -> '2026-12-17'
  const m = String(s || '').match(/^[A-Za-z]+,\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/);
  const mi = m ? _MONTHS.indexOf(m[1].toLowerCase()) : -1;
  return mi >= 0 ? `${m[3]}-${_pad2(mi + 1)}-${_pad2(m[2])}` : null;
}
function _eventSource(t) {
  const s = String(t || '');
  if (/^POS Open/i.test(s)) return 'pos_open';
  if (/^POS (Close|Sales)/i.test(s)) return 'pos_sales';
  if (/^Completed Waste/i.test(s)) return 'comp_waste';
  if (/^Raw Waste/i.test(s)) return 'waste';
  if (/^Purchase Inv/i.test(s)) return 'invoice';
  if (/^SUBMITTED INVENTORY/i.test(s)) return 'inventory';
  if (/transfer/i.test(s)) return 'transfer';
  return 'other';
}
// Returns one row per (loc, period, wrin) — events grouped by their BUSINESS month — each carrying a `history`
// array in qsr_raw_item_detail.history's shape (ascending). Sign convention: the export already uses QSRSoft's UI
// convention (negative = short, confirmed on the On Hand chain), which is what the old stored history held AFTER
// mapRawItemHistory's negation — so NO negation here. Count events carry qtyChange = the counted on-hand (the old
// shape's convention); every event also carries `onHand` (after the event) so the chain can be audited.
export function parseRawItemDetail(wb, filename) {
  const sh = wb.SheetNames[0]; if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, RAW_ITEM_NEEDLES); if (hi < 0) return [];
  const { loc, periodStart, periodEnd } = _locAndRange(raw[0] && raw[0][0], filename);
  if (!loc) return [];
  let wrin = null, descr = null;
  for (let i = 0; i < hi; i++) {
    const m = String(raw[i][0] || '').match(/^Item:\s*(\S+)\s+(.*?)\s*\|/);
    if (m) { wrin = m[1]; descr = m[2].trim() || null; break; }
  }
  if (!wrin) return [];
  const h = (raw[hi] || []).map(x => String(x || '').trim().toLowerCase());
  const c = { at: h.indexOf('event created'), type: h.indexOf('event type'), cnt: h.indexOf('event count'), oh: h.indexOf('on hand'),
    vr: h.indexOf('variance'), dd: h.indexOf('$ difference'), by: h.indexOf('created by') };
  let dayHeader = null; const evs = [];
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    const dh = _dayHeader(r[c.at]);
    if (dh && !String(r[c.type] || '').trim()) { dayHeader = dh; continue; }
    const st = _stamp(r[c.at]); if (!st) continue;
    const type = String(r[c.type] || '').trim();
    const source = _eventSource(type), isCount = source === 'inventory';
    const qty = _qty(r[c.cnt]), onHand = _qty(r[c.oh]);
    const by = String(r[c.by] || '').trim();
    const sfx = type.match(/(?:-\s*|\s)(BOS|MobileApp|Web)\s*$/i);
    const invM = type.match(/#\s*(\S+)/);
    evs.push({
      dt: dayHeader || st.busn, tm: st.time, displayDt: `${st.date} ${st.time}`, source, eventType: type,
      qtyChange: isCount ? onHand : (qty == null ? 0 : qty), onHand, isCount,
      // QSRSoft leaves Variance / $ Difference blank when a count matched exactly; a zero, not a gap.
      variance: isCount ? (_qty(r[c.vr]) ?? 0) : null, difference: isCount ? (_qty(r[c.dd]) ?? 0) : null,
      manager: /^(automatic|system)\b/i.test(by) || !by ? null : by,
      countSource: sfx ? sfx[1] : null, invoice: source === 'invoice' && invM ? invM[1] : null,
      sourceId: null, createdAt: st.iso,
    });
  }
  evs.reverse(); // export is newest-first; history is ascending (same-timestamp ties keep their true order)
  const byPeriod = new Map();
  for (const e of evs) { const p = String(e.dt).slice(0, 7); (byPeriod.get(p) || byPeriod.set(p, []).get(p)).push(e); }
  const rows = [...byPeriod.entries()].map(([period, history]) => ({ loc, period, wrin, descr, itemClass: null, history, periodStart, periodEnd }));
  rows.events = evs;
  return rows;
}

// Audit the On Hand running chain of an ascending history: a non-count event must satisfy
// onHand = prevOnHand + qty (a POS Open has no qty: onHand must equal prev); a count must satisfy
// variance = onHand - prevOnHand. Returns { checked, breaks:[{at,type,expected,actual}] }.
export function checkRawItemChain(history, tol = 0.011) {
  let prev = null, checked = 0; const breaks = [];
  for (const e of (history || [])) {
    if (e.onHand == null) continue;
    if (prev != null) {
      if (e.isCount) {
        const exp = e.onHand - prev; checked++;
        if (Math.abs(exp - (e.variance ?? 0)) > tol) breaks.push({ at: e.createdAt, type: e.eventType, expected: exp, actual: e.variance });
      } else {
        const exp = prev + (e.source === 'pos_open' ? 0 : (e.qtyChange || 0)); checked++;
        if (Math.abs(exp - e.onHand) > tol) breaks.push({ at: e.createdAt, type: e.eventType, expected: exp, actual: e.onHand });
      }
    }
    prev = e.onHand;
  }
  return { checked, breaks };
}

// ── Waste, grouped By Time (one row per ENTRY: who, when, type, source, $) ───────────────────────
// QSRSoft "Waste" report, Group By: By Time. Header Time | Submitted By | Type | Source | $ Amount; each day opens with a
// date-only row carrying that day's totals ("Raw Waste: $x | Completed Waste: $y | Raw Promo: $z"), then its entries, and a
// final "Total" row. Unlike the two period-total waste exports this one HAS the day, the time and who entered it.
const WASTE_ENTRIES_NEEDLES = ['time', 'submitted by', 'type', 'source', '$ amount'];
export function detectWasteEntriesWorkbook(wb) {
  const ws = wb && wb.SheetNames && wb.SheetNames.length ? wb.Sheets[wb.SheetNames[0]] : null;
  return !!ws && _findHeaderRowByNeedles(_cellRowsNoUtils(ws), WASTE_ENTRIES_NEEDLES) >= 0;
}
const _wasteKind = t => { const s = String(t || '').trim().toLowerCase(); return s === 'raw waste' ? 'raw' : s === 'completed waste' ? 'completed' : s === 'raw promo' ? 'promo' : (s.replace(/\s+/g, '_') || 'other'); };
// "Raw Waste: $25.1239 | Completed Waste: $9.7166" -> { raw, completed }
function _wasteSummary(txt) {
  const out = {};
  for (const part of String(txt || '').split('|')) { const m = part.match(/^\s*([A-Za-z ]+?):\s*\$?\s*(-?[\d,]*\.?\d+)/); if (m) out[_wasteKind(m[1])] = parseFloat(m[2].replace(/,/g, '')); }
  return out;
}
// busnDt is the DAY HEADER the entry sits under (QSRSoft files an entry made before 4am under the previous business day);
// parseWasteEntries cross-checks it against businessDate() of the timestamp and exposes any disagreement on rows.busnMismatches.
// rows.dayTotals / rows.reportTotals carry the file's own summaries for reconciliation (see checkWasteEntries).
export function parseWasteEntries(wb, filename) {
  const sh = wb.SheetNames[0]; if (!sh) return [];
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' });
  const hi = _findHeaderRowByNeedles(raw, WASTE_ENTRIES_NEEDLES); if (hi < 0) return [];
  const { loc, periodStart, periodEnd } = _locAndRange(raw[0] && raw[0][0], filename);
  if (!loc || !periodStart || !periodEnd) return [];
  const h = (raw[hi] || []).map(x => String(x || '').trim().toLowerCase());
  const c = { t: h.indexOf('time'), by: h.indexOf('submitted by'), type: h.indexOf('type'), src: h.indexOf('source'), amt: h.indexOf('$ amount') };
  const rows = [], seq = {}, dayTotals = {}, busnMismatches = []; let day = null, reportTotals = null;
  for (let i = hi + 1; i < raw.length; i++) {
    const r = raw[i];
    const cell = String(r[c.t] == null ? '' : r[c.t]).trim();
    const dm = cell.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dm) { day = `${dm[3]}-${_pad2(dm[1])}-${_pad2(dm[2])}`; dayTotals[day] = _wasteSummary(r[c.by]); continue; }
    if (cell.toLowerCase() === 'total') { reportTotals = _wasteSummary(r[c.by]); continue; }
    const st = _stamp(cell); if (!st || !day) continue;
    const amount = _qty(r[c.amt]); if (amount == null) continue;
    const wtype = _wasteKind(r[c.type]), by = String(r[c.by] || '').trim() || null, source = String(r[c.src] || '').trim() || null;
    if (st.busn !== day) busnMismatches.push({ at: st.iso, header: day, helper: st.busn });
    const k = `${st.iso}|${wtype}|${by}|${source}`; seq[k] = (seq[k] || 0) + 1;
    rows.push({ loc, enteredAt: st.iso, busnDt: day, wtype, submittedBy: by, source, amount, lineSeq: seq[k], periodStart, periodEnd });
  }
  rows.dayTotals = dayTotals; rows.reportTotals = reportTotals; rows.busnMismatches = busnMismatches;
  return rows;
}
// Self-check: per-day and whole-file sums by type against the file's own summary rows (tolerance covers the export's 4-decimal rounding).
export function checkWasteEntries(rows, tol = 0.001) {
  const by = {}, tot = {}; const breaks = [];
  for (const r of rows || []) { const d = (by[r.busnDt] = by[r.busnDt] || {}); d[r.wtype] = (d[r.wtype] || 0) + r.amount; tot[r.wtype] = (tot[r.wtype] || 0) + r.amount; }
  const cmp = (label, got, want) => { for (const k of new Set([...Object.keys(got || {}), ...Object.keys(want || {})])) if (Math.abs((got && got[k] || 0) - (want && want[k] || 0)) > tol) breaks.push({ label, type: k, got: got && got[k] || 0, want: want && want[k] || 0 }); };
  for (const d of Object.keys(rows && rows.dayTotals || {})) cmp(d, by[d], rows.dayTotals[d]);
  if (rows && rows.reportTotals) cmp('total', tot, rows.reportTotals);
  return { days: Object.keys(by).length, breaks };
}
