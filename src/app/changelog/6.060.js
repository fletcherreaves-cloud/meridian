// @ts-nocheck
export default {version:'6.060', date:'2026-12-10', changes:[
  'SAGE stale-pull protection: query_daily_activity (supabase/functions/sage-chat/index.ts) now '
  + 'falls back to LifeLenz DAR, then a manual DAR upload, when QSRSoft\'s own DAR pull has no '
  + 'rows for the requested window -- the same 3-tier auto-first fallback the client already had '
  + '(src/lib/supabase.js\'s withDarAutoFallback), reimplemented server-side in a new '
  + 'dar-fallback.js since Deno cannot import that client module. Each tool response now also '
  + 'reports which tier it actually used (data_source) and, on a fallback, a plain-language note '
  + 'that timing figures (OEPE/KVS/R2P/dt_avg_sec) are unavailable from that source.',
  'Morning Brief "Signal Watch" -- owner audit found all 19 then-promoted correlations were '
  + 'mechanically expected (sales approximately equals guests times avg check, hours times rate = '
  + '$, a staffing model confirming its own output), not a discovery. New classifyObviousPair '
  + '(src/engine/signal-registry.js) catches these pairs by metadata alone; Signal Watch now '
  + 'filters through it and moved to the bottom of the Brief instead of the top. The Scanner\'s '
  + 'Promote modal (signals.js) now warns when a pair being promoted reads as obvious, so new '
  + 'ones don\'t creep back in. The 19 live pairs were demoted out of morning_brief in Supabase '
  + '(kept on projections/sage, which weren\'t part of the complaint).',
]};
