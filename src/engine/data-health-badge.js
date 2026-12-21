// @ts-nocheck
// ── Data health badge logic (card req-1797373938001) ───────────────────────────────────────
// Pure rules behind the Daybreak "is today's data checked?" badge, kept out of the component so a
// test can drive every case through the real consumers without a network.
//
// SHOWN STATUS = the worse of (a) today's claude_data_health row and (b) the app's own freshness
// check. (b) is NOT a second freshness rule: it is streamFreshness() (the same per-stream verdict
// Stream Health / At-A-Glance read) fed through summarizeDataHealth() from the SAGE tool's own
// module, so the badge, SAGE's query_data_health and Stream Health can never disagree.
//
// No row for today's business date:
//   - after 10:00 AM Central AND the app's own check is ok  -> grey "Not checked yet"
//   - the app's own check is warn/crit                      -> that colour (never hidden behind
//     grey: nothing writes the table yet, so grey-over-red would bury a real stale stream)
//   - before 10:00 AM Central AND ok                        -> green from the app's own check
//   Either way the popover says the morning check isn't in yet.
import { streamFreshness } from './stream-freshness.js';
import { summarizeDataHealth } from '../../supabase/functions/sage-chat/data-health.js';
import { businessDate } from '../utils/date.js';

export const CHECK_DEADLINE_HOUR_CT = 10;
// ── "Re-check pending" (owner-approved 2026-12-18, "yes, do both") ────────────────────────────────
// The morning check runs once; if the owner then uploads the very data it flagged, the amber badge
// would stay until tomorrow. So: today's row YELLOW (never red) + the app's own check GREEN + a
// manual-upload stream relevant to what the row flagged landed AFTER row.checked_at -> a muted
// "Re-check pending" instead of amber. A newer claude_data_health row for the same business_date
// (the 3:30 PM CT re-run upserts it, so checked_at moves past the upload) always wins: this rule
// only ever reads the row's own checked_at, it never overrides a fresher row.
// ds carries NO per-stream arrival timestamp for these feeds (dar_rows' loader drops updated_at,
// and ops_sales_daily's mapper keeps none), so the arrival stamps come from loadUploadArrivals():
// newest updated_at of dar_rows / ops_sales_daily / ops_rows / ctrl_rows -- the owner's DAR and
// Operations Report uploads. Hourly LifeLenz is deliberately NOT in this list (it updates every
// hour and would mute every warn).
export const UPLOAD_STREAMS = [
  { key: 'dar_rows', label: 'Daily Activity Report' },
  { key: 'ops_sales_daily', label: 'Operations Report sales' },
  { key: 'ops_rows', label: 'Operations Report' },
  { key: 'ctrl_rows', label: 'Operations Report controls' },
];
// Row checks whose warning an upload can resolve (stores/sales/feeds/speed = data presence).
export const UPLOAD_RELEVANT_CHECKS = ['stores', 'sales', 'feeds', 'speed'];
export const RECHECK_LINE_TAIL = 'Claude re-checks at 3:30 PM CT, or ask it to re-run.';

/** Uploads relevant to today's yellow row that arrived after it was checked, newest first. [] = none. */
export function uploadsAfterCheck(row, uploads) {
  if (!row || row.status !== 'yellow' || !row.checked_at) return [];
  const checks = Array.isArray(row.checks) ? row.checks : [];
  const flagged = checks.some(c => c && (c.result === 'warn' || c.result === 'fail') && UPLOAD_RELEVANT_CHECKS.includes(String(c.name || '').toLowerCase()));
  if (!flagged) return [];
  const t0 = Date.parse(row.checked_at);
  if (!Number.isFinite(t0)) return [];
  const known = new Set(UPLOAD_STREAMS.map(u => u.key));
  return (uploads || [])
    .filter(u => u && known.has(u.key) && u.at && Date.parse(u.at) > t0)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Whether the caller should bother reading upload stamps (only a yellow row for today can use them). */
export function needsUploadCheck(rows, now = new Date()) {
  const today = businessDate(now);
  return (rows || []).some(r => r.business_date === today && r.status === 'yellow');
}

export const PARKED_CARDS_LINE = 'Parked Claude integrations are ready to pick up: insights panel, weekly store notes, deploy check record, SAGE notes (Pass req-1797367200001).';

const RANK = { green: 0, yellow: 1, red: 2 };
const FROM_APP = { ok: 'green', warn: 'yellow', crit: 'red' };

/** The app's own freshness verdict, via summarizeDataHealth. Paused streams (deliberate, owner-known
 *  silence) are not an incident, same as worstStream(), so they are left out. */
export function appHealth(ds, now = new Date()) {
  const classified = streamFreshness(ds, now)
    .filter(f => f.severity === 'ok' || f.severity === 'warn' || f.severity === 'crit')
    .map(f => ({
      key: f.key, label: f.label, severity: f.severity,
      latest_date: f.latestDate ? f.latestDate.toISOString().slice(0, 10) : null,
      stale_days: Number.isFinite(f.staleDays) ? f.staleDays : null,
    }));
  const summary = summarizeDataHealth(classified, now);
  const crit = classified.filter(c => c.severity === 'crit');
  const warn = classified.filter(c => c.severity === 'warn');
  const status = crit.length ? 'red' : warn.length ? 'yellow' : 'green';
  return {
    status, known: classified.length > 0, worst: summary.worst_stream,
    behind: crit.length + warn.length, crit: crit.length, warn: warn.length,
  };
}

/** Central-time clock parts (hourCycle pinned: ICU's default midnight rendering varies by runtime). */
export function centralParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now);
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: parseInt(p.hour, 10) };
}

