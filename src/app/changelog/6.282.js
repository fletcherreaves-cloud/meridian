// @ts-nocheck
export default {version:'6.282', date:'2026-12-20', headline:'Approving, denying, cancelling or reopening a time off request that did not go through now says so, instead of looking like it worked.', changes:[
  'Time Off: when an approve or deny is not allowed for you (the request is routed to another approver) or the request was already decided or removed, the app now shows an error. Before, it looked like it worked, wrote an audit entry and sent the employee an approved or denied notice for a decision that never happened.',
  'Time Off: the same check now covers cancelling a request, and Reopen on the Denied Requests report shows the error instead of closing quietly.',
]};
