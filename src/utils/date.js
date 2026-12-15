// @ts-nocheck
const addD=(d,n)=>new Date(new Date(d).getTime()+n*86400000);
// dKey: calendar day → "YYYY-MM-DD". Builds every per-(loc,date) index key in the app, so a
// row's day must not depend on which representation it happens to carry.
//
// The string guard is load-bearing. `new Date('2025-07-15')` parses as UTC midnight while
// getFullYear/getMonth/getDate read LOCAL, so in America/Chicago (UTC-5) that Date is
// 2025-07-14 19:00 local and the old implementation returned "2025-07-14". Rows built by
// loaders (`new Date(report_date + 'T00:00:00')` — local midnight) keyed correctly; rows
// rehydrated from cache as strings keyed one day EARLY.
//
// Nothing fails while both sides of a lookup use the same form. It breaks when they diverge:
// fetchLY queries laborIdx with dKey(date - 364d) as a Date against an index built from
// string-dated rows, so every lookup missed — "0/146 rows had valid LY" (Notes 61).
//
// A date-only or ISO string ALREADY names a calendar day; round-tripping it through a timezone
// can only corrupt it. Take the prefix verbatim, exactly as nDK does below.
const dKey=d=>{
  if(typeof d==='string'){
    const m=/^(\d{4}-\d{2}-\d{2})/.exec(d);
    if(m) return m[1];
  }
  const dt=d instanceof Date?d:new Date(d);
  return dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0')+'-'+String(dt.getDate()).padStart(2,'0');
};
// nDK: normalize ANY date key → YYYY-MM-DD ISO string.
// Handles: Date objects, full ISO datetimes ("2023-11-23T12:00:00.000Z"), date-only strings.
// Used everywhere tag lookups happen so storage format never drifts.
const nDK=dk=>{
  if(!dk) return '';
  if(dk instanceof Date) return dKey(dk);
  const s=String(dk);
  if(s.length>10&&s.includes('T')) return s.slice(0,10); // strip time from full ISO
  return s;
};

const dowOf=d=>new Date(d).getDay();

const addDR=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
function sodOf(d){const r=new Date(d);r.setHours(0,0,0,0);return r;}
function eodOf(d){const r=new Date(d);r.setHours(23,59,59,999);return r;}
// Module-level week start day (updated when settings load/change)
let _weekStartDay = 3; // 0=Sun, 1=Mon, 3=Wed (McDonald's standard)
function setWeekStartDay(d){ _weekStartDay = (d!==undefined?d:3); }

/**
 * The start of the week CONTAINING an arbitrary date, honouring the configured week
 * start (0=Sun, 1=Mon, 3=Wed — McDonald's standard, and this org's setting).
 *
 * THIS EXISTS BECAUSE ITS ABSENCE CAUSED A BUG CLASS. Until 2026-08-08 this module
 * exported only mwStart(), which answers "the week containing TODAY". Every caller that
 * needed the week containing some OTHER date had to hand-roll the arithmetic — and an
 * audit found 23 distinct week-boundary computations across 13 files, of which 12
 * hardcoded a day and one had the subtraction inverted. The same defect had already been
 * fixed twice, per-panel, and survived both times because no shared helper was extracted.
 *
 * Use this instead of writing `getDay()` arithmetic. If you find yourself computing a
 * week boundary by hand, that is the bug.
 */
function weekStartOf(date, wsd){
  const startDay = (wsd!==undefined?wsd:_weekStartDay);
  // A bare 'YYYY-MM-DD' string (exactly what an <input type="date"> hands back) parses as
  // UTC midnight; every timezone behind UTC (every US zone) then reads getDay()/getDate()
  // as the PREVIOUS calendar day. That's harmless most of the week, but when the picked
  // date IS the configured week-start weekday itself, it shifts `diff` by a full 7 and
  // returns the PRIOR week entirely -- confirmed 2026-08-27 (owner report: picking the
  // week-start date on the Leadership One-Pager showed the previous week). Same defect
  // dKey() above already guards against (see its header comment) -- this function just
  // didn't inherit the guard when it was added. Only date-only strings are affected; a
  // datetime string or a Date object already carries an unambiguous instant.
  const dateOnly = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const d = sodOf(date instanceof Date ? date : new Date(dateOnly ? date + 'T00:00:00' : date));
  const diff = (d.getDay() - startDay + 7) % 7;   // days SINCE the week start
  return addD(d, -diff);
}

