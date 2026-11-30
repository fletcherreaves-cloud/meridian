// @ts-nocheck
export default {version:'5.867', date:'2026-11-30', changes:[
  '**Fix: EOM Diagnose modal silently omitted the whole FOB strip for a store with no FOB data ' +
  'yet, instead of saying so.** A store can have real variance/waste/transfer data (enabling ' +
  'the "🔬 Diagnose" button on its own) while having zero FOB rows for the period — ' +
  '`buildDiagResult`\'s own `fob: c.sales ? {...} : null` never builds a fob object without ' +
  'sales. `FobStrip` used to `return null` in that case, so the Diagnose modal opened with ' +
  'nothing where the FOB section belongs — no way to tell "no data to judge" from "FOB is ' +
  'clean" for the one thing this modal exists to report on. Now shows "🍟 No FOB data yet for ' +
  'this period — once product sales / food-cost actuals land, this strip fills in." instead.',
  '**QSRSoft Native MCP Server connection recovered — its OAuth refresh token had died ' +
  'silently 13 days ago.** Scoping the "wire MCP data into real panels" follow-on work found ' +
  'the pull had been failing every scheduled run since 2026-11-17 ' +
  '(`invalid_grant`/"session not found"), frozen at 2 days of data, with zero freshness ' +
  'monitoring anywhere to catch it. Recovered via a manual PKCE authorization-code exchange ' +
  '(this agent generated its own code_verifier/challenge, the owner completed the browser ' +
  'consent and returned the resulting redirect URL, the agent exchanged it directly against ' +
  'QSRSoft\'s token endpoint and re-seeded `qsr_mcp_token_cache`) — full runbook in ' +
  '`memory/finding-qsrsoft-mcp-token-recovery-2026-11-30.md` for next time it dies, which it ' +
  'will. Verified end-to-end: both MCP tables went from 52 rows / Nov 15 to 160 rows / Nov 29 ' +
  'in one successful run. Added a `stream-freshness.js`/`scheduled-pull-registry.mjs` entry ' +
  'pair for it — inert on the client side until a real panel consumes the data (same precedent ' +
  'as `qsrSalesQtrHour`), but giving the server-side watchdog real, immediate coverage so this ' +
  'specific silent-for-13-days failure can\'t recur unnoticed.',
]};
