// @ts-nocheck
export default {version:'6.004', date:'2026-12-09', changes:[
  'Time Off: admins can now log a dated, already-approved time off entry for a FRACTIONAL amount ' +
  'of days (quarter-day increments -- 0.25, 0.5, 0.75, etc.) via a new "½ Day" action next to ' +
  '"Adjust" in the Users tab. Creates a real, calendar-visible request through the same submit/' +
  'approve path self-service already uses -- self-service itself stays whole-day-only. Holiday ' +
  'bucket is excluded (it is hard-locked to exactly 1 whole day by its own schema constraint).',
  'Fixed an unwanted vertical scrollbar on the app\'s shared horizontally-scrolling tab/pill bars ' +
  '(UnderlineTabs, CapsuleToggle -- used by Time Off\'s own top-level and Reports sub-tabs, among ' +
  'others) by explicitly pinning overflowY to hidden rather than leaving it to default browser ' +
  'behavior.',
]}
