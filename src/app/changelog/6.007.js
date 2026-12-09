// @ts-nocheck
export default {version:'6.007', date:'2026-12-09', changes:[
  'Time Off promoted out of Test Kitchen -- live, going out to a lot of people soon, so it now ' +
  'renders as a regular nav entry (People & HR section) instead of behind the admin/owner-only ' +
  'Test Kitchen bypass. Same one-field kind: flip the panel was set up for on day one; nothing ' +
  'else about it changed.',
  'Fixed a real bug: the whole page (not just the intended scrollable content area) could scroll ' +
  'vertically on mobile, dragging the top banner/nav bar away and leaving it re-appearing partly ' +
  'clipped under the status bar after a touch-scroll. html/body now get the same overflow-hidden ' +
  'safety net the page already has on the horizontal axis (2026-11-15) -- only the deliberate ' +
  'overflow-y:auto containers (.mf-main-content etc.) scroll; the document itself never does.',
  'Time Off Home: "Your requests" / "Off this week" now stack to one column on phone-width ' +
  'screens instead of the fixed 1.3fr/1fr ratio clipping "Off this week" off the right edge.',
  'Time Off Users & Balances: names were truncating to 3-4 characters on phone-width screens ' +
  '("Aar...") even with the row\'s own horizontal scroll available, because the Name column\'s ' +
  'share of a mostly-fixed-cost row (a 300px Actions column) left well under 100px of actual text ' +
  'room. Mobile now gets a much larger Name share and a narrower (but still button-wrapping) ' +
  'Actions column, so a name reads without needing to scroll first.',
]}
