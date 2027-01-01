// @ts-nocheck
// Numbers typed into the EOM Supervisor Summary's yellow cells, one saved record per month: { store: { field: value } }.
const keyFor = (year, month) => `eom_manual_${year}_${month}`;

export async function loadTypedCells(supabase, year, month) {
  if (!supabase) return null;
  try {
    const { data } = await supabase.from('org_config').select('data').eq('key', keyFor(year, month)).maybeSingle();
    return data?.data || null;
  } catch { return null; }
}

// Adds one cell to what is saved now, so two people working different stores do not overwrite each other. Resolves 'saved', 'denied'
// (this person may not save here) or 'failed'.
// (Until 2027-01-01 the save threw before anything reached the cloud: a Supabase query has .then but no .catch.)
export async function saveTypedCell(supabase, year, month, loc, field, value) {
  try {
    const key = keyFor(year, month);
    const cur = await supabase.from('org_config').select('data').eq('key', key).maybeSingle();
    if (cur?.error) throw cur.error;
    const all = cur?.data?.data || {};
    const next = { ...all, [loc]: { ...(all[loc] || {}), [field]: value } };
    const { error } = await supabase.from('org_config').upsert({ key, data: next }, { onConflict: 'key,tenant_id' });
    if (error) throw error;
    return 'saved';
  } catch (e) {
    console.warn('[eom] typed number not saved to the cloud:', e?.message || e);
    return e?.code === '42501' ? 'denied' : 'failed';
  }
}
