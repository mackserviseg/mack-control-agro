begin;

create table public.custom_roles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 60),
  capabilities text[] not null default '{}',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (id, organization_id),
  check (capabilities <@ array[
    'vigilante.0', 'vigilante.1', 'vigilante.2',
    'galponero.0', 'galponero.1', 'galponero.2',
    'aux_galpon.0', 'aux_galpon.1',
    'mantenimiento.0', 'mantenimiento.1',
    'aux_mantenimiento.0',
    'veterinario.0', 'veterinario.1',
    'agronomo.0',
    'vacunador.0', 'vacunador.1'
  ]::text[])
);

alter table public.farm_members
  add column custom_role_id uuid references public.custom_roles (id) on delete restrict,
  add column all_sheds boolean not null default true;

create table public.farm_member_sheds (
  farm_id uuid not null,
  user_id uuid not null,
  shed_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (farm_id, user_id, shed_id),
  foreign key (farm_id, user_id)
    references public.farm_members (farm_id, user_id) on delete cascade,
  foreign key (shed_id, farm_id)
    references public.sheds (id, farm_id) on delete cascade
);

create index farm_member_sheds_user_idx
  on public.farm_member_sheds (user_id, farm_id);

alter table public.custom_roles enable row level security;
alter table public.farm_member_sheds enable row level security;

