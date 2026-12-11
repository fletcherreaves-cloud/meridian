// @ts-nocheck
export default {version:'6.066', date:'2026-12-11', changes:[
  'Moved ⚡ Live Ops out of the Signals panel into its own standalone panel (owner feedback: '
  + '"Live Ops really doesn\'t belong in Signals... That\'s how it is generally used in '
  + 'restaurants. no one will look for it in Signals."). Signals\' whole job is correlation '
  + 'discovery (Scanner, Signal Lab); Live Ops is the real-time hour-by-hour operational table '
  + '(sales pace vs plan, OEPE/R2P/KVS by station, DT parked%, labor vs need, TPPH, baseline '
  + 'anomalies) a GM checks mid-shift -- an unrelated job that happened to share one panel. The '
  + 'real component is unchanged; only where it lives moved -- find it under Daily in the '
  + 'sidebar now, not as a Signals tab. Signals\' own default landing tab is now Projection '
  + 'Accuracy. Pure relocation, not an RBAC change (same perm Signals always used).',
]};
