// @ts-nocheck
export default {version:'5.998', date:'2026-12-09', changes:[
  'Time Off: a non-admin approver (anyone who oversees at least one pending request, but holds ' +
  'no Time Off Admin grant) now gets a read-only Settings tab -- Grant & Carryover (accrual ' +
  'rules, carryover caps, the vacation self-service lockdown state + its employee-facing ' +
  'message) and Blackout Dates, the two things an approver actually needs to judge a request ' +
  'against. Time Off Admins and Teams (approval routing) stay admin-only and are never rendered ' +
  'for this viewer, even as tab labels -- the first is purely administrative, the second is a ' +
  'real conflict-of-interest risk if an approver could edit their own routing chain.',
  'Measured first: ApprovalsTab\'s existing blackoutOverrideInfo() only ever surfaced a conflict ' +
  'for the ONE request being decided, never the general policy list -- this is a real, ' +
  'previously-missing surface, not a duplicate of something that already existed.',
  'AdminGrantCarryoverTab and AdminBlackoutsTab each take a new `readOnly` prop (default false) ' +
  '-- every hook still runs unconditionally (rules-of-hooks), then a single early return renders ' +
  'a plain summary/list with zero inputs and zero Save/Add/Edit/Remove controls. Admin behavior ' +
  'is unchanged when the prop is omitted. visibleTimeOffTabs() now shows `settings` for ' +
  '`isAdmin || iOversee`; the real admin\'s own View As Role sandbox ("View as GM") correctly ' +
  'shows/hides it exactly as a real GM in that scope would see it, so the owner can verify this ' +
  'himself. 11 new tests (dispatch-approver-settings-visibility-2026-12-08.test.js), 1 existing ' +
  'expectation updated to match the new, intentional tab-bar behavior. Full reasoning and the ' +
  'judgment calls (Teams excluded as a conflict-of-interest risk; the per-title benefit guide ' +
  'included under "accrual rules") in memory/finding-approver-settings-visibility-2026-12-08.md.',
]}
