// Meridian — QSRSoft Email Ingest Edge Function
// Receives an Excel report file (from Google Apps Script Gmail poller, or
// 2026-11-28: a local watcher script on the owner's own machine watching a
// folder of manually-exported EOM reports), stores it in Supabase Storage,
// and creates a pending_reports record so scripts/qsrsoft-email-parse.mjs
// picks it up and parses it server-side (or, pre-2026-08, client-side on
// next login).
//
// Auth: X-Ingest-Secret header must match INGEST_SECRET (the Gmail poller's
// long-standing secret) OR LOCAL_INGEST_SECRET (a separate secret minted for
// the local-watcher path only, 2026-11-28 — kept distinct deliberately so a
// local-watcher credential leak can be rotated without touching the Gmail
// poller's Apps Script config, which this session has no way to update).
// Deploy: supabase functions deploy ingest-report
// Secrets: supabase secrets set INGEST_SECRET=<your-uuid>
//          supabase secrets set LOCAL_INGEST_SECRET=<a different uuid>

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL         = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const INGEST_SECRET        = Deno.env.get('INGEST_SECRET')!;
const LOCAL_INGEST_SECRET  = Deno.env.get('LOCAL_INGEST_SECRET') || '';

// Filename → report type (mirrors detectType logic in parsers/index.js)
// Handles both space-separated ("cash sheet") and underscore-separated ("cash_sheet") names.
function detectReportType(filename: string): string {
  const fn = filename.toLowerCase().replace(/_/g, ' ');
  if (fn.includes('sales ledger'))    return 'sales-ledger';
  if (fn.includes('daily glimpse'))   return 'daily-glimpse';
  if (fn.includes('cash sheet'))      return 'cash-sheet';
  if (fn.includes('labor exception')) return 'labor-exceptions';
  if (fn.includes('labor analysis'))  return 'labor';
  if (fn.includes('operations report')) return 'ops_report';
  // On-Hand Inventory / Variance Stat manual exports (QSRSoft Operator Security Notice
  // compliance pause, 2026-11-16) — mirrors detectType's filename check in parsers/index.js.
  if (fn.includes('on hand inventory') || fn.includes('on-hand')) return 'onhand';
  if (fn.includes('variance stat'))   return 'variance';
  // FOB Contributors manual export (2026-11-30) -- feeds qsr_fob's dollar components during the
  // same compliance pause, see memory/finding-fob-contributors-manual-upload-2026-11-30.md.
  // Filename pattern: "<loc>_Contributors_Current Month_<start>_to_<end>.xlsx".
  if (fn.includes('contributors')) return 'fob-contributors';
  // Register Audit manual export (2026-12-01, manual-pull-folder expansion) -- audit_rows'
  // automated cron is paused (same compliance pause), see memory/plan-manual-pull-schedule-
  // 2026-11-16.md. Mirrors detectType's own "register audit" needle in parsers/index.js.
  if (fn.includes('register audit')) return 'register-audit';
  // DAR-manual / Product Mix manual exports (2026-12-01, same pass) -- mirror detectType's own
  // needles in parsers/index.js. Written into dedicated qsr_dar_manual/qsr_pmix_manual tables,
  // not the automated qsr_daily_activity/qsr_product_mix ones -- see those tables' own
  // schema.sql comments for why.
  if (fn.includes('daily activity report') || fn.includes('daily_activity')) return 'dar-manual';
  if (fn.includes('product mix') || fn.includes('product_mix') || fn.includes('pmix')) return 'pmix-manual';
  // Purchase Ledger manual export (2026-12-15, same compliance-pause manual-fallback pattern --
  // see memory/finding-purchase-ledger-manual-upload-2026-12-15.md). Filename pattern:
  // "<loc>_Ledger_<Month> <Year>_<start>_to_<end>.xlsx". Checked AFTER the 'sales ledger' needle
  // above, which already returns first for any filename matching it, so a bare 'ledger' needle
  // here cannot shadow that existing detection (confirmed by reading this function's own
  // sequential-return order before adding this line).
  // Month-end inventory detail manual exports (card req-1797520000001, 2026-12-17) -- the retired login pulls'
  // transfers / waste / raw-item feeds. Filenames: "<loc>_Transfers_Transfer_Report_<s>_to_<e>",
  // "<loc>_Waste_Raw_Waste__Promo_Detail_Report_...", "<loc>_Waste_Completed_Waste_Detail_Report_...",
  // "<loc>_Raw_Item_<s>_to_<e>". `fn` has underscores turned into spaces above. Checked BEFORE the bare
  // 'ledger' needle; none of these names contain 'ledger', 'variance stat', 'on hand' or 'contributors'.
  if (fn.includes('transfer report')) return 'transfers-manual';
  if (fn.includes('raw waste') && fn.includes('promo')) return 'waste-raw-manual';
  if (fn.includes('completed waste')) return 'waste-completed-manual';
  // Waste export grouped By Time (2026-12-18): "<loc>_Waste_<start>_to_<end>" -- the word Waste straight followed by the date range. Anchored on the
  // store number and the date so it cannot catch "Waste Raw Waste ..." / "Waste Completed Waste ..." (those have words between) or any other rule.
  if (/^\d{3,7} waste \d{4}-\d{2}-\d{2}/.test(fn)) return 'waste-entries-manual';
  if (/\braw item\b/.test(fn)) return 'raw-item-manual';
  if (fn.includes('ledger')) return 'purchase-ledger';
  // Card req-1797520000011 (2026-12-17): "Reported_Product_Outage_<s>_to_<e>" (all stores), "RFM_Price_Comparison_<date>" (all stores), and the
  // per-store "<loc>_Inventory_Summary_and_Usage_<s>_to_<e>" (handler 'inventory' lands with the manual-Inventory-Summary writer, #2562).
  if (fn.includes('reported product outage') || fn.includes('product outage')) return 'product-outage-manual';
  if (fn.includes('rfm price comparison')) return 'rfm-price-manual';
  if (fn.includes('inventory summary') && fn.includes('usage')) return 'inventory';
  // SMG VOICE Customer Comment Report PDFs (filename: eu065119100XXXXXXX.pdf)
  if (/^eu\d{10,}\.pdf$/i.test(filename)) return 'smg-voice';
  // SMG VOICE Operator Performance Reports (filename: McDonalds_VOICE_Operator_Performance_XXXXXXXXXX.PDF)
  if (/^mcdonalds_voice_operator_performance_\d+\.pdf$/i.test(filename)) return 'voice-performance';
  // Conversion Efficiency Ratio reports (McDonald's corporate "Owner Operator Reports",
  // filename: Owner_Operator_<OWNER NAME>.pdf) -- mirrors parsers/index.js's detectType.
  if (fn.startsWith('owner_operator')) return 'conversion-efficiency';
  // Oil Efficiency ("Oil Management Report", Cargill-generated), same program -- filename:
  // <operatorId>_Cargill_food_oil_report_<Mon>_<YYYY>.pdf.
  if (fn.includes('cargill_food_oil_report')) return 'oil-efficiency';
  return 'unknown';
}

