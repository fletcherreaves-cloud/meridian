// @ts-nocheck
export default {version:'6.183', date:'2026-12-16', headline:'Targets now follow the date being graded: each month uses its own monthly targets, each year its own yearly targets.', changes:[
  'Monthly targets were being chosen by sorting saved month names as text, so an old month could beat the current one and a month uploaded ahead of time could take over every earlier date. The app now picks the month of the business day being graded (the day rolls over at 4am), and January starts applying on its first morning.',
  'A month with no monthly upload now falls back to the yearly targets, and the Monthly Targets screen says which one is in use. Yearly targets are chosen by the year of the date the same way.',
  'Yearly, monthly and bonus values are kept in separate fields, so a monthly upload can no longer replace a yearly value. Grades on screens that read these targets will change where they were using the wrong month; a side-by-side list is in the pull request.',
]};
