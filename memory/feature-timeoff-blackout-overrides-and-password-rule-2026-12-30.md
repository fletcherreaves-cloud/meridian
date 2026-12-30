# Time Off: blackout overrides and the password rule (2026-12-30)

Owner, verbatim: "Blackouts should block, full stop", then "configurable as to if someone wants to allow overrides and then a
precise selection of everyone allowed to override, per blackout period". Password: "minimum 8 characters ... at least one of each
[letter and number] ... no other requirements, including reusing passwords", changeable in the app, and "we can force it too".

- **Blackouts.** `time_off_blackout_dates.override_person_ids` (uuid list, empty by default). Empty: nobody can request, approve or
  record. People picked: anyone can ask, only those people can approve or record. Overlapping blackouts must all allow the person.
  Role does not matter, admins included. `requires_level` is no longer read. Being picked does not make someone an approver: the
  normal who-may-decide rule still applies.
- **Enforced in the database** by trigger `time_off_requests_c_blackout` (`time_off_block_blackout()`), for signed-in people only;
  the service role is not blocked. Denying, cancelling and reopening are never blocked. Screens use `blackoutOverrideInfo()` in
  `src/views/time-off.js`. An override writes `request.override_approve` to the Time Off audit log.
- **Adding or editing blackouts** stays open to every Time Off admin (owner's earlier ask). The picker lists admins and approvers
  who have an account, so someone not invited yet cannot be picked until their invite goes out.
- **Password rule** lives in `src/lib/password-rule.js` and in the sign-in service (Supabase Auth: `password_min_length` 8,
  `password_required_characters` letters:digits, `password_hibp_enabled` false). Change both together. It covers the whole app.
- **Require new password:** `profiles.new_password_required_at`, set by `admin_require_new_password()` (super admins only),
  cleared by `clear_new_password_required()` once the person saves one. `AuthGate.js` shows the screen before the app opens.
- Tests: `src/__tests__/timeoff-blackout-block-2026-12-30.test.js`, plus role-by-role checks of the SQL in a rolled-back transaction.
