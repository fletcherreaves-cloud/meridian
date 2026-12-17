-- 2026-12-17: store scope for qsr_security_events (owner: "as you suggested is fine").
-- Gap found while fixing the Home load: this table's only read policy ("qsr_security_events: gated read") checks
-- tenant and role (plus the GM identity-reveal flag) but never my_locs(), so a GM with the reveal on, or an Area
-- Supervisor, read every store's events. Measured through real RLS before this change: GM test login (1 store,
-- reveal on) 759,600 rows / 28 stores; area supervisor (3 stores) 759,600 / 28.
-- Same restrictive store policy every other store table carries (see qsr_onhand_loc_scope). admin and owner have
-- my_locs() = NULL, so they still see every store. Writes come from the service role and are unaffected.
drop policy if exists qsr_security_events_loc_scope on public.qsr_security_events;
create policy qsr_security_events_loc_scope on public.qsr_security_events
  as restrictive for all to authenticated
  using (((select my_locs()) is null) or (ltrim(loc, '0') in (select unnest((select my_locs())))))
  with check (((select my_locs()) is null) or (ltrim(loc, '0') in (select unnest((select my_locs())))));
