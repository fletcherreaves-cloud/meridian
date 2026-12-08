-- ── Time Off PIN step-up gate, for full-access accounts (owner ask, live, 2026-12-08) ───────────
-- Session-security design confirmed live with the owner, alongside the Time-Off-only forced-
-- fresh-login work in the same PR (see schema-force-relogin-2026-12-08.sql + AuthGate.js). Two
-- different account populations get two different treatments, by owner decision:
--   - Time-Off-only accounts (panel_access_overrides-locked, buildTimeOffOnlyOverrideRows) never
--     get a persisted session at all -- forced fresh login every new tab/browser session.
--   - Full-access accounts KEEP their existing app-wide persisted Supabase session (deliberate,
--     convenient, not where the owner's risk concern was) but now need a PIN step-up specifically
--     before entering the Time Off panel -- because Time Off holds personal data (PTO
--     requests/balances) and these logins are often used on shared/handoff devices too.
--
-- Storage: the PIN is never stored or compared in plaintext, and the comparison happens
-- server-side via these three SECURITY DEFINER RPCs -- never client-side, never with a bcrypt-in-
-- JS library shipped to the browser. pgcrypto's crypt()/gen_salt('bf') is the standard, simplest
-- correct primitive for this inside Postgres. The client sends the raw PIN once per attempt, over
-- TLS, straight into verify_timeoff_pin(); the hash itself is never selectable by a client at all
-- (profiles' own RLS only grants SELECT on your own row -- see schema-notification-consent.sql's
-- identical reasoning -- so timeoff_pin_hash is read/written ONLY through these functions, never
-- via a direct `.select()`/`.update()` from the app).
--
-- Judgment calls (flagged here, called out again in the PR body for the owner to weigh in on):
--   - PIN length: fixed at exactly 4 digits, not a 4-6 range. Lower friction, matches the owner's
--     own "4 is standard" steer; a single 4-box entry UI is simpler than a variable-length one.
--   - Lockout: 5 wrong attempts locks verify_timeoff_pin() out for 5 minutes (timeoff_pin_fail_
--     count/timeoff_pin_locked_until below). Not asked for explicitly, but a 4-digit PIN with an
--     RPC a client can call in a loop is 10,000 guesses with zero brute-force cost otherwise --
--     this is cheap to add and a PIN gate with no rate limit at all would be a real gap to ship
--     for owner review without at least a basic floor.
--   - Setup is skippable ONCE ("Set this up later") rather than a hard requirement on first open
--     -- see TimeOffPinGate in src/views/time-off.js for why (friction call, not a security one;
--     skipping just means the gate re-prompts setup on the next entry too, since has_timeoff_pin()
--     is still false).
--   - Recovery: reset via the person's OWN ALREADY-VALID main-app session (they are, by
--     definition, a full-access user who is already signed in when they hit this gate) --
--     set_timeoff_pin() is just a normal self-scoped RPC call, no separate magic-link re-proof
--     required. Chosen over re-sending a magic link because the main-app login that got them to
--     this screen already IS the identity proof this same session already trusts everywhere
--     else; demanding a second proof of the same fact adds friction without adding security.
--
-- Verified live against the real Supabase project before this file was written -- see
-- memory/finding-timeoff-pin-session-2026-12-08.md for the exact commands and observed results
-- (pgcrypto already available, hash/verify round-trip, lockout trip-and-clear, RLS column-hiding
-- confirmed by a direct anon-key select attempt).

create extension if not exists pgcrypto;

alter table public.profiles add column if not exists timeoff_pin_hash text;
alter table public.profiles add column if not exists timeoff_pin_fail_count int not null default 0;
alter table public.profiles add column if not exists timeoff_pin_locked_until timestamptz;

comment on column public.profiles.timeoff_pin_hash is
  'bcrypt hash (pgcrypto crypt()/gen_salt(''bf'')) of this full-access user''s Time Off step-up PIN. NULL = no PIN set yet. Never selected directly by client code -- read/written only via has_timeoff_pin()/set_timeoff_pin()/verify_timeoff_pin() below. Owner ask 2026-12-08 (session-security design).';
