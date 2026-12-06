// @ts-nocheck
export default {version:'5.927', date:'2026-12-06', changes:[
  'Time Off: escalation timers now fire. A new hourly job (Time Off Escalation Timers) checks ' +
  'every pending request; when the current approver has sat on it past their escalate-after-hours ' +
  'window (set in Admin > Routing), the request moves to the next approver in its chain and the ' +
  'hand-off is written to the Time Off audit log as a system action. Only the CURRENT approver\'s ' +
  'clock runs, and each new approver gets a fresh window from the moment it reaches them.',
  'If the last approver in a chain has a window set and it runs out, nothing changes -- there is ' +
  'nobody to hand it to -- and the job log says so rather than marking it escalated.',
  'Watched by Sync Failure Watch like every other scheduled job, and listed in Settings > Data ' +
  'Pulls (pause only). No app bundle change -- the job runs in GitHub Actions, not the browser.',
]};
