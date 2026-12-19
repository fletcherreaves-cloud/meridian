// @ts-nocheck
import Dexie from 'dexie';

// ── MeridianDB — main operational data store ─────────────────────────────
// Migrated from hand-built IndexedDB at v4. Dexie handles connection sharing,
// schema migration, and transaction management automatically.
// Data is preserved: _rk keyPath is unchanged. The old manually-named 'byLoc'
// index is superseded by Dexie's standard 'loc' index added in v5.
const db = new Dexie('MeridianDB');

db.version(4).stores({
  laborRows:   '_rk',
  opsRows:     '_rk',
  ctrlRows:    '_rk',
  fobRows:     '_rk',
  auditRows:   '_rk',
  peaksRows:   '_rk',
  darRows:     '_rk',
  pmixRows:    '_rk',
  weatherRows: '_rk',
  metadata:    '_rk',
});
db.version(5).stores({
  laborRows:   '_rk, loc',
  opsRows:     '_rk, loc',
  ctrlRows:    '_rk, loc',
  fobRows:     '_rk, loc',
  auditRows:   '_rk, loc',
  peaksRows:   '_rk, loc',
  darRows:     '_rk, loc',
  pmixRows:    '_rk',
  weatherRows: '_rk, loc',
  metadata:    '_rk',
});
// v6: drop the loc secondary indexes — never used in queries (all filtering is
// in-memory), and Chrome's IDB engine spends ~142s loading index B-trees on
// cold open of a 123k-record database.
db.version(6).stores({
  laborRows:   '_rk',
  opsRows:     '_rk',
  ctrlRows:    '_rk',
  fobRows:     '_rk',
  auditRows:   '_rk',
  peaksRows:   '_rk',
  darRows:     '_rk',
  pmixRows:    '_rk',
  weatherRows: '_rk',
  metadata:    '_rk',
});
// v7: QSRSoft email report types — Daily Glimpse, Cash Sheet, Labor Exceptions
db.version(7).stores({
  laborRows:     '_rk',
  opsRows:       '_rk',
  ctrlRows:      '_rk',
  fobRows:       '_rk',
  auditRows:     '_rk',
  peaksRows:     '_rk',
  darRows:       '_rk',
  pmixRows:      '_rk',
  weatherRows:   '_rk',
  metadata:      '_rk',
  glimpseRows:   '_rk',
  cashRows:      '_rk',
  exceptionRows: '_rk',
});

const DATA_STORES = ['laborRows','opsRows','ctrlRows','fobRows',
                     'auditRows','peaksRows','darRows','pmixRows','weatherRows',
                     'glimpseRows','cashRows','exceptionRows'];

function idbDateKey(d) {
  if (!d) return '0000-00-00';
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

async function idbPutRows(storeName, rows) {
  if (!rows || !rows.length) return;
  try {
    const records = rows.map(r => {
      const dk = idbDateKey(r.date || r.d);
      const rk = `${r.loc || '_'}:${dk}`;
      return { ...r, _rk: rk, _d: dk, date: r.date instanceof Date ? dk : r.date };
    });
    await db[storeName].bulkPut(records);
  } catch (e) { console.warn('IDB put failed:', e); }
}

// Raw IDB reader — bypasses Dexie's open() overhead for reads.
// IMPORTANT: Dexie multiplies its version numbers by 10 internally.
// db.version(7) → IDB version 70. Must match or reads throw VersionError.
const _DB_VERSION = 70; // = Dexie version 7 × 10
const _ALL_STORES = {
  laborRows:'_rk', opsRows:'_rk', ctrlRows:'_rk', fobRows:'_rk',
  auditRows:'_rk', peaksRows:'_rk', darRows:'_rk', pmixRows:'_rk',
  weatherRows:'_rk', metadata:'_rk',
  glimpseRows:'_rk', cashRows:'_rk', exceptionRows:'_rk',
};
const _LOC_INDEX_STORES = ['laborRows','opsRows','ctrlRows','fobRows','auditRows','peaksRows','darRows','weatherRows'];

let _rawIDB = null;
let _rawIDBPromise = null;
function getRawIDB() {
  if (_rawIDB) return Promise.resolve(_rawIDB);
  if (_rawIDBPromise) return _rawIDBPromise;
  _rawIDBPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('MeridianDB', _DB_VERSION);
    req.onupgradeneeded = e => {
      const idb = e.target.result;
      const tx  = e.target.transaction;
      const old = e.oldVersion;
      if (old === 0) {
        // Fresh install — create all stores
        for (const [name, key] of Object.entries(_ALL_STORES)) {
          if (!idb.objectStoreNames.contains(name)) idb.createObjectStore(name, {keyPath: key});
        }
      } else if (old === 50) {
        // IDB 50 = Dexie v5 — drop the unused loc secondary indexes
        for (const name of _LOC_INDEX_STORES) {
          try {
            const store = tx.objectStore(name);
            if ([...store.indexNames].includes('loc')) store.deleteIndex('loc');
          } catch(_) {}
        }
      } else if (old === 60) {
        // IDB 60 = Dexie v6 → v7: add new QSRSoft stores
        for (const name of ['glimpseRows','cashRows','exceptionRows']) {
          if (!idb.objectStoreNames.contains(name)) idb.createObjectStore(name, {keyPath:'_rk'});
        }
      }
      // old 40 (Dexie v4) or old 70 (already current): no schema changes needed
    };
    req.onsuccess = e => {
      _rawIDB = e.target.result;
      _rawIDB.onversionchange = () => { _rawIDB.close(); _rawIDB = null; _rawIDBPromise = null; };
      resolve(_rawIDB);
    };
    req.onerror = e => { _rawIDB = null; _rawIDBPromise = null; reject(e.target.error); };
  });
  return _rawIDBPromise;
}

