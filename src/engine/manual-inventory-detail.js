// @ts-nocheck
// Shapes the three manual month-end inventory-detail tables (supabase/schema-manual-inventory-detail-2026-12-17.sql)
// into what the EOM consumers already read, so loaders return ONE shape whichever table a row came from.
// Pure + unit-tested. The consumers: eom-dashboard.js's Change Monitor / Diagnose (eom-diagnosis.js,
// eom-parsers.js summarizeTransfers + flagUnmatchedTransfers), count-timing-report, at-a-glance's recount
// tile (weekly-cadence.js), store-cockpit.
import { mergeRawItemHistory } from './eom-parsers.js';
import { SEVERITY, mkFinding } from './eom-diagnosis.js';

const _mny = v => (v < 0 ? '-$' : '$') + Math.abs(Math.round(v || 0)).toLocaleString();

const unpad = l => String(parseInt(l, 10));
const n = v => (v == null ? 0 : Number(v) || 0);

// qsr_transfers_manual rows -> the qsr_transfers loader shape. The export has no transfer id and no header
// total, so: one transfer = the lines sharing (loc, entered_at, dir, counterparty); its id is that key and its
// transferTotal is the sum of its own lines. A line with no approved_at is reported as 'pending' (not posted),
// which is what summarizeTransfers' "not approved" flag keys off.
export function manualTransfersToLines(rows) {
  const lines = (rows || []).map(r => ({
    loc: unpad(r.loc), period: r.period, transferId: `m:${String(r.entered_at).slice(0, 19)}|${r.dir}|${r.counterparty}`,
    wrin: r.wrin, dir: r.dir, counterpartyNsn: String(r.counterparty), dt: String(r.busn_dt || r.entered_at).slice(0, 10),
    status: r.approved_at ? 'approved' : 'pending', lineAmt: n(r.line_amt), transferTotal: 0, manager: r.manager || null,
    descr: r.descr, cls: r.cls, units: n(r.units), updatedAt: r.updated_at, enteredAt: r.entered_at, approvedAt: r.approved_at || null,
    approvalType: r.approval_type || null, source: 'manual',
  }));
  const tot = {};
  for (const l of lines) tot[`${l.loc}|${l.transferId}`] = (tot[`${l.loc}|${l.transferId}`] || 0) + l.lineAmt;
  for (const l of lines) l.transferTotal = Math.round(tot[`${l.loc}|${l.transferId}`] * 1e4) / 1e4;
  return lines;
}

// Union of the frozen auto rows and the manual rows for the same (loc, period, wrin): histories are merged with
// mergeRawItemHistory (an event present in both is kept once, manual wins); a (loc,period,wrin) in only one
// table passes through unchanged. Output rows carry the loader shape (loc unpadded, itemClass, history).
export function mergeRawItemRows(autoRows, manualRows) {
  const key = r => `${unpad(r.loc)}|${r.period}|${r.wrin}`;
  const out = new Map();
  for (const r of (autoRows || [])) out.set(key(r), r);
  for (const m of (manualRows || [])) {
    const row = { loc: unpad(m.loc), period: m.period, wrin: m.wrin, descr: m.descr, itemClass: m.itemClass ?? m.item_class ?? null,
      history: Array.isArray(m.history) ? m.history : [], updatedAt: m.updatedAt ?? m.updated_at };
    const k = key(row), a = out.get(k);
    if (!a) { out.set(k, row); continue; }
    out.set(k, { ...a, descr: a.descr || row.descr, itemClass: a.itemClass || row.itemClass, history: mergeRawItemHistory(a.history, row.history), updatedAt: row.updatedAt || a.updatedAt });
  }
  return [...out.values()];
}

