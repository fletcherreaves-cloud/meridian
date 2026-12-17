-- ── claude_data_health — the morning data check's result, one row per business day ────────────
-- Owner GO 2026-12-17 (card req-1797373938001, "Data health badge"). Every morning Claude checks
-- Meridian's sales and speed numbers against MyQSRSoft and writes ONE row here; the Daybreak badge
-- (src/components/DataHealthBadge.js) reads it so a manager can tell a real problem from a bad load.
--
-- Access: any signed-in user may SELECT. Nobody but the service level writes -- no insert/update/
-- delete policy exists for anon or authenticated, and the table privileges are revoked as well
-- (belt and braces: a missing policy alone already denies, a missing grant denies earlier and with a
-- clearer error). No new key, edge function or secret: Claude inserts through the Supabase
-- connector, which is the service level.
--
-- Single-tenant by design (matches the card's column list exactly): no tenant_id column. The
-- headline is capped at 120 chars and carries no store-level figures by convention (the badge
-- shows it to every signed-in role).
--
-- Idempotent: safe to run twice.

create table if not exists public.claude_data_health (
  business_date date        primary key,                       -- 4am business day, same as businessDate()
  status        text        not null,
  headline      text        not null,
  checks        jsonb       not null default '[]'::jsonb,      -- array of {name, result: pass|warn|fail, note}
  checked_at    timestamptz not null default now(),
  constraint claude_data_health_status_chk   check (status in ('green', 'yellow', 'red')),
  constraint claude_data_health_headline_chk check (char_length(headline) <= 120),
  constraint claude_data_health_checks_chk   check (jsonb_typeof(checks) = 'array')
);

alter table public.claude_data_health enable row level security;

revoke all on public.claude_data_health from anon;
revoke all on public.claude_data_health from authenticated;
grant select on public.claude_data_health to authenticated;
grant select, insert, update, delete on public.claude_data_health to service_role;

drop policy if exists "claude_data_health: signed-in read" on public.claude_data_health;
create policy "claude_data_health: signed-in read" on public.claude_data_health
  for select to authenticated
  using (true);

-- Deliberately NO insert / update / delete policy for anon or authenticated.

comment on table public.claude_data_health is
  'One row per 4am business day: the morning Claude check of Meridian sales/speed numbers against MyQSRSoft. SELECT for any signed-in user; written only by the service level (Supabase connector). Read by src/components/DataHealthBadge.js and the Stream Health "ran on N of the last 14 business days" line.';