async function idbGetAllRows(storeName) {
  try {
    const idb = await getRawIDB();
    const rows = await new Promise((resolve, reject) => {
      const all = [];
      const tx = idb.transaction(storeName, 'readonly');
      // openCursor instead of getAll — getAll() deserializes all rows in one
      // synchronous 'message' handler which blocks the JS thread for 145s on
      // 41k-row stores. Cursor fires one tiny callback per row, no violations.
      const req = tx.objectStore(storeName).openCursor();
      req.onsuccess = e => {
        const cursor = e.target.result;
        if (cursor) { all.push(cursor.value); cursor.continue(); }
        else resolve(all);
      };
      req.onerror = e => reject(e.target.error);
      tx.onerror  = e => reject(e.target.error);
    });
    return rows.map(r => ({ ...r, date: r._d ? new Date(r._d + 'T00:00:00') : null }));
  } catch (e) { console.warn('IDB get failed:', e); return []; }
}

async function idbGetMeta(key) {
  try {
    return await db.metadata.get(key) || null;
  } catch (e) { return null; }
}

async function idbSetMeta(key, value) {
  try {
    await db.metadata.put({ _rk: key, value, ts: Date.now() });
  } catch (e) { console.warn('IDB meta failed:', e); }
}

async function idbClearAll() {
  try {
    await Promise.all([...DATA_STORES, 'metadata'].map(name => db[name].clear()));
    console.log('IDB cleared');
  } catch (e) { console.warn('IDB clear failed:', e); }
}

async function idbGetCoverage() {
  const cov = {};
  try {
    const idb = await getRawIDB();
    await Promise.all(DATA_STORES.map(name =>
      new Promise(resolve => {
        try {
          let count = 0; let minD = null; let maxD = null;
          const tx  = idb.transaction(name, 'readonly');
          const req = tx.objectStore(name).openCursor();
          req.onsuccess = e => {
            const cursor = e.target.result;
            if (cursor) {
              count++;
              const d = cursor.value._d;
              if (d) { if (!minD || d < minD) minD = d; if (!maxD || d > maxD) maxD = d; }
              cursor.continue();
            } else {
              cov[name] = count > 0 ? { count, from: minD || '?', to: maxD || '?' } : { count: 0 };
              resolve();
            }
          };
          req.onerror = () => { cov[name] = { count: 0, error: true }; resolve(); };
        } catch(e) { cov[name] = { count: 0, error: true }; resolve(); }
      })
    ));
  } catch (e) {}
  return cov;
}

function coverageFromLoadedRows(labor, ops, ctrl, fob, audit, peaks, dar, weather) {
  const toDateStr = r => {
    if (r._d) return r._d;
    const d = r.date instanceof Date ? r.date : (r.date ? new Date(r.date) : null);
    if (!d || isNaN(d)) return null;
    return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
  };
  const calc = (rows) => {
    if (!rows || !rows.length) return { count: 0 };
    const dates = rows.map(toDateStr).filter(Boolean).sort();
    return { count: rows.length, from: dates[0] || '?', to: dates[dates.length - 1] || '?' };
  };
  return {
    laborRows:   calc(labor),
    opsRows:     calc(ops),
    ctrlRows:    calc(ctrl),
    fobRows:     calc(fob),
    auditRows:   calc(audit),
    peaksRows:   calc(peaks),
    darRows:     calc(dar),
    weatherRows: calc(weather),
    pmixRows:    { count: 0 },
  };
}

