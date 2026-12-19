// @ts-nocheck
export default {version:'6.276', date:'2026-12-19', headline:'Time Off now treats next year as its first year, so balances and reports are no longer empty.', changes:[
  'Time Off balances start in 2027, and the year was never used before that. Every screen that shows this year\'s balances (your own, your team\'s, the person card and Reports) now shows 2027 instead of an empty 2026. From January on it simply follows the calendar.',
  'Reports, including the Balances report and the current-status snapshot, also read next year\'s balances, so they are no longer blank in December.',
  'Last login in Users shows the time as well as the date, in your own time zone.',
  'The Time Off header shows the app version in small type next to Help.',
  'Last login shows real sign-in times: the lookup was being refused by the browser before it ran, so everyone read Never.',
]};
