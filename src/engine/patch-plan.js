// @ts-nocheck
// The Patch — DO/OM/Area Supervisor front door (owner request 2026-11-07, following the "Four
// Decks" mockup + "build The Patch next"). Pure data layer only; src/views/patch-plan-view.js
// owns rendering.
//
// Takes `brief.stores` (src/features/morning-brief.js's computeMorningBrief() output) directly,
// not the pattern-grouped `items` buildCuratedHomeItems() produces at patch altitude -- a
// territory map needs each store's OWN status, and patternItems() deliberately collapses that
// into "N of M stores flagging rule X" (right for a text list, wrong for a map). Every field
// used here (sales, vsLYSales, laborPct, smgOsat, severity) is already computed per store by
// assembleBriefStoreData() -- no second data read, no new resolution logic.
import { INV_ORG_COORDS, unpadLoc, supervisorOf, STORE_NAMES } from '../constants.js';

// Dollar-weighted patch vs-LY (CLAUDE.md's standing "dollar-weight aggregates, never average
// averages" rule) -- sums this-store's real $ and its implied LY $ (derived from the matched-
// day vsLYSales% assembleBriefStoreData already computed) only across stores that actually have
// a real LY comparison, then takes ONE ratio of the two sums. Never averages the per-store
// percentages directly, which would let a tiny store's swing outweigh the patch's biggest store.
export function computePatchRollup(stores) {
  const withData = (stores || []).filter(s => s.hasData);
  let curForLY = 0, lyTotal = 0;
  for (const s of withData) {
    if (s.sales > 0 && s.vsLYSales != null) {
      curForLY += s.sales;
      lyTotal += s.sales / (1 + s.vsLYSales / 100);
    }
  }
  const vsLYPct = lyTotal > 0 ? ((curForLY - lyTotal) / lyTotal * 100) : null;
  const totalSales = withData.reduce((a, s) => a + (s.sales || 0), 0);

  const laborVals = withData.map(s => s.laborPct).filter(v => v != null);
  const laborPct = laborVals.length ? laborVals.reduce((a, b) => a + b, 0) / laborVals.length : null;

  // osatTop2 (features/morning-brief.js's assembleBriefStoreData) is NOT guaranteed to already
  // be on a 0-100 scale -- every OTHER reader of a store's smgOsat in that file (the
  // SMG_OSAT_LOW rule's own evaluate(), the two print/export summaries) normalizes with the
  // same `raw>1?raw:raw*100` before using it. This rollup used to skip that normalization and
  // average the raw value directly, so a fraction-scale OSAT (e.g. 0.909) averaged straight
  // through to the rollup and rendered as "0.9%" instead of "90.9%" on both The Bridge and The
  // Patch (both read this same `smgOsat` field for their OSAT tile). Normalize per-store before
  // averaging, not after, so a district mixing fraction- and percent-scale stores still lands on
  // one consistent percent scale.
  const osatVals = withData.map(s => s.smgOsat).filter(v => v != null).map(v => v > 1 ? v : v * 100);
  const smgOsat = osatVals.length ? osatVals.reduce((a, b) => a + b, 0) / osatVals.length : null;

  const needsAttention = withData.filter(s => s.severity === 'RED' || s.severity === 'AMBER').length;

  return { totalSales, vsLYPct, laborPct, smgOsat, needsAttention, storeCount: withData.length };
}

