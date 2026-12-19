// @ts-nocheck
// Card req-1797520000011: Reported Product Outage + RFM Price Comparison manual exports -> the same tables the retired pulls wrote.
// Synthetic fixtures only (no owner values).
import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import * as XLSX from 'xlsx';
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: () => ({}), storage: { from: () => ({}) } }) }));
import { detectProductOutageWorkbook, parseProductOutage, detectRfmPriceWorkbook, parseRfmPriceComparison } from '../parsers/outage-price-export-parse.js';
import { mapProductOutage, mapRfmPrice, writeProductOutage, writeRfmPrice } from '../lib/outage-price-write.js';

const wbOf = aoa => ({ SheetNames: ['S'], Sheets: { S: XLSX.utils.aoa_to_sheet(aoa) } });
const outageWb = () => wbOf([
  ['Loc', 'Menu Item #', 'Description', 'Family Group', 'Outage Timestamp', 'Restored Timestamp'],
  ['3708', '337', 'Sundae', 'Dessert', '2026-12-02 09:48:08', '2026-12-02 21:48:04'],
  ['3708', '337', 'Sundae', 'Dessert', '2026-12-02 09:48:08', '2026-12-02 21:48:04'],   // exact duplicate
  ['3708', '1366', 'Cone', 'Dessert', '2026-12-02 00:48:08', ''],                       // still out; early hour keeps its calendar date
  ['44689', '163', 'Gravy', 'Breakfast Entree', '2026-12-15 06:49:02', '2026-12-15 08:49:02'],
  ['', '', '', '', '', ''],
]);
const STORES = [3708, 5183];
const rfmWb = () => wbOf([
  ['Group', 3708, '', '', 5183, '', ''],
  ['', 'Menu Price', 'Delivery Price', 'Delivery Premium', 'Menu Price', 'Delivery Price', 'Delivery Premium'],
  ['1 - Hamburger', 1.5, 2, 0.3333, 2, 2.5, 0.25],
  ['2 - Double', 2, 3, 0.5, '', '', ''],            // not on 5183's menu
  ['(note)', '', '', '', '', '', ''],
]);

describe('Reported Product Outage', () => {
  it('detects only its own layout', () => { expect(detectProductOutageWorkbook(outageWb())).toBe(true); expect(detectProductOutageWorkbook(rfmWb())).toBe(false); });
  it('pads loc, keys on (loc,item,outage ts), dt = calendar date of the outage, blank restored = still out, duplicates collapse', () => {
    const rows = parseProductOutage(outageWb());
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ loc: '0003708', dt: '2026-12-02', item: 337, outageTs: '2026-12-02 09:48:08', restoredTs: '2026-12-02 21:48:04', familyGroup: 'Dessert' });
    expect(rows[1]).toMatchObject({ item: 1366, dt: '2026-12-02', restoredTs: null });
    expect(rows[2].loc).toBe('0044689');
  });
});

describe('RFM Price Comparison (wide)', () => {
  it('detects only its own layout', () => { expect(detectRfmPriceWorkbook(rfmWb())).toBe(true); expect(detectRfmPriceWorkbook(outageWb())).toBe(false); });
  it('unpivots each 3-column store block; a blank block is no row; snapshot date from the filename; premium reconciles', () => {
    const rows = parseRfmPriceComparison(rfmWb(), 'RFM_Price_Comparison_2026-12-16.xlsx');
    expect(rows).toHaveLength(3);
    expect(rows.every(r => r.snapshotDate === '2026-12-16')).toBe(true);
    expect(rows.find(r => r.loc === '0005183' && r.item === 2)).toBeUndefined();
    expect(rows.find(r => r.loc === '0005183' && r.item === 1)).toMatchObject({ menuPrice: 2, deliveryPrice: 2.5, itemName: 'Hamburger' });
    for (const r of rows) expect(r.deliveryPrice / r.menuPrice - 1).toBeCloseTo(r.deliveryPremium, 3);
  });
  it('no date in the filename -> nothing (never a made-up snapshot date)', () => { expect(parseRfmPriceComparison(rfmWb(), 'RFM_Price_Comparison.xlsx')).toEqual([]); });
});

