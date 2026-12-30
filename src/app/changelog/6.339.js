// @ts-nocheck
export default {version:'6.339', date:'2026-12-30', headline:'Time Off approval emails go to each manager\'s work email', changes:[
  'When a time off request needs a decision, the email goes to the approver\'s work address when one is saved for them. Without one it goes to the address they sign in with, as before. The Monday coverage email follows the same rule.',
  'Emails about your own time off still go to the address you sign in with, and nothing changes about how you sign in.',
  'Time Off emails now go to the person they are for. The hourly approval reminder and the Monday coverage email run in that mode unless the TIMEOFF_EMAIL_MODE repository variable is set back to owner_only.',
]};
