-- sage_findings — SAGE++ Tier 1, persisted investigation write-ups (2026-12-03)
--
-- The in-app equivalent of what a Claude Code session writes to memory/finding-*.md: a real,
-- multi-step SAGE investigation (today's model: the Uber Eats delivery-tax reconciliation) gets
-- a durable, browsable record in the app instead of living only in a chat transcript. First
-- consumer: the check_delivery_tax_rates SAGE tool (supabase/functions/sage-chat/index.ts).
--
-- Conventions matched directly against the live schema rather than guessed:
--   - tenant_id default, same placeholder every other single-tenant table in this repo uses
--     (schema-security-findings.sql, schema-sage-memory-kb.sql).
--   - loc-scoped RLS via public.my_locs(), same wrapped-InitPlan pattern as
--     schema-rls-phase2-loc.sql (bare my_locs() measured 590ms/row; wrapped 13.8ms).
--   - Writes are service-role only (sage-chat's own client), matching security_findings'
--     "no insert/update/delete policy for any role" pattern -- never a second, unlogged write
--     path for whatever a finding's body_md can end up narrating.
--
-- `loc` is nullable: a finding can be district-wide (no single store) or store-specific. A NULL
-- loc is visible to any role with my_locs() = NULL (unrestricted); a non-null loc is filtered by
-- the normal zero-stripped loc match.
--
-- `confidence` mirrors this exact session's own self-correction discipline, made structural
-- instead of just a convention: 'measured' (the underlying numbers were directly computed from
-- real data), 'corroborated' (a measured pattern plus independent supporting evidence, cause
-- still not provable), 'hypothesis' (plausible, not yet checked against a primary source). Never
-- let a SAGE-authored finding claim more confidence than this file's own tax-reconciliation write-
-- up ended up earning after two rounds of correction.

create table if not exists public.sage_findings (
  id            uuid        not null default gen_random_uuid() primary key,
  tenant_id     uuid        not null default '00000000-0000-0000-0000-000000000001',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid        references auth.users(id),
  loc           text,                                   -- nullable: district-wide finding
  title         text        not null,
  body_md       text        not null,
  evidence      jsonb       not null default '[]',       -- [{tool, summary, source_url?}, ...]
  confidence    text        not null check (confidence in ('measured','corroborated','hypothesis')),
  linked_panel  text,                                    -- optional: panel-registry id this relates to
  status        text        not null default 'open' check (status in ('open','resolved','superseded')),
  superseded_by uuid        references public.sage_findings(id)
);

create index if not exists sage_findings_loc_idx on public.sage_findings (loc, created_at desc);
create index if not exists sage_findings_status_idx on public.sage_findings (status, created_at desc);
create index if not exists sage_findings_linked_panel_idx on public.sage_findings (linked_panel) where linked_panel is not null;

alter table public.sage_findings enable row level security;

drop policy if exists "sage_findings: loc-scoped read" on public.sage_findings;
create policy "sage_findings: loc-scoped read" on public.sage_findings
  for select using (
    tenant_id = '00000000-0000-0000-0000-000000000001'::uuid
    and (
      loc is null
      or (select public.my_locs()) is null
      or ltrim(loc, '0') in (select unnest((select public.my_locs())))
    )
  );
-- No insert/update/delete policy for any authenticated role -- every write comes from
-- sage-chat's service-role client, which bypasses RLS regardless of policies here. Matches
-- security_findings' own "writes are backend-only" pattern.

comment on table public.sage_findings is
  'SAGE++ Tier 1 persisted investigation write-ups. Written only by supabase/functions/sage-chat (service role); read loc-scoped via public.my_locs(). See memory/plan-sage-plus-plus-2026-12-03.md.';
