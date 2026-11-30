// @ts-nocheck
export default {version:'5.864', date:'2026-11-30', changes:[
  '**Fix: "Today\'s Movers" strip silently presented a 13-day-frozen DAR snapshot as a routine ' +
  'daily refresh.** Owner screenshot: "sales & DT speed · as of Nov 17" on 2026-11-30 — a real ' +
  'date (`qsr_daily_activity_rollup`\'s own `max(dt)` is genuinely 2026-11-17, confirmed live), ' +
  'not a computation bug. DAR (`\'dar\'` in `stream-freshness.js`\'s `STREAMS`) is one of the 32 ' +
  'QSRSoft credential-login pulls paused for compliance since 2026-11-16/17 (CLAUDE.md\'s ' +
  'QSRSoft Operator Security Notice), with no live successor for this strip\'s specific ' +
  'per-store sales-vs-LY + DT-until-serve shape — unlike `qsr_onhand`\'s EOM case (v5.860/5.861 ' +
  'above), which does have a parallel live email pipeline. The strip read the frozen snapshot ' +
  'as if it were an active refresh, with nothing distinguishing "pulled an hour ago" from ' +
  '"frozen the day the pause took effect" — same silent-staleness failure class as #171, just ' +
  'dressed as a correct date instead of a wrong one. Rather than rewiring to a different source ' +
  '(none of the live auto/emailed streams carry this exact shape), the strip now checks ' +
  '`streamByKey(ds,\'dar\')` and, when paused, swaps its header/caption/color to the same ' +
  '`severityColor(\'paused\')` slate-blue convention the Data Manager freshness table already ' +
  'uses for this stream ("⏸ Movers (frozen) · frozen as of Nov 17 — DAR pull paused for ' +
  'compliance, not updating") instead of the routine amber "as of … · updated …" caption. The ' +
  'underlying mover data itself is unchanged — this is a label fix, not a hide. 3 new tests ' +
  'against the real (unmocked) `STREAMS` array; the pre-existing refreshed-at tests, which model ' +
  'the healthy pre-pause display path, now stub `streamByKey` back to a non-paused verdict to ' +
  'keep exercising that path in isolation.',
]};
