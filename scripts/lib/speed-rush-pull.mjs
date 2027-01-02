// Speed by rush + this morning's saved picks (one move a day, step 2, 2027-01-01). Called by scripts/qsrsoft-mcp-pull.mjs with
// the access token it already has, after that job has saved its daily totals. Never a job of its own: the sign-in token changes
// on every use, so two jobs would lock each other out.
import { RUSHES, RULE_VERSION, isoAdd, missingRushes, mondayOf, normalWeeks, pickSpeed, whatGrows } from '../../src/engine/speed-pick.js';
import { centralHour } from './count-window.mjs';

const TENANT = '00000000-0000-0000-0000-000000000001';
const FIELDS = [
  ['cars', 'totalDriveThruTransactions', 'DT GCs'],
  ['seconds', 'OEPENoPark', 'OEPE W/O Parked'],
  ['seconds_total', 'OEPE', 'OEPE'],
  ['line_time', 'dtLineTime', 'DT Line Time'],
  ['win1_time', 'dtWin1Time', 'DT Win1 Time'],
  ['win2_time', 'dtWin2Time', 'DT Win2 Time'],
  ['parked_cars', 'dtParkedTrans', 'DT Parked Count'],
];
const RUSH_BY_SLICE = Object.fromEntries(Object.entries(RUSHES).map(([id, r]) => [r.slice, Number(id)]));
const nsn7 = n => String(n).padStart(7, '0');
const num = v => (v == null || v === '' || v === 'null' || Number.isNaN(Number(v)) ? null : Number(v));

// The report comes back as text with the vendor's own column names, in the vendor's order. `date` is the first day of the row's
// range ("2026-12-21" or "2026-12-21 - 2026-12-27"). Rows with no cars are left out: closed, or not ready yet.
export function parseRushCsv(text) {
  const lines = String(text || '').split('\n').map(l => l.trim());
  const at = lines.findIndex(l => l.startsWith('Date,Loc,Time Slice,'));
  if (at < 0) return [];
  const head = lines[at].split(',').map(s => s.trim());
  const missing = FIELDS.filter(([, , label]) => !head.includes(label)).map(f => f[2]);
  if (missing.length) throw new Error(`speed by rush: the report is missing ${missing.join(', ')}`);
  const out = [];
  for (const l of lines.slice(at + 1)) {
    const c = l.split(',').map(s => s.trim());
    const rush = RUSH_BY_SLICE[c[2]];
    if (c.length !== head.length || !/^\d{4}-\d{2}-\d{2}/.test(c[0]) || !rush) continue;
    const row = { loc: nsn7(c[1]), date: c[0].slice(0, 10), rush };
    for (const [col, , label] of FIELDS) row[col] = num(c[head.indexOf(label)]);
    if (row.cars > 0 && row.seconds > 0) out.push(row);
  }
  return out;
}

async function ask(callTool, token, startDate, endDate, dateAggregation) {
  const res = await callTool(token, 'post_queryReport', {
    reportId: 'serviceTimeStatsReport', startDate, endDate, dateAggregation, timeSegment: 'peaks', segmentBy: 'peaks',
    fields: FIELDS.map(f => f[1]).join(','),
  });
  return parseRushCsv(res?.content?.[0]?.text ?? res?.text ?? '');
}

async function save(db, table, rows, key) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + 500).map(r => ({ tenant_id: TENANT, updated_at: new Date().toISOString(), ...r })), { onConflict: key });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  return rows.length;
}

export async function isOn(db) {
  const { data, error } = await db.from('one_move_settings').select('enabled').eq('tenant_id', TENANT).limit(1);
  if (error) { console.warn('[speed-pick] switch not readable:', error.message); return false; }
  return data?.[0]?.enabled === true;
}

// Full weeks wanted: whole Mondays from `weeksBack` weeks before the last closed day's week, up to the last finished week.
export function rushRange(lastClosedISO, weeksBack) {
  const thisMonday = mondayOf(lastClosedISO);
  const lastSunday = isoAdd(lastClosedISO, 1) === isoAdd(thisMonday, 7) ? lastClosedISO : isoAdd(thisMonday, -1);
  return { start: isoAdd(mondayOf(lastSunday), -7 * (weeksBack - 1)), lastSunday };
}

export async function pullRushes({ db, callTool, token, lastClosedISO, weeksBack = 2 }) {
  const { start, lastSunday } = rushRange(lastClosedISO, weeksBack);
  const [days, weeks] = [await ask(callTool, token, start, lastClosedISO, 'daily'), await ask(callTool, token, start, lastSunday, 'weekly')];
  const nDays = await save(db, 'speed_rush_days', days.map(({ date, ...r }) => ({ ...r, dt: date })), 'loc,dt,rush');
  const nWeeks = await save(db, 'speed_rush_weeks', weeks.map(({ date, ...r }) => ({ ...r, week_start: date })), 'loc,week_start,rush');
  return { days: nDays, weeks: nWeeks };
}

