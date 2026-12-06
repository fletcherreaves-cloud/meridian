// @ts-nocheck
export default {version:'5.958', date:'2026-12-06', changes:[
  'Fixed Team Calendar showing the wrong date when a day is clicked (owner report, with ' +
  'screenshot: requested Dec 15, the day cell correctly showed it under "15", but clicking opened ' +
  'a modal titled "Monday, December 14, 2026" with the request itself reading "Dec 14 - Dec 14"). ' +
  'Root cause: both `fmtDate()` and the day-click modal\'s title built a UTC-midnight Date from a ' +
  'date-only string (`iso + \'T00:00:00Z\'`) but formatted it with `.toLocaleDateString()` and NO ' +
  '`timeZone` option -- which renders in the viewer\'s LOCAL zone. For any US timezone (every ' +
  'store this app covers), UTC midnight on the 15th is still the evening of the 14th locally, so ' +
  'every date silently rendered one day early. The stored date and the calendar grid\'s own day-' +
  'of-month positioning were never wrong -- only this one display step was. Fixed by pinning both ' +
  'calls to `timeZone: \'UTC\'`, since the Date object was already correctly built in UTC.',
  'Fixed Request Time Off letting a request through with zero or insufficient balance for that ' +
  'bucket (owner report: "I clearly had no approved time off available to request, yet it let me ' +
  'anyway"). The "if approved" balance preview already computed and colored the projected balance ' +
  'red when it would go negative, but nothing stopped the actual submit -- it was decorative. ' +
  'Submitting now is blocked (button disabled, clear message) whenever the request would take ' +
  'that bucket negative; `unpaid` is exempt (never balance-backed by design).',
]}
