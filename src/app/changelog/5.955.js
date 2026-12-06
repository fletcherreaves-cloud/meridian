// @ts-nocheck
export default {version:'5.955', date:'2026-12-06', changes:[
  'Time Off: new auto grant-calculation engine (src/engine/time-off-grants.js), built off the real ' +
  '2027 Manager Benefit Guide. Computes a vacation/PTO entitlement from job title (Certified Shift ' +
  'Manager, Hourly/Salaried Assistant & Dept Manager, GM/Area Supervisor) and hire date -- eligible ' +
  'the FOLLOWING calendar year of hire/promotion, full allotment, no month-of-hire proration (per ' +
  'the manual\'s own wording). "Apply Auto Grants" (Users & Balances) writes a suggested default ' +
  'ONLY where nobody has set a value by hand yet -- a new `grant_source` column (auto/manual) makes ' +
  'this permanent: any admin edit flips a balance to manual forever, and the engine never ' +
  'recalculates over it. Every row shows an Auto/Manual badge next to its vacation and PTO figures.',
  'Time Off: a GM+ who is not a Time Off Admin can now see a new "My Team" tab -- their own direct ' +
  'reports only (reuses buildDirectReports(), nothing wider) -- and PROPOSE a balance adjustment for ' +
  'one of them. The proposal is a pending request; it takes effect only once an OM/DO (or higher) ' +
  'decides it from the Approvals tab\'s new "Pending balance-change requests" section. New table ' +
  '`time_off_balance_change_requests`, RLS + a decision guard that blocks self-approval (same hole ' +
  'closed for time_off_requests on 2026-12-06, applied here from day one).',
  'Time Off > Add User Manually: Admin and Owner are now selectable in the role dropdown (previously ' +
  'excluded -- an Owner/Operator account had to be created by hand-editing profiles.role after the ' +
  'fact). New role: Office Staff -- selectable in the same dropdown, conservative manager-tier ' +
  'permission template (flagged as a judgment call pending owner sanity-check), full Time Off access ' +
  '(that panel is perm:null, open to every role already).',
]}
