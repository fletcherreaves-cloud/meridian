-- GM Monthly Recap: settle/lock (owner ask, 2026-12-12, mid-flight follow-up to the base build,
-- schema-gm-monthly-recap-2026-12-08.sql) -- "add a refresh button... but we need to guard
-- against it being changed after the numbers are committed and settled on after pac numbers
-- come back."
--
-- The real problem this closes: computeMonthlyRecap() (src/engine/gm-monthly-recap.js) is a pure
-- function of whatever `ds` currently holds -- its auto/visit-sourced line items have NEVER been
-- frozen anywhere. A month's recap was fully re-derived from LIVE data on every page load, with
-- no distinction between "still tracking" and "already paid out." A later data correction/backfill
-- to any of the underlying QSRSoft/Glimpse/graded-visits streams would silently change a
-- months-old, already-paid recap's numbers the next time anyone opened it -- a real, standing gap,
-- not a hypothetical one, since this project's own backfill/correction conventions
-- (CLAUDE.md's "data depth is never the limiter" standing rule) actively encourage re-pulling
-- historical data.
--
-- `settled_at` (null = open/in-progress, still tracks live `ds` on every load, same behavior as
-- before this migration) / `settled_by` -- an explicit admin action, never automatic (no live
-- PAC-arrival signal exists in this app; PAC stays manual per the base build's own design).
-- `computed_snapshot` -- a frozen jsonb array of {id, result, target, points} for every
-- RECAP_LINE_ITEMS entry, captured at the moment of settling (see src/views/gm-monthly-recap.js's
-- settle() for the exact shape) -- once settled, the UI renders FROM this snapshot instead of
-- re-running computeMonthlyRecap() against current `ds`, so a later data correction upstream can
-- never move an already-settled month's numbers. Manual inputs are separately protected: once
-- settled, saveGmMonthlyRecapInputs() refuses a write unless explicitly unsettled first.
alter table public.gm_monthly_recaps add column if not exists settled_at timestamptz;
alter table public.gm_monthly_recaps add column if not exists settled_by uuid references public.profiles(id);
alter table public.gm_monthly_recaps add column if not exists computed_snapshot jsonb;
