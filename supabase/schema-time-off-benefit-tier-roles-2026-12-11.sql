-- Add role-based matching to time_off_benefit_tiers (owner ask, live, 2026-12-11).
--
-- Above-store roles (area_supervisor, om, do, vp, owner, admin) never carry a LifeLenz job_title_code
-- -- they aren't tracked in the restaurant-level roster system the job-code benefit guide is built
-- from. Owner, verbatim: "for above store (supervisor and up) ... if they are in app or org structure
-- chart as supervisor, do, om, owner, etc. they will not [have] a valid job code." He also said hire
-- dates aren't necessary for this path -- an above-store person gets the tier's flat entitlement
-- immediately, no years-of-service gating (see src/engine/time-off-grants.js's computeAutoGrantEntitlement
-- for how a `roles` match is applied: eligible:true unconditionally, no hire-date requirement).
--
-- Additive only -- existing job-code-based tiers are completely unaffected. A tier can be matched by
-- jobTitleCodes, by roles, or both (not expected, but harmless if it happens -- the engine checks
-- roles first). Resolves the open judgment call flagged in time-off-grants.js's own header comment
-- ("OM/DO/VP are NOT independently named anywhere in [the benefit guide]... that's a real policy
-- question for the owner to confirm") -- the owner confirmed today: wire all of them the same way.

alter table public.time_off_benefit_tiers add column if not exists roles text[] default '{}';

comment on column public.time_off_benefit_tiers.roles is
  'RBAC role ids (profiles.role values, e.g. area_supervisor/om/do/vp/owner/admin) that match this tier directly, bypassing job_title_code/hire_date matching entirely. For above-store positions that are never tracked in the LifeLenz roster and so never carry a job_title_code. See src/engine/time-off-grants.js roleTableFromTiers/computeAutoGrantEntitlement.';