// Real geographic placement from INV_ORG_COORDS (src/constants.js) -- never a fabricated
// territory shape. A simple min/max normalization within the patch's own bounding box; fine at
// this scale (a handful of stores within one supervisor's patch, not a statewide projection).
// A store missing from INV_ORG_COORDS is dropped, not placed at a guessed position.
export function computePatchMap(stores) {
  const points = (stores || []).map(s => {
    const c = INV_ORG_COORDS[String(s.loc)] || INV_ORG_COORDS[unpadLoc(s.loc)];
    if (!c || c.lat == null || c.lng == null) return null;
    // TerritoryMap (patch-plan-view.js) slices the first 2 chars of this `name` for its on-map
    // initials and expects a bare store name -- but the real `s.name` this engine is fed
    // (assembleBriefStoreData, features/morning-brief.js) is `sName(loc)`, a DISPLAY label of
    // the shape "<loc> — <StoreName>" (e.g. "33109 — Marietta"), built for text lists where
    // showing the loc alongside the name is the point. Slicing that compound string gives the
    // leading digits of the loc number, not store initials -- the exact "every bubble shows a
    // plain 2-digit number" bug (owner screenshot, The Bridge's "By state, right now" map, which
    // reuses this same function via operatorRegions() -- The Patch's own direct call hits the
    // identical bug, just never screenshotted). Resolve the real bare name from STORE_NAMES
    // first; fall back to whatever `s.name` already is for a loc not in that map (synthetic/
    // test locs), never to `s.loc` here -- TerritoryMap's own `(p.name || p.loc)` fallback
    // already covers the "truly no name" case.
    const name = STORE_NAMES[String(s.loc)] || STORE_NAMES[unpadLoc(s.loc)] || s.name;
    return { loc: s.loc, name, severity: s.severity, lat: c.lat, lng: c.lng };
  }).filter(Boolean);
  if (!points.length) return [];
  const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const latSpan = Math.max(maxLat - minLat, 0.03);
  const lngSpan = Math.max(maxLng - minLng, 0.03);
  return points.map(p => ({
    ...p,
    x: (p.lng - minLng) / lngSpan,
    // SVG y grows downward; north (higher latitude) should plot higher (smaller y).
    y: 1 - (p.lat - minLat) / latSpan,
  }));
}

// Patch-vs-other-patches standings (fresh-eyes role audit, 2026-11-11, §2 Q3 -- "nothing
// surfaces 'you're patch 3 of 5, here's why' unprompted"). Groups the SAME stores The Patch
// already has (whatever this caller's RLS-scoped `ds`/accessible_locs legitimately covers) by
// current supervisor (supervisorOf(), constants.js's live assignment lookup, never a static
// seed), then reuses computePatchRollup() per group -- same dollar-weighted vs-LY math already
// trusted for "Your Patch"'s own headline stat, not a second scoring system. Returns null when
// fewer than 2 patches are represented in `stores` -- a real, honest "nothing to rank against"
// case for an Area Supervisor account whose own accessible_locs only ever contains one patch to
// begin with (there is no cross-patch data to compare client-side in that case; this never
// fabricates one). Ranked by vs-LY% descending (best growth first); a patch with no vs-LY
// comparison for the window sorts last, never scored as "worst" by a fabricated 0.
export function computePatchStandings(stores) {
  const withData = (stores || []).filter(s => s.hasData);
  const byPatch = new Map();
  for (const s of withData) {
    const p = supervisorOf(s.loc) || 'Unassigned';
    if (!byPatch.has(p)) byPatch.set(p, []);
    byPatch.get(p).push(s);
  }
  if (byPatch.size < 2) return null;
  const rows = [...byPatch.entries()].map(([patch, pStores]) => ({ patch, ...computePatchRollup(pStores) }));
  const ranked = rows.filter(r => r.vsLYPct != null).sort((a, b) => b.vsLYPct - a.vsLYPct);
  const unranked = rows.filter(r => r.vsLYPct == null);
  const all = [...ranked, ...unranked];
  return all.map((r, i) => ({ ...r, rank: i + 1, total: all.length }));
}

const SEV_RANK = { RED: 2, AMBER: 1, GREEN: 0, NODATA: -1 };

// Ranked "needs you today" list -- RED stores first, then AMBER, each with its own real top
// flag headline (never a generic placeholder). GREEN/NODATA stores never appear here; the map
// is where a GM's all-clear status actually shows.
export function rankNeedsAttention(stores) {
  return (stores || [])
    .filter(s => s.hasData && (s.severity === 'RED' || s.severity === 'AMBER'))
    .sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity])
    .map(s => ({
      loc: s.loc, name: s.name, severity: s.severity,
      why: s.flags?.[0]?.headline || null,
      moreCount: Math.max(0, (s.flags?.length || 0) - 1),
    }));
}
