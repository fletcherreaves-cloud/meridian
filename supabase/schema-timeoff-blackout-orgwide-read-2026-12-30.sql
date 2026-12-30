-- Companywide blackout dates (loc is null) show to everyone with a store assigned, the same way a store's own dates do.
-- Rollback: the same statement without the "or (loc is null and ...)" line.
alter policy "time_off_blackout_dates_read_scope" on public.time_off_blackout_dates
using (
  ((select public.my_locs()) is null)
  or (ltrim(loc, '0') in (select unnest((select public.my_locs()))))
  or (loc is null and cardinality((select public.my_locs())) > 0)
);