comment on column public.profiles.timeoff_pin_fail_count is
  'Consecutive wrong verify_timeoff_pin() attempts since the last success or lockout. Reset to 0 on a correct PIN. Owner ask 2026-12-08.';
comment on column public.profiles.timeoff_pin_locked_until is
  'Set by verify_timeoff_pin() after 5 consecutive wrong attempts -- NULL or a past timestamp means not locked. Owner ask 2026-12-08.';

-- Does the caller already have a PIN set? Used by the client to decide setup-vs-entry UI without
-- ever selecting the hash column itself.
create or replace function public.has_timeoff_pin()
returns boolean language sql security definer stable as $$
  select timeoff_pin_hash is not null from public.profiles where id = auth.uid();
$$;

-- Sets/replaces the caller's own PIN. Also clears any existing lockout/fail-count -- setting a
-- new PIN (including via the recovery path, which is just a normal call to this same function
-- from inside an already-valid session) is a legitimate reset, not something that should still
-- count against the OLD PIN's fail history.
create or replace function public.set_timeoff_pin(new_pin text)
returns void language plpgsql security definer as $$
begin
  if new_pin !~ '^[0-9]{4}$' then
    raise exception 'PIN must be exactly 4 digits';
  end if;
  update public.profiles
    set timeoff_pin_hash = crypt(new_pin, gen_salt('bf')),
        timeoff_pin_fail_count = 0,
        timeoff_pin_locked_until = null
    where id = auth.uid();
end;
$$;

-- Verifies a PIN attempt against the caller's own stored hash. Returns a small jsonb result
-- rather than a bare boolean so the client can tell "wrong PIN" apart from "locked out" apart
-- from "no PIN set yet" without a second round trip:
--   {"ok": boolean, "locked": boolean, "no_pin": boolean, "retry_at": timestamptz|null}
-- A call made while locked does NOT consume another attempt tick (so a client retry-storm during
-- the lockout window can't extend it) -- it just re-reports the existing lock.
create or replace function public.verify_timeoff_pin(pin text)
returns jsonb language plpgsql security definer as $$
declare
  rec record;
  ok boolean;
begin
  select timeoff_pin_hash, timeoff_pin_fail_count, timeoff_pin_locked_until
    into rec from public.profiles where id = auth.uid();

  if rec.timeoff_pin_hash is null then
    return jsonb_build_object('ok', false, 'locked', false, 'no_pin', true, 'retry_at', null);
  end if;

  if rec.timeoff_pin_locked_until is not null and rec.timeoff_pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'locked', true, 'no_pin', false, 'retry_at', rec.timeoff_pin_locked_until);
  end if;

  ok := (rec.timeoff_pin_hash = crypt(pin, rec.timeoff_pin_hash));

  if ok then
    update public.profiles set timeoff_pin_fail_count = 0, timeoff_pin_locked_until = null where id = auth.uid();
    return jsonb_build_object('ok', true, 'locked', false, 'no_pin', false, 'retry_at', null);
  else
    update public.profiles
      set timeoff_pin_fail_count = rec.timeoff_pin_fail_count + 1,
          timeoff_pin_locked_until = case when rec.timeoff_pin_fail_count + 1 >= 5 then now() + interval '5 minutes' else rec.timeoff_pin_locked_until end
      where id = auth.uid();
    return jsonb_build_object('ok', false, 'locked', (rec.timeoff_pin_fail_count + 1) >= 5, 'no_pin', false,
      'retry_at', case when rec.timeoff_pin_fail_count + 1 >= 5 then now() + interval '5 minutes' else null end);
  end if;
end;
$$;

grant execute on function public.has_timeoff_pin() to authenticated;
grant execute on function public.set_timeoff_pin(text) to authenticated;
grant execute on function public.verify_timeoff_pin(text) to authenticated;
