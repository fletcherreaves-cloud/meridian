// @ts-nocheck
// Reads for the Speed report (2027-01-02). Read only. The database answers the speed tables for the developer login only.
import { supabase } from './supabase.js';
import { loadSpeedPicks } from './speed-pick-data.js';
import { isoAdd } from '../engine/speed-pick.js';

const COLS = 'loc, week_start, rush, cars, seconds, parked_cars', PAGE = 1000, BACK = 130, YEAR = 364;

async function readWeeks(table, from, to) {
  const out = [];
  for (let i = 0; ; i++) {
    const { data, error } = await supabase.from(table).select(COLS).gte('week_start', from).lte('week_start', to).order('week_start').order('loc').order('rush').range(i * PAGE, i * PAGE + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if ((data || []).length < PAGE) return out;
  }
}

// { picks, newest, weeks, history, lost, targets, error }. Without the earlier weeks the report still stands. `lost` says the read
// failed, so a store is not called too new when the history simply didn't load.
export async function loadSpeedReport(todayISO) {
  if (!supabase) return { error: 'Not connected' };
  const from = isoAdd(todayISO, -BACK), span = [[from, todayISO], [isoAdd(from, -YEAR), isoAdd(todayISO, -YEAR)]];
  const both = t => Promise.all(span.map(([a, b]) => readWeeks(t, a, b))).then(x => x.flat());
  const [p, weeks, earlier, tg] = await Promise.all([
    loadSpeedPicks(todayISO), both('speed_rush_weeks'), both('speed_rush_history').catch(() => null),
    supabase.from('yearly_targets').select('loc, oepe_pk1, oepe_pk2, oepe_pk3').eq('year', Number(todayISO.slice(0, 4))).limit(200),
  ]);
  if (p.error) return { error: p.error };
  const targets = {};
  for (const t of tg.data || []) targets[String(t.loc).padStart(7, '0')] = { 1: Number(t.oepe_pk1), 2: Number(t.oepe_pk2), 3: Number(t.oepe_pk3) };
  return { picks: p.picks, newest: p.newest, weeks, history: earlier || [], lost: !earlier, targets, error: null };
}

const CENTRAL = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' });
// The days behind one store: speed by day and rush, and people against what the guests needed by hour. Asked for when a square is opened.
export async function loadStoreDays(loc, weeks) {
  if (!supabase || !weeks.length) return { days: [], hours: [] };
  const from = weeks[0], to = isoAdd(weeks.at(-1), 6);
  const [d, l] = await Promise.all([
    supabase.from('speed_rush_days').select('loc, dt, rush, cars, seconds, line_time, win1_time, win2_time').eq('loc', loc).gte('dt', from).lte('dt', to).limit(PAGE),
    supabase.from('lifelenz_dar').select('dt, start_time, missing_actuals, total_hours_ideal_variation').eq('loc', loc).gte('dt', from).lte('dt', to).order('start_time').limit(PAGE),
  ]);
  if (d.error) throw new Error(d.error.message);
  return {
    days: d.data || [],
    hours: (l.data || []).map(x => ({ dt: x.dt, hour: Number(CENTRAL.format(new Date(x.start_time))), missing: !!x.missing_actuals, diff: x.total_hours_ideal_variation == null ? null : Number(x.total_hours_ideal_variation) })),
  };
}
