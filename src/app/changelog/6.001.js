// @ts-nocheck
export default {version:'6.001', date:'2026-12-09', changes:[
  'Time Off: new Holiday bucket, per the real 2027 MCDOK Manager Benefit Guide -- Memorial Day, ' +
  'Thanksgiving, Christmas, 3 days/year, GM/Area Supervisor tier only. Locked to exactly 1 day, ' +
  'only within the holiday\'s own month, one per named holiday per year, never adjacent to a ' +
  'vacation/PTO request -- enforced both in the request form (live warning banners before you can ' +
  'even submit) and in the database (CHECK constraints + a partial unique index + a trigger).',
  'Time Off: admin-level vacation-in-lieu-of-PTO -- when approving a PTO request whose balance is ' +
  'short, Approvals now offers "Approve w/ Vacation in lieu" as a per-request override (never a ' +
  'blanket policy toggle) whenever the vacation balance can actually cover it.',
  'Time Off: retroactive grants -- the Users & Balances Adjust editor now has a year selector ' +
  '(current year ±1/±2), so a missed grant or a mid-year correction isn\'t locked to whatever ' +
  'year happens to be current.',
  'Time Off: front-loaded grants -- inviting someone off the Employee Roster now computes their ' +
  'vacation/PTO/holiday entitlement (same benefit-guide math "Apply Auto Grants" already uses) ' +
  'and STAGES it on their pending invite. The instant they first log in, the balance lands in the ' +
  'same transaction that creates their account -- no more "invite them, then remember to come ' +
  'back and grant it."',
  'Time Off: weekly reminder for anyone with an unused holiday day during its own month (new ' +
  'scheduled workflow, in-app bell only this pass -- see the PR body for the push/email gap).',
  'Time Off: Grant & Carryover\'s per-title benefit table and category editor now show/edit ' +
  'Holiday days/year alongside Vacation and PTO.',
]}
