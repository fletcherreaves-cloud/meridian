// @ts-nocheck
// Writers for the manual Reported Product Outage and RFM Price Comparison exports (card req-1797520000011). They write the SAME
// tables, with the SAME keys, the retired login pulls wrote (qsr_product_outage, qsr_menu_price_comparison), tagged source='manual',
// so no loader or panel changes. Pure: take a supabase-js-shaped client; the cron handler and the tests run this same code.
const now = () => new Date().toISOString();

export function mapProductOutage(r) {
  return { loc: r.loc, dt: r.dt, item: r.item, outage_ts: r.outageTs, restored_ts: r.restoredTs, descr: r.descr, family_group: r.familyGroup, source: 'manual', updated_at: now() };
}
// price_eatin / price_takeout / family_group are DELIBERATELY absent: the RFM export has no such columns, and a PostgREST upsert only
// sets the columns present in the payload, so a row the old pull already wrote for the same (loc,dt,item) keeps them.
export function mapRfmPrice(r) {
  return { loc: r.loc, dt: r.snapshotDate, item: r.item, descr: r.itemName, price: r.menuPrice, price_delivery: r.deliveryPrice, source: 'manual', updated_at: now() };
}

async function pageAll(build, size = 1000) {
  const out = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await build().range(from, from + size - 1);
    if (error) return { error, data: out };
    out.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return { data: out };
}
async function upsertChunks(client, table, rows, onConflict, errors) {
  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const slice = rows.slice(i, i + 500);
    const { error } = await client.from(table).upsert(slice, { onConflict });
    if (error) errors.push(`${table} upsert: ${error.message}`); else saved += slice.length;
  }
  return saved;
}

// Outage events upsert on (loc, dt, item, outage_ts): a later export that carries the restore time closes a row an earlier one left
// open. A STALE export (item still out) re-dropped after a newer one must not re-open a restored row, so an incoming open row is
// skipped when the stored row already has a restored_ts.
export async function writeProductOutage(client, mapped) {
  const errors = []; let skippedReopen = 0;
  const rows = (mapped || []).filter(r => r.loc && r.dt && r.item != null && r.outage_ts);
  if (!rows.length) return { saved: 0, skippedReopen, errors };
  const dts = rows.map(r => r.dt).sort();
  const ex = await pageAll(() => client.from('qsr_product_outage').select('loc,dt,item,outage_ts,restored_ts').gte('dt', dts[0]).lte('dt', dts[dts.length - 1]).not('restored_ts', 'is', null));
  if (ex.error) errors.push(`qsr_product_outage read: ${ex.error.message}`);
  const closed = new Set((ex.data || []).map(e => `${e.loc}|${e.dt}|${e.item}|${String(e.outage_ts).replace('T', ' ').slice(0, 19)}`));
  const keep = rows.filter(r => { const reopen = !r.restored_ts && closed.has(`${r.loc}|${r.dt}|${r.item}|${r.outage_ts}`); if (reopen) skippedReopen++; return !reopen; });
  const saved = await upsertChunks(client, 'qsr_product_outage', keep, 'loc,dt,item,outage_ts', errors);
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { saved, skippedReopen, errors };
}

// A price-book snapshot is the whole truth for (loc, snapshot date): upsert, then prune that store-date's MANUAL rows the file no longer
// carries (never an 'auto' row, never behind a failed upsert).
export async function writeRfmPrice(client, mapped) {
  const errors = []; let pruned = 0;
  const rows = (mapped || []).filter(r => r.loc && r.dt && r.item != null && (r.price != null || r.price_delivery != null));
  const saved = await upsertChunks(client, 'qsr_menu_price_comparison', rows, 'loc,dt,item', errors);
  if (!errors.length) {
    const groups = new Map();
    for (const r of rows) { const k = `${r.loc}|${r.dt}`; (groups.get(k) || groups.set(k, { loc: r.loc, dt: r.dt, items: new Set() }).get(k)).items.add(r.item); }
    for (const g of groups.values()) {
      const ex = await pageAll(() => client.from('qsr_menu_price_comparison').select('item').eq('loc', g.loc).eq('dt', g.dt).eq('source', 'manual'));
      if (ex.error) { errors.push(`qsr_menu_price_comparison read: ${ex.error.message}`); continue; }
      for (const e of ex.data || []) {
        if (g.items.has(e.item)) continue;
        const { error } = await client.from('qsr_menu_price_comparison').delete().eq('loc', g.loc).eq('dt', g.dt).eq('item', e.item).eq('source', 'manual');
        if (error) errors.push(`qsr_menu_price_comparison prune: ${error.message}`); else pruned++;
      }
    }
  }
  for (const e of errors) console.error(`  ✗ ${e}`);
  return { saved, pruned, errors };
}
