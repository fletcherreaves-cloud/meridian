-- Time Off runs in Oklahoma only for now (owner, 2026-12-19: "default all time off to oklahoma
-- and grey out or remove fl for now. we can always reactivate it later"). One setting decides which
-- states' stores Time Off's location pickers and home-store lists offer; turning Florida back on is
-- a switch in Time Off Settings, no code change. Data is untouched either way.
alter table public.time_off_policies
  add column if not exists enabled_states text[] not null default '{OK}';
