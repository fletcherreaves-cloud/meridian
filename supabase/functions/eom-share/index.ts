// Meridian — EOM Share edge function (Phase 1: opaque, scoped, read-only, no-login access).
// A share token maps to ONE store's EOM report snapshot for ONE period. This function is the ONLY
// public reader — it validates the token server-side (service role), so a token can only ever return
// its own row (no anon RLS / no table enumeration). Read-only except a single "acknowledge" write-back.
//
// Routes (token in the JSON body or ?token= query):
//   { token }                        → the report (also bumps view_count / last_viewed_at)
//   { token, action:"acknowledge", note? } → marks acknowledged_at (the "I've reviewed this" tap)
//
// Deploy: supabase functions deploy eom-share --no-verify-jwt   (public, so no JWT)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { periodRange, wasteEntryRows, transferRows, rawItemRows, reportFobRows, reportSalesRows } from './live-rows.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// This month's monthly_targets override for one store's FOB components (2026-08-30 fix). The
// client's DEFAULT_TARGETS (src/constants.js) is a hardcoded snapshot baked into the JS bundle --
// it never reflects a fresh monthly workbook upload, so a share-link viewer was seeing a stale
// target whenever the owner had since overridden it (found live: Tishomingo's real August FOB
// target is 3.95%, this was showing a stale 4.00% seed). `monthly_targets.loc` is stored UNPADDED
// (measured 2026-08-30 -- unlike qsr_fob/qsr_onhand/etc, which are zero-padded), so `link.loc`
// needs no padding here, unlike the `refresh` action's other 7 table queries above. Mirrors the
// exact field list scripts/qsrsoft-onhand-pull.mjs's resolveFobTargets() already uses for the
// EOM Digest email pipeline -- monthly_targets only (not the full 4-tier company/state/patch/store
// cascade review-engine.js's mergedTargetsForLocMonth resolves; that tier isn't editable mid-month
// the way monthly_targets is, and pulling review-engine.js's heavier transitive graph into this
// function for it was already judged out of scope once before, dispatch #213/v5.255).
async function fetchMonthlyTargetOverride(sb: ReturnType<typeof createClient>, loc: string, period: string) {
  const [year, month] = period.split('-').map(Number);
  if (!year || !month) return null;
  const { data } = await sb.from('monthly_targets').select('*').eq('loc', loc).eq('year', year).eq('month', month).maybeSingle();
  if (!data) return null;
  const t: Record<string, number> = {};
  if (data.comp_waste_pct != null) t.tCompWaste = data.comp_waste_pct;
  if (data.raw_waste_pct  != null) t.tRawWaste  = data.raw_waste_pct;
  if (data.condiment_pct  != null) t.tCondiment = data.condiment_pct;
  if (data.emp_food_pct   != null) t.tEmpFood   = data.emp_food_pct;
  if (data.stat_loss_pct  != null) t.tStatLoss  = data.stat_loss_pct;
  if (data.unex_diff_pct  != null) t.tUnex      = data.unex_diff_pct;
  if (data.fob_target_pct != null) t.tFOBTarget = data.fob_target_pct;
  return Object.keys(t).length ? t : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
    let token = new URL(req.url).searchParams.get('token') || '';
    let action = ''; let note = '';
    if (req.method === 'POST') {
      const b = await req.json().catch(() => ({}));
      token = b.token || token; action = b.action || ''; note = (b.note || '').toString().slice(0, 500);
    }
    if (!UUID_RE.test(token)) return json({ error: 'invalid link' }, 400);

    const { data: link, error } = await sb.from('eom_share_links').select('*').eq('token', token).maybeSingle();
    if (error) return json({ error: 'lookup failed' }, 500);
    if (!link) return json({ error: 'This link was not found.' }, 404);
    if (link.revoked) return json({ error: 'This link has been turned off.' }, 410);
    if (link.expires_at && new Date(link.expires_at) < new Date()) return json({ error: 'This link has expired.' }, 410);

    if (action === 'acknowledge') {
      await sb.from('eom_share_links').update({ acknowledged_at: new Date().toISOString(), acknowledged_note: note || null }).eq('token', token);
      return json({ ok: true, acknowledgedAt: new Date().toISOString() });
    }

    // LIVE refresh: return the freshest scoped rows for THIS store+period so the viewer can re-render
    // the report from current data (the GM corrected counts → next sync landed → they hit Refresh).
    // Strictly scoped to link.loc + link.period — no other store's data is ever queried or returned.
    if (action === 'refresh') {
      const loc = String(link.loc), period = String(link.period);
      // These 7 tables all store `loc` zero-padded to the 7-char QSRSoft NSN convention (measured
      // 2026-08-30: qsr_fob/qsr_onhand/qsr_variance_stat/qsr_raw_item_detail/qsr_waste/
      // qsr_transfers/eom_count_exceptions all sample as e.g. "0043380") while `eom_share_links.loc`
      // is stored unpadded ("43380"). Querying with the unpadded value silently matched ZERO rows
      // on every one of these tables for every share link — the live-refresh banner never flipped
      // to "Live" for anyone, always silently falling back to the frozen snapshot. Pad before
      // querying, matching the same `String(loc).padStart(7,'0')` convention already used in
      // src/lib/supabase.js (e.g. loadEomIntegrityFlags, loadOpsRows).
      const padLoc = String(loc).padStart(7, '0');
      const { start: mStart, end: mEnd } = periodRange(period);
      const rawLoc = String(parseInt(loc, 10));   // fob_rows / ops_sales_daily / store_vlh_config store it unpadded
      const [fobR, ohR, varR, rawR, wasteR, xferR, excR, wasteUpR, xferUpR, rawUpR, repFobR, repSalesR, vlhR] = await Promise.all([
        sb.from('qsr_fob').select('*').eq('loc', padLoc).gte('date', mStart).lte('date', mEnd),
        sb.from('qsr_onhand').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('qsr_variance_stat').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('qsr_raw_item_detail').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('qsr_waste').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('qsr_transfers').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('eom_count_exceptions').select('*').eq('loc', padLoc).eq('period', period).maybeSingle(),
        // The files the owner uploads each month (the three pulls above froze in November 2026). Largest store-month measured
        // 2026-12-31: 300 waste entries, 43 transfer lines, so one page each is enough.
        sb.from('qsr_waste_entries_manual').select('loc,entered_at,wtype,submitted_by,source,busn_dt,amount,period_start,period_end').eq('loc', padLoc).gte('busn_dt', mStart).lte('busn_dt', mEnd),
        sb.from('qsr_transfers_manual').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('qsr_raw_item_detail_manual').select('*').eq('loc', padLoc).eq('period', period),
        sb.from('fob_rows').select('*').eq('loc', rawLoc).gte('date', mStart),
        sb.from('ops_sales_daily').select('loc,date,product_sales').eq('loc', rawLoc).gte('date', mStart).lte('date', mEnd),
        sb.from('store_vlh_config').select('loc,in_store').in('loc', [rawLoc, padLoc]).limit(1),
      ]);
      // The other side of each transfer, read only to tell whether it was logged. Never returned (see transferRows).
      const mine = (xferUpR.data || []) as Record<string, unknown>[];
      const sisters = [...new Set(mine.map(r => String(r.counterparty)).filter(c => /^\d+$/.test(c)))].map(c => c.padStart(7, '0')).filter(c => c !== padLoc);
      // All of a sister's lines, not only the ones naming this store: a sister that logged transfers but not this one is the case to catch.
      const sisterRows: Record<string, unknown>[] = [];
      for (let from = 0; sisters.length && from < 5000; from += 1000) {
        const { data } = await sb.from('qsr_transfers_manual').select('*').in('loc', sisters).eq('period', period)
          .order('loc').order('entered_at').order('line_seq').order('wrin').order('dir').range(from, from + 999);
        sisterRows.push(...((data || []) as Record<string, unknown>[]));
        if (!data || data.length < 1000) break;
      }
      const uploadedTransfers = transferRows(loc, [...mine, ...sisterRows]);
      const R = (x: { data: unknown[] | null }) => (x?.data || []) as Record<string, unknown>[];
      // Map to the SAME shapes the client loaders produce so the shared builder reads them identically.
      const fob = R(fobR).map(r => ({ loc: r.loc, date: r.date, prodSalesAmt: r.prod_sales_amt, compWasteAmt: r.comp_waste_amt, rawWasteAmt: r.raw_waste_amt, condimentsAmt: r.condiments_amt, empMgrMealsAmt: r.emp_mgr_meals_amt, statVarianceAmt: r.stat_variance_amt, unexplainedAmt: r.unexplained_amt, totalBaseFood: r.total_base_food, updatedAt: r.updated_at }));
      // active + updatedAt (2026-08-31, dispatch: Ada's Fried Apple Pie [00076-126] reconciliation) --
      // this mapper was dropping both fields, the SAME bug v5.283 fixed in
      // scripts/qsrsoft-onhand-pull.mjs's toEngineRows() for the emailed-digest/notification-resend
      // paths. Without them, diagnoseIncompleteCount()'s droppedFromCurrentPull() signal (qsr_onhand
      // is upsert-only; a WRIN that stops appearing in the store's On-Hand Report response just stops
      // refreshing while its siblings keep updating) can never fire for THIS share-link report --
      // live-measured: Ada/00076-126's own row hasn't been touched since 2026-08-20T13:40Z while the
      // store's freshest on-hand row is 2026-08-31T14:37Z, an 11-day gap, yet the live report still
      // showed it "counted early (last 2026-08-13)" instead of routing to verify-&-clear.
      const onHand = R(ohR).map(r => ({ wrin: r.wrin, descr: r.descr, cls: r.cls, totalUnits: r.total_units, unitPrice: r.unit_price, onHandAmt: r.on_hand_amt, lastCounted: r.last_counted, lastSubmitted: r.last_submitted, active: r.active, updatedAt: r.updated_at }));
      const variance = R(varR).map(r => ({ loc: r.loc, period: r.period, wrin: r.wrin, cls: r.cls, descr: r.descr, rawWaste: r.raw_waste, compWaste: r.comp_waste, expUsage: r.exp_usage, actUsage: r.act_usage, variance: r.variance, dolDiff: r.dol_diff, yield: r.yield_val, yieldLo: r.yield_lo, yieldHi: r.yield_hi, pctOfSales: r.pct_sales, rawItemId: r.raw_item_id }));
      const rawItems = R(rawR).map(r => ({ wrin: r.wrin, descr: r.descr, cls: r.item_class, history: Array.isArray(r.history) ? r.history : [] }));
      const waste = R(wasteR).map(r => ({ loc: r.loc, period: r.period, eventId: r.event_id, dt: r.busn_dt, tm: r.busn_tm, type: r.wtype, amount: r.amount, manager: r.manager, source: r.wsource, edited: r.edited, reason: r.reason }));
      // Same fields loadQsrTransfers() emits. This used to read r.amount / r.qty, which are not columns of qsr_transfers.
      const transfers = R(xferR).map(r => ({ loc: r.loc, period: r.period, transferId: r.transfer_id, wrin: r.wrin, dir: r.dir, counterpartyNsn: r.counterparty, dt: r.busn_dt, status: r.status, lineAmt: r.line_amt, transferTotal: r.transfer_amt, manager: r.manager, descr: r.descr, cls: r.cls, units: r.units }));
      const ex = excR?.data as Record<string, unknown> | null;
      const exception = ex ? { acceptedDate: ex.accepted_date, approvedBy: ex.approved_by, note: ex.note, kind: ex.kind } : null;
      const wasteEntries = wasteEntryRows(wasteUpR.data);
      const reportFob = reportFobRows(repFobR.data);
      const dates = [...fob.map(r => r.date), ...onHand.map(r => r.lastCounted), ...reportFob.map(r => r.asOfDate).filter(d => d && d <= mEnd)].filter(Boolean).map(String).map(s => s.slice(0, 10)).sort();
      const monthlyOverride = await fetchMonthlyTargetOverride(sb, loc, period);
      return json({
        loc, period, storeName: link.store_name,
        live: {
          fob, onHand, variance, rawItems, waste, transfers, exception,
          wasteEntries, transfersUploaded: uploadedTransfers.lines, unmatchedTransfers: uploadedTransfers.unmatched,
          rawItemsUploaded: rawItemRows(rawUpR.data), reportFob, opsSales: reportSalesRows(repSalesR.data),
          selfServeTower: (vlhR.data || [])[0]?.in_store === 'self_serve',
        },
        syncedAsOf: dates.length ? dates[dates.length - 1] : null,
        monthlyOverride,
      });
    }

    // Default: return the snapshot + bump view telemetry (best-effort).
    sb.from('eom_share_links').update({ view_count: (link.view_count || 0) + 1, last_viewed_at: new Date().toISOString() }).eq('token', token).then(() => {});
    const monthlyOverride = await fetchMonthlyTargetOverride(sb, String(link.loc), String(link.period));
    return json({
      loc: link.loc, storeName: link.store_name, title: link.title, period: link.period,
      fob: link.fob, recapMd: link.recap_md, fullMd: link.full_md,
      monthlyOverride,
      expiresAt: link.expires_at, createdAt: link.created_at,
      acknowledgedAt: link.acknowledged_at,
    });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
