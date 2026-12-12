-- GM Monthly Recap (owner ask, 2026-12-08) -- digitizes the real paper "2026 Monthly Recaps" GM
-- bonus/scoring form. One row per store+year+month: the admin-entered line items (PAC %, crew
-- accounts reds, weekly GM sheet completion, etc.) that have no live Meridian data source, plus
-- any manual OVERRIDE of an auto-pulled/visit-based line. Everything auto-pullable (labor %, FOB
-- %, OEPE, KVS, promo %, cash O/S, Voice/B2B via SMG, CFV/EcoSure via graded_visits) is computed
-- live by src/engine/gm-monthly-recap.js, never duplicated into this table -- this table only
-- holds what a person typed in by hand.
--
-- `manual_inputs` is a single jsonb map {itemId: rawValue} (see RECAP_LINE_ITEMS' own `id`s in
-- that engine file) rather than one column per line item -- the form's own line items are a
-- product decision the owner is actively still confirming (the handwritten "ADD THIS YEAR
-- 65-60%" annotation on the payout table, the "crew accounts" vs T-Reds question, etc.), so a
-- fixed column per item would mean a migration every time a line item's exact definition settles.
--
-- Supports "ongoing tracking throughout the month" (owner ask) -- a GM/supervisor can save
-- partial manual_inputs at any point in the month and come back to add more; `updated_at` is the
-- one freshness signal the UI needs (no separate "finalized" flag yet -- PAC alone decides when a
-- recap is practically complete, and the owner's own 2-3 week PAC delay means "open all month,
-- then settling for ~3 weeks" is the expected lifecycle, not a bug to design around).
-- settled_at/settled_by/computed_snapshot added 2026-12-12 (schema-gm-monthly-recap-settle-
-- 2026-12-12.sql) -- see that file's own header for why. Included directly here too so a fresh
-- install gets the full current shape in one pass, not two.
create table if not exists public.gm_monthly_recaps (
  id              uuid primary key default gen_random_uuid(),
  loc             text not null,  -- zero-stripped, same convention every other Time Off/roster table uses
  year            int not null,
  month           int not null check (month between 1 and 12),
  manual_inputs   jsonb not null default '{}'::jsonb,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references public.profiles(id),
  settled_at      timestamptz,
  settled_by      uuid references public.profiles(id),
  computed_snapshot jsonb,
  unique (loc, year, month)
);
alter table public.gm_monthly_recaps enable row level security;

-- Same loc-scoped read/write shape as time_off_balances' own "overseer write" policy
-- (schema-time-off.sql) -- an unrestricted viewer (my_locs() is null) sees/edits everything, a
-- loc-scoped viewer only their own store(s). No separate "self" carve-out: this is a store-level
-- management record, not personal data, so there is no analogous "the subject can see their own
-- row" case the way time_off_balances has for an individual's own balance.
drop policy if exists "gm_monthly_recaps: scoped read/write" on public.gm_monthly_recaps;
create policy "gm_monthly_recaps: scoped read/write" on public.gm_monthly_recaps for all
  using ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) )
  with check ( (select public.my_locs()) is null
          or ltrim(loc, '0') in (select unnest((select public.my_locs()))) );

create index if not exists gm_monthly_recaps_loc_year_month_idx on public.gm_monthly_recaps(loc, year, month);