async function idbQuickSessionCheck() {
  try {
    const idb = await getRawIDB();
    const cnt = await new Promise((resolve, reject) => {
      const tx = idb.transaction('laborRows', 'readonly');
      const req = tx.objectStore('laborRows').count();
      req.onsuccess = e => resolve(e.target.result);
      req.onerror   = e => reject(e.target.error);
    });
    return cnt > 0 ? { available: true, count: cnt } : { available: false };
  } catch (e) { return { available: false }; }
}

// ── OPFS storage ──────────────────────────────────────────────────────────
// Origin Private File System — reads via a dedicated Web Worker.
//
// PROBLEM: Both file.text() and IDB reads deliver data through Chrome's Mojo
//   IPC DataPipe. Chrome tracks the callback that receives this data as a
//   'message' handler. For 72MB of JSON, that callback blocks for 129 seconds,
//   causing the tab to appear frozen ("Page Unresponsive").
//
// SOLUTION: FileSystemSyncAccessHandle (Worker-only API, Chrome 102+).
//   The Worker receives a capability token that grants direct OS-level file
//   access in the renderer process. syncHandle.read() fills an ArrayBuffer
//   via a POSIX read() syscall — no browser process, no Mojo DataPipe,
//   no 'message' handler, no violation.
//
//   The Worker then TRANSFERS the ArrayBuffer to the main thread (zero-copy
//   pointer swap). The main thread 'message' handler captures the pointer in
//   < 1ms and schedules JSON.parse in a setTimeout (new macrotask), so
//   parsing doesn't inflate the 'message' handler time either.
//
// If sync handle is unavailable (another tab holds exclusive lock), the Worker
//   falls back to file.arrayBuffer() — the Worker's thread blocks (not main).

const OPFS_FILE = 'meridian-data.json';

// One long-lived Worker per page load; recreated if it errors.
let _opfsWorker = null;
function _ensureOpfsWorker() {
  if (!_opfsWorker) {
    _opfsWorker = new Worker(
      new URL('./opfs-worker.js', import.meta.url),
      { type: 'module' }
    );
    _opfsWorker.onerror = () => { _opfsWorker = null; };
  }
  return _opfsWorker;
}

// Memory (2026-12-17 white-screen incident): every startup stage called opfsSave(next) -- a full strip() + JSON.stringify of ~every row in ds
// (hundreds of MB of short-lived strings per call, ~15 calls per load).  opfsSaveSoon coalesces them: the LATEST ds wins after a short
// quiet period, and a pending save is flushed immediately when the page is hidden/closed (iOS may never run a timer after that).  Each
// stage's `next` is a superset of the previous one (they are built from the accumulated ds), so saving only the last one persists the
// same final state.  An immediate opfsSave() supersedes any pending soon-save (it is newer, so the end state matches the old ordering).
const OPFS_SOON_MS = 2500;
const OPFS_CHUNK_ROWS = 1500;
const _LAZY = Symbol('opfsLazyRows');
let _soonDs = null, _soonTimer = null, _soonWaiters = [];
function _flushSoon() {
  if (_soonTimer) { clearTimeout(_soonTimer); _soonTimer = null; }
  const ds = _soonDs, waiters = _soonWaiters; _soonDs = null; _soonWaiters = [];
  if (!ds) { waiters.forEach(r => r(false)); return; }
  _enqueueWrite(ds, waiters);
}
// ONE snapshot write at a time (2026-12-17, stale-device memory pass).  Saves take seconds on a full snapshot, the 2.5 s coalescing timer
// kept firing underneath a running write, and two writes overlapped: two full copies of the snapshot in memory at once, and -- worse --
// whichever closed LAST won the file, so an OLDER ds could overwrite a newer one after a watermark had already committed for the newer.
// Requests that arrive during a write collapse into one follow-up write of the newest ds; their waiters settle with THAT write.
let _wq = null, _wBusy = false;
// Sign-out wipe (2026-12-19): _wGen is bumped by opfsSaveCancel; a write that started under an older generation stops at its next chunk
// boundary and ABORTS its writable (the file is never replaced), and _wPump lets the wipe await a write that is mid-flight.  _wLocked
// (set by the wipe, lifted when the next user claims the device) refuses new saves, so a late save from the previous user's
// still-unwinding app cannot re-create the snapshot after it was deleted.
let _wGen = 0, _wPump = null, _wLocked = false;
function _enqueueWrite(ds, waiters) {
  if (_wLocked) { waiters.forEach(r => r(false)); return; }
  if (_wq) { _wq.ds = ds; _wq.waiters.push(...waiters); } else _wq = { ds, waiters: [...waiters] };
  if (!_wBusy) _wPump = _pumpWrites();
}
async function _pumpWrites() {
  _wBusy = true;
  try { while (_wq) { const { ds, waiters } = _wq; _wq = null; let ok = false; try { ok = await _opfsWrite(ds, _wGen); } catch { ok = false; } waiters.forEach(r => r(ok)); } }
  finally { _wBusy = false; }
}
// The promise opfsSaveSoon returns resolves to TRUE only once the snapshot write has actually completed (closed) and to FALSE if it
// failed or was never attempted.  Callers that persist a watermark describing what the snapshot holds (App.js _commitWatermark) MUST wait
// for it: a watermark that outruns the snapshot is a permanent stale-device bug (2026-12-17 LifeLenz "26 days old" incident).  A page
// killed before the flush never resolves it, which is exactly the case where the watermark must not advance.
function opfsSaveSoon(ds) {
  if (!ds || _wLocked) return Promise.resolve(false);
  _soonDs = ds;
  if (!_soonTimer) _soonTimer = setTimeout(_flushSoon, OPFS_SOON_MS);
  return new Promise(r => _soonWaiters.push(r));
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', () => { if (_soonDs) _flushSoon(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && _soonDs) _flushSoon(); });
}

