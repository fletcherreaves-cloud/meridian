// @ts-nocheck
export default {version:'6.118', date:'2026-12-14', changes:[
  'Topbar date-range picker: now hidden on every view it does not actually drive, instead of '
  + 'rendering unconditionally everywhere. Owner ask, verbatim: "if it\'s not the date selector '
  + 'that is used for any specific panel... how should we modify so that there\'s no confusion of '
  + 'someone selecting a day or day range from that selector really should actually be selecting '
  + 'one from a date selector in panel."',
  'Measured every real consumer in App.js before changing anything: only At A Glance '
  + '(view===\'command\'), Store Dashboard + its Forecast Audit modal (view===\'store\'), and '
  + 'Needs Attention (routePanel===\'attention\') ever read the shared `dateRange` state. Every '
  + 'other panel -- Daily Brief, Analytics, Labor Tools, Projections, Signals, FOB/Food Cost, '
  + 'Visit Readiness, Time Off, Calendar Manager, every Reports Hub sub-report, District View, '
  + 'Leaderboards, etc. -- has always had its own independent date control, untouched by this '
  + 'one. The picker\'s presence is now the signal: visible means it changes what you\'re looking '
  + 'at; hidden means the panel has its own control instead.',
  'Two genuine dead-prop traps found and removed while measuring this, not just cosmetic: '
  + 'District View (DistrictGrid) destructured `dateRange` but never read it anywhere in its '
  + 'body. Leaderboards (RankingTab) was worse -- its own code comment already said its ranking '
  + 'is "self-contained... NOT dependent on App-level dateRange round-trip," but it was STILL '
  + 'calling onDateChange to mirror its own filter-period picks into the global dateRange state. '
  + 'That meant picking a period in Leaderboards could silently change what At A Glance or Store '
  + 'Dashboard showed the next time you opened them -- the exact cross-panel confusion the owner '
  + 'flagged, just in the other direction (a LOCAL control quietly writing to the GLOBAL one). '
  + 'Removed both props from DistrictGrid/RankingTab/LeaderboardPanel entirely; Leaderboards\' own '
  + 'filter-period row is unaffected (it already drove itself off local state) -- it just no '
  + 'longer phones home.',
  'Full suite (1160 files / 11152 tests) passes; build within payload budget.',
]}
