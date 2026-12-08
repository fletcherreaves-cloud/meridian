-- ── pending_invites.invited_at -- distinguish "never sent" from "sent, awaiting first sign-in"
-- (dispatch: Bulk Import scale audit, 2026-12-08) ───────────────────────────────────────────────
--
-- Real gap found auditing Bulk Import ahead of the owner's first real multi-wave rollout (~1,372
-- real Active employees in lifelenz_employee_roster eventually, 40 staged the same night this was
-- found): `pending_invites.consumed_at` is set ONLY by handle_new_user()'s trigger on a REAL first
-- auth.users insert -- i.e. the person actually clicking their link and signing in. It is NOT set
-- the moment an admin clicks "Send Selected" and signInWithOtp() succeeds. Before this column,
-- "an invite email already went out but nobody has signed in yet" and "this person has never been
-- sent anything at all" were indistinguishable in the data -- src/views/bulk-import.js's
-- `readyToSend` list (pendingInvites.filter(p => !p.consumedAt)) showed BOTH identically as
-- "staged, not sent," with the only record of an actual send being component-local React state
-- (`sendMsg`), wiped by any reload. A reload mid-batch (the exact failure mode this whole
-- conversation started from) left an admin with zero way to tell which of a 40-person batch had
-- already been emailed, inviting an accidental duplicate send of a brand-new link to someone who
-- already had a live one.
--
-- Fix: a plain nullable timestamp, set by the app the instant signInWithOtp() succeeds (never by
-- a trigger -- there is no server-side signal that a send succeeded, only the client's own
-- Supabase Auth response), read back by loadPendingInvites() and surfaced in Bulk Import's "Send
-- in waves" list as a visible "Invited Xh ago, not yet signed in" state, kept separate from the
-- true never-sent rows -- so re-selecting someone already invited is a deliberate resend, not an
-- accident born of not knowing.

alter table public.pending_invites add column if not exists invited_at timestamptz;

comment on column public.pending_invites.invited_at is
  'Set client-side (src/views/bulk-import.js sendSelected()) the instant signInWithOtp() succeeds for this email -- NOT by a trigger, since no server-side signal exists for "an invite email was actually sent." NULL = never sent (or send failed). Distinct from consumed_at, which only a REAL first sign-in sets. Lets "Send in waves" tell "never attempted" apart from "sent, awaiting first sign-in" across a reload -- see this file''s header for the real gap this closes.';
