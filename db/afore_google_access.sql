begin;
create table if not exists public.afore_site_readers (
  site_id text not null check (char_length(site_id) between 1 and 64),
  email text not null check (email = lower(email)),
  primary key (site_id, email)
);
alter table public.afore_site_readers enable row level security;
revoke all on public.afore_site_readers from public, anon, authenticated;
grant select on public.afore_site_readers to authenticated;

drop policy if exists afore_own_site_membership on public.afore_site_readers;
create policy afore_own_site_membership on public.afore_site_readers for select to authenticated
using (
  email = lower((select auth.jwt() ->> 'email'))
  and (select auth.jwt() -> 'app_metadata' ->> 'provider') = 'google'
);

grant select on public.afore_telemetry_samples to authenticated;
drop policy if exists afore_read_authorized_sites on public.afore_telemetry_samples;
create policy afore_read_authorized_sites on public.afore_telemetry_samples for select to authenticated
using (
  exists (
    select 1 from public.afore_site_readers reader
    where reader.site_id = afore_telemetry_samples.site_id
  )
);
commit;
