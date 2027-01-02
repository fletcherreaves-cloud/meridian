// @ts-nocheck
// Which month-end reports are in, which are missing, and which have to be downloaded again, store by store (owner go 2027-01-02).
// Pure: the list of files that reached Meridian (pending_reports), when new counts first showed up, and the month.
//
// Why: about a third of the files the owner downloaded by hand in December were the same report again, because nothing said
// which ones were already in. A report has to be downloaded again for two reasons only:
//   1. it was downloaded before the month closed (the business day ends at 4 AM Central), or covers only part of the month;
//   2. the store counted items after it was downloaded, and the report is built from the counts.
// "Downloaded" is the creation time inside the file (made_at, filled by scripts/report-made-at.mjs), or the time it arrived when the file has none.
import { STORE_NAMES, unpadLoc } from '../constants.js';

// counts: true = QSRSoft builds the report from the store's counts, so a recount makes it out of date.
export const STORE_REPORTS = Object.freeze([
  { type: 'onhand', label: 'On Hand' },
  { type: 'variance', label: 'Variance Stat', counts: true },
  { type: 'fob-contributors', label: 'Contributors', counts: true, prefer: /month-end/i },   // or Current Month; Month-End wins when a store has both
  { type: 'inventory', label: 'Inventory Summary', counts: true },
  { type: 'waste-entries-manual', label: 'Waste' },
  { type: 'transfers-manual', label: 'Transfers' },
  { type: 'purchase-ledger', label: 'Purchase Ledger' },
]);
export const OPS_REPORT = 'ops_report';
export const CHECKLIST_TYPES = [...STORE_REPORTS.map(r => r.type), OPS_REPORT];
export const SAME_SITTING_MIN = 60;   // On Hand downloaded just after Variance Stat is the same sitting, not a recount
const ON_HAND_GRACE_DAYS = 6;         // an On Hand report is named for the day it was downloaded, so December's can say January 1

const DAY = 864e5;
const pad2 = n => String(n).padStart(2, '0');

// 4 AM Central on a calendar date, as epoch ms. Two passes settle the offset, so it holds on either side of a clock change.
function fourAmCentral(iso) {
  const want = Date.parse(`${iso}T04:00:00Z`);
  const wall = ms => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  };
  let t = want;
  for (let i = 0; i < 2; i++) t += want - wall(t);
  return t;
}

export function monthInfo(period) {
  const [y, m] = period.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  return { start: `${period}-01`, end: `${period}-${pad2(days)}`, next, closeMs: fourAmCentral(next), days };
}

// "33222_Variance Stat_2026-12-01_to_2026-12-31 (2).xlsx" -> { loc:'33222', from:'2026-12-01', to:'2026-12-31' }
export function readFileName(name) {
  const s = String(name || '');
  const loc = (s.match(/^0*(\d{4,5})[_ ]/) || [])[1];
  const d = s.match(/\d{4}-\d{2}-\d{2}/g) || [];
  return { loc: loc ? unpadLoc(loc) : null, from: d[0] || null, to: d[1] || d[0] || null };
}

const arrived = f => Date.parse(f.uploaded_at);
// Later than arrival is normal: the same file name downloaded again that day replaces the stored file, and the list keeps its first arrival time.
const made = f => { const t = Date.parse(f.made_at || ''); return Number.isFinite(t) ? t : arrived(f); };
const newest = list => list.reduce((a, b) => (!a || made(b) > made(a) ? b : a), null);

