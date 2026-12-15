// @ts-nocheck
// Active-roster provenance as a pure reducer (Duet card 5, review round 4). App.js keeps `rosterSource` in React
// state and feeds it events; the TRANSITIONS live here so they are testable without mounting App (which has no
// mount harness in this repo).
//
//   'persisted' : saved settings already carry a NON-EMPTY storeLifecycle (a returning device)
//   'pending'   : not known yet -- `stores` is held back
//   'cloud'     : org_config app_settings arrived WITH a storeLifecycle key (explicit {} = nothing closed)
//   'fallback'  : cloud unreachable / no app_settings row / no storeLifecycle key / watchdog -- constants.js's
//                 last-known closures apply and a notice says so
//
// A cloud row with NO `storeLifecycle` key at all means "the owner never set one" -- NOT "nothing has closed" --
// so it counts as not known (distinct from an explicit {}). Known sources never downgrade.
export const ROSTER_PENDING = 'pending', ROSTER_PERSISTED = 'persisted', ROSTER_CLOUD = 'cloud', ROSTER_FALLBACK = 'fallback';
export const ROSTER_WATCHDOG_MS = 10000;

export function initialRosterSource(saved) {
  const lc = saved && saved.storeLifecycle;
  return lc && typeof lc === 'object' && Object.keys(lc).length ? ROSTER_PERSISTED : ROSTER_PENDING;
}
export const isRosterKnown = (src) => src === ROSTER_PERSISTED || src === ROSTER_CLOUD;

// events: {type:'watchdog'} | {type:'noSupabase'} | {type:'cloudFailed'} | {type:'cloud', cfg}
export function rosterSourceReduce(state, ev) {
  switch (ev && ev.type) {
    case 'watchdog':
      return state === ROSTER_PENDING ? ROSTER_FALLBACK : state;
    case 'noSupabase':
    case 'cloudFailed':
      return state === ROSTER_PENDING ? ROSTER_FALLBACK : state;       // persisted / cloud / fallback unchanged
    case 'cloud': {
      const row = ev.cfg && ev.cfg.app_settings;
      const has = row && typeof row === 'object' && row.storeLifecycle && typeof row.storeLifecycle === 'object';
      if (has) return ROSTER_CLOUD;                                      // upgrades pending AND fallback; explicit {} counts
      return state === ROSTER_PENDING ? ROSTER_FALLBACK : state;         // absent key / no row = not known
    }
    default:
      return state;
  }
}
