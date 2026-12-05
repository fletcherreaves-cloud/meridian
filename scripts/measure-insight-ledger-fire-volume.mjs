// ── Insight Ledger — second reading of the fire-volume gate (memory/project-insight-ledger.md) ──
// READ-ONLY. The ledger design's whole viability rests on one question, stated in that file's
// own words: "is the decisive test [...] whether distinctKeys plateaus or grows linearly with
// days." The first reading (2026-08-11) had daysMeasured:1, which the doc itself says carries
// zero information (collapseRatio is STRUCTURALLY 1.0 on day 1). That file explicitly says the
// second reading "never happened" until now.
//
// This script re-derives the exact same numbers src/engine/insight-ledger-measure.js's
// summarizeFireVolume() computes client-side, directly against the live Supabase row(s) for
// user_settings.key = 'insight_ledger_fire_volume' (the same table/key recordFireVolume/
// hydrateFireVolume read and write). It does NOT reinvent the method — same situation key
// (item.id), same collapseRatio = totalFires / distinctKeys, same byDetector breakdown — and
// adds one thing the original browser snippet never produced: a day-by-day CUMULATIVE
// distinctKeys trend, which is the literal plateau-vs-linear test the gate asks for.
//
// user_settings is USER-scoped (schema-multitenant-phase2-rls.sql), not tenant-scoped — each
// row is one account's own blob. A real account can be identified by joining profiles(id).
//
//   node scripts/measure-insight-ledger-fire-volume.mjs
//
// Required env: VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (service-role — RLS on
// user_settings is "own row only" per-user; service-role is required to see every account's
// blob in one read, same constraint pattern as every other measure-*.mjs script in this repo).

import { createClient } from '@supabase/supabase-js';

const URL = process.env.VITE_SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !KEY) { console.error('Missing VITE_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY'); process.exit(1); }
const sb = createClient(URL, KEY, { auth: { persistSession: false } });

const SETTING_KEY = 'insight_ledger_fire_volume';

// Exact port of src/engine/insight-ledger-measure.js's summarizeFireVolume — do not drift from
// the source definition; if that file's math ever changes, this script should be re-synced.
function summarizeFireVolume(blob) {
  const days = (blob && blob.days) || {};
  const dayKeys = Object.keys(days).sort();
  const byDetectorTotal = {};
  const keyInfo = {};
  let totalFires = 0;
  let anyCapped = false;
  for (const dk of dayKeys) {
    const snap = days[dk];
    if (!snap) continue;
    if (snap.capped) anyCapped = true;
    for (const [detector, count] of Object.entries(snap.byDetector || {})) {
      byDetectorTotal[detector] = (byDetectorTotal[detector] || 0) + count;
    }
    for (const [key, meta] of Object.entries(snap.keys || {})) {
      totalFires++;
      const info = keyInfo[key] || (keyInfo[key] = { detector: meta.detector, title: meta.title, firstSeen: dk, lastSeen: dk, fireDays: 0 });
      info.lastSeen = dk;
      info.fireDays++;
    }
  }
  const distinctKeys = Object.keys(keyInfo).length;
  return { daysMeasured: dayKeys.length, firstDay: dayKeys[0] || null, lastDay: dayKeys[dayKeys.length - 1] || null,
    totalFires, distinctKeys, collapseRatio: distinctKeys ? totalFires / distinctKeys : 0, byDetectorTotal, anyCapped, keyInfo, dayKeys, days };
}

// New for this reading: cumulative distinctKeys as of each day, walked in order — the plateau
// (good) vs linear-growth (bad) test the gate's own doc names as decisive.
function cumulativeTrend(summary) {
  const seen = new Set();
  let cumTotal = 0;
  const out = [];
  for (const dk of summary.dayKeys) {
    const snap = summary.days[dk];
    let newToday = 0;
    for (const key of Object.keys(snap.keys || {})) { if (!seen.has(key)) newToday++; seen.add(key); }
    cumTotal += Object.keys(snap.keys || {}).length;
    out.push({ day: dk, newDistinctToday: newToday, cumDistinctKeys: seen.size, cumTotalFires: cumTotal });
  }
  return out;
}

