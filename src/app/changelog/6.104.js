// @ts-nocheck
export default {version:'6.104', date:'2026-12-13', changes:[
  'Panel Readiness Batch 4: Product Mix ("need to work on reliable data stream") root-caused -- '
  + 'the pull is correctly schedule-paused (QSRSoft Operator Security Notice compliance, same as '
  + 'every other credential-login pull, confirmed max(date)=2026-11-15 on qsr_product_mix), but '
  + 'it had ZERO staleness visibility anywhere in the app: excluded from stream-freshness.js\'s '
  + 'STREAMS array on reasoning its own later qsrSalesQtrHour/qsrMcp entries already disproved, '
  + 'and absent from Data Manager\'s Auto-Synced table entirely. Added a real \'pmix\' STREAMS + '
  + 'scheduled-pull-registry.mjs entry and a Data Manager row (now shows the same ⏸ PAUSED '
  + 'badge every other paused stream shows); Product Mix Dashboard and Pricing Engine both now '
  + 'show an explicit "Auto-pull schedule-paused -- last real data <date>. Not a broken stream." '
  + 'banner instead of unconditionally claiming "auto-pulled." Full writeup: '
  + 'memory/finding-product-mix-stream-visibility-2026-12-13.md.'
]}
