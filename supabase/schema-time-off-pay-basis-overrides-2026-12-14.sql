-- ── time_off_policies.pay_basis_overrides (owner ask, 2026-12-14) ───────────────────────────────
-- AskUserQuestion-locked decision #1 (memory/plan-payroll-hours-trailing-average-2026-12-14.md):
-- hourly/salaried classification for the Payroll Entry List's trailing-hours feature defaults off
-- the person's benefit-tier label (tier label containing "Salaried", or the "GM / Area Supervisor
-- (Dept 30)" tier, = salaried; everything else = hourly by default -- see
-- src/engine/time-off-grants.js's classifyPayBasis()/isTierLabelSalaried()). The owner said he
-- will supply a short exception list later (a handful of Assistant GMs who are hourly/salaried
-- against the tier default) and asked for the override PLUMBING to be built now, ahead of the
-- actual list.
--
-- Same "one JSONB column, not N new flat columns" shape as units_by_bucket
-- (schema-time-off-units-by-bucket-2026-12-09.sql) -- a map of { [personId]: 'hourly'|'salaried' }
-- for just the people an admin has actually overridden; a person absent from this map (including
-- everyone, until the owner's exception list is entered) is not an error -- classifyPayBasis()
-- falls back to the tier-label default for exactly that person, so nothing changes until this is
-- actually populated. Read/written by loadTimeOffPolicies/saveTimeOffPolicies in
-- src/lib/supabase.js, same as every other per-bucket/per-org Time Off policy field.
--
-- NOT yet confirmed applied live -- write this migration's apply status into the plan doc's
-- Status section once it has been run (see this dispatch's own PR body for what to verify).

alter table public.time_off_policies add column if not exists pay_basis_overrides jsonb;
comment on column public.time_off_policies.pay_basis_overrides is
  'Owner ask 2026-12-14: per-person hourly/salaried override for the Payroll Entry List''s trailing-hours feature, { [personId]: "hourly"|"salaried" }. A person absent from this map falls back to the tier-label default (src/engine/time-off-grants.js''s classifyPayBasis()). Read/written by loadTimeOffPolicies/saveTimeOffPolicies in src/lib/supabase.js.';
