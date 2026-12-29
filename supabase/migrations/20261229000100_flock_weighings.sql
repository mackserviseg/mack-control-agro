begin;

-- Pesajes muestrales de un lote: habilitan conversión (FCR), eficiencia (IEE) y uniformidad.
create table public.flock_weighings (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null,
  farm_id uuid not null,
  shed_id uuid not null,
  sample_size integer not null check (sample_size between 1 and 10000),
  average_weight_g numeric(8, 1) not null check (average_weight_g between 20 and 15000),
  within_10_count integer check (within_10_count is null or within_10_count between 0 and sample_size),
  measured_at timestamptz not null default now()
    check (measured_at <= now() + interval '1 day'),
  created_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (cycle_id, farm_id, shed_id)
    references public.flock_cycles (id, farm_id, shed_id) on delete cascade
);

create index flock_weighings_cycle_measured_idx
  on public.flock_weighings (cycle_id, measured_at desc);

alter table public.flock_weighings enable row level security;

create policy "flock_weighings_select_assigned_sheds"
on public.flock_weighings for select to authenticated
using (public.can_access_shed(farm_id, shed_id));

create policy "flock_weighings_insert_assigned_sheds"
on public.flock_weighings for insert to authenticated
with check (
  created_by = auth.uid()
  and public.can_access_shed(farm_id, shed_id)
);

revoke all on public.flock_weighings from anon, authenticated;
grant select on public.flock_weighings to authenticated;
grant insert (cycle_id, farm_id, shed_id, sample_size, average_weight_g, within_10_count, measured_at)
  on public.flock_weighings to authenticated;

commit;
