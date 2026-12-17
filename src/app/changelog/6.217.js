// @ts-nocheck
export default {version:'6.217', date:'2026-12-17', headline:'Home loads faster: the slow background checks and the register-audit pull no longer run while Home is loading.', changes:[
  'Home no longer waits for the four data-freshness checks (inventory summary, on-hand, variance, security events). They run in the background, so Home is ready as soon as the real tiles are.',
  'The register-audit pull no longer starts while Home is loading. It waits until Home has settled, and it now reads the history in date windows instead of one very long page-after-page list, which is what was timing out under load.',
  'The email-report, voice, conversion, oil and cross-device report syncs now start after Home has settled instead of competing with it.',
  'The database side of the slowdown (every row-level security check re-running a per-row lookup, and four missing indexes) ships as two SQL files for the owner to apply; nothing about who can see what changes.',
]};
