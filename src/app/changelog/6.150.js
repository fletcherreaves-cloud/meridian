// @ts-nocheck
export default {version:'6.150', date:'2026-12-15', changes:[
  'Duet third check, cards 2, 7 and 9. Every figure below was measured against live Supabase and the '
  + 'owner\'s own Operations Report exports (Nov 1-Dec 14) before anything was changed; full evidence in '
  + 'memory/finding-cash-os-settled-vs-snapshot-2026-12-15.md.',
  '**Card 2 - why the critical-cash count did not fall after v6.145.** The emailed Cash Sheet / Daily '
  + 'Glimpse is an EARLY snapshot taken before the day\'s bank deposit is keyed into QSRSoft, so a full '
  + 'day\'s deposit reads as a full day\'s cash short, and an email is never corrected afterwards. Against '
  + 'the Operations Report exports: ctrl_rows matched on 1,183 of 1,183 store-days; cash_sheet_daily was '
  + '>$100 off on 72 and daily_glimpse_daily on 84, and every one of those misses equals that store\'s own '
  + 'deposit (3708 Nov 4: email -$3,571.88, Operations Report +$1.12, deposit $3,573). Once the API pull '
  + 'paused those snapshots led every cash O/S chain. Five different pieces of code also graded it on '
  + 'different windows, denominators, thresholds and sentences (Pauls Valley read -0.040% on its page and '
  + '-0.744% on the Cash Controls card: that card\'s rate summed only the 15 days the paused API covered, '
  + 'including the Nov 17 partial day, -$1,272 on $3,320 of sales).',
  'Fix: cashOSPct/cashOSAmt now lead with ctrlRows (the Operations Report Controls sheet), then the API '
  + 'rows, then the early emails. New src/engine/cash-integrity.js is the ONE evaluator - 30 closed days, '
  + 'dollar-weighted, 0.50% line - read by buildBrief (Needs You Today, District View), the store page, '
  + 'the Store Analytics tile and KPI cards, the Cash Controls cockpit tab, the action plan and the '
  + 'At-A-Glance Controls & Integrity tile (now labelled with its window). Each card states store, window, '
  + 'figure and limit in its own words. Stores past 0.5% on the 30-day window: ground truth 2 (Atoka 10422, '
  + 'Durant 5985); the emailed table said 8; the app now shows 2.',
  '**Owner protection (same day): "the report is sent before end of day is completed."** Only CLOSED '
  + 'business days count (window ends on lastClosedBusinessDay; today is never in it). An emailed day whose '
  + 'received/as-of timestamp proves capture inside its own business day is PRELIMINARY: left out of the '
  + 'figure and of CRITICAL, and the card says "Today\'s cash is still being counted; showing through <last '
  + 'closed day>" plus how many preliminary days were left out. A closed day that is still implausible '
  + '(snapshot never refreshed) can only raise the existing "cash O/S unverified" WATCH, never CRITICAL, '
  + 'until the Operations Report confirms it. A real overage confirmed by the Operations Report stays '
  + 'CRITICAL (5985 Dec 13 -$4,030.37 / -19.11%: exact match to the Operations Report).',
  '**Card 7 - hme_dt_daily.** The table has held exactly 24 stores on every day since 2026-11-13; 35242 '
  + 'Cottondale, 37566 Mossy Head and 44689 Lindsay have never had a row, and the pull script writes '
  + 'whatever getDashboardData returns with no filter of its own (run log: 24 rows in, 24/24 saved). The '
  + 'Speed of Service strip now lists each in-scope store HME returns nothing for as "no timer data" '
  + 'instead of leaving it out silently, and the pull now also asks HME\'s getAllStores directory and a '
  + 'hidePreconfiguredDevices=0 probe each run and logs why each missing store is missing.',
  '**Card 9 - status messages.** (a) An EMPTY stream array while startup is still filling ds was treated '
  + 'as "no date ever" (staleDays Infinity, critical), so whichever stream was still empty got named - '
  + 'LifeLenz on one load, Daily Glimpse the next - with the text "an unknown amount of time". ds.streamsLoading '
  + 'now holds those back until startup settles; alerts say "is 3 days old (last good data Dec 12)" or '
  + '"has no date received yet". (b) squadle_checklist_records timed out on every load: measured as the '
  + 'authenticated role (8 s statement_timeout), the 30-day window is 639 rows = 54 MB compressed / ~255 MB '
  + 'of JSON in one 1,000-row request (25 rows 0.28 s, 100 rows 0.94 s, 1,000 rows over 8 s), so every '
  + 'identical retry failed and the watermark never advanced. Pages are now 50 rows, fetchAll re-asks a '
  + 'timed-out page as two halves, a source that later loads whole clears its own banner entry, and the '
  + 'Squadle/HME stages retry on their own. The banner reads "Some checklist data didn\'t load, so '
  + 'checklist numbers may be low. Retrying automatically." - never a table name.',
]};