function contentTypeFromFilename(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (lower.endsWith('.xls'))  return 'application/vnd.ms-excel';
  if (lower.endsWith('.pdf'))  return 'application/pdf';
  return 'application/octet-stream';
}

Deno.serve(async (req: Request) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'authorization, x-ingest-secret, x-file-name, content-type',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  // Auth: require a secret matching either the Gmail poller's (INGEST_SECRET) or the
  // local-watcher's (LOCAL_INGEST_SECRET) — see header comment for why these are separate.
  const secret = req.headers.get('X-Ingest-Secret');
  const okGmail = !!INGEST_SECRET && secret === INGEST_SECRET;
  const okLocal = !!LOCAL_INGEST_SECRET && secret === LOCAL_INGEST_SECRET;
  if (!okGmail && !okLocal) {
    console.warn('[ingest-report] Unauthorized — bad or missing X-Ingest-Secret');
    return new Response('Unauthorized', { status: 401 });
  }

  const filename = req.headers.get('X-File-Name') || 'report.xlsx';
  const source   = req.headers.get('X-Source')    || 'email';

  const bytes = await req.arrayBuffer();
  if (!bytes.byteLength) {
    return new Response('Empty file', { status: 400 });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  const reportType = detectReportType(filename);

  // Path: YYYY-MM-DD/filename (upsert so duplicate sends don't stack up)
  const dateStr = new Date().toISOString().slice(0, 10);
  const storagePath = `${dateStr}/${filename}`;

  const { error: uploadError } = await supabase.storage
    .from('qsr-reports')
    .upload(storagePath, bytes, {
      contentType: contentTypeFromFilename(filename),
      upsert: true,
    });

  if (uploadError) {
    console.error('[ingest-report] Storage upload failed:', uploadError);
    return new Response(JSON.stringify({ error: uploadError.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Upsert pending_reports row — on conflict (same path) just reset processed flag
  const { error: dbError } = await supabase
    .from('pending_reports')
    .upsert({
      filename,
      storage_path: storagePath,
      report_type:  reportType,
      source,
      processed:    false,
      processed_at: null,
    }, { onConflict: 'storage_path' });

  if (dbError) {
    console.warn('[ingest-report] DB insert error (non-fatal):', dbError);
  }

  console.log(`[ingest-report] ✓ ${filename} → ${storagePath} (${reportType})`);

  return new Response(
    JSON.stringify({ ok: true, path: storagePath, type: reportType }),
    { headers: { 'Content-Type': 'application/json' } },
  );
});
