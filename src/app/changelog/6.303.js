// @ts-nocheck
export default {version:'6.303', date:'2026-12-22', headline:'New Communications tab in Time Off: every email sent, what bounced, automatic invite reminders and a morning summary.', changes:[
  'Communications (Time Off admins): a log of every email the app sends, by person, store, kind and date, with whether it was sent, delivered, delayed, bounced, marked as spam or failed.',
  'Needs attention lists every address that failed, bounced or was marked spam, and every invite running out with no reminders left, each with Fix email, Send again or Re-invite right there.',
  'Fix email moves a staged invite to the corrected address, or an account that has never signed in, then sends a fresh invite. Someone who has signed in changes their own email from their profile.',
  'Automatic invite reminders for anyone invited who has not signed in: by default 4 days before the 7-day link runs out, 2 days before and on the last day. Each sends a fresh link marked Reminder. Pick the days or turn them off in Communications > Settings.',
  'A bounced or spam-flagged address gets no more automatic reminders until it is fixed or the flag is cleared.',
  'A summary email at 8am Central to the admins picked in Settings: what went out in the last day, what was delivered, what failed and why.',
]};
