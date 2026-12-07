// @ts-nocheck
export default {version:'5.970', date:'2026-12-07', changes:[
  'Time Off: new "Demo Data" mode (admin-only) -- swaps in an invented roster/balances/requests ' +
  'cast spanning every tier and both states, so Reports, Users & Balances, Approvals and My Time ' +
  'Off can all be shown with believable data instead of real employees. Composes with the View ' +
  'As Role sandbox. Never writes anything; turning it off reloads your real data.',
  'Time Off: the "Off this week" home card now shows a 7-day mini calendar strip above its list, ' +
  'so you can see at a glance which days already have teammates off before you open the request ' +
  'form -- no more scanning a plain list to spot overlap.',
  'Time Off: fixed Demo Data mode so approving/denying a demo request actually works -- clicking ' +
  'Approve/Deny on a demo row (Approvals, Team Calendar, or a person drill-down) used to silently ' +
  'fail against the real backend and then reload real data over the whole demo view with no ' +
  'warning. Demo decisions now apply locally and never touch real data.',
  'Time Off Reports > Utilization: added a "View all employees" list (grants/used/available for ' +
  'every person in scope, not just who\'s at risk of forfeiture), and every Utilization export ' +
  '(CSV/PDF) now includes the full employee list plus a "Generated: <date/time>" line for records.',
  'Time Off Reports: new "Detail" tab -- a per-request list scoped the same way Utilization is, ' +
  'with Requested/Decided dates, who decided it, and (for a cancellation) whether the employee ' +
  'cancelled it themselves or someone else did. Filter by status (pending/approved/denied/' +
  'cancelled); CSV/PDF export include the deny reason and a "Generated: <date/time>" line.',
  'Reports and other tab/toggle bars (Reports sub-tabs, Scope tier picker, Time Off top nav) now ' +
  'scroll horizontally on one line instead of wrapping to a second row on narrow screens.',
  'Time Off Reports > Scope: new "Custom" tier lets you pick any combination of locations, even ' +
  'across different patches, instead of being limited to one named Patch/Operator/DO/OM group.',
  'Time Off Settings > Grant & Carryover: redesigned to show the real per-job-title benefit guide ' +
  '(vacation/PTO by title, already live via Users & Balances\' "Apply Auto Grants") instead of ' +
  'only a single flat org-wide number. That flat number is relabeled as the fallback for a job ' +
  'title the benefit guide doesn\'t cover, and now actually does something -- it was being read ' +
  'by nothing before this.',
  'Time Off Reports: new "Snapshot" tab (now the default) -- a quick current-status view for ' +
  'whatever scope is selected: pending/off-this-week/at-risk/utilization stat tiles, a ' +
  'current-month calendar of who\'s off, and a by-store breakdown when scope spans more than one ' +
  'location.',
]}
