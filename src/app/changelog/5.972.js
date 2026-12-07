// @ts-nocheck
export default {version:'5.972', date:'2026-12-07', changes:[
  'Time Off: new Reports > Eligibility worksheet -- who, by the data we have, is eligible for ' +
  'vacation/PTO and what they are, by location and patch. Built from the same real per-title ' +
  'benefit table "Apply Auto Grants" already used, now surfaced over EVERY roster row (not just ' +
  'people who already have a login), with an inline override, bulk-apply right on the worksheet, ' +
  'and a print view. A job title the benefit guide doesn\'t cover (e.g. Maintenance) is flagged ' +
  '"Not in benefit guide" rather than guessed.',
  'Time Off: hire date, job title and a new "job title start date" (promotion-date) signal are ' +
  'now tracked on profiles, not just the wage-gated LifeLenz roster table -- so eligibility works ' +
  'for any Time Off Admin, not only Owner/Admin/DO. A new job-title-change detector in the daily ' +
  'LifeLenz pull keeps the promotion date current going forward.',
  'Time Off: "+ Add User Manually" now flags a possible match already on the roster as you type a ' +
  'name, so a manual add doesn\'t create a duplicate identity for someone who\'s really already there.',
]}