// Choose which stored waste reports to count, per (loc, wtype): newest period_end first, then take a report only
// if it does not overlap one already taken, so the same day's waste is never counted twice. Input rows are the
// loader shape (periodStart/periodEnd ISO dates).
export function selectWastePeriods(rows) {
  const groups = new Map();
  for (const r of (rows || [])) { const k = `${r.loc}|${r.wtype}|${r.periodStart}|${r.periodEnd}`; (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  const perKey = new Map();
  for (const [k, rs] of groups) { const f = rs[0]; const kk = `${f.loc}|${f.wtype}`; (perKey.get(kk) || perKey.set(kk, []).get(kk)).push({ s: f.periodStart, e: f.periodEnd, rs }); }
  const out = [];
  for (const spans of perKey.values()) {
    spans.sort((a, b) => (b.e < a.e ? -1 : b.e > a.e ? 1 : (b.s < a.s ? -1 : b.s > a.s ? 1 : 0)));
    const taken = [];
    for (const sp of spans) { if (taken.some(t => sp.s <= t.e && sp.e >= t.s)) continue; taken.push(sp); out.push(...sp.rs); }
  }
  return out;
}

// Per store: raw and completed waste $ / units (dollar-weighted -- the export's own cost, never unit-cost averages),
// promo $, the span the figures cover, and the top items by $. Period totals only: there is NO per-day or
// per-manager breakdown in these exports, so nothing here may feed a day-level or manager-level rule.
export function summarizeWastePeriods(rows, { top = 5 } = {}) {
  const sel = selectWastePeriods(rows);
  const by = {};
  for (const r of sel) {
    const s = (by[r.loc] || (by[r.loc] = { loc: r.loc, raw: { cost: 0, units: 0, promoCost: 0 }, completed: { cost: 0, units: 0 }, spans: new Set(), items: {} }));
    const b = r.wtype === 'completed' ? s.completed : s.raw;
    b.cost += n(r.wasteCost); b.units += n(r.wasteUnits);
    if (r.wtype !== 'completed') b.promoCost += n(r.promoCost);
    s.spans.add(`${r.periodStart}..${r.periodEnd}`);
    const ik = `${r.wtype}|${r.itemKey}`;
    const it = s.items[ik] || (s.items[ik] = { wtype: r.wtype, itemKey: r.itemKey, descr: r.descr, cost: 0, units: 0 });
    it.cost += n(r.wasteCost); it.units += n(r.wasteUnits);
  }
  return Object.values(by).map(s => ({
    loc: s.loc, raw: s.raw, completed: s.completed, totalCost: s.raw.cost + s.completed.cost, spans: [...s.spans].sort(),
    topItems: Object.values(s.items).sort((a, b) => b.cost - a.cost).slice(0, top),
  }));
}

// A diagnosis check, appended by eom-dashboard.js (NOT part of eom-diagnosis.js's DEFAULT_CHECKS, so this stays out of the
// eager bundle). Waste PERIOD TOTALS from the owner's manual Raw Waste & Promo / Completed Waste exports (card
// req-1797520000001). The retired pull logged one row per entry; these exports are one total per item per report span,
// with NO day, time or manager. So this is a plain "what was thrown away and which items drove it" read -- it can never
// produce a spike, session, per-manager or static-nightly-value finding (those need events), and it carries $0 into the
// roll-up so a period total is never double-counted against the FOB waste components.
export const WASTE_PERIOD_CHECK = {
  id: 'waste-period-totals', label: 'Waste — period totals by item (manual export)', order: 53, enabled: true,
  requires: ['wastePeriods'], params: { topN: 3 },
  run: (ctx) => {
    const sum = summarizeWastePeriods(ctx.data.wastePeriods || [], { top: ctx.params.topN ?? 3 })[0];
    if (!sum || !(sum.totalCost > 0)) return [];
    const span = sum.spans.map(x => x.replace('..', ' to ')).join('; ');
    const tops = sum.topItems.map(i => `${i.descr || i.itemKey} ${_mny(i.cost)}`).join(', ');
    return [mkFinding('waste-period-totals', SEVERITY.info,
      `Waste on record: ${_mny(sum.totalCost)} (${span})`,
      `Raw ${_mny(sum.raw.cost)} + completed ${_mny(sum.completed.cost)} across the exported span; biggest: ${tops}. Period totals only -- no day, time or manager in these exports, so spike/session/manager checks cannot run on them.`,
      0, { raw: sum.raw.cost, completed: sum.completed.cost, spans: sum.spans, top: sum.topItems })];
  },
};

// Waste ENTRIES (qsr_waste_entries_manual rows, loader shape) -> the compact picture the EOM waste view shows: $ by business day split raw /
// completed / promo, entries and $ by who submitted (string as exported), entries by source. Dollar sums are plain sums of the entries' own amounts.
export function summarizeWasteEntries(entries) {
  const days = {}, people = {}, sources = {}; let total = 0, n = 0;
  for (const e of (entries || [])) {
    const a = Number(e.amount) || 0, t = e.type === 'completed' || e.type === 'promo' ? e.type : 'raw';
    const d = days[e.dt] || (days[e.dt] = { dt: e.dt, raw: 0, completed: 0, promo: 0, total: 0, entries: 0 });
    d[t] += a; d.total += a; d.entries++;
    const pk = e.submittedBy || '(unknown)'; const p = people[pk] || (people[pk] = { who: pk, entries: 0, amount: 0 }); p.entries++; p.amount += a;
    const sk = e.source || '(unknown)'; const s = sources[sk] || (sources[sk] = { source: sk, entries: 0, amount: 0 }); s.entries++; s.amount += a;
    total += a; n++;
  }
  return {
    entries: n, total,
    byDay: Object.values(days).sort((a, b) => (a.dt < b.dt ? 1 : -1)),
    byPerson: Object.values(people).sort((a, b) => b.amount - a.amount),
    bySource: Object.values(sources).sort((a, b) => b.entries - a.entries),
  };
}

// The exports name people as "Name - ab123456". A shared link needs no login, so the employee id is dropped from anything it carries (rows or
// report text). The letters are required: a report line can hold " - 00005-086", which is an item number.
export const dropEmployeeIds = (s) => (s == null ? s : String(s).replace(/\s+-\s+[A-Za-z]{1,3}\d{5,}\b/g, ''));

// Rows for the District Waste Scan (scanWaste, eom-waste-scan.js) and its drill-in, from the two event-level sources:
//   * `entries`  = qsr_waste_entries_manual (loadQsrWasteEntries shape; the owner's manual Waste export, by time) -- WINS;
//   * `frozen`   = qsr_waste (loadQsrWaste shape; the retired pull, frozen at 2026-11-14) -- kept ONLY for a store-day the entries do not cover.
// "Covered" means the store has an export whose own date range [periodStart, periodEnd] contains that business day, so a day the export spans
// with no entries (a zero-waste day) still counts as covered and the frozen table can never add rows on top of it (no double counting).
// Entry mapping: busn_dt -> dt (the 4am business day, which the session rule and the daily-spike rule key on), time of day of entered_at -> tm,
// wtype -> type, submitted_by -> manager (the export's "Name - eid" string), edited false (the export carries no edited flag).
// Raw Promo is not waste for these rules (it is promotional product, not tossed food) and is left out.
const _unpad = l => String(parseInt(l, 10));
export function mergeWasteForScan(entries, frozen) {
  const spans = {};
  for (const e of (entries || [])) {
    if (!e.periodStart || !e.periodEnd) continue;
    const k = _unpad(e.loc); const a = (spans[k] || (spans[k] = []));
    if (!a.some(s => s[0] === e.periodStart && s[1] === e.periodEnd)) a.push([e.periodStart, e.periodEnd]);
  }
  const covered = (loc, dt) => { const d = String(dt || '').slice(0, 10); return (spans[_unpad(loc)] || []).some(s => d >= s[0] && d <= s[1]); };
  const fresh = (entries || []).filter(e => e.type !== 'promo').map(e => ({
    loc: _unpad(e.loc), dt: String(e.dt).slice(0, 10), tm: String(e.enteredAt || '').slice(11, 19) || null,
    type: e.type === 'completed' ? 'completed' : 'raw', amount: Number(e.amount) || 0, manager: e.submittedBy || null, source: e.source || null, edited: false, origin: 'export',
  }));
  const kept = (frozen || []).filter(w => !covered(w.loc, w.dt)).map(w => ({ ...w, loc: _unpad(w.loc) }));
  return fresh.concat(kept);
}

// ── Which files are behind a store's diagnosis (owner ask 2026-12-30) ───────────────────────────────────────────────
// The FOB strip and the item list come from different exports, so one can be days older than the other and look current.
// `files` = the store's recent Variance Stat uploads [{ filename, uploadedAt }]. Only a file uploaded BEFORE the rows were
// written can be the one they came from; a just-dropped file still waiting to load is reported separately as `waiting`.
const _endDate = (filename) => { const m = String(filename || '').match(/_(\d{4}-\d{2}-\d{2})_to_(\d{4}-\d{2}-\d{2})/); return m ? { from: m[1], to: m[2] } : null; };
export function diagnosisSources({ period, files = [], variance = [], wasteEntries = [], fobAsOf = null } = {}) {
  const loadedAt = (variance || []).reduce((mx, r) => (r.updatedAt && String(r.updatedAt) > mx ? String(r.updatedAt) : mx), '') || null;
  const inMonth = (files || []).map(f => ({ ..._endDate(f.filename), at: String(f.uploadedAt || '') })).filter(f => f.to && f.to.slice(0, 7) === period)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  const ts = (x) => Date.parse(x);
  const used = loadedAt ? inMonth.find(f => ts(f.at) <= ts(loadedAt)) || null : null;
  const waiting = inMonth.length && inMonth[0] !== used && (!used || inMonth[0].to > used.to) ? inMonth[0].to : null;
  const itemsThrough = used ? used.to : null;
  const wasteThrough = (wasteEntries || []).reduce((mx, e) => (e.periodEnd && e.periodEnd > mx ? e.periodEnd : mx), '') || null;
  const daysBehind = itemsThrough && fobAsOf ? Math.max(0, Math.round((ts(String(fobAsOf).slice(0, 10)) - ts(itemsThrough)) / 86400000)) : 0;
  return { itemsThrough, itemsLoadedAt: loadedAt, waiting, wasteThrough, daysBehind };
}
