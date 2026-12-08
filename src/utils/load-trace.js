// @ts-nocheck
// Startup load tracer — diagnostic for the "app is unusable until the Sales chip
// loads, sometimes 2-3 minutes" problem (Notes 54 § AAG).
//
// WHY AT THE FETCH LAYER, not around each loader: the post-login effect in App.js
// runs 28 sequential `try { await … }` stages over 26+ loaders in src/lib/supabase.js,
// which are 78 plain `export async function` declarations. Instrumenting those would
// mean touching every one of them, or restructuring 28 try/catch blocks in working
// startup code. Patching fetch once observes all of it — including the pagination
// loops inside individual loaders, which per-loader timing would hide.
//
// SAFETY: off unless explicitly enabled, wrapped so a bug here can never break
// startup, and it NEVER reads a response body (that would consume the stream and
// break every caller). Row counts come from the `content-range` header Supabase
// already returns.
//
// Usage: load the app with ?trace=1 (persists across the auth redirect), then either
// wait for the auto-summary or call mfTrace() in the console. ?trace=0 or
// mfTrace.off() disables.

const KEY = 'mf_load_trace';
const QUIET_MS = 3000;   // auto-print once no Supabase request has started for this long
const BAR_W = 44;        // waterfall width in characters

let _entries = [];
let _t0 = 0;
let _quietTimer = null;
let _installed = false;

/** Extract the Supabase table name from a REST URL. Exported for tests. */
export function _parseTable(url) {
  try {
    const s = String(url);
    const m = s.match(/\/rest\/v1\/([A-Za-z0-9_]+)/);
    if (m) return m[1];
    if (s.includes('/auth/v1/')) return 'auth';
    if (s.includes('/storage/v1/')) return 'storage';
    if (s.includes('/functions/v1/')) {
      const f = s.match(/\/functions\/v1\/([A-Za-z0-9_-]+)/);
      return 'fn:' + (f ? f[1] : '?');
    }
    return null;
  } catch { return null; }
}

