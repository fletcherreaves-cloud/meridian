// @ts-nocheck
export default {version:'6.014', date:'2026-12-09', changes:[
  'LifeLenz-first email precedence for invites + a real "change your email" control in personal ' +
  'settings. Measured the real LifeLenz placeholder pattern live (15 real rows on the ' +
  '`noop.lifelenz.net` domain -- LifeLenz\'s own default when an employee has no email on file) ' +
  'and flipped buildEligibleRoster()\'s preferredEmail precedence so a REAL LifeLenz email wins ' +
  'over a work (MCDOK/Emerald Arches) email, and a synthetic placeholder is skipped in favor of ' +
  'the work email -- matching the GM/Supervisor planning-meeting commitment to invite people at ' +
  'their LifeLenz address. Extracted the existing (previously unreachable -- no render call site ' +
  'anywhere) email-change flow out of TimeOffProfileScreen into a shared ChangeEmailBtn component ' +
  '(src/components/AuthGate.js), now wired into both the Time Off Account card and the app-wide ' +
  'top-nav ProfileMenu, so every signed-in user can update their preferred sign-in email from ' +
  'personal settings. Reauthentication needs nothing custom -- supabase.auth.updateUser({email}) ' +
  'triggers Supabase\'s own confirmation-email flow; the sign-in email does not change until that ' +
  'link is clicked. Fixed a real regression caught by the capsule-reports test suite during the ' +
  'extraction: wrapping the email field in a real <form onSubmit> with a type=email input means ' +
  'the browser\'s OWN native email-format constraint validation now silently blocks submission for ' +
  'a malformed address before our handler ever runs -- the old inline version called its submit ' +
  'function from a plain onClick with no <form>, so this never happened. Added noValidate to the ' +
  'form so the component\'s own friendlier "That doesn\'t look like a valid email address" message ' +
  'stays reachable instead of being pre-empted by the browser\'s native validation bubble.',
]}
