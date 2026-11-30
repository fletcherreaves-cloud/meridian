// @ts-nocheck
// loadQsrMcpTimeSliceSummary / loadQsrMcpServiceTimeStats (src/lib/supabase.js) — new loaders
// for the QSRSoft Native MCP Server panel-wiring pass (2026-11-30), following
// loadLifeLenzDar's exact convention: loc stripped of its zero-padding, snake_case DB columns
// mapped to camelCase, and a `.date` Date object added alongside the raw `dt` string (required
// by metric-source.js's per-source index — see the loader's own comment). Same loc-padding bug
// class dispatch-hme-squadle-loc-padding-2026-11-13.test.js already caught twice this repo.
import { describe, it, expect, vi } from 'vitest';

vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'fake-key');

// Real supabase-js query builders are chainable AND thenable regardless of call order — e.g.
// `.range()` can be called before `.gte()`, same as this repo's own loadLifeLenzDar/loadQsrMcp*
// loaders do, with the request only firing once the whole chain is awaited. This mock mirrors
// that: every method returns the same chainable object, which also resolves like a promise.
function chain(rows) {
  const q = {
    select: () => q, gte: () => q, lte: () => q, in: () => q, gt: () => q, order: () => q,
    range: () => q,
    then: (resolve) => resolve({ data: rows, error: null }),
  };
  return q;
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { getUser: () => Promise.resolve({ data: { user: { id: 'u1' } } }) },
    from: (table) => {
      if (table === 'qsr_mcp_time_slice_summary') {
        return chain([{
          loc: '0003708', dt: '2026-11-28', stw_gc: 500, all_net_sales: 12000.5,
          avg_check: 24.0, product_sales: 11900.1, oepe: 220.1, oepe_no_park: 180.4, r2p: 90.2,
          kvs_time_per_tran: 30.5, total_dt_sales: 8000, total_dt_transactions: 300,
          dt_avg_check: 26.6, total_instore_sales: 3900.5, total_instore_transactions: 200,
          kiosk_all_net_sales: 500, kiosk_avg_check: 10, delivery_all_net_sales: 300,
          delivery_avg_check: 20, mop_all_net_sales: 200, fc_all_net_sales: 100,
          dt_all_net_sales: 8000, dt_transactions: 300, instore_all_net_sales: 3900.5,
          instore_transactions: 200, updated_at: '2026-11-29T05:00:00Z',
        }]);
      }
      if (table === 'qsr_mcp_service_time_stats') {
        return chain([{
          loc: '0003708', dt: '2026-11-28', total_dt_transactions: 300, ctp: 15.2,
          oepe: 220.1, oepe_no_park: 180.4, dt_ttl: 220.1, dt_order_time: 30,
          dt_line_time: 100, dt_win1_time: 20, dt_win2_time: 20, dt_parked_car_time: 300,
          dt_parked_trans: 5, dt_pct_pull_forward: 0.12, exp_transactions: 290, r2p: 90.2,
          kiosk_r2p: 85, fc_r2p: 80, exp_order_time: 25, exp_ttl: 90.2, kvs_transactions: 290,
          kvs_items: 700, kvs_items_per_tran: 2.4, kvs_time_per_tran: 30.5,
          kvs_time_per_item: 12.7, healthy_use_pct: 0.95, mfy1_transactions: 150,
          mfy1_items: 300, mfy1_items_per_order: 2.0, mfy1_time_per_order: 40,
          mfy1_time_per_item: 20, mfy2_transactions: 140, mfy2_items: 280,
          mfy2_items_per_order: 2.0, mfy2_time_per_order: 42, mfy2_time_per_item: 21,
          bev_trans: 80, bev_order_time: 10, bev_run_time: 15, bev_ttl: 25,
          updated_at: '2026-11-29T05:00:00Z',
        }]);
      }
      return chain([]);
    },
  }),
}));

const { loadQsrMcpTimeSliceSummary, loadQsrMcpServiceTimeStats } = await import('../lib/supabase.js');

describe('loadQsrMcpTimeSliceSummary', () => {
  it('strips loc padding, maps fields to camelCase, and adds a real Date `.date`', async () => {
    const rows = await loadQsrMcpTimeSliceSummary({ daysBack: 45 });
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.loc).toBe('3708');
    expect(r.dt).toBe('2026-11-28');
    expect(r.date).toBeInstanceOf(Date);
    expect(r.date.toISOString().slice(0, 10)).toBe('2026-11-28');
    expect(r.allNetSales).toBe(12000.5);
    expect(r.oepe).toBe(220.1);
    expect(r.oepeNoPark).toBe(180.4);
    expect(r.updatedAt).toBe('2026-11-29T05:00:00Z');
  });
});

describe('loadQsrMcpServiceTimeStats', () => {
  it('strips loc padding, maps fields to camelCase, and adds a real Date `.date`', async () => {
    const rows = await loadQsrMcpServiceTimeStats({ daysBack: 45 });
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.loc).toBe('3708');
    expect(r.date).toBeInstanceOf(Date);
    // The field-naming trap this pass had to resolve: MCP's own `oepe` is the WITH-park value,
    // `oepe_no_park` is the one that matches Meridian's existing no-park `oepe` metric.
    expect(r.oepe).toBe(220.1);
    expect(r.oepeNoPark).toBe(180.4);
    expect(r.r2p).toBe(90.2);
    expect(r.kvsTimePerTran).toBe(30.5);
  });
});
