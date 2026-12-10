// @ts-nocheck
export default {version:'6.050', date:'2026-12-10', changes:[
  'Forecast: New Store Launch Plan hand-off for 44689/Lindsay is now graduated, not binary ' +
  '(src/engine/forecast.js). The original short-circuit (dispatch 2026-11-09) exited the ' +
  'INSTANT the store had even one real trailing row, falling through to the normal model ' +
  'dispatch -- which for an unassigned new store lands on getModelAssignment\'s `dow` fallback, ' +
  'whose lyRaw comes from fetchRampSales\'s crude "65% of district DOW average" placeholder ' +
  '-- the exact fallback new-store-ramp.js\'s own header comment calls "wrong for Lindsay". ' +
  'forecastSimple (the house\'s Simple-wins trailing model) itself refuses to run under 14 real ' +
  'trailing days, so a store graduating at 1 real day got neither a real ramp forecast nor a ' +
  'real Simple one for its first ~3 weeks. Now: the launch-plan branch stays active -- blending ' +
  'toward the real Simple trailing forecast as real history (storeAgeDays) accumulates -- ' +
  'through a real LAUNCH_GRADUATION_DAYS=21 window (Simple\'s own heaviest-weighted T3W window, ' +
  'not an invented number); blending only starts once forecastSimple itself has enough (its own ' +
  '14-day gate) to speak, and full graduation to the normal dispatch happens at day 21 ' +
  'regardless of whether a plan row still exists for that date. Still gated to exactly the ' +
  'dates the Launch Planner\'s own model covers and to a store with no real LY to speak of -- ' +
  'every other store is unaffected. Measured live (within this session\'s access): 44689 opened ' +
  '2026-11-16; the credential-login QSRSoft pulls that would normally feed ds.laborRows\' DAR ' +
  'merge have been paused since that same day for the QSRSoft Operator Security Notice ' +
  'compliance pause, and the emailed-report pipeline (sales_ledger_daily/FOB) had zero rows for ' +
  '44689 as of 2026-11-30 (memory/finding-fob-contributors-manual-upload-2026-11-30.md) -- so ' +
  'this session could not confirm from inside its own sandbox (no service-role Supabase access; ' +
  'anon key is RLS-blocked) exactly how many real ds.laborRows days 44689 carries as of today. ' +
  'The fix is written to be correct regardless of that exact count -- see ' +
  'memory/finding-launch-plan-graduation-2026-12-10.md for the full measurement trail and what ' +
  'a future session should re-check. 4 new tests ' +
  '(src/__tests__/dispatch-launch-plan-graduation-2026-12-10.test.js), all 2026-11-09 launch-' +
  'plan tests unchanged and passing.',
]}