// files: [{ report_type, filename, uploaded_at, made_at }]; counted: [{ loc, first_seen }] for this month's counts, first seen after the close.
export function buildReportChecklist({ files = [], counted = [], locs = [], period, now = Date.now() }) {
  const M = monthInfo(period), nowMs = +new Date(now), closed = nowMs >= M.closeMs;
  const graceEnd = new Date(Date.parse(`${M.end}T00:00:00Z`) + ON_HAND_GRACE_DAYS * DAY).toISOString().slice(0, 10);
  const by = {};
  const ops = [];
  for (const f of files) {
    if (!Number.isFinite(arrived(f))) continue;
    const n = readFileName(f.filename);
    if (f.report_type === OPS_REPORT) { if (n.from) ops.push({ ...f, ...n }); continue; }
    if (!n.loc || !n.from) continue;
    const fits = f.report_type === 'onhand' ? n.to >= M.start && n.to <= graceEnd : n.from === M.start && n.to <= M.end;
    if (fits) ((by[n.loc] ||= {})[f.report_type] ||= []).push({ ...f, ...n });
  }

  // When each store last counted something new after the close: the time its On Hand report was downloaded, not the later time it was read.
  const recountAt = {};
  for (const c of counted) {
    const loc = unpadLoc(c.loc), seen = Date.parse(c.first_seen);
    const src = newest((by[loc]?.onhand || []).filter(f => arrived(f) <= seen));
    if (src) recountAt[loc] = Math.max(recountAt[loc] || 0, made(src));
  }

  const stores = locs.map(unpadLoc).map(loc => {
    const cells = {};
    for (const r of STORE_REPORTS) {
      const all = by[loc]?.[r.type] || [], first = r.prefer ? all.filter(x => r.prefer.test(x.filename)) : [];
      const f = newest(first.length ? first : all);
      const at = f ? made(f) : null;
      let state = 'in';
      if (!f) state = closed ? 'missing' : 'none';
      else if (!closed) state = 'sofar';
      else if (at < M.closeMs || (r.type !== 'onhand' && f.to < M.end)) state = 'early';
      else if (r.counts && (recountAt[loc] || 0) > at + SAME_SITTING_MIN * 6e4) state = 'recount';
      cells[r.type] = { state, at };
    }
    return { loc, name: STORE_NAMES[loc] || loc, cells, todo: Object.values(cells).filter(c => TODO.has(c.state)).length };
  });

  // The Operations Report covers every store in one file, one day or many. Each closed day needs a file downloaded after that day ended.
  const opsMissing = [];
  for (let d = 1; d <= M.days; d++) {
    const day = `${period}-${pad2(d)}`, ends = fourAmCentral(new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10));
    if (ends > nowMs) break;
    if (!ops.some(f => f.from <= day && f.to >= day && made(f) >= ends)) opsMissing.push(day);
  }

  const todo = STORE_REPORTS.map(r => ({ type: r.type, label: r.label, stores: stores.filter(s => TODO.has(s.cells[r.type].state)) })).filter(t => t.stores.length);
  return { period, closed, closeMs: M.closeMs, stores, todo, opsMissing, files: todo.reduce((n, t) => n + t.stores.length, 0) };
}
const TODO = new Set(['missing', 'early', 'recount']);

const dayText = iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
// ['2026-12-03','2026-12-04','2026-12-09'] -> "Dec 3 to Dec 4, Dec 9"
export function dayRuns(days) {
  const out = [];
  for (const d of days) {
    const last = out.at(-1);
    if (last && Date.parse(d) - Date.parse(last[1]) === DAY) last[1] = d; else out.push([d, d]);
  }
  return out.map(([a, b]) => (a === b ? dayText(a) : `${dayText(a)} to ${dayText(b)}`)).join(', ');
}

// The download list as plain text, for Copy.
export function checklistText(c, monthName) {
  const lines = [`Reports to download for ${monthName}`, ''];
  for (const t of c.todo) lines.push(`${t.label} (${t.stores.length})`, ...t.stores.map(s => `  ${s.loc} ${s.name}`), '');
  if (c.opsMissing.length) lines.push('Operations Report, all stores', `  ${dayRuns(c.opsMissing)}`, '');
  if (lines.length === 2) lines.push('Nothing. Everything is in.');
  return lines.join('\n').trim();
}
