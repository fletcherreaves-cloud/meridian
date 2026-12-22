// @ts-nocheck
export default {version:'6.310', date:'2026-12-22', headline:'Time Off approvals: change a step in place, automatic escalation, and every approver on the chain can decide.', changes:[
  'Teams: each approval step has a Change button next to Remove. Swap the approver or the wait time without rebuilding the chain. People who were invited but have not signed in yet can be picked too.',
  'If an approver has not answered after 48 hours, the next approver on the chain is notified by bell and email. The first approver can still answer. The wait time can be changed for each step.',
  'Every approver on the chain can approve or deny at any time, including the third. Nobody has to wait for their turn, and nobody can approve their own request.',
  'Fixed: a request from a manager who is the first approver for their own store never escalated.',
]};