// Sign-out / owner change.  Drops EVERY pending snapshot write -- the coalescing timer (_soonDs), the queued follow-up write (_wq) -- settling
// their waiters FALSE (a watermark waiting on them must not advance), tells a write already in flight to abort at its next chunk, and
// resolves once that write has actually stopped.  Without the _wq half, a write queued behind the one in flight would land AFTER the
// wipe and resurrect the previous user's data.
async function opfsSaveCancel() {
  if (_soonTimer) { clearTimeout(_soonTimer); _soonTimer = null; }
  const w = _soonWaiters; _soonWaiters = []; _soonDs = null; w.forEach(r => r(false));
  const q = _wq; _wq = null; if (q) q.waiters.forEach(r => r(false));
  _wGen++;
  if (_wPump) { try { await _wPump; } catch {} }
}
// Refuse new snapshot saves (true) / accept them again (false).  Set by the sign-out wipe; lifted when the next user claims the device.
function opfsLockSaves(on) { _wLocked = !!on; }

async function opfsSave(ds) {
  if (!ds || _wLocked) return false;
  // A pending soon-save is superseded by this newer one; its waiters settle with THIS write's outcome (not early), so a watermark
  // waiting on them still only commits after a snapshot that includes their data is durable.
  let inherited = [];
  if (_soonTimer) { clearTimeout(_soonTimer); _soonTimer = null; inherited = _soonWaiters; _soonWaiters = []; _soonDs = null; }
  return new Promise(res => _enqueueWrite(ds, [res, ...inherited]));
}