/** Rows reported by Supabase's content-range header ("0-999/*" or "0-41/42"). Exported for tests. */
export function _parseRows(contentRange) {
  if (!contentRange) return null;
  const m = String(contentRange).match(/^(\d+)-(\d+)\//);
  if (!m) return null;
  return (Number(m[2]) - Number(m[1])) + 1;
}

/**
 * Reduce raw entries to the numbers that answer "is this serial?".
 * wall = first start → last end. busy = union of the covered intervals.
 * sum  = naive total of every duration.
 *
 * sum/wall near 1.0 means fully serial; higher means real overlap. busy vs wall
 * exposes dead air — time inside startup where nothing was in flight at all.
 * Exported for tests.
 */
export function _summarize(entries) {
  if (!entries.length) return { n: 0, wall: 0, sum: 0, busy: 0, idle: 0, ratio: 0 };
  const starts = entries.map(e => e.t0);
  const ends = entries.map(e => e.t1);
  const wall = Math.max(...ends) - Math.min(...starts);
  const sum = entries.reduce((a, e) => a + (e.t1 - e.t0), 0);

  // Union of intervals → how much of the wall clock had at least one request open.
  const iv = entries.map(e => [e.t0, e.t1]).sort((a, b) => a[0] - b[0]);
  let busy = 0, curS = iv[0][0], curE = iv[0][1];
  for (let i = 1; i < iv.length; i++) {
    if (iv[i][0] <= curE) { curE = Math.max(curE, iv[i][1]); }
    else { busy += curE - curS; curS = iv[i][0]; curE = iv[i][1]; }
  }
  busy += curE - curS;

  return {
    n: entries.length,
    wall: Math.round(wall),
    sum: Math.round(sum),
    busy: Math.round(busy),
    idle: Math.round(wall - busy),
    ratio: wall > 0 ? +(sum / wall).toFixed(2) : 0,
  };
}

function _bar(e, min, wall) {
  if (wall <= 0) return '';
  const s = Math.round(((e.t0 - min) / wall) * BAR_W);
  const w = Math.max(1, Math.round(((e.t1 - e.t0) / wall) * BAR_W));
  return ' '.repeat(Math.min(s, BAR_W)) + '█'.repeat(Math.min(w, BAR_W - Math.min(s, BAR_W)));
}

/** Print the waterfall. Safe to call any time; returns the raw entries. */
export function printTrace() {
  try {
    if (!_entries.length) {
      console.log('[mfTrace] no Supabase requests recorded yet');
      return [];
    }
    const sorted = [..._entries].sort((a, b) => a.t0 - b.t0);
    const min = Math.min(...sorted.map(e => e.t0));
    const s = _summarize(sorted);

    console.log(
      `%c[mfTrace] ${s.n} requests · wall ${s.wall}ms · in-flight ${s.busy}ms · idle ${s.idle}ms · sum ${s.sum}ms · serialisation ${s.ratio}x`,
      'color:#f5bc00;font-weight:700'
    );
    console.log(
      s.ratio < 1.5
        ? '  → ratio near 1.0 = requests ran essentially one-at-a-time (serial).'
        : `  → ratio ${s.ratio}x = real overlap; ${s.idle}ms idle is the remaining gap.`
    );

    console.table(sorted.map(e => ({
      table: e.table,
      start: Math.round(e.t0 - min) + 'ms',
      dur: Math.round(e.t1 - e.t0) + 'ms',
      rows: e.rows ?? '',
      status: e.status,
      waterfall: _bar(e, min, s.wall),
    })));

    const slowest = [...sorted].sort((a, b) => (b.t1 - b.t0) - (a.t1 - a.t0)).slice(0, 8);
    console.log('%c  slowest:', 'font-weight:700',
      slowest.map(e => `${e.table} ${Math.round(e.t1 - e.t0)}ms`).join(' · '));

    return sorted;
  } catch (err) {
    console.warn('[mfTrace] print failed:', err);
    return [];
  }
}

function _scheduleQuietPrint() {
  try {
    clearTimeout(_quietTimer);
    _quietTimer = setTimeout(() => {
      // Verbose waterfall stays opt-in (?trace=1) -- the quiet-listener notification below
      // does NOT, since the all-user sidebar health dot (shell.js's AppSidebar footer) depends
      // on it firing for every session, traced-verbose or not.
      if (isLoadTraceEnabled()) {
        console.log('%c[mfTrace] startup settled — waterfall below', 'color:#f5bc00');
        printTrace();
      }
      try {
        const s = _summarize(_entries);
        for (const l of _quietListeners) { try { l(s); } catch { /* one bad listener must not break the rest */ } }
      } catch { /* non-fatal -- console trace above already happened */ }
    }, QUIET_MS);
  } catch { /* non-fatal */ }
}

function _enabled() {
  try {
    const q = new URLSearchParams(location.search).get('trace');
    if (q === '1') { localStorage.setItem(KEY, '1'); return true; }
    if (q === '0') { localStorage.removeItem(KEY); return false; }
    return localStorage.getItem(KEY) === '1';
  } catch { return false; }
}

// ── Developer Strip surface (topbar/status-strip audit, 2026-12-08) ─────────────────────────
// Three small, read-only accessors so a UI tile can promote a summary of what this file already
// measures, without rebuilding any instrumentation. No side effects, safe to call whether or not
// tracing is installed/enabled.

/** Whether the tracer is currently enabled for this browser (persisted `?trace=1`), WITHOUT the
 * URL-param side effect `_enabled()` has (which can write/clear localStorage as a side effect of
 * being called -- fine once, at startup, wrong to repeat on every tile render). */
export function isLoadTraceEnabled() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

/** The current summary (wall/busy/idle/ratio/n), or null if tracing has recorded nothing yet
 * (not enabled this session, or enabled but no Supabase request has happened). Safe to call at
 * any time, including before `_scheduleQuietPrint`'s own quiet timer has fired -- a caller that
 * wants the STABLE post-quiet number should prefer `onQuietTrace` below, or simply call this
 * again a few seconds later; `_entries` only grows (or resets via `mfTrace.reset()`), so this
 * never goes stale in a way that under-reports. */
export function getQuietSummary() {
  return _entries.length ? _summarize(_entries) : null;
}

/**
 * Classify a wall-clock startup-load measurement into the same red/yellow/green bands the
 * Developer Strip's "Startup load" tile has used since the 2026-12-08 topbar audit (≤5s green,
 * ≤15s yellow, >15s red), as a shared pure helper so the admin-only tile and the all-user
 * sidebar footer dot (shell.js's AppSidebar) never drift onto two different threshold sets.
 * `wallMs` is `getQuietSummary()?.wall`, or null/undefined before the first quiet period has
 * fired this session.
 */
export function classifyLoadHealth(wallMs) {
  if (wallMs == null) return { state: 'unknown', color: '#94a3b8' };
  if (wallMs <= 5000) return { state: 'good', color: '#34d399' };
  if (wallMs <= 15000) return { state: 'slow', color: 'var(--warn)' };
  return { state: 'bad', color: '#f87171' };
}

let _quietListeners = [];

/** Subscribe to the "startup settled" event (fires once per quiet period, same trigger as the
 * console auto-print above). Returns an unsubscribe function. A tile that mounts after quiet has
 * already fired (the common case -- quiet is ~3s after the last Supabase request, almost always
 * well before a human opens a settings panel) should call `getQuietSummary()` once on mount for
 * the immediate value, and use this only to catch a LATER quiet period (e.g. a background refetch
 * started after the tile mounted). */
export function onQuietTrace(cb) {
  if (typeof cb !== 'function') return () => {};
  _quietListeners.push(cb);
  return () => { _quietListeners = _quietListeners.filter(l => l !== cb); };
}

/**
 * Install the tracer. Call as early as possible — before any module has a chance to fetch.
 *
 * Always installs the fetch-layer measurement now (2026-12-08, site-health-for-all-users ask):
 * every session's sidebar footer dot (shell.js's AppSidebar) needs a real `getQuietSummary()`
 * number to classify red/yellow/green, not just the admin-only, opt-in Developer Strip. This
 * is still the same safety contract as before -- headers only, never reads a response body,
 * wrapped so a bug here can never break a real request. `_enabled()`'s ?trace=1/?trace=0
 * resolution now controls only the VERBOSE console waterfall + `window.mfTrace`, not whether
 * the measurement itself runs.
 */
export function initLoadTrace() {
  try {
    if (_installed || typeof window === 'undefined' || !window.fetch) return false;
    _enabled(); // still resolves ?trace=1/?trace=0 into localStorage for isLoadTraceEnabled()

    _installed = true;
    _t0 = performance.now();
    const orig = window.fetch.bind(window);

    window.fetch = function (input, init) {
      let table = null;
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        table = _parseTable(url);
      } catch { /* fall through untraced */ }

      if (!table) return orig(input, init);

      const t0 = performance.now() - _t0;
      _scheduleQuietPrint();
      return orig(input, init).then(res => {
        try {
          // Headers only — reading the body here would consume the stream and break
          // every caller downstream.
          _entries.push({
            table,
            t0,
            t1: performance.now() - _t0,
            status: res.status,
            rows: _parseRows(res.headers && res.headers.get && res.headers.get('content-range')),
          });
          _scheduleQuietPrint();
        } catch { /* never let tracing break a real request */ }
        return res;
      }, err => {
        try {
          _entries.push({ table, t0, t1: performance.now() - _t0, status: 'ERR', rows: null });
        } catch { /* ignore */ }
        throw err;
      });
    };

    if (isLoadTraceEnabled()) {
      window.mfTrace = printTrace;
      window.mfTrace.entries = () => _entries;
      window.mfTrace.reset = () => { _entries = []; _t0 = performance.now(); };
      window.mfTrace.off = () => {
        try { localStorage.removeItem(KEY); } catch { /* ignore */ }
        console.log('[mfTrace] verbose console output disabled (the sidebar health dot keeps measuring regardless) — reload to pick this up everywhere');
      };
      console.log('%c[mfTrace] tracing Supabase requests — call mfTrace() for the waterfall, mfTrace.off() to disable',
        'color:#f5bc00;font-weight:700');
    }
    return true;
  } catch (err) {
    console.warn('[mfTrace] init failed (app unaffected):', err);
    return false;
  }
}
