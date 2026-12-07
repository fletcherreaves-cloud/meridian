// @ts-nocheck
export default {version:'5.978', date:'2026-12-07', changes:[
  'Time Off: Teams is now a REAL approval-authorization boundary, not just informational (owner ' +
  'direct confirmation, same night as v5.977 shipped it informational) -- a Primary/Secondary ' +
  'approver or an active Temporary Coverage assignment can now Approve/Deny a request for their ' +
  'scope even if their own Accessible Stores doesn\'t cover it. This is additive: the existing ' +
  'Accessible Stores path keeps working exactly as before for everyone already using it.',
  'Fixed a related correctness bug found while verifying the above: the trigger that enforces a ' +
  'vacation/PTO balance on approval could not see the balance row when the approver\'s own ' +
  'Accessible Stores didn\'t cover the request -- it now checks the real balance regardless of ' +
  'the acting approver\'s own data-visibility scope.',
]}
