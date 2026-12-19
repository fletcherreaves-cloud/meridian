// @ts-nocheck
// Tiny registry so modules that hold per-user data IN MEMORY (module-level caches that outlive the signed-in App within one page load)
// can be reset by the sign-out wipe (device-cache.js) without device-cache.js importing every one of them.  Kept dependency-free on purpose:
// metric-source.js / supabase.js / forecast.js import it eagerly.
const _fns = new Set();
export function onDeviceCacheClear(fn) { _fns.add(fn); return () => _fns.delete(fn); }
export function runDeviceCacheResets() { for (const f of [..._fns]) { try { f(); } catch {} } }
