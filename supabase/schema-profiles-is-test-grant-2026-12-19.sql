-- Fix (2026-12-19): loadTimeOffEligibleProfiles selects profiles.is_test, but signed-in users had column-level
-- SELECT on every other profiles column except is_test, so the whole read failed with "permission denied" and Time Off's
-- Users list lost every person who already has an account. is_test only marks test logins; it holds no personal data.
grant select (is_test) on public.profiles to authenticated;
