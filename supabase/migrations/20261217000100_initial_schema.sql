begin;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.platform_admins (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  spreadsheet_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.organization_members (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member'
    check (role in ('organization_admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table public.farms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null,
  city text,
  plan_tier text not null default 'starter'
    check (plan_tier in ('starter', 'operational', 'integral')),
  spreadsheet_tab text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (id, organization_id)
);

create table public.farm_members (
  farm_id uuid not null references public.farms (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null
    check (role in (
      'farm_admin',
      'vigilante',
      'galponero',
      'aux_galpon',
      'mantenimiento',
      'aux_mantenimiento',
      'veterinario',
      'agronomo',
      'vacunador',
      'personalizado'
    )),
  created_at timestamptz not null default now(),
  primary key (farm_id, user_id)
);

create table public.sheds (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  name text not null,
  qr_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, farm_id),
  unique (farm_id, name)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete restrict,
  shed_id uuid not null,
  created_by uuid not null references public.profiles (id) on delete restrict,
  action_label text not null,
  report_type text not null,
  notes text not null default '',
  gps_latitude double precision,
  gps_longitude double precision,
  gps_accuracy_meters double precision,
  photo_path text,
  reporter_name text not null default '',
  reporter_email text,
  reporter_role text not null default '',
  created_at timestamptz not null default now(),
  foreign key (shed_id, farm_id) references public.sheds (id, farm_id) on delete restrict,
  check (gps_latitude is null or gps_latitude between -90 and 90),
  check (gps_longitude is null or gps_longitude between -180 and 180),
  check (gps_accuracy_meters is null or gps_accuracy_meters >= 0)
);

create index organization_members_user_idx on public.organization_members (user_id);
create index farms_organization_idx on public.farms (organization_id);
create index farm_members_user_idx on public.farm_members (user_id);
create index sheds_farm_idx on public.sheds (farm_id);
create index reports_farm_created_idx on public.reports (farm_id, created_at desc);
create index reports_shed_created_idx on public.reports (shed_id, created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create or replace function public.sync_profile_from_auth()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      pg_catalog.split_part(coalesce(new.email, ''), '@', 1)
    )
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(
          nullif(excluded.full_name, ''),
          public.profiles.full_name
        ),
        updated_at = pg_catalog.now();
  return new;
end;
$$;

create trigger auth_user_profile_created
after insert on auth.users
for each row execute function public.sync_profile_from_auth();

create trigger auth_user_profile_updated
after update of email, raw_user_meta_data on auth.users
for each row execute function public.sync_profile_from_auth();

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_admins
    where user_id = auth.uid()
  );
$$;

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
    );
$$;

create or replace function public.is_farm_member(target_farm_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin()
    or exists (
      select 1
      from public.farm_members
      where farm_id = target_farm_id
        and user_id = auth.uid()
    )
    or exists (
      select 1
      from public.farms
      join public.organization_members using (organization_id)
      where public.farms.id = target_farm_id
        and public.organization_members.user_id = auth.uid()
        and public.organization_members.role = 'organization_admin'
    );
$$;

create or replace function public.is_farm_admin(target_farm_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin()
    or exists (
      select 1
      from public.farm_members
      where farm_id = target_farm_id
        and user_id = auth.uid()
        and role = 'farm_admin'
    )
    or exists (
      select 1
      from public.farms
      join public.organization_members using (organization_id)
      where public.farms.id = target_farm_id
        and public.organization_members.user_id = auth.uid()
        and public.organization_members.role = 'organization_admin'
    );
$$;

create or replace function public.can_view_profile(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_user_id = auth.uid()
    or public.is_platform_admin()
    or exists (
      select 1
      from public.farm_members viewer
      join public.farm_members subject using (farm_id)
      where viewer.user_id = auth.uid()
        and subject.user_id = target_user_id
    )
    or exists (
      select 1
      from public.organization_members viewer
      join public.organization_members subject using (organization_id)
      where viewer.user_id = auth.uid()
        and subject.user_id = target_user_id
    );
$$;

create or replace function public.can_access_farm_folder(folder_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when folder_name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.is_farm_member(folder_name::uuid)
    else false
  end;
$$;

revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.is_organization_member(uuid) from public, anon;
revoke all on function public.is_farm_member(uuid) from public, anon;
revoke all on function public.is_farm_admin(uuid) from public, anon;
revoke all on function public.can_view_profile(uuid) from public, anon;
revoke all on function public.can_access_farm_folder(text) from public, anon;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.is_organization_member(uuid) to authenticated;
grant execute on function public.is_farm_member(uuid) to authenticated;
grant execute on function public.is_farm_admin(uuid) to authenticated;
grant execute on function public.can_view_profile(uuid) to authenticated;
grant execute on function public.can_access_farm_folder(text) to authenticated;

create or replace function public.enforce_farm_membership_limits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_plan text;
  existing_admins integer;
  existing_starter_farms integer;
begin
  select plan_tier
  into target_plan
  from public.farms
  where id = new.farm_id;

  if new.role = 'farm_admin' then
    select pg_catalog.count(*)
    into existing_admins
    from public.farm_members
    where farm_id = new.farm_id
      and role = 'farm_admin'
      and user_id <> new.user_id;

    if existing_admins >= 3 then
      raise exception using
        errcode = '23514',
        message = 'A farm can have at most three farm administrators.';
    end if;
  end if;

  if target_plan = 'starter' and not public.is_platform_admin() then
    select pg_catalog.count(distinct membership.farm_id)
    into existing_starter_farms
    from public.farm_members membership
    join public.farms assigned_farm on assigned_farm.id = membership.farm_id
    where membership.user_id = new.user_id
      and assigned_farm.plan_tier = 'starter'
      and membership.farm_id <> new.farm_id;

    if existing_starter_farms >= 2 then
      raise exception using
        errcode = '23514',
        message = 'The starter plan allows a user to belong to at most two farms.';
    end if;
  end if;

  return new;
end;
$$;

create trigger farm_membership_limits
before insert or update of role, farm_id, user_id on public.farm_members
for each row execute function public.enforce_farm_membership_limits();

create or replace function public.prevent_last_farm_admin_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  remaining_admins integer;
begin
  if old.role <> 'farm_admin' or public.is_platform_admin() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE'
    and new.role = 'farm_admin'
    and new.farm_id = old.farm_id then
    return new;
  end if;

  select pg_catalog.count(*)
  into remaining_admins
  from public.farm_members
  where farm_id = old.farm_id
    and role = 'farm_admin'
    and user_id <> old.user_id;

  if remaining_admins = 0 then
    raise exception using
      errcode = '23514',
      message = 'A farm must retain at least one farm administrator.';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger farm_members_keep_admin
before delete or update of role, farm_id on public.farm_members
for each row execute function public.prevent_last_farm_admin_removal();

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
    join public.farm_members membership
      on membership.user_id = profile.id
    where profile.id = auth.uid()
      and membership.farm_id = new.farm_id;

    if not found and not public.is_platform_admin() then
      raise exception using
        errcode = '42501',
        message = 'The current user is not assigned to this farm.';
    end if;

    if not found then
      select full_name, email
      into new.reporter_name, new.reporter_email
      from public.profiles
      where id = auth.uid();
      new.reporter_role := 'super_admin';
    end if;
  end if;

  return new;
end;
$$;

create trigger report_reporter_snapshot
before insert on public.reports
for each row execute function public.set_reporter_snapshot();

create trigger profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create trigger organizations_updated_at
before update on public.organizations
for each row execute function public.set_updated_at();

create trigger farms_updated_at
before update on public.farms
for each row execute function public.set_updated_at();

create trigger sheds_updated_at
before update on public.sheds
for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.platform_admins enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.farms enable row level security;
alter table public.farm_members enable row level security;
alter table public.sheds enable row level security;
alter table public.reports enable row level security;

create policy "profiles_select_visible"
on public.profiles for select to authenticated
using (public.can_view_profile(id));

create policy "profiles_update_self"
on public.profiles for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

create policy "platform_admins_select_admins"
on public.platform_admins for select to authenticated
using (user_id = auth.uid() or public.is_platform_admin());

create policy "platform_admins_manage_admins"
on public.platform_admins for all to authenticated
using (public.is_platform_admin())
with check (public.is_platform_admin());

create policy "organizations_select_members"
on public.organizations for select to authenticated
using (public.is_organization_member(id));

create policy "organizations_manage_platform"
on public.organizations for all to authenticated
using (public.is_platform_admin())
with check (public.is_platform_admin());

create policy "organization_members_select_visible"
on public.organization_members for select to authenticated
using (user_id = auth.uid() or public.is_organization_member(organization_id));

create policy "organization_members_manage_platform"
on public.organization_members for all to authenticated
using (public.is_platform_admin())
with check (public.is_platform_admin());

create policy "farms_select_members"
on public.farms for select to authenticated
using (public.is_farm_member(id));

create policy "farms_manage_platform"
on public.farms for all to authenticated
using (public.is_platform_admin())
with check (public.is_platform_admin());

create policy "farm_members_select_visible"
on public.farm_members for select to authenticated
using (
  user_id = auth.uid()
  or public.is_farm_admin(farm_id)
);

create policy "farm_members_manage_admins"
on public.farm_members for all to authenticated
using (public.is_farm_admin(farm_id))
with check (public.is_farm_admin(farm_id));

create policy "sheds_select_farm_members"
on public.sheds for select to authenticated
using (public.is_farm_member(farm_id));

create policy "sheds_manage_farm_admins"
on public.sheds for all to authenticated
using (public.is_farm_admin(farm_id))
with check (public.is_farm_admin(farm_id));

create policy "reports_select_farm_members"
on public.reports for select to authenticated
using (public.is_farm_member(farm_id));

create policy "reports_insert_farm_members"
on public.reports for insert to authenticated
with check (
  created_by = auth.uid()
  and public.is_farm_member(farm_id)
);

revoke all on public.profiles from anon, authenticated;
revoke all on public.platform_admins from anon, authenticated;
revoke all on public.organizations from anon, authenticated;
revoke all on public.organization_members from anon, authenticated;
revoke all on public.farms from anon, authenticated;
revoke all on public.farm_members from anon, authenticated;
revoke all on public.sheds from anon, authenticated;
revoke all on public.reports from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.platform_admins to authenticated;
grant select, insert, update, delete on public.organizations to authenticated;
grant select, insert, update, delete on public.organization_members to authenticated;
grant select, insert, update, delete on public.farms to authenticated;
grant select, insert, update, delete on public.farm_members to authenticated;
grant select, insert, update, delete on public.sheds to authenticated;
grant select, insert on public.reports to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'report-evidence',
  'report-evidence',
  false,
  150000,
  array['image/jpeg']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "report_evidence_read_farm_members"
on storage.objects for select to authenticated
using (
  bucket_id = 'report-evidence'
  and public.can_access_farm_folder((storage.foldername(name))[1])
);

create policy "report_evidence_upload_farm_members"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'report-evidence'
  and public.can_access_farm_folder((storage.foldername(name))[1])
);

commit;
