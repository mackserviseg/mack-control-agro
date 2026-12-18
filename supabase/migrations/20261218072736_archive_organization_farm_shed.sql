begin;

alter table public.organizations
  add column if not exists archived_at timestamptz;

alter table public.farms
  add column if not exists archived_at timestamptz;

alter table public.sheds
  add column if not exists archived_at timestamptz;

create or replace function public.archive_organization(target_organization_id uuid)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  archive_time timestamptz := statement_timestamp();
  updated_count integer;
begin
  if not public.is_platform_admin() then
    raise exception 'Solo un SuperAdmin puede archivar una avícola.';
  end if;

  update public.organizations
  set archived_at = archive_time
  where id = target_organization_id and archived_at is null;
  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'La avícola no existe o ya está archivada.';
  end if;

  update public.farms
  set archived_at = archive_time
  where organization_id = target_organization_id and archived_at is null;

  update public.sheds as shed
  set archived_at = archive_time
  from public.farms as farm
  where farm.organization_id = target_organization_id
    and shed.farm_id = farm.id
    and shed.archived_at is null;
end;
$function$;

create or replace function public.archive_farm(target_farm_id uuid)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  archive_time timestamptz := statement_timestamp();
  target_organization_id uuid;
  updated_count integer;
begin
  select organization_id
  into target_organization_id
  from public.farms
  where id = target_farm_id and archived_at is null;

  if target_organization_id is null or not (
    public.is_platform_admin() or public.is_organization_admin(target_organization_id)
  ) then
    raise exception 'La granja no existe, ya está archivada o tu cuenta no tiene permisos.';
  end if;

  update public.farms
  set archived_at = archive_time
  where id = target_farm_id and archived_at is null;
  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'No se pudo archivar la granja.';
  end if;

  update public.sheds
  set archived_at = archive_time
  where farm_id = target_farm_id and archived_at is null;
end;
$function$;

create or replace function public.archive_shed(target_shed_id uuid)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  archive_time timestamptz := statement_timestamp();
  target_farm_id uuid;
  updated_count integer;
begin
  select farm_id
  into target_farm_id
  from public.sheds
  where id = target_shed_id and archived_at is null;

  if target_farm_id is null or not public.is_farm_admin(target_farm_id) then
    raise exception 'El galpón no existe, ya está archivado o tu cuenta no tiene permisos.';
  end if;

  update public.sheds
  set archived_at = archive_time
  where id = target_shed_id and archived_at is null;
  get diagnostics updated_count = row_count;
  if updated_count <> 1 then
    raise exception 'No se pudo archivar el galpón.';
  end if;
end;
$function$;

revoke all on function public.archive_organization(uuid) from public, anon;
revoke all on function public.archive_farm(uuid) from public, anon;
revoke all on function public.archive_shed(uuid) from public, anon;
grant execute on function public.archive_organization(uuid) to authenticated;
grant execute on function public.archive_farm(uuid) to authenticated;
grant execute on function public.archive_shed(uuid) to authenticated;

drop policy if exists "reports_insert_farm_members" on public.reports;
create policy "reports_insert_farm_members"
on public.reports for insert to authenticated
with check (
  created_by = auth.uid()
  and public.can_access_shed(farm_id, shed_id)
  and exists (
    select 1
    from public.farms as farm
    join public.sheds as shed on shed.farm_id = farm.id
    where farm.id = reports.farm_id
      and shed.id = reports.shed_id
      and farm.archived_at is null
      and shed.archived_at is null
  )
);

commit;
