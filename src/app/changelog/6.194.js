// @ts-nocheck
export default {version:'6.194', date:'2026-12-17', headline:'Speed targets match what they measure: each peak is graded against its own window, and front counter is not graded as receipt to print.', changes:[
  'OEPE windows (src/engine/oepe-windows.js, owner rule D7): 7-9am, 11am-2pm and 5-7pm each grade against their own yearly peak target; the 3-peak combination against the yearly 3-peak target; total day against the yearly total-day target; Open-to-11pm against the yearly bonus target. All lookups go through resolveTarget.',
  'From 2027-01-01 the flat OEPE target that total-day screens read is the yearly total-day target (the 3-peak value stays available as tOepe3Peaks). Earlier dates are unchanged, except that a single peak with no per-peak target is now shown ungraded instead of being graded against a different window.',
  'Store Analytics, Shift Analysis: each peak card names its window and shows that window\'s target; the day-of-week table is labeled total day; the staffing-vs-slow-peak comparison uses each peak\'s own target.',
  'Speed of Service: front counter is shown ungraded (it has no target of its own and was graded against receipt to print); hour rows and daypart bars are no longer colored because no hourly or daypart target exists; drive-thru is graded against the total-day target from 2027.',
  'At A Glance and Store Dashboard OEPE tiles say total day. The Bonus Scoreboard still owns Open-to-11pm. No schema change.',
]};