async function readAll(make) {
  const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await make().range(i, i + 999);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

// Every store's answer for one morning. Pure: rows in, answers out.
export function picksFor({ asOf, dayRows, weekRows, targets, previous = {} }) {
  const weeks = {}, count = {}, days = {}, anyone = new Set();
  for (const r of weekRows) ((weeks[r.loc] ||= {})[r.week_start] ||= {})[r.rush] = { cars: r.cars, seconds: r.seconds, line: r.line_time, win1: r.win1_time, win2: r.win2_time };
  for (const r of dayRows) if (r.cars > 0) { const m = mondayOf(r.dt); ((count[r.loc] ||= {})[m] ||= new Set()).add(`${r.dt}|${r.rush}`); anyone.add(`${r.dt}|${r.rush}`);
    (((days[r.loc] ||= {})[r.rush] ||= {})[m] ||= []).push({ cars: r.cars, seconds: r.seconds, line: r.line_time, win1: r.win1_time, win2: r.win2_time }); }
  const out = {};
  for (const loc of Object.keys(targets)) {
    const whole = new Set(Object.entries(count[loc] || {}).filter(([, s]) => s.size === 21).map(([m]) => m));
    const p = pickSpeed({ asOf, weeks: weeks[loc] || {}, whole, targets: targets[loc], previous: previous[loc] ?? null });
    for (const [rush, x] of Object.entries(p.rushes || {})) x.grows = whatGrows(p.weeks.flatMap(m => days[loc]?.[rush]?.[m] || []));
    const missing = p.status === 'late' ? missingRushes({ asOf, monday: p.weeks[0], have: count[loc]?.[p.weeks[0]] || new Set(), anyone }) : [];
    out[loc] = missing.length ? { status: 'nothing', reason: 'day-missing', rush: null, weeks: p.weeks, missing } : p;
  }
  return out;
}

const round1 = v => (v == null ? null : Math.round(v * 10) / 10);
export function pickRow(loc, asOf, p) {
  const numbers = { reason: p.reason, ...(p.missing ? { missing: p.missing } : {}) };
  for (const [r, x] of Object.entries(p.rushes || {})) {
    numbers[r] = { cars: x.cars, seconds: round1(x.seconds), target: x.target, over: round1(x.over), cost: Math.round(x.cost),
      parts: { line: round1(x.parts.line), win1: round1(x.parts.win1), win2: round1(x.parts.win2) },
      grows: x.grows ? { ...x.grows, slow: round1(x.grows.slow), fast: round1(x.grows.fast) } : null,
      weekly: x.weekly.map(w => ({ week: w.week, cars: w.cars, seconds: round1(w.seconds) })) };
  }
  return { tenant_id: TENANT, kind: 'speed', loc, pick_date: asOf, status: p.status, rush: p.rush, seconds: round1(p.seconds), target: p.target ?? null, weeks: p.weeks || [], numbers, rule_version: RULE_VERSION };
}

export async function savePicks({ db, asOf, stores }) {
  const from = normalWeeks(asOf).at(-1);
  const [dayRows, weekRows, tg, prev] = await Promise.all([
    readAll(() => db.from('speed_rush_days').select('loc, dt, rush, cars, seconds, line_time, win1_time, win2_time').gte('dt', from).order('dt').order('loc').order('rush')),
    readAll(() => db.from('speed_rush_weeks').select('loc, week_start, rush, cars, seconds, line_time, win1_time, win2_time').gte('week_start', from).order('week_start').order('loc').order('rush')),
    db.from('yearly_targets').select('loc, oepe_pk1, oepe_pk2, oepe_pk3').eq('year', Number(asOf.slice(0, 4))),
    readAll(() => db.from('one_move_picks').select('loc, pick_date, status, rush, reason:numbers->>reason').eq('kind', 'speed').lte('pick_date', asOf).gte('pick_date', isoAdd(asOf, -21)).order('pick_date').order('loc')),
  ]);
  if (tg.error) throw new Error(`targets: ${tg.error.message}`);
  const active = new Set(stores), targets = {}, previous = {}, done = new Set();
  for (const t of tg.data) if (active.has(nsn7(t.loc))) targets[nsn7(t.loc)] = { 1: t.oepe_pk1, 2: t.oepe_pk2, 3: t.oepe_pk3 };
  for (const p of prev) { if (p.pick_date === asOf) done.add(p.loc); else if (p.reason !== 'day-missing') previous[p.loc] = p.status === 'pick' ? p.rush : null; }
  const all = picksFor({ asOf, dayRows, weekRows, targets, previous });
  const late = Object.keys(all).filter(l => all[l].status === 'late');
  const rows = Object.entries(all).filter(([l, p]) => p.status !== 'late' && !done.has(l)).map(([l, p]) => pickRow(l, asOf, p));
  if (rows.length) {
    const { error } = await db.from('one_move_picks').upsert(rows, { onConflict: 'kind,loc,pick_date', ignoreDuplicates: true });
    if (error) throw new Error(`one_move_picks: ${error.message}`);
  }
  return { saved: rows.length, already: done.size, late };
}

// Stores whose numbers for the last closed day are in but whose rushes are not, so the hourly look-back asks again. Only in the
// morning: the report is usually in by 6 AM Central, and a store that closed early never fills in, so later tries ask for nothing.
export const ASK_AGAIN = [4, 11];
export async function lateRushStores(db, lastClosedISO, reported, now = new Date()) {
  const hour = centralHour(now);
  if (hour < ASK_AGAIN[0] || hour >= ASK_AGAIN[1]) return [];
  if (!reported.length || !(await isOn(db))) return [];
  const { data, error } = await db.from('speed_rush_days').select('loc').eq('dt', lastClosedISO);
  if (error) { console.warn('[speed-pick] could not check the rushes:', error.message); return []; }
  const n = {};
  for (const r of data) n[r.loc] = (n[r.loc] || 0) + 1;
  return reported.filter(l => (n[l] || 0) < 3);
}
