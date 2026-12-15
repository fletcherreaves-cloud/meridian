// @ts-nocheck
// Client-side reading of profiles.accessible_locs, including the zero-store sentinel (v6.162).
//
// Contract with the DB (public.my_locs()): NULL = unrestricted, a list = exactly those stores. An
// uninvited sign-up is given ['__none__'] -- a one-element list that matches no real store -- so
// the "NULL = unrestricted" branch can never apply to someone nobody has vetted. The client keeps
// that list AS-IS in App state (every membership filter -- announcements' loc scope, the shell's
// store lists -- then naturally yields zero stores) and reads it through these helpers wherever a
// list is COUNTED or LISTED, so '__none__' is never shown as a store name and never counted as one.
export const NO_STORES_LOC = '__none__';

export function isNoStoresScope(locs) {
  return Array.isArray(locs) && locs.length > 0 && locs.every(l => l === NO_STORES_LOC);
}

// The real store locs in a list (sentinel stripped). null stays null (unrestricted).
export function realLocs(locs) {
  if (!Array.isArray(locs)) return null;
  return locs.filter(l => l !== NO_STORES_LOC);
}

// One place that words a viewer's store scope, so Settings and the Role Explainer cannot disagree.
// -> { kind: 'all'|'none'|'some', line, note }
export function describeStoreScope(locs, { total, nameOf } = {}) {
  if (isNoStoresScope(locs)) {
    return {
      kind: 'none',
      line: 'No stores assigned yet',
      note: 'An administrator has not assigned your stores yet. Nothing store-level is shown until they do.',
    };
  }
  const real = realLocs(locs);
  if (real && real.length) {
    const nm = nameOf || (l => l);
    return {
      kind: 'some',
      line: real.length + ' of ' + total + ' stores: ' + real.map(l => nm(l) || l).join(', '),
      note: 'This is intentional, set by an admin for your account — not every store is hidden by accident. Contact an admin if this looks wrong.',
    };
  }
  return {
    kind: 'all',
    line: 'All ' + total + ' stores',
    note: 'No store restriction is set on your account — you see every store this role’s permissions allow.',
  };
}

// The lone REAL store of a single-store profile, else null (sentinel never counts as a store).
export function singleRealLoc(locs) {
  const real = realLocs(locs);
  return real && real.length === 1 ? real[0] : null;
}

// What to write to profiles.accessible_locs when an admin saves a store selection. `current` = what the profile holds today.
//   real stores selected       -> exactly those (a sentinel is NEVER persisted next to real stores)
//   nothing selected, person is zero-store today -> stay zero-store (an empty save must never widen them to ALL stores)
//   nothing selected otherwise -> null (the editor's documented "blank = all stores")
export function locsToPersist(selected, current) {
  const real = realLocs(Array.isArray(selected) ? selected : []);
  if (real.length) return real;
  return isNoStoresScope(current) ? [NO_STORES_LOC] : null;
}