describe('mappers write real columns only (DDL files)', () => {
  const colsOf = (file, t) => { const body = fs.readFileSync(new URL(`../../supabase/${file}`, import.meta.url), 'utf8').split(`create table if not exists public.${t} (`)[1].split('\n);')[0]; return new Set(body.split('\n').map(l => l.trim().match(/^([a-z_]+)\s+(text|integer|numeric|date|timestamp|timestamptz|uuid)/)).filter(Boolean).map(m => m[1])); };
  const withSource = s => new Set([...s, 'source']); // schema-manual-outage-price-source-2026-12-17.sql
  it('outage', () => { const c = withSource(colsOf('schema-qsr-product-outage.sql', 'qsr_product_outage')); for (const k of Object.keys(mapProductOutage(parseProductOutage(outageWb())[0]))) expect(c.has(k), k).toBe(true); });
  it('price (and leaves eat-in/take-out/family untouched)', () => {
    const c = withSource(colsOf('schema-qsr-menu-price-comparison.sql', 'qsr_menu_price_comparison'));
    const m = mapRfmPrice(parseRfmPriceComparison(rfmWb(), 'x_2026-12-16.xlsx')[0]);
    for (const k of Object.keys(m)) expect(c.has(k), k).toBe(true);
    expect(m).not.toHaveProperty('price_eatin'); expect(m).not.toHaveProperty('family_group');
  });
});

function fakeClient(seed = {}) {
  const T = { qsr_product_outage: [], qsr_menu_price_comparison: [], ...seed };
  const keys = { qsr_product_outage: ['loc', 'dt', 'item', 'outage_ts'], qsr_menu_price_comparison: ['loc', 'dt', 'item'] };
  return { T, from(t) {
    const f = []; let del = false, rg = null;
    const q = {
      select() { return q; }, eq(c, v) { f.push(r => String(r[c]) === String(v)); return q; },
      gte(c, v) { f.push(r => String(r[c]) >= String(v)); return q; }, lte(c, v) { f.push(r => String(r[c]) <= String(v)); return q; },
      not(c, op) { f.push(r => r[c] != null); return q; }, range(a, b) { rg = [a, b]; return q; }, delete() { del = true; return q; },
      upsert(rows, { onConflict }) { const ks = onConflict.split(','); for (const r of rows) { const i = T[t].findIndex(x => ks.every(k => String(x[k]) === String(r[k]))); if (i >= 0) T[t][i] = { ...T[t][i], ...r }; else T[t].push({ ...r }); } return Promise.resolve({ error: null }); },
      then(res, rej) { let rows = T[t].filter(r => f.every(fn => fn(r))); if (del) { T[t] = T[t].filter(r => !rows.includes(r)); return Promise.resolve({ error: null }).then(res, rej); } if (rg) rows = rows.slice(rg[0], rg[1] + 1); return Promise.resolve({ data: rows, error: null }).then(res, rej); },
    }; return q;
  } };
}

