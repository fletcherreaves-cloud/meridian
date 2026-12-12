// @ts-nocheck
export default {version:'6.076', date:'2026-12-12', changes:[
  'Time Off: reconciled the newly-uploaded "2027 MCDOK Manager Benefit Guide" PDF against '
  + 'time-off-grants.js\'s GRANT_TABLE_BY_JOB_CODE. Verdict: every vacation-schedule step, '
  + 'PTO-days figure, and the GM/Area-Supervisor-only 3-holiday allotment already coded matches '
  + 'the new PDF exactly -- no numeric change needed. Also confirmed the owner\'s own Jan-1 '
  + 'eligibility clarification ("awarded... regardless of their start date or promotion date, at '
  + 'the beginning of the year on Jan 1") is already exactly what computeAutoGrantEntitlement\'s '
  + 'yearsOfService cliff implements -- documented inline, no behavior change. Flagged (not '
  + 'built, no feature request behind it yet): a termination-clawback policy the owner described '
  + 'but hasn\'t found in the guide\'s own text, which is payroll-side and outside anything this '
  + 'engine computes or stores; a real internal $-amount contradiction in the PDF\'s own Shoe '
  + 'Benefit section (pages 2-3 vs. page 11); and Bereavement Pay, a real salaried-management-only '
  + 'benefit the guide documents that has no Meridian tracking today. Full writeup: '
  + 'memory/finding-benefit-guide-reconciliation-2026-12-13.md.',
]};
