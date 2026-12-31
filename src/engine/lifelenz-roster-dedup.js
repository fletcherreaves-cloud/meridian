// @ts-nocheck
// ── LifeLenz roster cross-loc duplicate decision logic (dispatch, 2026-12-06 — Bobbie Marshall
// finding) ───────────────────────────────────────────────────────────────────────────────────
// Pure logic, deliberately ZERO imports — same reasoning as lifelenz-roster-status.js's own
// header comment: shared by scripts/lifelenz-pull.mjs (Node, the automated daily pull's own
// post-run cleanup) and the browser-side manual Employee Roster upload path (src/lib/supabase.js
// / src/app/App.js), so there is exactly ONE answer to "which of this person's duplicate-loc
// rows is current", not two that can drift. Must NOT import anything Node-only (Playwright et
// al, which scripts/lifelenz-pull.mjs pulls in at module scope) — this file is loaded into the
// browser bundle.
//
// Root cause this exists to fix: scripts/lifelenz-pull.mjs's upsertEmployeeRoster() upserts
// lifelenz_employee_roster with onConflict 'tenant_id,loc,person_key' — `loc` is part of the
// key (correctly: RLS and the roster report itself are both per-store), so a transferred
// person's OLD store's row never collides with their new one and never gets overwritten. That
// person's old store keeps re-requesting (and re-upserting) their CURRENT global status for up
// to 60 days after they leave, because their shift history there hasn't aged out of the pull's
// own lookback window yet — a second "Active" row at a store they no longer work, that nothing
// ever cleans up. Measured live 2026-12-06: Bobbie Marshall (person_key
// 0198671a-79d6-7979-9613-a72f2fcdb0b5) carried an Active row at BOTH 0006972 (her old store,
// last real shift 2026-11-02) and 0035064 (her current store, shifts through 2026-11-30). The
// table's own header comment says it "only ever holds the CURRENT state" — a stale old-store
// row is not that. 54 person_keys were affected table-wide at measurement time (48 real
// employment ids + 6 unresolved 'name:<x>' keys, deliberately left alone — see below); 38 of the
// 48 were the single 0018213→0044689 Lindsay relocation pair (same crew, one building swap, not
// a special case — the same bug, just clustered by one real-world event).
//
// The fix is NOT to drop `loc` from the conflict key (every other store-scoped table in this
// pipeline works the same way, and dropping it would break RLS's per-loc read model) — it's to
// clean up the OTHER row(s) after the fact, using a signal the upsert itself doesn't have: which
// loc the person is ACTUALLY, currently working, via lifelenz_shift_assignments' real per-day
// shift dates. Checked against every live duplicate found 2026-12-06: no case had conflicting
// status values between the duplicate rows (48 of 54 were Active at both locs, 6 of 54 were the
// SAME non-Active status at both) — nothing in the live data suggests a legitimate reason for
// one person to carry two simultaneous CURRENT rows, so there is no "don't touch this one" case
// to special-case here.
//
// `rowsForPerson`: this person's existing lifelenz_employee_roster rows ({ loc, ... } — any
// other fields are ignored). `latestShiftDateByLoc`: { loc: 'YYYY-MM-DD' } — this person's most
// recent shift-assignment date at each of THOSE locs (a loc with no shift signal is simply
// absent from the map; callers typically only populate the single winning loc, since that's all
// a MAX(date) query across the candidate locs ever needs to return).
//
// Returns { currentLoc, staleLocs }. staleLocs is empty when there's nothing to clean up (0-1
// rows) OR when there's no shift signal at ANY of the person's duplicate locs — this never
// guesses; a duplicate with no shift evidence either way is left alone for a human to look at,
// not silently resolved in either direction.
//
// `confirmedHomeLocs` (optional, 2026-12-30): the store(s) whose LifeLenz roster report named itself as this person's home
// store on THIS run. One confirmed home beats shift dates. A manager can move stores and have no shifts at the new one yet,
// and going by shifts alone kept the old store's row and deleted the new one after every sync. With no confirmed home, or
// more than one, the shift rule below decides as before.
//
// 'name:<x>' synthetic keys (resolveRosterPersonKeys()'s fallback in scripts/lifelenz-pull.mjs,
// for an unresolved employment id) are the caller's job to skip BEFORE calling this — two
// DIFFERENT people who both lack a resolvable id can share the same normalized name at two
// different stores by coincidence, and this function has no way to tell that apart from a real
// duplicate, so it is never given one of those keys to resolve in the first place.
export function resolveCurrentLocForDuplicates(rowsForPerson, latestShiftDateByLoc, confirmedHomeLocs = null) {
  const locs = [...new Set((rowsForPerson || []).map(r => r.loc))];
  if (locs.length < 2) return { currentLoc: locs[0] || null, staleLocs: [] };
  const homes = locs.filter(l => confirmedHomeLocs && confirmedHomeLocs.has(l));
  if (homes.length === 1) return { currentLoc: homes[0], staleLocs: locs.filter(l => l !== homes[0]) };
  let bestLoc = null, bestDate = null;
  for (const loc of locs) {
    const d = latestShiftDateByLoc && latestShiftDateByLoc[loc];
    if (!d) continue;
    if (!bestDate || d > bestDate) { bestDate = d; bestLoc = loc; }
  }
  if (!bestLoc) return { currentLoc: null, staleLocs: [] }; // no shift signal anywhere -- don't guess
  return { currentLoc: bestLoc, staleLocs: locs.filter(l => l !== bestLoc) };
}