/** The week start containing a date, as a YYYY-MM-DD key. */
function weekKeyOf(date, wsd){ return dKey(weekStartOf(date, wsd)); }

function mwStart(wsd){
  // wsd = week start day: 0=Sun,1=Mon,3=Wed. Default 3 (Wed) per McDonald's standard.
  return weekStartOf(new Date(), wsd);
}
function nwStart(wsd){return addD(mwStart(wsd),7);}
function fmtDI(d){return dKey(d);}
function fmtRng(s,e){if(dKey(s)===dKey(e))return s.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});return s.toLocaleDateString('en-US',{month:'short',day:'numeric'})+' – '+e.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});}
// nDays: inclusive calendar-day count between two instants. Normalizes BOTH ends to
// start-of-day before diffing — found live 2026-12-15 (owner report, "This Week" topbar chip
// reading "(8d)" for a real 7-day week). Root cause: callers routinely pass sodOf(start)/
// eodOf(end) (e.g. every DATE_PRESETS entry in shell.js), so `e-s` for a genuine 7-calendar-day
// span is 6 days + 86399999ms = 6.999999988... days, not clean 7 — and that FP residue is on
// the side Math.round rounds UP, silently adding a day to every "(Nd)" label app-wide (the
// topbar DatePicker's own header chip AND its "Dec 9 – Dec 15 · Nd" footer line, both driven by
// this one function). sodOf() on both ends removes the sub-day residue before the integer
// day-count math ever sees it, so a real 7-day window reads 7, not 8.
function nDays(s,e){return Math.round((sodOf(e)-sodOf(s))/86400000)+1;}
function rngMode(s,e){const now=sodOf(new Date());if(sodOf(s)>now)return'future';if(eodOf(e)<now)return'past';return'mixed';}

function dFmt(d,opts){if(!d)return '—';return d.toLocaleDateString('en-US',opts||{month:'short',day:'numeric',year:'numeric'});}
function dFmtShort(d){return d?d.toLocaleDateString('en-US',{month:'short',day:'numeric'}):'—';}
function dFmtDow(d){return d?d.toLocaleDateString('en-US',{weekday:'short'}):'—';}
function thisWeek(){const s=mwStart();const e=new Date(s.getTime()+6*86400000);return{s:sodOf(s),e:eodOf(e),label:'This Week'};}

// spanTagInfo — the "As of" per-tile freshness tag (dispatch #168). Extracted from
// at-a-glance.js's _spanTag (v4.837, closure-bound there) so a second panel (Store
// Dashboard) can render the SAME tile-freshness label instead of an independently-drifting
// copy. This is deliberately only the PURE half: given the rows a tile is actually
// aggregating and "today", compute the real date SPAN those rows cover (not just the
// newest date) and format the label/tooltip text — including the ⚠ note for a caller-
// supplied fallback. It does NOT decide *when* a fallback applies (that stays local to
// each panel — at-a-glance.js's effectiveDateRange 30-day-lookback memo is closed over
// panel-wide state that has no reason to generalize) — the caller passes isFallback/
// fallbackLabel in `opts` after making that call itself.
//
// rows: array of {date, ...} (date: Date | ISO/date-only string). Only entries with
// date <= today count, matching the original's "don't let a future-dated row (e.g.
// LifeLenz's forward schedule) skew the span" behavior.
// opts: {isFallback, fallbackLabel} — fallbackLabel is used in the tooltip text only when
// isFallback is true; defaults to 'selected range' if omitted, matching the original.
// Returns null when rows has nothing dated <= today (same as the original returning null
// so callers render nothing), else {text, tip, isFallback}.
function spanTagInfo(rows, today, opts){
  const tMs=(today instanceof Date?today:new Date(today)).getTime();
  let lo=null,hi=null; const days=new Set();
  for(const r of (rows||[])){ if(!r||!r.date)continue;
    const d=r.date instanceof Date?r.date:new Date(r.date); const ms=d.getTime();
    if(isNaN(ms)||ms>tMs)continue;
    if(!lo||ms<lo.getTime())lo=d;
    if(!hi||ms>hi.getTime())hi=d;
    days.add(dKey(d));
  }
  if(!hi) return null;
  const f=d=>d.toLocaleDateString('en-US',{month:'numeric',day:'numeric'});
  const one=!lo||f(lo)===f(hi);
  const fb=!!(opts&&opts.isFallback);
  const rangeTxt=one?f(hi):f(lo)+'–'+f(hi);
  const tip='Data shown spans '+rangeTxt+' · '+days.size+' day'+(days.size===1?'':'s')+' present'
    +(fb?'  ⚠ No data in the selected period ('+((opts&&opts.fallbackLabel)||'selected range')
      +') — showing the most recent 30 days of available data instead.':'');
  return {text:rangeTxt+(fb?' ⚠':''), tip, isFallback:fb};
}