create or replace function public.is_organization_member(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin()
    or exists (
      select 1
      from public.organization_members
      where organization_id = target_organization_id
        and user_id = auth.uid()
    )
    or exists (
      select 1
      from public.farms
      join public.farm_members on public.farm_members.farm_id = public.farms.id
      where public.farms.organization_id = target_organization_id
        and public.farm_members.user_id = auth.uid()
    );
$$;

create or replace function public.is_organization_admin(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin()
    or exists (
      select 1
      from public.organization_members
      where organization_id = target_organization_id
        and user_id = auth.uid()
        and role = 'organization_admin'
    );
$$;

create or replace function public.can_access_shed(target_farm_id uuid, target_shed_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin()
    or (
      exists (
        select 1
        from public.farms
        join public.organization_members using (organization_id)
        where public.farms.id = target_farm_id
          and public.organization_members.user_id = auth.uid()
          and public.organization_members.role = 'organization_admin'
      )
      and exists (
        select 1 from public.sheds
        where id = target_shed_id and farm_id = target_farm_id
      )
    )
    or exists (
      select 1
      from public.farm_members membership
      join public.sheds shed on shed.farm_id = membership.farm_id
      where membership.farm_id = target_farm_id
        and membership.user_id = auth.uid()
        and shed.id = target_shed_id
        and (
          membership.role = 'farm_admin'
          or membership.all_sheds
          or exists (
            select 1
            from public.farm_member_sheds assignment
            where assignment.farm_id = membership.farm_id
              and assignment.user_id = membership.user_id
              and assignment.shed_id = shed.id
          )
        )
    );
$$;

create or replace function public.can_access_report_evidence(folder_path text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when pg_catalog.cardinality(folder_path) >= 2
      and folder_path[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and folder_path[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.can_access_shed(folder_path[1]::uuid, folder_path[2]::uuid)
    when pg_catalog.cardinality(folder_path) = 1
      then public.can_access_farm_folder(folder_path[1])
    else false
  end;
$$;

create or replace function public.enforce_organization_farm_starter_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.is_platform_admin() then
    new.plan_tier := 'starter';
    new.enabled_roles := '{
      "vigilante": true,
      "galponero": false,
      "aux_galpon": false,
      "mantenimiento": false,
      "aux_mantenimiento": false,
      "veterinario": false,
      "agronomo": false,
      "vacunador": false,
      "personalizado": false
    }'::jsonb;
  end if;
  return new;
end;
$$;

create trigger organization_farm_starter_plan
before insert on public.farms
for each row execute function public.enforce_organization_farm_starter_plan();

create or replace function public.enforce_custom_role_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  farm_organization_id uuid;
  role_organization_id uuid;
begin
  if new.custom_role_id is null then
    return new;
  end if;

  if new.role <> 'personalizado' then
    raise exception using errcode = '23514',
      message = 'A custom role assignment must use the personalizado role.';
  end if;

  select organization_id into farm_organization_id
  from public.farms where id = new.farm_id;

  select organization_id into role_organization_id
  from public.custom_roles where id = new.custom_role_id;

  if role_organization_id is null or role_organization_id <> farm_organization_id then
    raise exception using errcode = '23514',
      message = 'The custom role and farm must belong to the same organization.';
  end if;
  return new;
end;
$$;

create trigger farm_member_custom_role_scope
before insert or update of role, farm_id, custom_role_id on public.farm_members
for each row execute function public.enforce_custom_role_scope();

create or replace function public.enforce_farm_membership_plan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_enabled_roles jsonb;
  target_organization_id uuid;
begin
  select enabled_roles, organization_id
  into target_enabled_roles, target_organization_id
  from public.farms where id = new.farm_id;

  if new.role = 'personalizado' and new.custom_role_id is null then
    raise exception using errcode = '23514',
      message = 'A custom role must be selected for personalized access.';
  end if;

  if new.role <> 'farm_admin'
    and coalesce((target_enabled_roles ->> new.role)::boolean, false) = false then
    raise exception using errcode = '23514',
      message = 'The selected role is disabled by the farm plan.';
  end if;

  if new.role = 'farm_admin' and auth.uid() is not null
    and not public.is_platform_admin()
    and not exists (
      select 1 from public.organization_members
      where organization_id = target_organization_id
        and user_id = auth.uid()
        and role = 'organization_admin'
    ) then
    raise exception using errcode = '42501',
      message = 'Only platform or organization administrators can assign farm administrator access.';
  end if;

  return new;
end;
$$;

create trigger farm_member_plan_policy
before insert or update of role, farm_id, custom_role_id on public.farm_members
for each row execute function public.enforce_farm_membership_plan();

drop policy "farms_manage_platform" on public.farms;
create policy "farms_manage_platform"
on public.farms for all to authenticated
using (public.is_platform_admin())
with check (public.is_platform_admin());

create policy "farms_insert_organization_admins"
on public.farms for insert to authenticated
with check (public.is_organization_admin(organization_id));

drop policy "sheds_select_farm_members" on public.sheds;
create policy "sheds_select_farm_members"
on public.sheds for select to authenticated
using (public.can_access_shed(farm_id, id));

drop policy "reports_select_farm_members" on public.reports;
create policy "reports_select_farm_members"
on public.reports for select to authenticated
using (public.can_access_shed(farm_id, shed_id));

drop policy "reports_insert_farm_members" on public.reports;
create policy "reports_insert_farm_members"
on public.reports for insert to authenticated
with check (
  created_by = auth.uid()
  and public.can_access_shed(farm_id, shed_id)
);

create policy "custom_roles_select_organization_members"
on public.custom_roles for select to authenticated
using (public.is_organization_member(organization_id));

create policy "custom_roles_manage_organization_admins"
on public.custom_roles for all to authenticated
using (public.is_organization_admin(organization_id))
with check (public.is_organization_admin(organization_id));

drop policy "organization_members_select_visible" on public.organization_members;
create policy "organization_members_select_visible"
on public.organization_members for select to authenticated
using (user_id = auth.uid() or public.is_organization_admin(organization_id));

create policy "farm_member_sheds_select_own_or_admin"
on public.farm_member_sheds for select to authenticated
using (user_id = auth.uid() or public.is_farm_admin(farm_id));

create policy "farm_member_sheds_manage_farm_admins"
on public.farm_member_sheds for all to authenticated
using (public.is_farm_admin(farm_id))
with check (public.is_farm_admin(farm_id));

create or replace function public.set_reporter_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();

    select profile.full_name, profile.email, membership.role
    into new.reporter_name, new.reporter_email, new.reporter_role
    from public.profiles profile
    join public.farm_members membership on membership.user_id = profile.id
    where profile.id = auth.uid()
      and membership.farm_id = new.farm_id;

    if not found then
      if not public.is_farm_member(new.farm_id) then
        raise exception using errcode = '42501',
          message = 'The current user is not assigned to this farm.';
      end if;

      select full_name, email
      into new.reporter_name, new.reporter_email
      from public.profiles where id = auth.uid();

      if public.is_platform_admin() then
        new.reporter_role := 'super_admin';
      else
        new.reporter_role := 'organization_admin';
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop policy "report_evidence_read_farm_members" on storage.objects;
drop policy "report_evidence_upload_farm_members" on storage.objects;

create policy "report_evidence_read_assigned_sheds"
on storage.objects for select to authenticated
using (
  bucket_id = 'report-evidence'
  and public.can_access_report_evidence(storage.foldername(name))
);

create policy "report_evidence_upload_assigned_sheds"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'report-evidence'
  and public.can_access_report_evidence(storage.foldername(name))
);

revoke all on public.custom_roles from anon, authenticated;
revoke all on public.farm_member_sheds from anon, authenticated;
grant select, insert, update, delete on public.custom_roles to authenticated;
grant select, insert, update, delete on public.farm_member_sheds to authenticated;

revoke all on function public.can_access_shed(uuid, uuid) from public, anon;
revoke all on function public.can_access_report_evidence(text[]) from public, anon;
revoke all on function public.is_organization_admin(uuid) from public, anon;
grant execute on function public.can_access_shed(uuid, uuid) to authenticated;
grant execute on function public.can_access_report_evidence(text[]) to authenticated;
grant execute on function public.is_organization_admin(uuid) to authenticated;

create or replace function public.apply_user_farm_access(
  target_user_id uuid,
  target_organization_id uuid,
  assignments jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  assignment jsonb;
  target_farm_id uuid;
  target_role text;
  target_custom_role_id uuid;
  target_all_sheds boolean;
  target_shed_id uuid;
  shed_value jsonb;
  organization_match boolean;
  allowed_role boolean;
begin
  if assignments is null
    or pg_catalog.jsonb_typeof(assignments) is distinct from 'array'
    or pg_catalog.jsonb_array_length(assignments) < 1 then
    raise exception using errcode = '22023',
      message = 'At least one farm assignment is required.';
  end if;

  delete from public.farm_members membership
  using public.farms farm
  where membership.farm_id = farm.id
    and membership.user_id = target_user_id
    and farm.organization_id = target_organization_id
    and not exists (
      select 1
      from pg_catalog.jsonb_array_elements(assignments) as selected(value)
      where selected.value ->> 'farmId' = membership.farm_id::text
    );

  for assignment in select * from pg_catalog.jsonb_array_elements(assignments)
  loop
    target_farm_id := (assignment ->> 'farmId')::uuid;
    target_role := assignment ->> 'role';
    target_custom_role_id := nullif(assignment ->> 'customRoleId', '')::uuid;
    target_all_sheds := coalesce((assignment ->> 'allSheds')::boolean, false);

    select farm.organization_id = target_organization_id
    into organization_match
    from public.farms farm where farm.id = target_farm_id;
    if coalesce(organization_match, false) = false then
      raise exception using errcode = '23503',
        message = 'Every assigned farm must belong to the selected organization.';
    end if;

    if target_role not in (
      'farm_admin', 'vigilante', 'galponero', 'aux_galpon',
      'mantenimiento', 'aux_mantenimiento', 'veterinario',
      'agronomo', 'vacunador', 'personalizado'
    ) then
      raise exception using errcode = '23514', message = 'Invalid farm role.';
    end if;

    if target_role <> 'farm_admin' then
      select coalesce((enabled_roles ->> target_role)::boolean, false)
      into allowed_role from public.farms where id = target_farm_id;
      if not coalesce(allowed_role, false) then
        raise exception using errcode = '23514',
          message = 'The selected role is disabled by the farm plan.';
      end if;
    end if;

    if target_role = 'personalizado' and target_custom_role_id is null then
      raise exception using errcode = '23514',
        message = 'A custom role must be selected.';
    end if;
    if target_role <> 'personalizado' and target_custom_role_id is not null then
      raise exception using errcode = '23514',
        message = 'Custom roles can only be used with the personalizado role.';
    end if;

    if target_role = 'farm_admin' then
      target_all_sheds := true;
    end if;

    insert into public.farm_members (
      farm_id, user_id, role, custom_role_id, all_sheds
    ) values (
      target_farm_id, target_user_id, target_role,
      target_custom_role_id, target_all_sheds
    )
    on conflict (farm_id, user_id) do update
      set role = excluded.role,
          custom_role_id = excluded.custom_role_id,
          all_sheds = excluded.all_sheds;

    delete from public.farm_member_sheds
    where farm_id = target_farm_id and user_id = target_user_id;

    if not target_all_sheds then
      for shed_value in
        select * from pg_catalog.jsonb_array_elements(
          coalesce(assignment -> 'shedIds', '[]'::jsonb)
        )
      loop
        target_shed_id := (shed_value #>> '{}')::uuid;
        if not exists (
          select 1 from public.sheds
          where id = target_shed_id and farm_id = target_farm_id
        ) then
          raise exception using errcode = '23503',
            message = 'An assigned shed does not belong to the selected farm.';
        end if;
        insert into public.farm_member_sheds (farm_id, user_id, shed_id)
        values (target_farm_id, target_user_id, target_shed_id);
      end loop;
      if not exists (
        select 1 from public.farm_member_sheds
        where farm_id = target_farm_id and user_id = target_user_id
      ) then
        raise exception using errcode = '23514',
          message = 'Select at least one shed or allow access to all sheds.';
      end if;
    end if;
  end loop;
end;
$$;

revoke all on function public.apply_user_farm_access(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_user_farm_access(uuid, uuid, jsonb) to service_role;

commit;