const _normName = s => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');

// ── Manual-upload gap-fill gate (src/lib/supabase.js's saveLifelenzEmployeeRosterManual) ───────
// Pure decision half of the SAME save path, split out the same way resolveCurrentLocForDuplicates
// above is — directly testable without a Supabase mock. Decides, for a batch of parsed manual
// roster rows ({ fullName, loc, ... }), which may actually be saved:
//   - person_key resolution: EXACT normalized full-name match against `currentRoster`'s real
//     employment ids (same join scripts/lifelenz-pull.mjs's resolveRosterPersonKeys() makes from
//     the automated side) — an unmatched, or ambiguous (2+ different real ids already share the
//     name), name falls back to the SAME synthetic 'name:<normalized>' convention.
//   - gap-fill only (CLAUDE.md "auto/emailed-first, freshest-wins"): a resolved person_key
//     ALREADY present anywhere in `currentRoster` is the automated pull's territory — skipped,
//     never overwritten by a manual row.
// `currentRoster`: [{ personKey, fullName }] — e.g. loadLifelenzEmployeeRoster()'s full output.
// `manualRows`: parseLifelenzEmployeeRosterManual()'s output ({ fullName, loc, ... }).
// Returns { toSave: [...manualRows, each with a resolved personKey added], skipped }.
export function resolveManualRosterRows(manualRows, currentRoster) {
  const existingKeys = new Set();
  const byNormName = new Map(); // normalized full name -> real personKey, or 'AMBIGUOUS'
  for (const r of (currentRoster || [])) {
    if (r.personKey) existingKeys.add(r.personKey);
    if (!r.fullName) continue;
    const key = _normName(r.fullName);
    const seen = byNormName.get(key);
    if (seen === undefined) byNormName.set(key, r.personKey);
    else if (seen !== 'AMBIGUOUS' && seen !== r.personKey) byNormName.set(key, 'AMBIGUOUS');
  }

  let skipped = 0;
  const toSave = [];
  for (const r of (manualRows || [])) {
    if (!r.fullName) { skipped++; continue; }
    const nameKey = _normName(r.fullName);
    const resolved = byNormName.get(nameKey);
    const personKey = (resolved && resolved !== 'AMBIGUOUS') ? resolved : `name:${nameKey}`;
    if (existingKeys.has(personKey)) { skipped++; continue; } // gap-fill only
    toSave.push({ ...r, personKey });
  }
  return { toSave, skipped };
}