// businessDate/lastClosedBusinessDay moved here from engine/swing-feed.js (issue #131 PR
// review) so a UI-layer caller (src/components/) can import the ABC-cutover-aware "last
// closed day" logic without reaching into engine/ code — swing-feed.js re-exports both so
// its existing 13 importers are unaffected.
const _pad=n=>String(n).padStart(2,'0');
/**
 * The current McDonald's business date, accounting for the 4:00am ABC cutover — at 2am
 * the business day is still yesterday's.
 *
 * This exists because of a real miss: weeklyBuckets counted 7 ROWS as a complete week,
 * but the 7th row was TODAY, still filling. Measured on 2026-08-07, store 10422 had rung
 * $7,359 against a typical closed day of $11,003 — 67% — so the current week was being
 * judged on ~$3,600 of sales that had not happened yet. Worse, the figure moved through
 * the day: scarier in the morning, milder by close. An alarm whose number changes while
 * you look at it is an alarm nobody trusts.
 */
function businessDate(now=new Date()){
  const d=new Date(now.getTime()-4*3600e3);
  return `${d.getFullYear()}-${_pad(d.getMonth()+1)}-${_pad(d.getDate())}`;
}
/**
 * The last CLOSED business day, as a Date at local midnight — the correct upper bound for
 * any trailing comparison window. A window that ends at literal `now`/`Date.now()` instead
 * includes today's still-filling partial day, which (for a vs-LY ratio) gets matched against
 * a FULL last-year day and inflates every decline, or (for a same-year average/anomaly
 * baseline) drags the aggregate toward whatever fraction of a normal day has rung so far.
 * This recurred across the codebase five separate times (signature #4 — see
 * memory/plan-data-integrity-sweep.md) because the correct fix was 3-4 lines of
 * `addD(new Date(businessDate()+'T00:00:00'),-1)` boilerplate re-derived at each site rather
 * than one shared, importable answer. Uses calendar-safe `setDate()`, not ms arithmetic, so a
 * DST transition can't shift the returned date by an hour into the wrong calendar day.
 */
function lastClosedBusinessDay(now=new Date()){
  const d=new Date(businessDate(now)+'T00:00:00');
  d.setDate(d.getDate()-1);
  return d;
}

// utcHourToCtLabel — labels a stored UTC hour (an org_config-backed scheduled-send hour, e.g.
// eom_digest_config.sendHourUtc) in CT for an hour-picker <select>, e.g. utcHourToCtLabel(23) ->
// "6:00 PM CT". Moved here from eom-dashboard.js (dispatch #217's original "⚙️ Scheduled send"
// row) so a second caller (the Email Digests panel, which surfaces the SAME stored hours for
// eom_digest/weekly_cycle_digest without duplicating the label logic a second time) can import
// it without reaching into a 5000-line view file. Uses TODAY's date so the label reflects
// whichever of CDT/CST is currently in effect — the value STORED is always the plain UTC hour;
// only the on-screen label moves with DST. No DST-aware precision beyond what a single hour
// dropdown reasonably implies is needed here (same as the original dispatch's own scope note).
function utcHourToCtLabel(hourUtc){
  const d=new Date(); d.setUTCHours(hourUtc,0,0,0);
  return new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hour:'numeric',minute:'2-digit',hourCycle:'h12'}).format(d)+' CT';
}

export { addD, addDR, dKey, nDK, dowOf, sodOf, eodOf, setWeekStartDay, weekStartOf, weekKeyOf, mwStart, nwStart, fmtDI, fmtRng, nDays, rngMode, dFmt, dFmtShort, dFmtDow, thisWeek, businessDate, lastClosedBusinessDay, spanTagInfo, utcHourToCtLabel };
