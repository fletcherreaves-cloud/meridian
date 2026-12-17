// @ts-nocheck
// Provisional identity state, shared by AuthGate (which decides and confirms) and App (which paints from it).
// Lifecycle:  begin(identity) -> [UI paints the remembered role; ALL writes blocked, lib/provisional-guard.js]
//             -> confirm()  (AuthGate's own server read agreed: guard lifted)
//             |  reject(kinds) (any mismatch: stamp cleared, guard stays on until the reload that renders the REAL identity)
// A watchdog drops a provisional session that is never confirmed (the server read hung): it clears the stamp and reloads, so the
// next load has no stamp and takes the normal path.  Nothing here ever lifts the guard without a confirmation.
import { setProvisionalMode } from './provisional-guard.js';
import { clearHomeCache, reconcileIdentity } from '../engine/home-cache.js';

export const PROVISIONAL_MAX_WAIT_MS = 20000;
let _prov = null;
let _timer = null;

export function getProvisionalIdentity() { return _prov; }
export function beginProvisional(identity, { reload = () => { try { window.location.reload(); } catch {} }, maxWaitMs = PROVISIONAL_MAX_WAIT_MS } = {}) {
  _prov = identity; setProvisionalMode(true);
  if (_timer) clearTimeout(_timer);
  _timer = setTimeout(() => { if (_prov) { clearHomeCache(); reload(); } }, maxWaitMs);
  return _prov;
}
function _end() { if (_timer) { clearTimeout(_timer); _timer = null; } }
// Server confirmed.  `real` is what AuthGate just read; returns { ok, kinds }.  On a mismatch the stamp is cleared and the guard is
// LEFT ON (the caller reloads / signs out); on a match the guard is lifted.
export function resolveProvisional(real, { reload = () => { try { window.location.reload(); } catch {} } } = {}) {
  const prov = _prov;
  if (!prov) return { ok: true, kinds: [] };
  const kinds = reconcileIdentity(prov, real);
  _end();
  if (kinds.length) { clearHomeCache(); _prov = null; reload(); return { ok: false, kinds }; }
  _prov = null; setProvisionalMode(false);
  return { ok: true, kinds: [] };
}
// Gate ended some other way (sign-out, merged/reauth screen): drop provisional state, stamp gone, guard OFF is NOT assumed -- the UI
// that replaces App is the login/blocked screen, which writes nothing through the data client.
export function abandonProvisional() { _end(); _prov = null; clearHomeCache(); }
