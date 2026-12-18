// @ts-nocheck
// One org_config read for everything that asks in the same moment (card req-1797517740001 follow-up, 2026-12-17).
// Startup used to fire org_roles, globally_disabled_panels, review_templates, review_config and locked_projections as
// separate `.eq('key', X).maybeSingle()` requests (0.5-0.9 s each in the measured GM load).  Callers that ask within
// WINDOW_MS of each other now share ONE `.in('key', [...])` select; each still gets exactly the shape maybeSingle()
// returned -- `{ data: { data } | null, error }` -- so no call site changes meaning.
// Grouped per Supabase client (permissions.js/review-engine.js are handed `sb`).  A key listed twice shares one slot.
// Reads only; writes are untouched.  A failed batch hands the SAME error to every waiter (as N failed singles would).
export const ORG_CONFIG_BATCH_WINDOW_MS = 20;
const _pending = new WeakMap(); // sb -> { keys:Map<key,{resolvers}>, timer }

export function orgConfigRead(sb, key) {
  return new Promise(resolve => {
    let slot = _pending.get(sb);
    if (!slot) {
      slot = { waiters: new Map(), timer: null };
      _pending.set(sb, slot);
      slot.timer = setTimeout(() => _flush(sb, slot), ORG_CONFIG_BATCH_WINDOW_MS);
    }
    if (!slot.waiters.has(key)) slot.waiters.set(key, []);
    slot.waiters.get(key).push(resolve);
  });
}

async function _flush(sb, slot) {
  if (_pending.get(sb) === slot) _pending.delete(sb);
  const keys = [...slot.waiters.keys()];
  let res;
  try {
    res = keys.length === 1
      ? await sb.from('org_config').select('key,data').eq('key', keys[0])
      : await sb.from('org_config').select('key,data').in('key', keys);
  } catch (e) { res = { data: null, error: e }; }
  const error = res && res.error ? res.error : null;
  const rows = (res && res.data) || [];
  for (const [key, resolvers] of slot.waiters) {
    // org_config is PK (key, tenant_id): a tenant sees its own rows only (RLS), so first match is the row maybeSingle() read.
    const row = error ? null : rows.find(r => r.key === key) || null;
    for (const r of resolvers) r(error ? { data: null, error } : { data: row ? { data: row.data } : null, error: null });
  }
}