/** True once the morning check is overdue: 10:00 AM Central or later, or past midnight but still
 *  inside the previous 4am business day (that day's 10 AM is long gone). */
export function pastCheckDeadline(now = new Date()) {
  const c = centralParts(now);
  return c.hour >= CHECK_DEADLINE_HOUR_CT || c.date > businessDate(now);
}

export function checkedTimeLabel(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }).format(new Date(iso)) + ' CT';
  } catch { return ''; }
}

/** True while App.js's startup load is still filling ds (2026-12-21 false "LifeLenz DAR behind" on a fresh load).
 *  Until then ds still holds the device's cached OPFS rows for every stream whose live fetch has not landed, so
 *  streamFreshness() would grade the CACHE, not the stream: measured in the real <App/> mount, a cache 11.5 h old read as
 *  "1 data stream behind (worst: LifeLenz DAR)" for the whole T2 window while the table was 34 minutes old. Same wait
 *  At-A-Glance's stale-stream alerts already have (allStreamsReady). Only App.js sets these flags, so a ds without them
 *  (tests, scoped copies) is never treated as pending. */
export function appCheckPending(ds) {
  return !!ds && (ds.streamsLoading === true || ds.startupStreamsSettled === false);
}

/** One decision object for the badge + popover. `rows` = claude_data_health rows (any dates).
 *  null while the app's own check cannot be graded yet (appCheckPending) -- the component renders nothing, same as it
 *  already does while the claude_data_health read is in flight. */
export function computeBadge({ ds, rows, now = new Date(), uploads = [] }) {
  if (appCheckPending(ds)) return null;
  const today = businessDate(now);
  const row = (rows || []).find(r => r.business_date === today) || null;
  const app = appHealth(ds, now);
  let status = app.status;
  let grey = false;
  if (row) {
    if ((RANK[row.status] ?? 0) > RANK[status]) status = row.status;
  } else if (pastCheckDeadline(now) && app.status === 'green') {
    grey = true;
  }
  const arrived = row && status === 'yellow' && app.status === 'green' ? uploadsAfterCheck(row, uploads) : [];
  const recheck = arrived.length ? {
    items: UPLOAD_STREAMS.filter(x => arrived.some(u => u.key === x.key)).map(x => x.label),
    at: arrived[0].at, atLabel: checkedTimeLabel(arrived[0].at),
  } : null;
  const tone = recheck ? 'muted' : grey ? 'muted' : status === 'red' ? 'crit' : status === 'yellow' ? 'warn' : 'good';
  const label = recheck ? 'Re-check pending' : grey ? 'Not checked yet'
    : status === 'red' ? 'Data issue' : status === 'yellow' ? 'Check data' : row ? 'Data checked' : 'Data OK';
  const appLine = app.behind
    ? `Meridian's own freshness check: ${app.behind} data stream${app.behind === 1 ? '' : 's'} behind` + (app.worst ? ` (worst: ${app.worst.label})` : '') + '.'
    : null;
  return {
    tone, label, status: recheck ? 'recheck' : grey ? 'grey' : status, recheck,
    recheckLine: recheck ? `After this check ran: ${recheck.items.join(' and ')} arrived (latest ${recheck.atLabel}). ${RECHECK_LINE_TAIL}` : null,
    row, app, appLine, businessDate: today,
    checkMissing: !row,
    headline: row ? row.headline : null,
    checks: row && Array.isArray(row.checks) ? row.checks : [],
    checkedAt: row ? row.checked_at : null,
    checkedLabel: row ? checkedTimeLabel(row.checked_at) : '',
  };
}

/** Last 14 business days ending at today's business date (inclusive), newest first, as YYYY-MM-DD. */
export function lastBusinessDays(now = new Date(), n = 14) {
  const [y, m, d] = businessDate(now).split('-').map(Number);
  const out = [];
  for (let i = 0; i < n; i++) out.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  return out;
}

/** Stream Health's resurface mechanism: how many of the last 14 business days have a Claude row. */
export function morningCheckLine(rows, now = new Date()) {
  const days = new Set(lastBusinessDays(now, 14));
  const seen = new Set((rows || []).map(r => r.business_date).filter(dt => days.has(dt)));
  const n = seen.size;
  return {
    n, of: 14, ready: n >= 14,
    text: `Claude's morning check ran on ${n} of the last 14 business days`,
    parked: n >= 14 ? PARKED_CARDS_LINE : null,
  };
}
