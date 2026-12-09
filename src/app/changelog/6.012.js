// @ts-nocheck
export default {version:'6.012', date:'2026-12-09', changes:[
  'Fixed the qsr_onhand slice of the "long serial pagination tail" the owner flagged in last ' +
  'night\'s trace, alongside mf_events. Checked all three named tables against the real code: ' +
  'qsr_fob and audit_rows are already parallel-paginated and already deliberately tiered/lazy ' +
  '(working as designed -- the trace just caught them doing their normal background/on-open ' +
  'job). qsr_onhand was the real find -- two At-A-Glance tiles call loadQsrOnHand() on every ' +
  'home-screen mount with no cache (one of them twice, for the current and previous period), ' +
  'and the loader itself was still on the old strictly-sequential fetchAll loop that qsr_fob/ ' +
  'audit_rows were already moved off of months ago. Fixed with the same two-part treatment: ' +
  '_pagedParallel instead of fetchAll, plus a 5-minute TTL cache keyed by period (same shape as ' +
  'this file\'s own variance-history cache). See memory/finding-qsronhand-serial-tail-2026-12-09.md.',
]}
