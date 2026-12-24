begin;

alter table public.organizations
  add column max_farms integer not null default 1
    check (max_farms >= 1);

update public.organizations organization
set max_farms = greatest(
  1,
  (select count(*)::integer
   from public.farms farm
   where farm.organization_id = organization.id
     and farm.archived_at is null)
);

alter table public.sheds
  add column latitude double precision,
  add column longitude double precision,
  add column radius_meters integer not null default 30
    check (radius_meters between 5 and 500),
  add constraint sheds_coordinates_pair
    check ((latitude is null) = (longitude is null)),
  add constraint sheds_latitude_range
    check (latitude is null or latitude between -90 and 90),
  add constraint sheds_longitude_range
    check (longitude is null or longitude between -180 and 180);

alter table public.reports
  add column entry_method text not null default 'qr'
    check (entry_method in ('qr', 'manual')),
  add column client_uuid uuid;

create unique index reports_client_uuid_key
  on public.reports (client_uuid)
  where client_uuid is not null;

alter table public.farm_members
  add column can_manage_inventory boolean not null default false;

create table public.farm_inventory_items (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  category text not null
    check (category in ('ALIMENTO', 'VETERINARIO', 'EQUIPO', 'OTRO')),
  unit text not null default 'unidades'
    check (char_length(btrim(unit)) between 1 and 30),
  stock_actual numeric(12, 2) not null default 0
    check (stock_actual >= 0),
  stock_minimo numeric(12, 2) not null default 0
    check (stock_minimo >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (farm_id, name),
  unique (id, farm_id)
);

create table public.farm_inventory_movements (
  id uuid primary key default gen_random_uuid(),
  client_uuid uuid not null unique,
  farm_id uuid not null references public.farms (id) on delete cascade,
  item_id uuid not null,
  shed_id uuid,
  movement_type text not null check (movement_type in (
    'ENTRADA_BODEGA',
    'TRASLADO_GALPON',
    'CONSUMO_GALPON',
    'PERDIDA_DANO',
    'DEVOLUCION_LONAS'
  )),
  quantity numeric(12, 2) not null check (quantity > 0),
  notes text not null default '',
  registered_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key (item_id, farm_id)
    references public.farm_inventory_items (id, farm_id) on delete restrict,
  foreign key (shed_id, farm_id)
    references public.sheds (id, farm_id) on delete restrict,
  check (
    (movement_type = 'ENTRADA_BODEGA' and shed_id is null)
    or (movement_type <> 'ENTRADA_BODEGA' and shed_id is not null)
  )
);

create index farm_inventory_items_farm_idx
  on public.farm_inventory_items (farm_id, name);
create index farm_inventory_movements_farm_created_idx
  on public.farm_inventory_movements (farm_id, created_at desc);
create index farm_inventory_movements_shed_created_idx
  on public.farm_inventory_movements (shed_id, created_at desc);

create or replace function public.enforce_paid_farm_quota()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  allowed_farms integer;
  active_farms integer;
begin
  select organization.max_farms
  into allowed_farms
  from public.organizations organization
  where organization.id = new.organization_id
  for update;

  if allowed_farms is null then
    raise exception using errcode = '23503',
      message = 'ORGANIZATION_NOT_FOUND: La avícola seleccionada no existe.';
  end if;

  select count(*)::integer
  into active_farms
  from public.farms farm
  where farm.organization_id = new.organization_id
    and farm.archived_at is null;

  if active_farms >= allowed_farms then
    raise exception using errcode = '23514',
      message = 'FARM_QUOTA_EXCEEDED: La avícola alcanzó su cupo de granjas pagadas. Contacta al administrador de suscripciones.';
  end if;

  return new;
end;
$$;

create trigger farms_enforce_paid_quota
before insert on public.farms
for each row execute function public.enforce_paid_farm_quota();

create or replace function public.protect_subscription_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and not public.is_platform_admin() then
    if tg_table_name = 'organizations'
      and new.max_farms is distinct from old.max_farms then
      raise exception using errcode = '42501',
        message = 'Only a platform administrator can change the paid farm quota.';
    end if;

    if tg_table_name = 'farms'
      and (
        new.plan_tier is distinct from old.plan_tier
        or new.enabled_roles is distinct from old.enabled_roles
      ) then
      raise exception using errcode = '42501',
        message = 'Only a platform administrator can change a farm subscription or its roles.';
    end if;
  end if;
  if tg_table_name = 'organizations'
    and new.max_farms < (
      select count(*)::integer
      from public.farms farm
      where farm.organization_id = new.id
        and farm.archived_at is null
    ) then
    raise exception using errcode = '23514',
      message = 'The paid farm quota cannot be lower than the number of active farms.';
  end if;
  return new;
end;
$$;

create trigger organizations_protect_subscription
before update of max_farms on public.organizations
for each row execute function public.protect_subscription_fields();

create trigger farms_protect_subscription
before update of plan_tier, enabled_roles on public.farms
for each row execute function public.protect_subscription_fields();

create or replace function public.can_upload_report_evidence(folder_path text[])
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
      then exists (
        select 1
        from public.farms farm
        where farm.id = folder_path[1]::uuid
          and farm.plan_tier in ('operational', 'integral')
      ) and public.can_access_report_evidence(folder_path)
    when pg_catalog.cardinality(folder_path) = 1
      and folder_path[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then exists (
        select 1
        from public.farms farm
        where farm.id = folder_path[1]::uuid
          and farm.plan_tier in ('operational', 'integral')
      ) and public.can_access_report_evidence(folder_path)
    else false
  end;
$$;

create or replace function public.report_action_is_allowed(
  target_farm_id uuid,
  target_user_id uuid,
  target_action text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  member_role text;
  custom_role uuid;
  allowed_actions text[];
  capability text;
  action_name text;
begin
  if public.is_platform_admin() then
    allowed_actions := array[
      'Ronda sin novedad',
      'Reportar ronda con novedad / incidente',
      'Cierre y aseguramiento de galpón',
      'Suministro de alimento / concentrado',
      'Retiro y conteo de mortalidad',
      'Alistamiento / preparación de galpón',
      'Limpieza de bebederos y comederos',
      'Manejo de cortinas y temperatura',
      'Reparación de equipo / infraestructura',
      'Revisión eléctrica / planta de emergencia',
      'Apoyo mantenimiento preventivo',
      'Inspección sanitaria y necropsia',
      'Formulación tratamiento en agua',
      'Auditoría ambiental y bioseguridad',
      'Vacunación de lote completada',
      'Fumigación y desinfección'
    ];
    return exists (
      select 1
      from unnest(allowed_actions) as allowed_action(action_name)
      where target_action = allowed_action.action_name
        or left(target_action, char_length(allowed_action.action_name) + 1)
          = allowed_action.action_name || ':'
    );
  end if;

  if public.is_organization_admin((
    select farm.organization_id
    from public.farms farm
    where farm.id = target_farm_id
  )) then
    return target_action = any(array[
      'Ronda sin novedad',
      'Reportar ronda con novedad / incidente',
      'Cierre y aseguramiento de galpón'
    ]);
  end if;

  select membership.role, membership.custom_role_id
  into member_role, custom_role
  from public.farm_members membership
  where membership.farm_id = target_farm_id
    and membership.user_id = target_user_id;

  if not found then
    return false;
  end if;

  if member_role = 'personalizado' then
    for capability in
      select unnest(role.capabilities)
      from public.custom_roles role
      where role.id = custom_role
        and role.organization_id = (
          select farm.organization_id
          from public.farms farm
          where farm.id = target_farm_id
        )
    loop
      action_name := case capability
        when 'vigilante.0' then 'Ronda sin novedad'
        when 'vigilante.1' then 'Reportar ronda con novedad / incidente'
        when 'vigilante.2' then 'Cierre y aseguramiento de galpón'
        when 'galponero.0' then 'Suministro de alimento / concentrado'
        when 'galponero.1' then 'Retiro y conteo de mortalidad'
        when 'galponero.2' then 'Alistamiento / preparación de galpón'
        when 'aux_galpon.0' then 'Limpieza de bebederos y comederos'
        when 'aux_galpon.1' then 'Manejo de cortinas y temperatura'
        when 'mantenimiento.0' then 'Reparación de equipo / infraestructura'
        when 'mantenimiento.1' then 'Revisión eléctrica / planta de emergencia'
        when 'aux_mantenimiento.0' then 'Apoyo mantenimiento preventivo'
        when 'veterinario.0' then 'Inspección sanitaria y necropsia'
        when 'veterinario.1' then 'Formulación tratamiento en agua'
        when 'agronomo.0' then 'Auditoría ambiental y bioseguridad'
        when 'vacunador.0' then 'Vacunación de lote completada'
        when 'vacunador.1' then 'Fumigación y desinfección'
        else null
      end;
      if action_name is not null and (
        target_action = action_name
        or left(target_action, char_length(action_name) + 1) = action_name || ':'
      ) then
        return true;
      end if;
    end loop;
    return false;
  end if;

  allowed_actions := case member_role
    when 'farm_admin' then array[
      'Ronda sin novedad',
      'Reportar ronda con novedad / incidente',
      'Cierre y aseguramiento de galpón'
    ]
    when 'vigilante' then array[
      'Ronda sin novedad',
      'Reportar ronda con novedad / incidente',
      'Cierre y aseguramiento de galpón'
    ]
    when 'galponero' then array[
      'Suministro de alimento / concentrado',
      'Retiro y conteo de mortalidad',
      'Alistamiento / preparación de galpón'
    ]
    when 'aux_galpon' then array[
      'Limpieza de bebederos y comederos',
      'Manejo de cortinas y temperatura'
    ]
    when 'mantenimiento' then array[
      'Reparación de equipo / infraestructura',
      'Revisión eléctrica / planta de emergencia'
    ]
    when 'aux_mantenimiento' then array['Apoyo mantenimiento preventivo']
    when 'veterinario' then array[
      'Inspección sanitaria y necropsia',
      'Formulación tratamiento en agua'
    ]
    when 'agronomo' then array['Auditoría ambiental y bioseguridad']
    when 'vacunador' then array[
      'Vacunación de lote completada',
      'Fumigación y desinfección'
    ]
    else array[]::text[]
  end;

  return exists (
    select 1
    from unnest(allowed_actions) action_name
    where target_action = action_name
      or left(target_action, char_length(action_name) + 1) = action_name || ':'
  );
end;
$$;

create or replace function public.enforce_report_permissions_and_geofence()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  shed_latitude double precision;
  shed_longitude double precision;
  shed_radius integer;
  distance_meters double precision;
  haversine_value double precision;
begin
  if auth.uid() is null or new.created_by is distinct from auth.uid() then
    raise exception using errcode = '42501',
      message = 'A report must be created by the authenticated user.';
  end if;

  if not public.report_action_is_allowed(
    new.farm_id,
    auth.uid(),
    new.action_label
  ) then
    raise exception using errcode = '42501',
      message = 'REPORT_ACTION_NOT_ALLOWED: Tu rol no tiene permiso para registrar esta acción.';
  end if;

  if new.photo_path is not null and not exists (
    select 1
    from public.farms farm
    where farm.id = new.farm_id
      and farm.plan_tier in ('operational', 'integral')
  ) then
    raise exception using errcode = '42501',
      message = 'PLAN_PHOTO_REQUIRED: La evidencia fotográfica requiere el Plan Operativo o Integral.';
  end if;

  select shed.latitude, shed.longitude, shed.radius_meters
  into shed_latitude, shed_longitude, shed_radius
  from public.sheds shed
  where shed.id = new.shed_id
    and shed.farm_id = new.farm_id;

  if shed_latitude is null or shed_longitude is null then
    if new.entry_method = 'manual' then
      raise exception using errcode = '23514',
        message = 'SHED_GPS_REQUIRED: El galpón debe tener su ubicación calibrada para permitir el registro manual.';
    end if;
    return new;
  end if;

  if new.gps_latitude is null
    or new.gps_longitude is null
    or new.gps_accuracy_meters is null
    or new.gps_accuracy_meters > 65 then
    raise exception using errcode = '23514',
      message = 'GPS_ACCURACY_TOO_LOW: No se pudo verificar una ubicación GPS precisa.';
  end if;

  haversine_value :=
    power(sin(radians(new.gps_latitude - shed_latitude) / 2), 2)
    + cos(radians(shed_latitude))
      * cos(radians(new.gps_latitude))
      * power(sin(radians(new.gps_longitude - shed_longitude) / 2), 2);

  distance_meters := 12742000
    * asin(sqrt(least(1, greatest(0, haversine_value))));

  if distance_meters > shed_radius then
    raise exception using errcode = '23514',
      message = 'OUTSIDE_SHED_GEOFENCE: Acércate al galpón para registrar el reporte.';
  end if;

  return new;
end;
$$;

create trigger reports_enforce_permissions_and_geofence
before insert on public.reports
for each row execute function public.enforce_report_permissions_and_geofence();

create or replace function public.user_can_manage_farm_inventory(
  target_farm_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_farm_admin(target_farm_id)
    or exists (
      select 1
      from public.farm_members membership
      where membership.farm_id = target_farm_id
        and membership.user_id = auth.uid()
        and membership.can_manage_inventory
    );
$$;

create or replace function public.apply_user_inventory_permissions(
  target_user_id uuid,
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
begin
  if assignments is null or jsonb_typeof(assignments) is distinct from 'array' then
    raise exception using errcode = '22023',
      message = 'Inventory permissions must be an array of farm assignments.';
  end if;

  for assignment in select * from jsonb_array_elements(assignments)
  loop
    target_farm_id := (assignment ->> 'farmId')::uuid;
    update public.farm_members
    set can_manage_inventory = coalesce(
      (assignment ->> 'canManageInventory')::boolean,
      false
    )
    where farm_id = target_farm_id
      and user_id = target_user_id;

    if not found then
      raise exception using errcode = '23503',
        message = 'An inventory permission target is not a member of its farm.';
    end if;
  end loop;
end;
$$;

create or replace function public.apply_inventory_movement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_stock numeric(12, 2);
begin
  if new.movement_type not in (
    'ENTRADA_BODEGA',
    'TRASLADO_GALPON',
    'PERDIDA_DANO'
  ) then
    return new;
  end if;

  select item.stock_actual
  into current_stock
  from public.farm_inventory_items item
  where item.id = new.item_id
    and item.farm_id = new.farm_id
  for update;

  if not found then
    raise exception using errcode = '23503',
      message = 'The inventory item does not belong to this farm.';
  end if;

  if new.movement_type = 'ENTRADA_BODEGA' then
    update public.farm_inventory_items
    set stock_actual = stock_actual + new.quantity,
        updated_at = now()
    where id = new.item_id
      and farm_id = new.farm_id;
  else
    if current_stock < new.quantity then
      raise exception using errcode = '23514',
        message = 'INSUFFICIENT_FARM_STOCK: El movimiento supera el inventario disponible.';
    end if;
    update public.farm_inventory_items
    set stock_actual = stock_actual - new.quantity,
        updated_at = now()
    where id = new.item_id
      and farm_id = new.farm_id;
  end if;

  return new;
end;
$$;

create trigger farm_inventory_movements_update_stock
before insert on public.farm_inventory_movements
for each row execute function public.apply_inventory_movement();

create trigger farm_inventory_items_updated_at
before update on public.farm_inventory_items
for each row execute function public.set_updated_at();

alter table public.farm_inventory_items enable row level security;
alter table public.farm_inventory_movements enable row level security;

create policy "farm_inventory_items_select_members"
on public.farm_inventory_items for select to authenticated
using (public.is_farm_member(farm_id));

create policy "farm_inventory_items_manage_authorized"
on public.farm_inventory_items for all to authenticated
using (public.user_can_manage_farm_inventory(farm_id))
with check (public.user_can_manage_farm_inventory(farm_id));

create policy "farm_inventory_movements_select_members"
on public.farm_inventory_movements for select to authenticated
using (public.is_farm_member(farm_id));

create policy "farm_inventory_movements_insert_authorized"
on public.farm_inventory_movements for insert to authenticated
with check (
  registered_by = auth.uid()
  and public.user_can_manage_farm_inventory(farm_id)
  and (shed_id is null or public.can_access_shed(farm_id, shed_id))
);

create policy "report_evidence_update_farm_members"
on storage.objects for update to authenticated
using (
  bucket_id = 'report-evidence'
  and public.can_upload_report_evidence(storage.foldername(name))
)
with check (
  bucket_id = 'report-evidence'
  and public.can_upload_report_evidence(storage.foldername(name))
);

drop policy "report_evidence_upload_assigned_sheds" on storage.objects;
create policy "report_evidence_upload_assigned_sheds"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'report-evidence'
  and public.can_upload_report_evidence(storage.foldername(name))
);

revoke all on public.farm_inventory_items from anon, authenticated;
revoke all on public.farm_inventory_movements from anon, authenticated;
grant select, insert, update, delete on public.farm_inventory_items to authenticated;
grant select, insert on public.farm_inventory_movements to authenticated;

revoke all on function public.user_can_manage_farm_inventory(uuid) from public, anon;
grant execute on function public.user_can_manage_farm_inventory(uuid) to authenticated;
revoke all on function public.apply_user_inventory_permissions(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_user_inventory_permissions(uuid, jsonb) to service_role;
revoke all on function public.report_action_is_allowed(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.can_upload_report_evidence(text[]) from public, anon;
grant execute on function public.can_upload_report_evidence(text[]) to authenticated;

commit;