async function _opfsWrite(ds, gen = _wGen) {
  try {
    const strip = r => {
      const { date, ...rest } = r;
      if (!date) return rest;
      const d = date instanceof Date ? date : new Date(date);
      const _d = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
      return { ...rest, _d };
    };
    // Rows that need strip() are NOT mapped here (that copied every row of every stream at once, on every save): L() only marks them, and
    // the writer below strips + stringifies them in small chunks so a save never holds a full second copy plus one giant string.
    const L = arr => ({ [_LAZY]: arr });
    const data = {
      // v4 (egress Phase 1, 2026-11-20): added `sched` — the first cloud-first stream to join
      // this snapshot. Previously this blob only ever carried manual-upload-era streams; see
      // memory/plan-egress-reduction-2026-11-20.md Section 3/4/10.
      // v5 (egress Phase 1, 2026-11-21): added `qsrAct` — the T1-tier stream (At-A-Glance's
      // Sales/vs-LY/Guest-Count/TPPH tiles, Scheduling's QSR labor columns), chosen because it's
      // on the critical "app usable" path the owner explicitly watches, not a background stage
      // like schedRows was.
      // v6 (egress Phase 1 pilot #3, 2026-11-21): added `salesLedger`, the third of
      // _stCloudEmailReport's T1 streams. `glimpse`/`cash` (below) were ALREADY in this blob
      // (added for the Dexie v7 "QSRSoft email report types" migration, long before the egress
      // plan existed) but — discovered while adding salesLedger — their live-fetch stage
      // (App.js's _stCloudEmailReport) never actually wrote back into this cache; only the
      // manual-upload path did. So a user who never does a manual upload has had an effectively
      // permanently-empty glimpse/cash cache this whole time, same gap this plan has been closing
      // stream-by-stream. Fixed in the same pass — see App.js's _stCloudEmailReport.
      // v7 (egress Phase 1.5, 2026-11-22): added the 9 LifeLenz Data Explorer / HME / Squadle
      // streams (jobHours/lifelenzAttendance/scheduleVariance/complianceAudit/
      // employeePerformance/payrollReadiness/lifelenzDar/hmeDt/squadle) — App.js's 9 `_st*`
      // startup stages for these previously did a bare `setDs` full-replace with NO write-back
      // to this cache at all (found while scoping Wave 1 delta-sync — see
      // memory/plan-egress-reduction-2026-11-20.md Section 15), so every login rendered these
      // panels blank until the live T2 fetch landed, same gap sched/qsrAct/salesLedger already
      // had before their own pilots. Deliberately NOT routed through `strip()` above: strip()
      // assumes `date` is either a Date instance or (via `new Date(date)`) a value safe to
      // re-derive via LOCAL Y/M/D components, but `lifelenzAttendanceRows.date` is a plain
      // "YYYY-MM-DD" string (`r.period_end`) — feeding that through `new Date(date)` parses it
      // as UTC midnight and reading local components back off it shifts the calendar day by one
      // in any negative-UTC-offset timezone (America/Chicago included — the exact bug
      // src/utils/date.js's own dKey() header comment warns about). Four of the nine
      // (jobHours/scheduleVariance/complianceAudit/employeePerformance/payrollReadiness/
      // lifelenzDar — six, not four) carry NO Date-object field at all (verified against each
      // loader's real return shape in src/lib/supabase.js before writing this), so they are
      // cached byte-for-byte: JSON round-trips plain strings/numbers without help. `hmeDt`/
      // `squadle` DO carry real Date objects (`date`, plus `hmeDt`'s own `pulledAt`) —
      // JSON.stringify already serializes those via Date.prototype.toJSON() (UTC ISO, no help
      // needed on write); opfsLoad()'s read side reconstructs them back into real Date objects
      // for exactly those two fields. All additions here are additive-only: a reader on an older
      // version just gets `[]` for whichever field it doesn't recognize, not a breaking format
      // change.
      // v8 (2026-12-18, startup audit lever 3): the DEFERRED streams are no longer persisted -- auditRows (explicit-only lazy fill) and the
      // three LifeLenz people streams (complianceAudit/employeePerformance/payrollReadiness, lazy fill on panel open).  On an owner-sized device they were most of a ~129 MB
      // snapshot (measured 2026-12-18) and Home reads none of them.  opfsLoad ignores those keys in ANY version (below), so a v2-v7 file that still
      // carries them restores everything else and is rewritten without them on the next save.
      v: 8,
      jobHours:            ds.jobHours               || [],
      lifelenzAttendance:  ds.lifelenzAttendanceRows  || [],
      scheduleVariance:    ds.scheduleVarianceRows    || [],
      lifelenzDar:         ds.lifelenzDarRows         || [],
      hmeDt:               ds.hmeDtRows               || [],
      squadle:             ds.squadleChecklistRows    || [],
      labor:   L(ds.laborRows   || []),
      ops:     L(ds.opsRows     || []),
      ctrl:    L(ds.ctrlRows    || []),
      fob:     L(ds.fobRows     || []),
      peaks:   L([...(ds.peaksSvcRows||[]),...(ds.peaksSalesRows||[])]),
      dar:     L(ds.darRows     || []),
      // Cloud-first stream cache pilot — see opfsLoad()/loadDsFromIDB() for the read side and
      // App.js's _stLifelenz/_stQsrsoftActSummary for the write trigger (fires after every live
      // refetch, not just on manual upload like every other field in this blob).
      sched:   L(ds.schedRows   || []),
      // qsrAct's rows carry a SECOND Date field (`refreshedAt`, used by At-A-Glance's Movers
      // strip) beyond the `date` field strip()/toRow() already handle — see opfsLoad()'s
      // toQsrActRow for the matching read-side reconstruction. Writing needs no special case:
      // JSON.stringify already serializes a Date via its own .toJSON() (ISO string), same as
      // `date` would if strip() didn't rename it to `_d` first.
      qsrAct:  L(ds.qsrActSummaryRows || []),
      pmix:    ds.pmixData || {},
      weather: L(ds.weatherRows || []),
      records: ds.records || {},
      glimpse: L(ds.glimpseRows || []),
      cash:    L(ds.cashRows    || []),
      salesLedger: L(ds.salesLedgerRows || []),
      exceptions:L(ds.exceptionRows||[]),
      monthlyTargets:     ds.monthlyTargets     || {},
      monthlyTargetsMeta: ds.monthlyTargetsMeta || null,
      allMonthlyTargets:  ds.allMonthlyTargets  || {},
      smgVoicePerf: ds.smgVoicePerf || [],
    };
    if (gen !== _wGen) return false;
    const root = await navigator.storage.getDirectory();
    if (gen !== _wGen) return false;
    const fh   = await root.getFileHandle(OPFS_FILE, { create: true });
    const wr   = await fh.createWritable();
    // Same JSON the old single JSON.stringify(data) produced (opfsLoad is unchanged), written key by key / 1500 rows at a time.
    let first = true;
    try {
    await wr.write('{');
    for (const [k, v] of Object.entries(data)) {
      await wr.write((first ? '' : ',') + JSON.stringify(k) + ':'); first = false;
      const arr = v && v[_LAZY];
      if (!arr) { await wr.write(JSON.stringify(v) ?? 'null'); continue; }
      await wr.write('[');
      for (let i = 0; i < arr.length; i += OPFS_CHUNK_ROWS) {
        if (gen !== _wGen) throw new Error('snapshot write cancelled');
        const part = JSON.stringify(arr.slice(i, i + OPFS_CHUNK_ROWS).map(strip));
        await wr.write((i ? ',' : '') + part.slice(1, -1));
      }
      await wr.write(']');
    }
    await wr.write('}');
    if (gen !== _wGen) throw new Error('snapshot write cancelled');
    await wr.close();
    } catch (e) { try { await wr.abort(); } catch {} throw e; }
    return true;
  } catch(e) { console.warn('OPFS save failed:', e); return false; }
}

