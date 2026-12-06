// @ts-nocheck
export default {version:'5.929', date:'2026-12-06', changes:[
  'Time Off: fixed a real, currently-live RLS infinite-recursion bug on time_off_admins ' +
  '(Postgres 42P17) that was silently breaking every Time Off Admin permission check in the ' +
  'app. Found by actually running the app end-to-end against a live dev server (a new ' +
  'Playwright E2E spec, e2e/time-off.spec.js) rather than by code review or the unit suite -- ' +
  'the "super admin writes" policy queried its own table from inside its USING clause, which ' +
  'forces Postgres to re-evaluate the same policy forever. Fixed by moving the self-check into ' +
  'two SECURITY DEFINER functions (is_time_off_admin, is_time_off_super_admin), the standard ' +
  'fix for a policy that references its own table.',
  'No UI change -- this is a backend correctness fix. Reproduced directly against the real ' +
  'anon-key REST path before (HTTP 500) and after (HTTP 200) running the migration live.',
]};