async function main() {
  const { data: rows, error, count } = await sb.from('user_settings')
    .select('user_id, updated_at, value', { count: 'exact' })
    .eq('key', SETTING_KEY);
  if (error) { console.error('user_settings read error:', error.message); process.exit(1); }
  console.log(`Observation: SUPABASE_SERVICE_ROLE_KEY (service-role) read of user_settings where key='${SETTING_KEY}'`);
  console.log(`content-range style count: ${rows.length} row(s) returned (requested count=${count})\n`);

  // Resolve emails for readability — profiles is tenant data, service-role bypasses RLS same as
  // every other "measure it, don't reason about it" reading in this repo.
  const ids = rows.map(r => r.user_id);
  const { data: profiles } = await sb.from('profiles').select('id, email, role, accessible_locs').in('id', ids);
  const profileById = Object.fromEntries((profiles || []).map(p => [p.id, p]));

  for (const row of rows) {
    const p = profileById[row.user_id] || {};
    console.log('='.repeat(90));
    console.log(`Account: ${p.email || row.user_id}  role=${p.role || '?'}  accessible_locs=${JSON.stringify(p.accessible_locs)}`);
    console.log(`user_settings.updated_at=${row.updated_at}  blob.savedAt=${row.value && row.value.savedAt}`);
    const s = summarizeFireVolume(row.value);
    console.log(`daysMeasured=${s.daysMeasured}  firstDay=${s.firstDay}  lastDay=${s.lastDay}`);
    console.log(`totalFires=${s.totalFires}  distinctKeys=${s.distinctKeys}  collapseRatio=${s.collapseRatio.toFixed(3)}  anyCapped=${s.anyCapped}`);
    console.log('byDetectorTotal:', JSON.stringify(s.byDetectorTotal));

    const fireDaysHist = {};
    for (const info of Object.values(s.keyInfo)) fireDaysHist[info.fireDays] = (fireDaysHist[info.fireDays] || 0) + 1;
    console.log('fireDays histogram (n distinct keys that fired on exactly N of the measured days):');
    for (const n of Object.keys(fireDaysHist).map(Number).sort((a, b) => a - b)) console.log(`  fireDays=${n}: ${fireDaysHist[n]} keys`);

    console.log('\nCumulative distinctKeys-vs-day trend (the decisive plateau-vs-linear test):');
    for (const t of cumulativeTrend(s)) {
      console.log(`  ${t.day}  newDistinctToday=${String(t.newDistinctToday).padStart(3)}  cumDistinctKeys=${String(t.cumDistinctKeys).padStart(4)}  cumTotalFires=${String(t.cumTotalFires).padStart(5)}`);
    }

    // Per-detector persistence: how many of a detector's distinct keys are near-permanent
    // standing situations (fired on >=80% of the measured days) vs genuinely one-off/short-lived
    // (<=2 days)? Answers the over/under-merge question per detector, not just in aggregate.
    const byDetector = {};
    for (const [key, info] of Object.entries(s.keyInfo)) {
      const d = byDetector[info.detector] || (byDetector[info.detector] = { nKeys: 0, totalFireDays: 0, persistent: 0, transient: 0 });
      d.nKeys++; d.totalFireDays += info.fireDays;
      if (info.fireDays >= s.daysMeasured * 0.8) d.persistent++;
      if (info.fireDays <= 2) d.transient++;
    }
    console.log('\nPer-detector persistence (>=80% of days = standing situation; <=2 days = one-off):');
    for (const [d, rec] of Object.entries(byDetector).sort((a, b) => b[1].totalFireDays - a[1].totalFireDays)) {
      console.log(`  ${d.padEnd(24)} nKeys=${String(rec.nKeys).padStart(3)}  avgFireDays=${(rec.totalFireDays / rec.nKeys).toFixed(1).padStart(5)}  persistent(>=80%)=${String(rec.persistent).padStart(3)}  oneOff(<=2d)=${String(rec.transient).padStart(3)}`);
    }

    // Severity drift: does the SAME situation key oscillate severity (info<->warn<->crit) over
    // time? A naive single-row-per-key ledger with a static `severity` field would hide this.
    const seqByKey = {};
    for (const dk of s.dayKeys) {
      for (const [key, meta] of Object.entries(s.days[dk].keys || {})) {
        (seqByKey[key] || (seqByKey[key] = [])).push([dk, meta.severity]);
      }
    }
    let multiDay = 0, sevChanged = 0, everCrit = 0, critThenDeescalated = 0;
    for (const seq of Object.values(seqByKey)) {
      if (seq.length < 2) continue;
      multiDay++;
      const sevs = new Set(seq.map(([, sv]) => sv));
      if (sevs.size > 1) sevChanged++;
      if (seq.some(([, sv]) => sv === 'crit')) {
        everCrit++;
        if (seq.length >= 3 && seq[seq.length - 1][1] !== 'crit') critThenDeescalated++;
      }
    }
    console.log(`\nSeverity drift: ${multiDay} keys fired on >=2 days; of those, ${sevChanged} (${(100 * sevChanged / multiDay).toFixed(1)}%) changed severity at least once.`);
    console.log(`Keys that were ever crit: ${everCrit}; of those, ${critThenDeescalated} later showed a non-crit day after being crit (de-escalated, n>=3 fires).`);
  }
  console.log('='.repeat(90));
}

main();