function opfsLoad() {
  return new Promise(resolve => {
    let worker;
    try { worker = _ensureOpfsWorker(); }
    catch(e) { resolve(null); return; }

    const onmsg = ({ data }) => {
      if (data.cmd !== 'load') return;
      worker.removeEventListener('message', onmsg);

      if (!data.ok) { resolve(null); return; }

      // Capture the transferred ArrayBuffer pointer — takes < 1ms.
      // Exit the 'message' handler immediately so Chrome doesn't count
      // TextDecoder + JSON.parse toward the 'message' handler time.
      const buf = data.buf;
      setTimeout(() => {
        try {
          const raw = JSON.parse(new TextDecoder().decode(buf));
          if (!raw || (raw.v !== 2 && raw.v !== 3 && raw.v !== 4 && raw.v !== 5 && raw.v !== 6 && raw.v !== 7 && raw.v !== 8)) { resolve(null); return; }
          const toRow = r => ({ ...r, date: r._d ? new Date(r._d + 'T00:00:00') : null });
          // v7 fields (hmeDt/squadle) were written WITHOUT strip() — see opfsSave()'s v7 comment
          // for why — so their `date` (an ISO string, from Date.prototype.toJSON() during
          // JSON.stringify) needs reconstructing into a real Date object here, same as
          // qsrAct/refreshedAt below. The other seven v7 fields carry no Date-object field at
          // all and round-trip through JSON untouched — no reconstruction helper needed.
          const toDateIsoRow = r => ({ ...r, date: r.date ? new Date(r.date) : null });
          const toHmeDtRow = r => ({ ...toDateIsoRow(r), pulledAt: r.pulledAt ? new Date(r.pulledAt) : null });
          // qsrAct rows carry a second Date field (refreshedAt) that toRow() above doesn't
          // know about — JSON round-trips a Date as an ISO string, so without this it would
          // stay a string on the cached copy, and at-a-glance.js's Movers strip calls
          // .getTime() on it unconditionally. The live T1 fetch overwrites this cached copy
          // within seconds either way, but that window is real, so reconstruct it properly.
          const toQsrActRow = r => { const row = toRow(r); return { ...row, refreshedAt: r.refreshedAt ? new Date(r.refreshedAt) : null }; };
          const restoreRecs = recs => {
            if (!recs || typeof recs !== 'object') return {};
            const out = {};
            for (const loc in recs) {
              out[loc] = {};
              for (const k in recs[loc]) {
                const v = recs[loc][k];
                out[loc][k] = (v && typeof v === 'object' && typeof v.date === 'string')
                  ? { ...v, date: new Date(v.date) } : v;
              }
            }
            return out;
          };
          resolve({
            labor:      (raw.labor  ||[]).map(toRow),
            ops:        (raw.ops    ||[]).map(toRow),
            ctrl:       (raw.ctrl   ||[]).map(toRow),
            fob:        (raw.fob    ||[]).map(toRow),
            audit:      [],   // v8: deferred, never restored (see opfsSave's v8 comment) -- an older file's copy is ignored, not half-restored
            peaks:      (raw.peaks  ||[]).map(toRow),
            dar:        (raw.dar    ||[]).map(toRow),
            sched:      (raw.sched  ||[]).map(toRow),
            qsrAct:     (raw.qsrAct ||[]).map(toQsrActRow),
            pmix:       raw.pmix || {},
            weather:    (raw.weather||[]).map(toRow),
            records:    restoreRecs(raw.records),
            glimpse:    (raw.glimpse   ||[]).map(toRow),
            cash:       (raw.cash      ||[]).map(toRow),
            salesLedger:(raw.salesLedger||[]).map(toRow),
            exceptions: (raw.exceptions||[]).map(toRow),
            monthlyTargets:     raw.monthlyTargets     || {},
            monthlyTargetsMeta: raw.monthlyTargetsMeta || null,
            // v7 (egress Phase 1.5, 2026-11-22) — see opfsSave()'s v7 comment for the per-field
            // date-handling rationale.
            jobHours:            raw.jobHours            || [],
            lifelenzAttendance:  raw.lifelenzAttendance   || [],
            scheduleVariance:    raw.scheduleVariance     || [],
            complianceAudit: [],   // v8: deferred, never restored
            employeePerformance: [],   // v8: deferred, never restored
            payrollReadiness: [],   // v8: deferred, never restored
            lifelenzDar:         raw.lifelenzDar          || [],
            hmeDt:               (raw.hmeDt  || []).map(toHmeDtRow),
            squadle:             (raw.squadle|| []).map(toDateIsoRow),
          });
        } catch { resolve(null); }
      }, 0);
    };

    worker.addEventListener('message', onmsg);
    worker.postMessage({ cmd: 'load' });
  });
}

