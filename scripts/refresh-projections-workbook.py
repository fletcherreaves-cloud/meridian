#!/usr/bin/env python3
"""Refresh the owner's personal "Restaurant Projections" .xlsm for a new forecast month.

Not part of the deployed app or CI -- a personal utility that re-runs the same manual process
a Claude Code session did by hand for the October 2026 workbook (2026-09-11). The workbook
itself is NOT committed to this repo (it's the owner's local working file); this script is.

What it does
------------
Pulls real sales data from Meridian's own `qsr_daily_activity_rollup` table (the same
auto-synced DAR rollup the app's own sales tiles use -- no QSRSoft re-export needed) and
refreshes ONLY the "Data Input" sheet's data cells:
  - B3                  "Month being forecast:" label
  - Block 1 (rows found dynamically, cols B:N)   13 weekly (Wed-Tue) comp %s per store
  - Block 2 (rows found dynamically, cols B:M)   12 monthly comp %s per store + month labels
  - Block 3 (rows found dynamically, cols B:D)   LY comp % for the forecast month + guest-count
                                                  comp % L6W/L2W per store

"Assumptions" and "Sales Fcst Calc" need no edits -- they already pull from Data Input.

Every other byte in the file (VBA macros, all per-DM chart tabs, the embedded logo, the
"Table 1 (2)" Excel Table, defined names) is left untouched. This is deliberate: a full
read/write round-trip through openpyxl OR SheetJS was tested against this exact file on
2026-09-11 and BOTH silently drop all 15 chart drawings + the embedded image + (SheetJS also)
the Table object. So this script edits the target worksheet's raw XML in place inside the
zip archive and repackages every other part byte-for-byte identical -- verified after every
run (see verify_roundtrip below).

LifeLenz DAR backfill for the QSRSoft compliance-pause gap (added 2026-11-27)
------------------------------------------------------------------------------
`qsrsoft-dar-pull.yml` (which feeds `qsr_daily_activity_rollup`) has been schedule-paused since
2026-11-16 (QSRSoft Operator Security Notice compliance triage -- CLAUDE.md). Rather than widen
that exposure with a manual catch-up run of the same credential-login scraper, any trailing day
missing from `qsr_daily_activity_rollup` for a store is filled from `lifelenz_dar` -- a separate,
non-QSRSoft-credential vendor API that has stayed fresh through the pause and is already the
app's own documented fallback for these fields (`memory/finding-lifelenz-dar-schema-2026-11-17.md`
Phase 3/4). LifeLenz's `net_sales` is the SAME basis as QSRSoft's `product_sales` (measured
28-store/1-day: -0.04% diff, essentially exact); `transactions` runs +1.86% high (measured, same
source) -- both within the error bar this workbook already carries elsewhere. Only days with NO
row at all in `qsr_daily_activity_rollup` are filled this way; a real QSRSoft row is never
overridden. The LY (364-day-back) comparison leg for a backfilled day is NOT taken from LifeLenz
(which has no history that far back) -- it's the store's own real `product_sales`/`transactions`
from the matching date a year earlier, which predates the pause and is unaffected by it.

Real Operations Report weekly totals override the LifeLenz backfill when one exists (added 2026-12-14)
----------------------------------------------------------------------------------------------------
Measured 2026-12-14 against 4 weeks of the owner's real "Operations Report" exports (true QSRSoft
corporate figures, unaffected by the pull pause): LifeLenz's `net_sales`/`transactions` run a
consistent ~20% BELOW the true QSRSoft `Product Sales`/`STW GC` figures for a week that is 100%
LifeLenz-sourced -- not a completeness problem (see `memory/finding-lifelenz-dar-sales-basis-
mismatch-2026-12-14.md`), a real difference in how the two vendors define "net sales." The
"-0.04% diff, essentially exact" claim two paragraphs below is WRONG for anything beyond the
single day/store it was measured on -- kept here, struck through in spirit, as a record of what
this script used to (wrongly) assume, not as current guidance.

Owner's decision, same day: keep uploading the weekly Operations Report (already a routine) and
use those as ground truth instead. `fetch_ops_report_week_overrides()` matches each of the 13
needed Wed-Tue weeks against a `pending_reports` row named `Operations Report <start> to
<end>...xlsx` with an EXACT date-range match, downloads it from Supabase Storage, and parses its
real per-store Product Sales/Product Sales LY/STW GC/STW GC LY straight from the raw XML (no
pip deps, same constraint as the rest of this script). A matched week's comp % and guest-count
legs come from that file outright, no WEEK_MIN_DAYS check (it's ground truth, not a partial
day-level sum) -- the LifeLenz backfill below still runs and still feeds any week WITHOUT a
matching upload, so this is additive, never a regression for an uncovered week.

Monthly comps use genuine calendar-to-calendar sums, not the `ly_` shadow fields
----------------------------------------------------------------------------------
`ly_product_sales`/`ly_transactions` in qsr_daily_activity_rollup are 364-day-back (52-week,
weekday-preserving) matches, not calendar-year-back matches -- confirmed 2026-09-11 by tracing
individual days (Dec 24 2025, a Wednesday, matches to Dec 25 2024, also a Wednesday --
Christmas Day). That's the right, standard convention for a WEEKLY comparison (Block 1's 13
weekly comps and Block 3's guest-count L6W/L2W both correctly use it, via week_sum), but it's
wrong for a MONTHLY one: any calendar month whose boundary sits inside the fixed Dec 24-Jan 1
holiday cluster pairs a normal day this year against a near-zero (or unrelated) holiday day
last year. Measured impact when Block 2/3's monthly comps first used the `ly_` field for a
calendar-month sum: December came out +5.2pp too high on AVERAGE across 26 of 27 stores,
against the owner's own confirmed-correct September 2026 workbook.

Fix (owner's own suggestion, 2026-09-11): for every MONTHLY comp (Block 2, and Block 3's
forecast-month LY comp), sum each store's own `product_sales` independently over the current
calendar month AND over the same calendar month one year earlier (month_own_sum/month_comp
below) -- no `ly_` field involved at all. Re-validated against the confirmed-correct workbook
after the fix: every one of 308 store-months, December included, landed within ~0.1pp (down
from up to +7pp on December specifically). This is strictly more accurate for all 12 months,
not just a December patch.

Usage
-----
    SUPABASE_SERVICE_ROLE_KEY=... VITE_SUPABASE_URL=... \\
        python3 scripts/refresh-projections-workbook.py \\
            --input "/path/to/Month_YYYY__Restaurant_Projections....xlsm" \\
            --forecast-month 2026-11 \\
            [--output /path/to/output.xlsm]   # defaults to overwriting --input
            [--today 2026-11-03]              # defaults to real today; mainly for testing

Requires only the Python stdlib -- no pip install.
"""
import argparse
import datetime
import json
import re
import sys
import urllib.request
import zipfile
from urllib.parse import quote

MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
EPOCH = datetime.date(1899, 12, 30)  # Excel serial-date epoch


def log(*a):
    print(*a, file=sys.stderr)


# ── Supabase fetch ──────────────────────────────────────────────────────────────────────────

def fetch_rollup_rows(base_url, key, since_iso):
    """All qsr_daily_activity_rollup rows with dt >= since_iso, paginated."""
    rows = []
    page = 0
    page_size = 1000
    fields = 'loc,dt,product_sales,transactions,ly_product_sales,ly_transactions'
    while True:
        offset = page * page_size
        url = (f"{base_url}/rest/v1/qsr_daily_activity_rollup"
               f"?select={fields}&dt=gte.{quote(since_iso)}"
               f"&order=dt.asc&order=loc.asc&offset={offset}&limit={page_size}")
        req = urllib.request.Request(url, headers={
            'apikey': key, 'Authorization': f'Bearer {key}',
        })
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read())
        rows.extend(data)
        log(f"  page {page}: {len(data)} rows (total {len(rows)})")
        if len(data) < page_size:
            break
        page += 1
    return rows


def fetch_pending_ops_reports(base_url, key):
    """All pending_reports rows for report_type='ops_report' -- these are the owner's manually
    (or local-watcher) uploaded weekly Operations Report exports. Small table (~20 rows as of
    2026-12-14), single page is enough, but paginate anyway for safety."""
    rows = []
    page = 0
    page_size = 1000
    fields = 'id,filename,storage_path,source,uploaded_at'
    while True:
        url = (f"{base_url}/rest/v1/pending_reports"
               f"?select={fields}&report_type=eq.ops_report"
               f"&order=uploaded_at.asc&offset={page*page_size}&limit={page_size}")
        req = urllib.request.Request(url, headers={'apikey': key, 'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read())
        rows.extend(data)
        if len(data) < page_size:
            break
        page += 1
    return rows


def download_storage_object(base_url, key, bucket, storage_path):
    url = f"{base_url}/storage/v1/object/{bucket}/{quote(storage_path, safe='/')}"
    req = urllib.request.Request(url, headers={'apikey': key, 'Authorization': f'Bearer {key}'})
    with urllib.request.urlopen(req) as resp:
        return resp.read()


OPS_REPORT_FILENAME_RE = re.compile(
    r'Operations Report (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})')


def parse_ops_report_weekly_sales(xlsx_bytes):
    """Parse a period-summary Operations Report's 'Sales ...' sheet straight from the raw XML --
    same no-pip-install constraint as the rest of this script, so no openpyxl here. Pulls the
    per-store weekly Product Sales/Product Sales LY (cols F/G) and STW GC/STW GC LY (cols J/K) --
    the two fields this script's week_sum/gcL6W/gcL2W need, straight from QSRSoft corporate
    (ground truth, unaffected by the DAR-pull compliance pause). Returns
    {loc: {'salesCur','salesLY','gcCur','gcLY'}}, or {} if no 'Sales ...' sheet is found.

    Measured 2026-12-14: a file matching the exact same 'Operations Report <start> to
    <end>...xlsx' naming convention can ALSO be a genuine DAILY export (one row per store PER
    DATE, column B a real date, totals spread across different columns entirely) -- confirmed
    live against 'Operations Report 2026-11-11 to 2026-11-17.xlsx' as queued in pending_reports,
    which silently produced -100% comps for every store before this guard existed, because
    column F there is a PERCENTAGE cell, not Product Sales. Column B being a date cell (t="d")
    on the first real data row is the tell -- bail to {} rather than misreading columns that
    mean something else in that shape. A duplicate loc across rows (the daily shape repeats each
    store once per date) is the same tell, checked as a second guard in case the first store's
    row 3 data cell happens to be blank."""
    import io
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as z:
        wb_xml = z.read('xl/workbook.xml').decode()
        m = re.search(r'<sheet name="(Sales [^"]*)"[^>]*r:id="(rId\d+)"', wb_xml)
        if not m:
            return {}
        rid = m.group(2)
        rels_xml = z.read('xl/_rels/workbook.xml.rels').decode()
        m2 = re.search(r'Id="' + re.escape(rid) + r'"[^>]*Target="([^"]+)"', rels_xml)
        sheet_xml = z.read('xl/' + m2.group(1)).decode()
        shared = parse_shared_strings(z)

    b3 = re.search(r'<c r="B3"([^>]*)>', sheet_xml)
    if b3 and re.search(r't="d"', b3.group(1)):
        return {}  # column B is a real date here -- this is a daily export, wrong shape entirely

    out = {}
    seen_locs = set()
    for row_m in re.finditer(r'<row r="(\d+)"[^>]*>(.*?)</row>', sheet_xml, re.DOTALL):
        row_num = int(row_m.group(1))
        if row_num < 3:
            continue  # rows 1-2 are the two header rows
        body = row_m.group(2)
        a_m = re.search(r'<c r="A\d+"[^>]* t="s"[^>]*>\s*<v>(\d+)</v>\s*</c>', body)
        if not a_m:
            continue
        ssi = int(a_m.group(1))
        loc_text = shared[ssi] if ssi < len(shared) else None
        try:
            loc = str(int(loc_text))
        except (TypeError, ValueError):
            continue  # a "Total" row or similar, not a real store
        if loc in seen_locs:
            return {}  # same store twice -- a daily shape (one row per date), not weekly totals
        seen_locs.add(loc)

        def cell(col):
            cm = re.search(r'<c r="' + col + r'\d+"[^>]*>\s*<v>([-\d.eE]+)</v>\s*</c>', body)
            return float(cm.group(1)) if cm else None

        sales_cur, sales_ly, gc_cur, gc_ly = cell('F'), cell('G'), cell('J'), cell('K')
        if sales_cur is None or sales_ly is None:
            continue
        out[loc] = {'salesCur': sales_cur, 'salesLY': sales_ly, 'gcCur': gc_cur, 'gcLY': gc_ly}
    return out


def load_local_ops_report_overrides(dir_path, week_endings):
    """Same exact-week-match semantics as fetch_ops_report_week_overrides, but scanning a local
    directory instead of the Supabase queue -- for a week's export that reached this session
    directly (e.g. attached to the chat that's running this script) rather than through the
    owner's own watch-folder/in-app upload pipeline. Never fabricates a match: a file whose
    filename date range doesn't exactly equal one of week_endings' (week_end-6, week_end) pairs
    is silently skipped, same as the Supabase path."""
    import glob
    import os
    want = {(add_days(we, -6).isoformat(), we.isoformat()): we for we in week_endings}
    overrides = {}
    for path in glob.glob(os.path.join(dir_path, '*.xlsx')):
        m = OPS_REPORT_FILENAME_RE.search(os.path.basename(path))
        if not m:
            continue
        key_pair = (m.group(1), m.group(2))
        we = want.get(key_pair)
        if not we:
            continue
        with open(path, 'rb') as f:
            weekly = parse_ops_report_weekly_sales(f.read())
        for loc, vals in weekly.items():
            overrides[(loc, we.isoformat())] = vals
        log(f"  ✓ week ending {we.isoformat()}: real Ops Report totals loaded from local file "
            f"({os.path.basename(path)!r}, {len(weekly)} stores)")
    return overrides


def fetch_ops_report_week_overrides(base_url, key, week_endings):
    """For every week in week_endings that has a REAL weekly Operations Report on file (an exact
    Wed-Tue match, by filename date range, to a 'Operations Report <start> to <end>...xlsx' pull
    queued in pending_reports) -- download it from Supabase Storage and parse its true
    QSRSoft-sourced weekly totals. Returns {(loc, week_end_iso): {...}}, used to override the
    LifeLenz-derived week_sum() figure for exactly the weeks real ground truth exists for; every
    other week keeps using the existing day-level computation untouched. A week with no matching
    file (the in-progress current week, or one simply not yet uploaded) is left for the caller's
    normal fallback -- this function never fabricates a match.

    Many of these pending_reports rows are resends, partial weeks, or month-to-date cumulative
    snapshots (e.g. 'Operations Report 2026-12-01 to 2026-12-08') from the same watch folder --
    those simply won't exactly match any (week_end-6, week_end) pair and are silently skipped,
    not an error. `processed` on these rows is left alone (false forever under the live
    daily-only ops_report guard) -- this function does not claim or consume them."""
    want = {(add_days(we, -6).isoformat(), we.isoformat()): we for we in week_endings}
    candidates = {}  # (start,end) -> most-recent-by-uploaded_at row
    for r in fetch_pending_ops_reports(base_url, key):
        m = OPS_REPORT_FILENAME_RE.search(r['filename'])
        if not m:
            continue
        key_pair = (m.group(1), m.group(2))
        if key_pair not in want:
            continue
        prev = candidates.get(key_pair)
        if prev is None or r['uploaded_at'] > prev['uploaded_at']:
            candidates[key_pair] = r

    overrides = {}
    for key_pair, we in want.items():
        row = candidates.get(key_pair)
        if not row:
            continue
        bucket = 'reports' if row['source'] == 'manual' else 'qsr-reports'
        try:
            content = download_storage_object(base_url, key, bucket, row['storage_path'])
            weekly = parse_ops_report_weekly_sales(content)
        except Exception as e:
            log(f"  ⚠️  could not read Ops Report {row['filename']!r} for week ending "
                f"{we.isoformat()} ({e}) -- falling back to the LifeLenz-derived figure for it")
            continue
        for loc, vals in weekly.items():
            overrides[(loc, we.isoformat())] = vals
        log(f"  ✓ week ending {we.isoformat()}: real Ops Report totals loaded "
            f"({row['filename']!r}, {len(weekly)} stores)")
    return overrides


def fetch_lifelenz_dar_rows(base_url, key, since_iso):
    """All lifelenz_dar rows with dt >= since_iso, paginated. Hourly grain (one row per
    (loc, start_time)) -- summed to daily per (loc, dt) by the caller, same straight-sum
    methodology as the app's own aggregateLifelenzDarDaily() (src/engine/lifelenz-dar-daily.js)."""
    rows = []
    page = 0
    page_size = 1000
    fields = 'loc,dt,net_sales,transactions'
    while True:
        offset = page * page_size
        url = (f"{base_url}/rest/v1/lifelenz_dar"
               f"?select={fields}&dt=gte.{quote(since_iso)}"
               f"&order=dt.asc&order=loc.asc&offset={offset}&limit={page_size}")
        req = urllib.request.Request(url, headers={
            'apikey': key, 'Authorization': f'Bearer {key}',
        })
        with urllib.request.urlopen(req) as resp:
            data = json.loads(resp.read())
        rows.extend(data)
        if len(data) < page_size:
            break
        page += 1
    return rows


def aggregate_lifelenz_daily(rows):
    """{loc: {dt_str: {'product_sales': sum(net_sales), 'transactions': sum(transactions),
    'n_rows': count}}} -- loc unpadded to match qsr_daily_activity_rollup's convention. n_rows
    (count of hourly source rows summed into that day) is NOT business data -- it exists only so
    backfill_from_lifelenz can detect a day lifelenz_dar itself hasn't finished capturing yet
    (see there)."""
    out = {}
    for r in rows:
        loc = str(int(r['loc']))
        dt_str = r['dt']
        bucket = out.setdefault(loc, {}).setdefault(
            dt_str, {'product_sales': 0, 'transactions': 0, 'n_rows': 0})
        bucket['product_sales'] += r['net_sales'] or 0
        bucket['transactions'] += r['transactions'] or 0
        bucket['n_rows'] += 1
    return out


# ── Date / aggregation math ─────────────────────────────────────────────────────────────────

def add_days(d, n):
    return d + datetime.timedelta(days=n)


LIFELENZ_COMPLETENESS_FLOOR = 0.75
LIFELENZ_FULL_DAY_ROWS = 24
"""A (loc, dt) with fewer than LIFELENZ_COMPLETENESS_FLOOR of a full day's hourly rows is NOT
trusted as a complete day (see backfill_from_lifelenz). Measured 2026-12-14: lifelenz_dar's
hourly row count per (loc, dt) is identical across every store on a given date (checked 3 stores
directly), so a shortfall is a real, fleet-wide gap in LifeLenz's own ingestion for that date,
not a quiet restaurant or a real short day. Confirmed live: 2026-11-23/24/30 and
2026-12-07/08/09 sat at 12-16 rows against a 18-24 norm for every store checked, and those exact
days carried daily totals 30-45% below the surrounding pattern -- consistent with a
partially-captured day, not a real sales swing.

The "full day" baseline is this fixed 24 (a 4am-4am business day at hourly grain -- the real
observed ceiling on every settled day across the fleet), NOT each store's own max row count in
the pull window: a per-store max was tried first and measured broken the same day -- one date
(2026-11-21) carried 25-32 rows for several stores, clearly overlapping/duplicate records (the
day's own dollar total was unremarkable, not doubled, so this isn't double-counted revenue, just
inflated row counts), and using THAT as "best observed" pushed the floor itself above 18 for
those stores, which then wrongly flagged perfectly normal 18-23-row days as incomplete too."""


def backfill_from_lifelenz(by_loc_dt, lifelenz_daily):
    """Fill any (loc, dt) that qsr_daily_activity_rollup has NO row for at all, using LifeLenz's
    daily-aggregated net_sales/transactions as a same-basis stand-in for product_sales/
    transactions (see module docstring). Never touches a (loc, dt) that already has a real
    QSRSoft row. A day lifelenz_dar itself hasn't finished capturing (see
    LIFELENZ_COMPLETENESS_FLOOR) is also left alone -- NOT backfilled, so it stays genuinely
    missing and week_sum/month_own_sum's existing "skip a day with no row" behavior applies,
    exactly as it would for a QSRSoft gap. Trusting a partial day here as if it were the whole
    day's revenue is what silently crushed Nov/Dec comp %'s before this guard existed (measured
    2026-12-14, see module docstring and memory/ for the full writeup). The LY (364-day-back) leg
    is read from the store's own REAL historical row (by_loc_dt), not from LifeLenz, which has no
    data that far back -- that historical row predates the compliance pause and is unaffected by
    it. Returns (filled, skipped_incomplete) -- both sorted lists of (loc, dt_str) pairs, for
    logging/audit."""
    filled, skipped_incomplete = [], []
    floor = LIFELENZ_FULL_DAY_ROWS * LIFELENZ_COMPLETENESS_FLOOR
    for loc, by_dt in lifelenz_daily.items():
        real_days = by_loc_dt.get(loc, {})
        for dt_str, agg in by_dt.items():
            if dt_str in real_days:
                continue  # a real QSRSoft row exists for this day -- never override it
            if agg['n_rows'] < floor:
                skipped_incomplete.append((loc, dt_str))
                continue  # lifelenz_dar hasn't finished capturing this day -- leave it missing
            d = datetime.date.fromisoformat(dt_str)
            ly_row = real_days.get(add_days(d, -364).isoformat())
            by_loc_dt.setdefault(loc, {})[dt_str] = {
                'product_sales': agg['product_sales'],
                'transactions': agg['transactions'],
                'ly_product_sales': (ly_row or {}).get('product_sales'),
                'ly_transactions': (ly_row or {}).get('transactions'),
            }
            filled.append((loc, dt_str))
    filled.sort()
    skipped_incomplete.sort()
    return filled, skipped_incomplete


def week_endings_through(today):
    """The 13 trailing complete business week (Wed-Tue) endings on/before today -- factored out
    so main() can compute the same weeks compute() will use, to fetch Ops Report overrides for
    exactly the right (loc, week_end) keys before compute() runs."""
    last_tue = today
    while last_tue.weekday() != 1:  # Monday=0 .. Tuesday=1
        last_tue -= datetime.timedelta(days=1)
    return [add_days(last_tue, -7 * i) for i in range(12, -1, -1)]


def compute(rows, today, forecast_year, forecast_month, lifelenz_daily=None, ops_report_overrides=None):
    for r in rows:
        r['loc'] = str(int(r['loc']))  # strip zero-padding

    week_endings = week_endings_through(today)

    # most recently CLOSED calendar month
    closed_y, closed_m = today.year, today.month - 1
    if closed_m == 0:
        closed_m, closed_y = 12, closed_y - 1
    months = []
    for i in range(11, -1, -1):
        y, m = closed_y, closed_m - i
        while m <= 0:
            m += 12
            y -= 1
        months.append((y, m))

    locs = sorted({r['loc'] for r in rows}, key=int)

    by_loc_dt = {}
    for r in rows:
        by_loc_dt.setdefault(r['loc'], {})[r['dt']] = r

    lifelenz_filled, lifelenz_skipped = backfill_from_lifelenz(by_loc_dt, lifelenz_daily or {})
    if lifelenz_filled:
        gap_locs = sorted({loc for loc, _ in lifelenz_filled}, key=int)
        gap_lo = min(dt for _, dt in lifelenz_filled)
        gap_hi = max(dt for _, dt in lifelenz_filled)
        log(f"Backfilled {len(lifelenz_filled)} (loc,dt) gap(s) from LifeLenz DAR "
            f"({gap_lo}..{gap_hi}, {len(gap_locs)} store(s)) -- product_sales/transactions only, "
            f"approximated via LifeLenz net_sales/transactions (see module docstring for the "
            f"measured ±bias). Not a QSRSoft row; no store/date left silently blank.")
    if lifelenz_skipped:
        skip_dts = sorted({dt for _, dt in lifelenz_skipped})
        log(f"⚠️  Skipped {len(lifelenz_skipped)} (loc,dt) lifelenz_dar row(s) as INCOMPLETE "
            f"(< {int(LIFELENZ_COMPLETENESS_FLOOR*100)}% of a full {LIFELENZ_FULL_DAY_ROWS}-hour "
            f"day's rows) -- dates: {skip_dts}. These stay genuinely missing (no row at all), not "
            f"filled with a partial day's revenue; they'll silently drop out of any weekly/monthly "
            f"comp that needs them, same as a real QSRSoft gap.")

    WEEK_MIN_DAYS = 5
    """A week needs at least this many of its 7 days with a real matched pair before its comp %
    is trusted -- the weekly analog of month_comp's min_days=25. Added 2026-12-14 alongside the
    lifelenz completeness guard: that guard alone can still leave a week with only 3-4 real days
    (e.g. week ending 2026-12-01 had 4 of 7 days excluded as incomplete), and computing a ratio
    off that few days is the same "fabricate from insufficient data" problem month_comp already
    guards against, just smaller. A blank cell here beats a number nobody should trust."""

    def week_sum(loc, week_end):
        """n counts only days with a REAL PAIR (both this-year and matched-LY-year legs present)
        -- not just any day with a current-side row. A backfilled day whose 364-day-back LY match
        wasn't found in by_loc_dt has `ly_product_sales is None`; counting it toward n anyway
        would hide exactly the kind of partial week WEEK_MIN_DAYS exists to catch (see callers)."""
        start = add_days(week_end, -6)
        sales = ly_sales = trans = ly_trans = n = 0
        d = start
        drows = by_loc_dt.get(loc, {})
        while d <= week_end:
            row = drows.get(d.isoformat())
            if row:
                sales += row['product_sales'] or 0
                ly_sales += row['ly_product_sales'] or 0
                trans += row['transactions'] or 0
                ly_trans += row['ly_transactions'] or 0
                if row.get('ly_product_sales') is not None:
                    n += 1
            d = add_days(d, 1)
        return sales, ly_sales, trans, ly_trans, n

    def month_own_sum(loc, y, m):
        """This store's OWN recorded sales for a genuine calendar month -- not QSRSoft's `ly_`
        shadow field. A calendar MONTH comparison must diff two independently-summed calendar
        months, not lean on a 364-day/52-week matched-weekday field: that field is right for a
        week-to-week comparison (see week_sum), but pairs the wrong specific days once a
        calendar-month boundary crosses the fixed Dec 24-Jan 1 holiday cluster. Measured
        2026-09-11: relying on `ly_product_sales` for a calendar-month sum put December +5.2pp
        off (26/27 stores) against a confirmed-correct value; this two-sided calendar sum
        matches it to within 0.05pp, and every other month to within ~0.1pp (down from
        ~0.2-1.8pp of pre-existing noise) -- so this is strictly the more accurate method for
        BOTH the anomalous and the previously "fine" months. See
        memory/finding-dar-ly-holiday-mismatch-2026-09-11.md.
        """
        prefix = f"{y}-{m:02d}-"
        sales = trans = n = 0
        for dt_str, row in by_loc_dt.get(loc, {}).items():
            if not dt_str.startswith(prefix):
                continue
            sales += row['product_sales'] or 0
            trans += row['transactions'] or 0
            n += 1
        return sales, trans, n

    def month_comp(loc, y, m, min_days=25):
        cur_sales, _, cur_n = month_own_sum(loc, y, m)
        ly_sales, _, ly_n = month_own_sum(loc, y - 1, m)
        if cur_n < min_days or ly_n < min_days or ly_sales <= 0:
            return None
        return cur_sales / ly_sales - 1

    ops_report_overrides = ops_report_overrides or {}

    def week_gc(loc, we):
        """(trans, ly_trans) for one week -- the real Ops Report's STW GC/STW GC LY when an
        override exists AND both legs are present, else the day-level week_sum figure."""
        ov = ops_report_overrides.get((loc, we.isoformat()))
        if ov and ov.get('gcCur') is not None and ov.get('gcLY') is not None:
            return ov['gcCur'], ov['gcLY']
        _, _, trans, ly_trans, _ = week_sum(loc, we)
        return trans, ly_trans

    out = {'weekEndings': [w.isoformat() for w in week_endings], 'months': months, 'locs': locs,
           'weekly': {}, 'monthly': {}, 'lyMonth': {}, 'gcL6W': {}, 'gcL2W': {}}

    for loc in locs:
        weekly = []
        for we in week_endings:
            ov = ops_report_overrides.get((loc, we.isoformat()))
            if ov:
                # Real QSRSoft-sourced weekly totals (ground truth, unaffected by the DAR-pull
                # pause) -- trusted outright, no WEEK_MIN_DAYS check (that guard exists only to
                # protect the LifeLenz-derived figure from a too-thin week of day-level data).
                weekly.append(ov['salesCur'] / ov['salesLY'] - 1 if ov['salesLY'] > 0 else None)
                continue
            sales, ly_sales, _, _, n = week_sum(loc, we)
            weekly.append(sales / ly_sales - 1 if ly_sales > 0 and n >= WEEK_MIN_DAYS else None)
        out['weekly'][loc] = weekly

        out['monthly'][loc] = [month_comp(loc, y, m) for (y, m) in months]

        out['lyMonth'][loc] = month_comp(loc, forecast_year - 1, forecast_month)

        t6 = lt6 = t2 = lt2 = 0
        for we in week_endings[-6:]:
            trans, ly_trans = week_gc(loc, we)
            t6 += trans; lt6 += ly_trans
        for we in week_endings[-2:]:
            trans, ly_trans = week_gc(loc, we)
            t2 += trans; lt2 += ly_trans
        out['gcL6W'][loc] = t6 / lt6 - 1 if lt6 > 0 else None
        out['gcL2W'][loc] = t2 / lt2 - 1 if lt2 > 0 else None

    return out


# ── Workbook surgery ─────────────────────────────────────────────────────────────────────────

def cell_regex(addr):
    return re.compile(r'<c r="' + re.escape(addr) + r'"([^>]*?)(?:/>|>(.*?)</c>)', re.DOTALL)


def get_style(addr, xml_text):
    m = cell_regex(addr).search(xml_text)
    if not m:
        raise ValueError(f"cell {addr} not found in worksheet XML")
    sm = re.search(r's="(\d+)"', m.group(1))
    return sm.group(1) if sm else None


def set_numeric(xml_text, addr, value):
    style = get_style(addr, xml_text)
    new = f'<c r="{addr}" s="{style}"/>' if value is None else f'<c r="{addr}" s="{style}"><v>{value!r}</v></c>'
    xml_text, n = cell_regex(addr).subn(new, xml_text, count=1)
    assert n == 1, f"failed to replace {addr}"
    return xml_text


def set_text(xml_text, addr, text):
    style = get_style(addr, xml_text)
    esc = text.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    new = f'<c r="{addr}" s="{style}" t="inlineStr"><is><t>{esc}</t></is></c>'
    xml_text, n = cell_regex(addr).subn(new, xml_text, count=1)
    assert n == 1, f"failed to replace {addr}"
    return xml_text


def find_data_input_sheet_path(zin):
    wb_xml = zin.read('xl/workbook.xml').decode()
    m = re.search(r'<sheet name="Data Input"[^>]*r:id="(rId\d+)"', wb_xml)
    if not m:
        raise ValueError('"Data Input" sheet not found in xl/workbook.xml')
    rid = m.group(1)
    rels_xml = zin.read('xl/_rels/workbook.xml.rels').decode()
    m2 = re.search(r'Id="' + re.escape(rid) + r'"[^>]*Target="([^"]+)"', rels_xml)
    if not m2:
        raise ValueError(f'{rid} not found in workbook.xml.rels')
    return 'xl/' + m2.group(1)


def detect_loc_formula_col(sheet_xml):
    """The per-store data rows in each Data Input block key off a column-A formula referencing
    'Table 1 (2)' (its own store-number column) -- e.g. 'Table 1 (2)'!AJ3. That column letter is
    NOT stable across workbook revisions: it shifted from AJ to AK between the workbook versions
    seen 2026-09-11 and 2026-11-27 (the owner added/removed a column in 'Table 1 (2)' upstream of
    it), which broke this script's old hardcoded 'AJ' match outright (ValueError, no silent wrong
    data -- the fail-closed behavior is what caught this). Detect the real column letter from the
    sheet itself instead of hardcoding one, so a future shift doesn't require another manual patch."""
    m = re.search(r"<c r=\"A\d+\"[^>]*><f>'Table 1 \(2\)'!([A-Z]+)\d+</f>", sheet_xml)
    if not m:
        raise ValueError("no column-A formula referencing 'Table 1 (2)' found anywhere in the sheet "
                          "-- the per-store row structure may have changed more than just the column letter")
    return m.group(1)


def resolve_block_starts(sheet_xml, shared_strings, loc_col):
    """Return {label: first_row_of_per-store_data} for the three Data Input blocks, found by
    matching each block's header text against sharedStrings, then finding the row containing
    that string index, then walking forward to the first row whose A-cell formula matches
    'Table 1 (2)'!<loc_col><n> (the first per-store data row of that block)."""
    targets = {
        'block1': 'Block 1 — Weekly Comp % by Store',
        'block2': 'Block 2 — Monthly Comp % by Store',
        'block3': 'Block 3 — Two-Year Stack',
    }
    starts = {}
    for key, needle in targets.items():
        idx = None
        for i, s in enumerate(shared_strings):
            if s.startswith(needle):
                idx = i
                break
        if idx is None:
            raise ValueError(f'shared string starting with {needle!r} not found')
        m = re.search(r'<row r="(\d+)"[^>]*><c r="A\d+"[^>]*t="s"><v>' + str(idx) + r'</v></c>', sheet_xml)
        if not m:
            raise ValueError(f'no cell references shared string {idx} ({needle!r})')
        header_row = int(m.group(1))
        # walk forward to the first `'Table 1 (2)'!<loc_col>` formula row
        for r in range(header_row + 1, header_row + 6):
            if re.search(r'<row r="' + str(r) + r'"[^>]*><c r="A' + str(r) + r'"[^>]*><f>\'Table 1 \(2\)\'!' + loc_col, sheet_xml):
                starts[key] = r
                break
        if key not in starts:
            raise ValueError(f'no per-store data row found after header row {header_row} for {needle!r}')
    return starts


def read_block_rows(sheet_xml, first_row, loc_col):
    """Return [(row, loc_or_None), ...] for every per-store row in a block, starting at
    first_row, until a row whose A-cell has no 'Table 1 (2)' reference at all (the true end of
    the block). A row is included with loc=None, not treated as the end, when its A-cell DOES
    reference 'Table 1 (2)' but as a broken #REF! formula -- confirmed 2026-11-27: the workbook
    keeps a placeholder row for 18213 (the relocated/superseded Lindsay store, replaced by
    44689) at a fixed position in every block, and its 'Table 1 (2)' column got deleted at some
    point, turning a once-valid 'Table 1 (2)'!<col><n> reference into '#REF!'. The OLD version of
    this function (count_loc_rows, a simple count-while-matching loop) stopped dead the instant it
    hit that one broken row, undercounting every block by however many real stores sat beyond it
    (11 of 28 here) -- a silent, serious bug: it didn't crash, it just silently wrote live data
    into the wrong rows for 16 real stores, matching the owner's live data list to the WRONG row
    positions.
    A row's real store number is read directly from its own cached <v> (e.g. 3708), not inferred
    from position in a separately-sorted list of live locs -- this is what makes it fault-tolerant
    to a gap like this one without needing to know in advance how many gaps exist or where."""
    out = []
    r = first_row
    while True:
        row_m = re.search(r'<row r="' + str(r) + r'"[^>]*><c r="A' + str(r) + r'"([^>]*)>(.*?)</c>', sheet_xml, re.DOTALL)
        if not row_m:
            break
        a_attrs, a_body = row_m.group(1), row_m.group(2)
        if f"'Table 1 (2)'!{loc_col}" in a_body:
            v_m = re.search(r'<v>(\d+)</v>', a_body)
            if not v_m:
                raise ValueError(f"row {r}: found a valid 'Table 1 (2)'!{loc_col} formula but no cached numeric <v> to read the store number from")
            out.append((r, v_m.group(1)))
        elif "'Table 1 (2)'!#REF!" in a_body:
            out.append((r, None))
        else:
            break
        r += 1
    return out


def parse_shared_strings(zin):
    try:
        xml = zin.read('xl/sharedStrings.xml').decode()
    except KeyError:
        return []
    out = []
    for m in re.finditer(r'<si>(.*?)</si>', xml, re.DOTALL):
        text = ''.join(re.findall(r'<t[^>]*>(.*?)</t>', m.group(1), re.DOTALL))
        out.append(text)
    return out


def patch_workbook(input_path, output_path, data, forecast_label):
    with zipfile.ZipFile(input_path, 'r') as zin:
        sheet_path = find_data_input_sheet_path(zin)
        sheet_xml = zin.read(sheet_path).decode()
        shared_strings = parse_shared_strings(zin)
        loc_col = detect_loc_formula_col(sheet_xml)
        starts = resolve_block_starts(sheet_xml, shared_strings, loc_col)
        block_rows = {key: read_block_rows(sheet_xml, starts[key], loc_col) for key in starts}
        log(f"Data Input sheet: {sheet_path}")
        log(f"'Table 1 (2)' loc-formula column: {loc_col}")
        for key, rows in block_rows.items():
            real = [loc for _, loc in rows if loc is not None]
            placeholders = len(rows) - len(real)
            log(f"{key}: starts row {starts[key]}, {len(rows)} total rows ({len(real)} real stores, "
                f"{placeholders} placeholder/#REF! row(s) left untouched)")

        for key, rows in block_rows.items():
            missing = [loc for _, loc in rows if loc is not None and loc not in data['locs']]
            if missing:
                log(f"⚠️  NOTE: {key} has real store row(s) for loc(s) {missing} with no matching "
                    f"live data -- those rows will be left untouched, not zeroed out.")

        COL13 = list("BCDEFGHIJKLMN")
        COL12 = list("BCDEFGHIJKLM")

        xml = sheet_xml
        xml = set_text(xml, 'B3', forecast_label)

        for i, we in enumerate(data['weekEndings']):
            y, m, d = (int(x) for x in we.split('-'))
            serial = (datetime.date(y, m, d) - EPOCH).days
            xml = set_numeric(xml, COL13[i] + '7', serial)

        for row, loc in block_rows['block1']:
            if loc is None or loc not in data['weekly']:
                continue
            for j, comp in enumerate(data['weekly'][loc]):
                xml = set_numeric(xml, COL13[j] + str(row), comp)

        for i, (y, m) in enumerate(data['months']):
            label = f"{MONTH_ABBR[m-1]}-{str(y)[2:]}"
            xml = set_text(xml, COL12[i] + str(starts['block2'] - 2), label)  # header row = block2 start - 2

        for row, loc in block_rows['block2']:
            if loc is None or loc not in data['monthly']:
                continue
            for j, comp in enumerate(data['monthly'][loc]):
                xml = set_numeric(xml, COL12[j] + str(row), comp)

        for row, loc in block_rows['block3']:
            if loc is None or loc not in data['lyMonth']:
                continue
            xml = set_numeric(xml, 'B' + str(row), data['lyMonth'][loc])
            xml = set_numeric(xml, 'C' + str(row), data['gcL6W'][loc])
            xml = set_numeric(xml, 'D' + str(row), data['gcL2W'][loc])

        # Read every original part into memory NOW, before writing anything -- output_path may be
        # the SAME file as input_path (the documented default: "defaults to overwriting --input").
        # Opening a 'w' ZipFile on that path truncates the file on disk immediately; the old code
        # kept lazily calling zin.read() on other parts AFTER that truncation, which raised
        # `zipfile.BadZipFile: Truncated file header` (reproduced 2026-09-14 running exactly the
        # documented no-`--output` invocation -- this is almost certainly the "did not work
        # properly" the owner hit, not a usage mistake). Capturing every part's bytes here, while
        # zin is still backed by the untouched original file, avoids the self-clobber. It also
        # gives verify_roundtrip a true pre-write snapshot to diff against even when
        # output_path == input_path, where re-reading input_path afterward would just compare the
        # new file to itself and silently prove nothing.
        original_parts = {item.filename: (item, zin.read(item.filename)) for item in zin.infolist()}

    with zipfile.ZipFile(output_path, 'w', zipfile.ZIP_DEFLATED) as zout:
        for filename, (item, content) in original_parts.items():
            if filename == sheet_path:
                content = xml.encode()
            zi = zipfile.ZipInfo(filename, date_time=item.date_time)
            zi.compress_type = item.compress_type
            zi.external_attr = item.external_attr
            zout.writestr(zi, content)

    verify_roundtrip(original_parts, output_path, sheet_path)


def verify_roundtrip(original_parts, output_path, sheet_path):
    with zipfile.ZipFile(output_path) as zout:
        names_in, names_out = set(original_parts.keys()), set(zout.namelist())
        if names_in != names_out:
            raise AssertionError(f"part list changed! missing={names_in-names_out} extra={names_out-names_in}")
        changed = [n for n in names_in if n != sheet_path and original_parts[n][1] != zout.read(n)]
        if changed:
            raise AssertionError(f"unexpected parts changed besides {sheet_path}: {changed}")
    log(f"✓ verified: only {sheet_path} changed, all {len(names_in)} other parts byte-identical")


# ── CLI ──────────────────────────────────────────────────────────────────────────────────────

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--input', required=True)
    ap.add_argument('--output', default=None, help='defaults to overwriting --input')
    ap.add_argument('--forecast-month', required=True, help='YYYY-MM, e.g. 2026-11')
    ap.add_argument('--today', default=None, help='ISO date override, default = real today')
    ap.add_argument('--ops-report-dir', default=None,
                     help="optional local directory of 'Operations Report <start> to <end>...xlsx' "
                          "files -- same exact-week-match + parse as the Supabase-queued ones "
                          "(fetch_ops_report_week_overrides), for a week whose export reached this "
                          "session directly rather than through the owner's own upload pipeline. "
                          "A local file wins over a Supabase-queued one for the same week.")
    args = ap.parse_args()

    import os
    base_url = os.environ.get('VITE_SUPABASE_URL')
    key = os.environ.get('SUPABASE_SERVICE_ROLE_KEY')
    if not base_url or not key:
        log("ERROR: set VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.")
        sys.exit(1)

    fy, fm = (int(x) for x in args.forecast_month.split('-'))
    today = datetime.date.fromisoformat(args.today) if args.today else datetime.date.today()
    output = args.output or args.input

    # Block 2's oldest month (M-12) and Block 3's forecast-month LY-comp both now need their OWN
    # calendar-matched prior year fetched too (see month_comp) -- roughly 2 years back from
    # whichever of "today" or the forecast month is earlier, plus a day-count buffer.
    closed_m, closed_y = today.month - 1, today.year
    if closed_m == 0:
        closed_m, closed_y = 12, closed_y - 1
    m12_m, m12_y = closed_m - 11, closed_y
    while m12_m <= 0:
        m12_m += 12
        m12_y -= 1
    since = min(
        datetime.date(m12_y - 1, m12_m, 1),
        datetime.date(fy - 2, fm, 1),
        add_days(today, -400),
    )
    log(f"Fetching qsr_daily_activity_rollup from {since.isoformat()} through {today.isoformat()}...")
    rows = fetch_rollup_rows(base_url, key, since.isoformat())
    log(f"Pulled {len(rows)} rows.")

    # LifeLenz DAR only needs to cover the trailing gap (qsr_daily_activity_rollup's pause started
    # 2026-11-16; lifelenz_dar has no history before 2026-11-17 anyway), not the full ~2-year
    # `since` window -- a short fixed lookback keeps this fetch cheap regardless of how far back
    # `since` reaches for the monthly/LY comps above.
    ll_since = add_days(today, -30)
    log(f"Fetching lifelenz_dar from {ll_since.isoformat()} through {today.isoformat()} "
        f"(gap-fill source, not a primary source)...")
    lifelenz_rows = fetch_lifelenz_dar_rows(base_url, key, ll_since.isoformat())
    lifelenz_daily = aggregate_lifelenz_daily(lifelenz_rows)
    log(f"Pulled {len(lifelenz_rows)} lifelenz_dar rows ({sum(len(v) for v in lifelenz_daily.values())} store-days).")

    log("Checking for real Operations Report weekly totals to use as ground truth in place of "
        "the LifeLenz backfill (owner's own weekly QSRSoft export, per-week exact match only)...")
    weeks_needed = week_endings_through(today)
    ops_report_overrides = fetch_ops_report_week_overrides(base_url, key, weeks_needed)
    if args.ops_report_dir:
        local = load_local_ops_report_overrides(args.ops_report_dir, weeks_needed)
        ops_report_overrides.update(local)  # local file wins over a Supabase-queued one
    if not ops_report_overrides:
        log("  (none matched any of the 13 weeks this run needs -- every week falls back to the "
            "LifeLenz-derived figure, same as before this feature existed)")

    data = compute(rows, today, fy, fm, lifelenz_daily, ops_report_overrides)

    forecast_label = f"{MONTH_ABBR[fm-1]}-{fy}"
    log(f"Patching {args.input} -> {output} for forecast month {forecast_label}...")
    patch_workbook(args.input, output, data, forecast_label)
    log("Done.")


if __name__ == '__main__':
    main()
