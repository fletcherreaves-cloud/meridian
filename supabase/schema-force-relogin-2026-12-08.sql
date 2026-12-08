-- ── Session security, part 2: Time-Off-only forced fresh login + an admin one-shot "force fresh
-- login" fail-safe for ANY profile (owner ask, live, 2026-12-08 -- same conversation/PR as
-- schema-time-off-pin-2026-12-08.sql) ────────────────────────────────────────────────────────────
--
-- Background: Supabase auth sessions persist indefinitely everywhere today
-- (persistSession:true, src/lib/supabase.js's createClient, deliberate). There is no PIN,
-- step-up, or per-panel re-auth concept in the codebase before this PR.
--
-- Two triggers for the SAME client-side mechanism ("require a fresh magic-link/OTP/password
-- sign-in on next app boot, don't silently restore the persisted session"), kept distinguishable
-- so clearing one never clears the other:
--
--   1. ALWAYS-ON, for Time-Off-only accounts (access_type:'timeoff_only',
--      buildTimeOffOnlyOverrideRows/panel_access_overrides, src/engine/permissions.js). These
--      accounts hold personal PTO data and are often used on shared/handoff devices (a store
--      computer, a passed-around phone) -- owner's own framing. Detected purely from the
--      EXISTING panel_access_overrides lockdown pattern via isRestrictedToTimeOffOnly()
--      (src/app/panel-registry.js) -- no new column for this half; see AuthGate.js. Enforced via
--      a per-tab sessionStorage marker (cleared on tab/browser close, unlike localStorage) that
--      proves a fresh sign-in already happened in this exact browsing session -- so it re-fires
--      every new tab/browser open, by design, but doesn't nag on every reload within one.
--
--   2. ONE-SHOT, admin-triggerable, for ANY profile -- the force_relogin_at column below. The
--      owner asked, live, for an admin fail-safe ("force password reset on primary login") for
--      users who aren't tech-savvy enough to self-serve a reset. Meridian has no passwords at
--      all (magic-link/OTP only), so the literal ask doesn't map -- but the real intent (make
--      someone's persisted session stop being trusted, force them through the normal sign-in
--      flow again) maps exactly onto reusing this same mechanism, scoped to one person, one time.
--      An admin sets it via admin_force_relogin(); it is cleared automatically the moment that
--      person completes a real fresh sign-in (AuthGate.js's onFreshSignIn -> clear_force_relogin
--      RPC below) -- so it is a one-shot nudge, never a standing lockdown, for a full-access user.
--
-- Known limitation (stated plainly, not engineered around, since the owner's actual ask is a
-- forgotten-credential/non-tech-savvy-user fail-safe, not an adversarial-account-compromise
-- control): this is a CLIENT-ENFORCED "don't silently restore the session on next app boot"
-- gate, not a server-side revocation of the person's existing Supabase refresh token. If their
-- browser tab is already open and never reloads, nothing happens until it does. For a genuine
-- compromised-account response, the owner should ALSO revoke sessions via Supabase's own
-- Authentication -> Users admin UI; this feature does not replace that.
--
-- Verified live against the real Supabase project before this file was written -- see
-- memory/finding-timeoff-pin-session-2026-12-08.md for the exact commands and observed results.

alter table public.profiles add column if not exists force_relogin_at timestamptz;

comment on column public.profiles.force_relogin_at is
  'Set by admin_force_relogin() (any admin/owner, targeting any profile) -- a one-shot "require a fresh sign-in, don''t silently restore the persisted session" flag, checked at app boot (AuthGate.js) and cleared automatically the moment that person completes a real fresh sign-in (clear_force_relogin()). NULL = nothing pending. Independent of the always-on Time-Off-only lockdown, which uses no column at all (derived from panel_access_overrides via isRestrictedToTimeOffOnly()) -- see this file''s own header. Owner ask 2026-12-08.';

-- Admin-triggered: any admin/owner can force ANY profile (including their own, though the real
-- use case is someone else's) to require a fresh sign-in on its next app boot. A dedicated
-- SECURITY DEFINER function rather than relying on the base "profiles: admin all" policy --
-- that policy's own literal text is `get_my_role() = 'admin'` (NOT 'owner' -- a known, separately
-- flagged gap, see memory/finding-pending-invites-race-2026-12-08.md's identical fix for
-- pending_invites' own policy) -- checking both ids explicitly here, inside the function, avoids
-- silently inheriting that gap into a brand-new security feature.
create or replace function public.admin_force_relogin(target_user_id uuid)
returns void language plpgsql security definer as $$
begin
  if public.get_my_role() not in ('admin', 'owner') then
    raise exception 'not authorized';
  end if;
  update public.profiles set force_relogin_at = now() where id = target_user_id;
end;
$$;

-- Self-clear, called by AuthGate.js immediately after a real fresh sign-in (SIGNED_IN, never
-- INITIAL_SESSION/TOKEN_REFRESHED -- see that file's own comment) for the CALLER's own row only.
-- Returns whether a pending flag actually existed to clear, so the client can log a meaningful
-- audit entry only when something real happened, not on every ordinary login.
create or replace function public.clear_force_relogin()
returns boolean language plpgsql security definer as $$
declare was_set boolean;
begin
  select force_relogin_at is not null into was_set from public.profiles where id = auth.uid();
  update public.profiles set force_relogin_at = null where id = auth.uid();
  return coalesce(was_set, false);
end;
$$;

grant execute on function public.admin_force_relogin(uuid) to authenticated;
grant execute on function public.clear_force_relogin() to authenticated;
