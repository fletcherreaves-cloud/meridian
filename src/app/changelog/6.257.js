// @ts-nocheck
export default {version:'6.257', date:'2026-12-19', headline:'Time Off request form says up front when you have no balance on file for the dates, instead of failing at approval.', changes:[
  'The Time Off request form checks for a balance in the year of the start date (the same year the database checks at approval), not just this year. A request with no balance row for that bucket and year now shows a red message, and the Submit button reads No balance on file. Before, it was accepted as pending and only failed when the approver clicked Approve with No vacation balance on file.',
  'The panel also loads next year\'s balances for the request form, so a December request for January dates is judged against the 2027 row once one exists rather than showing this year\'s numbers.',
  'The send-push email code now picks the recipient from settings (TIMEOFF_EMAIL_MODE and related secrets) instead of one hardcoded address. NOT DEPLOYED: the live function is unchanged until the owner approves a deploy, and with no settings it behaves exactly as before (owner only).',
  'Added two read-only readiness scripts (day-one 2027 balances for staged invites, and approval-routing per store). They print counts and reason codes only and write nothing.',
]};
