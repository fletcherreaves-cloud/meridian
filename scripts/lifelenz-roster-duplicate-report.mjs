#!/usr/bin/env node
// scripts/lifelenz-roster-duplicate-report.mjs — read-only report for the cross-loc duplicate
// bug fixed in scripts/lifelenz-pull.mjs (reconcileRosterLocDuplicates(), dispatch 2026-12-06,
// Bobbie Marshall finding — see that function's own header comment for the full root cause).
//
// Finds and PRINTS every person_key in lifelenz_employee_roster that currently holds more than
// one row (one per loc they've ever had recent shift history at) WITHOUT deleting anything —
// dryRun:true, same decision logic the live fix uses, so this report and the real cleanup can
// never disagree. Safe to run any time, as often as wanted; it never writes.
//
// Usage: node scripts/lifelenz-roster-duplicate-report.mjs
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (same as lifelenz-pull.mjs).
//
// The real fix (reconcileRosterLocDuplicates, called from pullEmployeeRoster()) cleans these up
// automatically the next time the daily pull runs, scoped to the locs that run touches — since
// every store is pulled daily, that's every affected person_key within a day or two. This script
// exists only to SEE the current state (e.g. right before/after that first run, or to confirm the
// backlog is actually clearing), per the dispatch's "find and report every OTHER person_key
// affected" ask — not a step that has to run before the fix takes effect.
import { safeCreateClient } from './lib/safe-supabase-client.mjs';
import { reconcileRosterLocDuplicates } from './lifelenz-pull.mjs';

const supabase = safeCreateClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function getAllLocs() {
  const locs = new Set();
  let from = 0;
  const PAGE = 1000; // PostgREST's default page cap — must page, not assume one request covers it
  while (true) {
    const { data, error } = await supabase
      .from('lifelenz_employee_roster').select('loc').range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    if (!data || !data.length) break;
    for (const r of data) locs.add(r.loc);
    if (data.length < PAGE) break;
    from += PAGE;
  }
  return [...locs];
}

async function main() {
  if (!supabase) {
    console.error('[duplicate-report] missing VITE_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
    process.exit(1);
  }
  const locs = await getAllLocs();
  console.log(`[duplicate-report] scanning ${locs.length} loc(s)…`);
  const { affected } = await reconcileRosterLocDuplicates(locs, { dryRun: true });
  if (!affected.length) {
    console.log('[duplicate-report] no cross-loc duplicates found.');
    return;
  }
  console.log(`[duplicate-report] ${affected.length} person_key(s) affected (judged by shift dates only; the daily pull lets the LifeLenz home store win):`);
  for (const a of affected) {
    console.log(`  ${a.personKey}: current=${a.currentLoc}, stale=[${a.staleLocs.join(', ')}]`);
  }
}

main().catch(err => {
  console.error('[duplicate-report] fatal error:', err);
  process.exit(1);
});
