// @ts-nocheck
// Parsers for two manual QSRSoft exports that replace retired login pulls (card req-1797520000011):
//   * Reported Product Outage (all stores, one row per outage)  -> qsr_product_outage   (was qsrsoft-product-outage-pull.mjs)
//   * RFM Price Comparison (all stores, WIDE: a store number heads each 3-column block) -> qsr_menu_price_comparison
//     (was qsrsoft-menu-price-comparison-pull.mjs)
// Node-side only (the cron handler and tests import this; the browser never does), so it takes xlsx directly and needs no
// lazy-ready dance. Cells are mapped by column POSITION. No owner values live in this file.
import * as XLSX from 'xlsx';

const pad7 = l => String(parseInt(String(l).replace(/\D/g, ''), 10)).padStart(7, '0');
const num = v => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[$,]/g, '')); return Number.isFinite(n) ? n : null; };
const rowsOf = wb => { const sh = wb && wb.SheetNames && wb.SheetNames[0]; return sh ? XLSX.utils.sheet_to_json(wb.Sheets[sh], { header: 1, defval: '' }) : []; };
const lc = v => String(v == null ? '' : v).trim().toLowerCase();

// "2026-12-02 09:48:08" (naive poll time, kept naive -- see schema-qsr-product-outage.sql) -> same string; Date/serial tolerated.
function ts(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v) ? null : v.toISOString().slice(0, 19).replace('T', ' ');
  const m = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] || '00'}` : null;
}

// ── Reported Product Outage ─────────────────────────────────────────────────────────────────
export function detectProductOutageWorkbook(wb) {
  const h = (rowsOf(wb)[0] || []).map(lc);
  return ['loc', 'menu item #', 'outage timestamp', 'restored timestamp'].every(n => h.includes(n));
}
// One row per (loc, item, outage timestamp). dt = the calendar date of the outage timestamp (what every row in the retired pull's
// table carries: measured dt == date(outage_ts) on all of them). restoredTs null = still out. Exact duplicate keys collapse.
export function parseProductOutage(wb) {
  const raw = rowsOf(wb); if (!raw.length) return [];
  const h = raw[0].map(lc), ix = n => h.indexOf(n);
  const c = { loc: ix('loc'), item: ix('menu item #'), d: ix('description'), fam: ix('family group'), o: ix('outage timestamp'), r: ix('restored timestamp') };
  if (c.loc < 0 || c.item < 0 || c.o < 0) return [];
  const byKey = new Map();
  for (let i = 1; i < raw.length; i++) {
    const r = raw[i];
    const loc = String(r[c.loc]).replace(/\D/g, ''); const item = parseInt(r[c.item], 10); const o = ts(r[c.o]);
    if (!loc || parseInt(loc, 10) <= 0 || !Number.isFinite(item) || !o) continue;
    byKey.set(`${pad7(loc)}|${item}|${o}`, { loc: pad7(loc), dt: o.slice(0, 10), item, outageTs: o, restoredTs: ts(r[c.r]), descr: String(r[c.d] || '').trim() || null, familyGroup: String(r[c.fam] || '').trim() || null });
  }
  return [...byKey.values()];
}

// ── RFM Price Comparison (wide) ─────────────────────────────────────────────────────────────
export function detectRfmPriceWorkbook(wb) {
  const raw = rowsOf(wb);
  return lc(raw[0] && raw[0][0]) === 'group' && lc(raw[1] && raw[1][1]) === 'menu price' && lc(raw[1] && raw[1][2]) === 'delivery price';
}
// Unpivot to one row per (store, item): row 1 carries a store number at the FIRST column of each 3-column block, row 2 labels the
// columns Menu Price / Delivery Price / Delivery Premium, then one row per "<number> - <name>". Snapshot date = the last ISO date
// in the filename. A blank block = the item is not on that store's menu (no row, never a zero). `deliveryPremium` is the file's own
// figure, kept only for reconciliation: the table never stores it (derived; see schema-qsr-menu-price-comparison.sql).
export function parseRfmPriceComparison(wb, filename) {
  const raw = rowsOf(wb); if (raw.length < 3 || !detectRfmPriceWorkbook(wb)) return [];
  const dm = [...String(filename || '').matchAll(/(\d{4}-\d{2}-\d{2})/g)];
  if (!dm.length) return [];
  const snapshotDate = dm[dm.length - 1][1];
  const stores = [];
  for (let c = 1; c < raw[0].length; c++) {
    const v = String(raw[0][c]).trim();
    if (/^\d{3,7}$/.test(v) && lc(raw[1][c]) === 'menu price') stores.push({ c, loc: pad7(v) });
  }
  const out = [];
  for (let i = 2; i < raw.length; i++) {
    const r = raw[i];
    const m = String(r[0] || '').trim().match(/^(\d+)\s*-\s*(.*)$/);
    if (!m) continue;
    for (const s of stores) {
      const menu = num(r[s.c]), del = num(r[s.c + 1]);
      if (menu == null && del == null) continue;
      out.push({ loc: s.loc, snapshotDate, item: parseInt(m[1], 10), itemName: m[2].trim() || null, menuPrice: menu, deliveryPrice: del, deliveryPremium: num(r[s.c + 2]) });
    }
  }
  return out;
}
