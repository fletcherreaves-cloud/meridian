// @ts-nocheck
// Reads for the speed picks (one move a day, step 2, 2027-01-01). The database only answers the developer login; anyone else gets
// no rows. Saved by scripts/lib/speed-rush-pull.mjs each morning.
import { supabase } from './supabase.js';

const TENANT = '00000000-0000-0000-0000-000000000001';
const DAYS_SHOWN = 14;

// Each store's newest saved answer. { on, picks: [...], newest: 'YYYY-MM-DD' | null, error }
export async function loadSpeedPicks(todayISO) {
  const none = { on: false, picks: [], newest: null, error: null };
  if (!supabase) return { ...none, error: 'Not connected' };
  const from = new Date(`${todayISO}T00:00:00Z`); from.setUTCDate(from.getUTCDate() - DAYS_SHOWN);
  const [sw, rows] = await Promise.all([
    supabase.from('one_move_settings').select('enabled').eq('tenant_id', TENANT).limit(1),
    supabase.from('one_move_picks').select('loc, pick_date, status, rush, seconds, target, weeks, numbers')
      .eq('kind', 'speed').gte('pick_date', from.toISOString().slice(0, 10)).order('pick_date', { ascending: false }).order('loc').limit(600),
  ]);
  const error = sw.error || rows.error;
  if (error) return { ...none, error: error.message };
  const by = new Map();
  for (const r of rows.data || []) if (!by.has(r.loc)) by.set(r.loc, r);
  const picks = [...by.values()];
  return { on: sw.data?.[0]?.enabled === true, known: !!sw.data?.length, picks, newest: picks.reduce((m, p) => (!m || p.pick_date > m ? p.pick_date : m), null), error: null };
}

export async function setSpeedPicksOn(enabled) {
  if (!supabase) return { error: 'Not connected' };
  const { data, error } = await supabase.from('one_move_settings').update({ enabled: !!enabled, updated_at: new Date().toISOString() }).eq('tenant_id', TENANT).select('enabled');
  if (error) return { error: error.message };
  return { error: data?.length ? null : 'Nothing was changed' };
}