describe('writers', () => {
  it('outage: re-upload upserts (no duplicates); a later file closes an open row', async () => {
    const c = fakeClient();
    const open = parseProductOutage(outageWb()).map(r => ({ ...r, restoredTs: null }));
    await writeProductOutage(c, open.map(mapProductOutage)); await writeProductOutage(c, open.map(mapProductOutage));
    expect(c.T.qsr_product_outage).toHaveLength(3);
    await writeProductOutage(c, parseProductOutage(outageWb()).map(mapProductOutage));
    expect(c.T.qsr_product_outage.find(r => r.item === 337).restored_ts).toBe('2026-12-02 21:48:04');
    expect(c.T.qsr_product_outage.every(r => r.source === 'manual')).toBe(true);
  });
  it('outage: a stale file (still open) never re-opens a restored row', async () => {
    const c = fakeClient();
    await writeProductOutage(c, parseProductOutage(outageWb()).map(mapProductOutage));
    const stale = parseProductOutage(outageWb()).map(r => ({ ...r, restoredTs: null }));
    const r = await writeProductOutage(c, stale.map(mapProductOutage));
    expect(r.skippedReopen).toBeGreaterThan(0);
    expect(c.T.qsr_product_outage.find(x => x.item === 337).restored_ts).toBe('2026-12-02 21:48:04');
  });
  it('price: replaces a store-date as a set, keeps an existing row\'s eat-in/take-out, never prunes an auto row', async () => {
    const c = fakeClient({ qsr_menu_price_comparison: [
      { loc: '0003708', dt: '2026-12-16', item: 1, price: 9, price_eatin: 9, price_takeout: 9, source: 'auto' },
      { loc: '0003708', dt: '2026-12-16', item: 77, price: 1, source: 'manual' },     // manual row the new file no longer carries
      { loc: '0003708', dt: '2026-12-16', item: 78, price: 1, source: 'auto' },
    ] });
    const rows = parseRfmPriceComparison(rfmWb(), 'RFM_Price_Comparison_2026-12-16.xlsx').map(mapRfmPrice);
    const r = await writeRfmPrice(c, rows); await writeRfmPrice(c, rows);
    const t = c.T.qsr_menu_price_comparison;
    expect(r.pruned).toBe(1);
    expect(t.find(x => x.item === 77)).toBeUndefined(); expect(t.find(x => x.item === 78)).toBeTruthy();
    expect(t.find(x => x.loc === '0003708' && x.item === 1)).toMatchObject({ price: 1.5, price_delivery: 2, price_eatin: 9, source: 'manual' });
    expect(t.filter(x => x.loc === '0005183')).toHaveLength(1);
  });
});

describe('routing', () => {
  const src = fs.readFileSync(new URL('../../supabase/functions/ingest-report/index.ts', import.meta.url), 'utf8');
  const detect = new Function(`${src.slice(src.indexOf('function detectReportType'), src.indexOf('function contentTypeFromFilename')).replace(/: string/g, '')}; return detectReportType;`)();
  it.each([
    ['Reported_Product_Outage_2026-12-01_to_2026-12-16.xlsx', 'product-outage-manual'],
    ['RFM_Price_Comparison_2026-12-16.xlsx', 'rfm-price-manual'],
    ['03708_Inventory_Summary_and_Usage_2026-12-01_to_2026-12-17.xlsx', 'inventory'],
    ['03708_Raw_Item_2026-12-01_to_2026-12-17.xlsx', 'raw-item-manual'],
    ['03708_Ledger_December_2026_2026-12-01_to_2026-12-16.xlsx', 'purchase-ledger'],
  ])('%s -> %s', (fn, t) => { expect(detect(fn)).toBe(t); });
  it('HANDLERS + Data Manager detectType carry both new types', async () => {
    vi.resetModules(); vi.stubEnv('VITE_SUPABASE_URL', 'https://fake.supabase.test'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake');
    const m = await import('../../scripts/qsrsoft-email-parse.mjs');
    expect(typeof m.HANDLERS['product-outage-manual'].write).toBe('function'); expect(typeof m.HANDLERS['rfm-price-manual'].write).toBe('function');
    const c = fakeClient(); const h = m.HANDLERS['rfm-price-manual'];
    const out = await h.write(c, h.parse(rfmWb(), 'RFM_Price_Comparison_2026-12-16.xlsx').map(h.map), {});
    expect(out.saved).toBe(3);
    const { detectType } = await import('../parsers/index.js');
    expect(detectType('Reported_Product_Outage_2026-12-01_to_2026-12-16.xlsx', null).type).toBe('product-outage-manual');
    expect(detectType('RFM_Price_Comparison_2026-12-16.xlsx', null).type).toBe('rfm-price-manual');
    vi.unstubAllEnvs();
  });
});
