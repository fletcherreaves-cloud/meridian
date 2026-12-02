// scripts/lib/pull-schedule-config.mjs — shared Node-side read for the owner-controlled pull
// cadence/pause config (owner request 2026-12-02; see memory/project-pull-frequency-control-
// 2026-12-02.md for the full design and memory/finding-pull-schedule-config-2026-12-02.md for
// why GitHub Actions cron itself can never be live-edited).
//
// GitHub Actions has no "read my own cron from a database" capability -- a workflow's
// `schedule:` trigger is baked into its YAML at deploy time. So "change the pull frequency
// live, no deploy" can only work the way this repo's own org_config-driven self-gating scripts
// already do (eom-digest-send.mjs, weekly-cycle-digest-send.mjs, spot-check-ruler-digest.mjs):
// the workflow's cron stays a fixed, frequent "heartbeat" (at least as frequent as the fastest
// cadence anyone would ever pick), and the script itself calls isDueToRun() near the top of its
// main() and no-ops the rest of the run if it isn't due yet or is paused.
//
// `loadPullScheduleConfig(supabase)` returns `{ [key]: { cadenceMinutes, paused, pausedReason } }`,
// `{}` (never throws) when Supabase is unavailable, the table doesn't exist yet (schema-pull-
// schedule-config.sql not yet run), or is simply empty -- a missing override must behave like
// "no override for this stream" (use the caller's own coded default cadence, not paused), never
// crash the pull that depends on it.
export async function loadPullScheduleConfig(supabase) {
  if (!supabase) return {};
  const { data, error } = await supabase.from('pull_schedule_config').select('key,cadence_minutes,paused,paused_reason');
  if (error) { console.warn('[pull-schedule-config] loadPullScheduleConfig error:', error.message); return {}; }
  const out = {};
  for (const r of (data || [])) out[r.key] = { cadenceMinutes: r.cadence_minutes, paused: !!r.paused, pausedReason: r.paused_reason };
  return out;
}

// Pure decision function -- no Supabase, no Date.now() side effect, so it's trivially testable.
// `config`: one entry from loadPullScheduleConfig()'s result, or undefined/null (no override row
// for this stream -- behave exactly like `{cadenceMinutes:null, paused:false}`).
// `defaultCadenceMinutes`: the stream's own coded default (e.g. 60 for an hourly pull), used
// whenever the config has no override (`cadenceMinutes` null/undefined).
// `lastRunIso`: the ISO timestamp this stream last ACTUALLY ran its real work (not merely the
// last time this gate was checked) -- null/undefined reads as "never ran", which is always due.
// `now`: injectable for tests; defaults to `new Date()`.
export function isDueToRun(config, defaultCadenceMinutes, lastRunIso, now = new Date()) {
  if (config?.paused) return { due: false, reason: 'paused', pausedReason: config.pausedReason || null };
  const cadenceMinutes = config?.cadenceMinutes ?? defaultCadenceMinutes;
  if (!lastRunIso) return { due: true, reason: 'never-run', cadenceMinutes };
  const lastMs = new Date(lastRunIso).getTime();
  if (Number.isNaN(lastMs)) return { due: true, reason: 'unreadable-last-run', cadenceMinutes };
  const elapsedMinutes = (now.getTime() - lastMs) / 60000;
  // A small slack (half the GitHub-Actions-cron tick, ~2.5 min) so a cadence that divides evenly
  // into the heartbeat's own tick doesn't miss its run by a few seconds of scheduler jitter --
  // same reasoning as scheduled-pull-watchdog.mjs's own grace constants, scaled down since this
  // gate runs every heartbeat tick rather than every watchdog cycle.
  const due = elapsedMinutes >= cadenceMinutes - 2.5;
  return { due, reason: due ? 'cadence-elapsed' : 'not-due-yet', cadenceMinutes, elapsedMinutes };
}
