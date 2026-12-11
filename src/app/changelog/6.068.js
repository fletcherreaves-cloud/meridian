// @ts-nocheck
export default {version:'6.068', date:'2026-12-11', changes:[
  'Fixed: above-store roles (Area Supervisor, OM, DO, VP, Owner, Admin) never got a Holiday grant '
  + 'from "Apply Auto Grants" / "Review Auto Grants," even when their tier grants one. Root cause: '
  + 'these roles are never tracked in the LifeLenz roster system, so profiles.job_title_code is '
  + 'always null for them -- the auto-grant engine fell through to its generic org-wide-fallback '
  + 'path, which hardcodes 0 holiday days by design (no org-wide holiday default exists to fall '
  + 'back to). Owner, live: "for above store (supervisor and up)... if they are in app or org '
  + 'structure chart as supervisor, do, om, owner, etc. they will not [have] a valid job code," and '
  + 'confirmed a hire date isn\'t needed for this path either.',
  'Benefit tiers can now ALSO be matched by RBAC role, not just job title code -- a new `roles` '
  + 'column on time_off_benefit_tiers (admin-editable in Settings > Grant & Carryover, same card as '
  + 'job title codes). A role match is checked first, is never gated on hire date or years of '
  + 'service, and grants the tier\'s full entitlement immediately. Wired the existing "GM / Area '
  + 'Supervisor (Dept 30)" tier (the only one with a holiday allotment) to cover '
  + 'area_supervisor/om/do/vp/owner/admin. Resolves the open judgment call this engine\'s own code '
  + 'flagged in August ("OM/DO/VP are NOT independently named... that\'s a real policy question for '
  + 'the owner to confirm") -- the owner confirmed today: wire all of them the same way.',
  '10 new tests (dispatch-timeoff-role-based-benefit-tiers-2026-12-11.test.js), including a direct '
  + 'repro of the reported bug (an area_supervisor row with no job code and no hire date) proving '
  + 'the fix.',
]};
