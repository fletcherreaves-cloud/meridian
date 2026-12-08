// @ts-nocheck
export default {version:'5.986', date:'2026-12-08', changes:[
  'Session security: Time-Off-only accounts now force a fresh sign-in every new tab/browser ' +
  'session instead of silently restoring the persisted Supabase session -- these accounts hold ' +
  'personal PTO data and live on shared/handoff devices (a store computer, a passed-around ' +
  'phone), owner\'s own framing. Detected via the SAME isRestrictedToTimeOffOnly/' +
  'panel_access_overrides pipeline App.js already uses for MinimalTimeOffShell, not a second ' +
  'detection mechanism; enforced via a per-tab sessionStorage proof (clears on tab/browser ' +
  'close) set the moment a real fresh sign-in completes. Full-access accounts are completely ' +
  'unaffected -- they keep the app-wide persisted session they already had.',
  'Session security: a new PIN step-up gate in front of the Time Off panel, for full-access ' +
  'accounts only (Time-Off-only accounts get the forced-fresh-login treatment above instead, ' +
  'not a second, stacked check). 4-digit PIN, hashed/compared entirely server-side via pgcrypto ' +
  '(crypt()/gen_salt(\'bf\')) inside three new SECURITY DEFINER RPCs -- a PIN is never stored, ' +
  'compared, or even selectable in plaintext from the client. Skippable once on first setup; ' +
  'unlocks for the rest of the browser tab\'s life once entered; 5 wrong attempts locks out for ' +
  '5 minutes; "Forgot PIN?" resets via the person\'s own already-valid, already-signed-in app ' +
  'session (no second magic-link round trip -- that login already is the identity proof).',
  'Session security: a new admin-triggerable "Force fresh login" action (Time Off > Users, same ' +
  'row-action convention as Make Admin/Role & Stores, same mySuperAdmin gate) -- the real-intent ' +
  'mapping of the owner\'s "force password reset on primary login" fail-safe ask onto an app ' +
  'that has no passwords at all. Reuses the exact same "reject the persisted session, require a ' +
  'fresh sign-in next load" mechanism as the Time-Off-only case above, but as a ONE-SHOT flag ' +
  '(profiles.force_relogin_at) for ANY profile, cleared automatically the instant that person ' +
  'completes a real fresh sign-in -- never a standing restriction for a full-access user.',
  'New migrations: schema-time-off-pin-2026-12-08.sql (timeoff_pin_hash/_fail_count/' +
  '_locked_until + has_timeoff_pin()/set_timeoff_pin()/verify_timeoff_pin() RPCs), ' +
  'schema-force-relogin-2026-12-08.sql (force_relogin_at + admin_force_relogin()/' +
  'clear_force_relogin() RPCs). Verified live against the real Supabase project. 34 new tests ' +
  '(dispatch-session-security-2026-12-08.test.js, dispatch-force-fresh-login-2026-12-08.test.js). ' +
  'Full design + judgment calls: memory/finding-timeoff-pin-session-2026-12-08.md.',
]}