// IDB blob reader kept only as a one-time migration bridge — reads the
// snapshot written by the previous session's idbSaveBlob (if it succeeded).
async function _idbBlobMigrate() {
  try {
    const idb = await getRawIDB();
    const rec = await new Promise((resolve, reject) => {
      const tx = idb.transaction('metadata', 'readonly');
      const req = tx.objectStore('metadata').get('_snapshot');
      req.onsuccess = e => resolve(e.target.result);
      req.onerror   = e => reject(e.target.error);
    });
    if (!rec?.value) return null;
    const data = JSON.parse(rec.value);
    if (!data || data.v !== 1) return null;
    const toRow = r => ({ ...r, date: r._d ? new Date(r._d + 'T00:00:00') : null });
    return {
      labor: (data.labor||[]).map(toRow), ops:  (data.ops||[]).map(toRow),
      ctrl:  (data.ctrl||[]).map(toRow),  fob:  (data.fob||[]).map(toRow),
      audit: (data.audit||[]).map(toRow), peaks:(data.peaks||[]).map(toRow),
      dar:   (data.dar||[]).map(toRow),   pmix: data.pmix||{},
    };
  } catch(e) { return null; }
}

async function loadDsFromIDB() {
  // ── OPFS check MUST come first — before any IDB access. ──────────────────
  // Opening MeridianDB for even a tiny weatherRows read forces Chrome to load
  // B-tree indexes for all 10 stores (including 41k-row tables), causing the
  // 128-second violation. If OPFS has data, skip every IDB call entirely.

  const opfs = await opfsLoad();
  if (opfs && opfs.labor.length > 0) {
    // Sanity-check: OPFS data written before v4.x had strip() that removed date
    // without writing _d, leaving all dates null. Detect and discard corrupt snapshots
    // so the user gets a clean prompt to re-upload instead of a silent "999 days old" UI.
    const hasValidDates = opfs.labor.some(r => r.date instanceof Date && !isNaN(r.date.getTime()));
    if (!hasValidDates) {
      console.warn('[loadDsFromIDB] OPFS snapshot has no valid dates (pre-fix format) — clearing and requesting re-upload');
      try { const root = await navigator.storage.getDirectory(); await root.removeEntry(OPFS_FILE); } catch {}
      return { labor:[], ops:[], ctrl:[], fob:[], audit:[], peaks:[], dar:[], weather:[], pmix:{}, records:{} };
    }
    // Weather may have been fetched after the last OPFS save — fall back to IDB if OPFS has none
    let weather = opfs.weather || [];
    if (!weather.length) {
      try {
        const wxRaw = await idbGetAllRows('weatherRows');
        if (wxRaw.length) {
          weather = wxRaw.map(r => ({ ...r, date: r._d ? new Date(r._d + 'T00:00:00') : (r.date || null) }));
          console.log('[loadDsFromIDB] Merged ' + weather.length + ' weather rows from IDB into OPFS snapshot');
        }
      } catch (e) { console.warn('[loadDsFromIDB] IDB weather fallback failed:', e); }
    }
    return {
      labor:opfs.labor, ops:opfs.ops,   ctrl:opfs.ctrl, fob:opfs.fob,
      audit:opfs.audit, peaks:opfs.peaks, dar:opfs.dar,
      sched:      opfs.sched      || [],
      qsrAct:     opfs.qsrAct     || [],
      weather,
      pmix:       opfs.pmix,
      records:    opfs.records    || {},
      glimpse:    opfs.glimpse    || [],
      cash:       opfs.cash       || [],
      salesLedger:opfs.salesLedger|| [],
      exceptions: opfs.exceptions || [],
      monthlyTargets:     opfs.monthlyTargets     || {},
      monthlyTargetsMeta: opfs.monthlyTargetsMeta || null,
      allMonthlyTargets:  opfs.allMonthlyTargets  || {},
      smgVoicePerf: opfs.smgVoicePerf || [],
      jobHours:            opfs.jobHours            || [],
      lifelenzAttendance:  opfs.lifelenzAttendance   || [],
      scheduleVariance:    opfs.scheduleVariance     || [],
      complianceAudit:     opfs.complianceAudit      || [],
      employeePerformance: opfs.employeePerformance  || [],
      payrollReadiness:    opfs.payrollReadiness     || [],
      lifelenzDar:         opfs.lifelenzDar          || [],
      hmeDt:               opfs.hmeDt                || [],
      squadle:             opfs.squadle              || [],
    };
  }

  // ── Migration / cold start: IDB reads (runs once, never again) ───────────
  // Read weather here since OPFS wasn't available.
  const weatherRaw = await idbGetAllRows('weatherRows');
  const weather = weatherRaw.map(r => ({
    ...r,
    date: r._d ? new Date(r._d + 'T00:00:00') : r.date ? new Date(r.date) : null,
  }));

  // Try IDB blob written by the previous blob-storage session
  const blob = await _idbBlobMigrate();
  if (blob && blob.labor.length > 0) {
    opfsSave({ laborRows:blob.labor, opsRows:blob.ops, ctrlRows:blob.ctrl,
                fobRows:blob.fob, auditRows:blob.audit, peaksSvcRows:blob.peaks,
                peaksSalesRows:[], darRows:blob.dar, pmixData:blob.pmix||{},
                weatherRows:weather }).catch(()=>{});
    return { labor:blob.labor, ops:blob.ops, ctrl:blob.ctrl, fob:blob.fob,
             audit:blob.audit, peaks:blob.peaks, dar:blob.dar, weather, pmix:blob.pmix||{}, records:{} };
  }

  // Full cursor reads — absolute first run or after storage clear.
  const [labor, ops, ctrl, fob, audit, peaks, dar] = await Promise.all([
    idbGetAllRows('laborRows'), idbGetAllRows('opsRows'), idbGetAllRows('ctrlRows'),
    idbGetAllRows('fobRows'),   idbGetAllRows('auditRows'), idbGetAllRows('peaksRows'),
    idbGetAllRows('darRows'),
  ]);
  if (labor.length > 0) {
    opfsSave({ laborRows:labor, opsRows:ops, ctrlRows:ctrl, fobRows:fob,
                auditRows:audit, peaksSvcRows:peaks, peaksSalesRows:[], darRows:dar,
                pmixData:{}, weatherRows:weather }).catch(()=>{});
  }
  return { labor, ops, ctrl, fob, audit, peaks, dar, weather, pmix: {}, records: {}, glimpse: [], cash: [], exceptions: [] };
}

async function opfsClear() {
  await opfsSaveCancel();   // never delete underneath a write that is still going, and never let a queued one land afterwards
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(OPFS_FILE);
  } catch(e) {
    if (e.name !== 'NotFoundError') console.warn('OPFS clear failed:', e);
  }
}

export {
  idbDateKey, idbPutRows, idbGetAllRows, idbGetMeta, idbSetMeta,
  idbClearAll, idbGetCoverage, coverageFromLoadedRows,
  idbQuickSessionCheck, loadDsFromIDB, opfsSave, opfsSaveSoon, opfsSaveCancel, opfsLockSaves, opfsClear,
};
