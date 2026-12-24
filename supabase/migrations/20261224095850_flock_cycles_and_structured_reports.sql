begin;

alter table public.reports
  add column operational_data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(operational_data) = 'object');

alter table public.farm_inventory_items
  drop constraint farm_inventory_items_category_check,
  add constraint farm_inventory_items_category_check
    check (category in (
      'ALIMENTO',
      'VETERINARIO',
      'VACUNA',
      'LIMPIEZA',
      'BIOSEGURIDAD',
      'EQUIPO',
      'REPUESTO',
      'CAMA',
      'OTRO'
    )),
  add column barcode text
    check (barcode is null or char_length(btrim(barcode)) between 1 and 80),
  add column description text not null default ''
    check (char_length(description) <= 500),
  add column supplier text not null default ''
    check (char_length(supplier) <= 120);

create unique index farm_inventory_items_farm_barcode_key
  on public.farm_inventory_items (farm_id, barcode)
  where barcode is not null;

create table public.flock_cycles (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references public.farms (id) on delete cascade,
  shed_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  breed_code text not null default 'ROSS_308'
    check (breed_code in ('ROSS_308', 'OTHER')),
  sex text not null default 'MIXED'
    check (sex in ('MIXED', 'MALE', 'FEMALE')),
  initial_birds integer not null check (initial_birds > 0),
  started_at timestamptz not null default now(),
  status text not null default 'active'
    check (status in ('active', 'closed')),
  closed_at timestamptz,
  created_by uuid not null default auth.uid()
    references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (id, farm_id, shed_id),
  foreign key (shed_id, farm_id)
    references public.sheds (id, farm_id) on delete cascade,
  check ((status = 'active' and closed_at is null)
    or (status = 'closed' and closed_at is not null))
);

create unique index flock_cycles_one_active_per_shed
  on public.flock_cycles (shed_id)
  where status = 'active';

create table public.flock_events (
  id uuid primary key default gen_random_uuid(),
  cycle_id uuid not null,
  farm_id uuid not null,
  shed_id uuid not null,
  report_id uuid unique references public.reports (id) on delete set null,
  event_type text not null
    check (event_type in ('FEED', 'MORTALITY', 'EXIT')),
  quantity numeric(12, 2) not null check (quantity > 0),
  unit text not null check (char_length(btrim(unit)) between 1 and 30),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_by uuid not null references auth.users (id) on delete restrict,
  occurred_at timestamptz not null default now(),
  foreign key (cycle_id, farm_id, shed_id)
    references public.flock_cycles (id, farm_id, shed_id) on delete cascade
);

alter table public.farm_inventory_movements
  add column report_id uuid unique
    references public.reports (id) on delete set null;

create index flock_cycles_farm_shed_started_idx
  on public.flock_cycles (farm_id, shed_id, started_at desc);
create index flock_events_cycle_occurred_idx
  on public.flock_events (cycle_id, occurred_at desc);

drop policy "farm_inventory_movements_insert_authorized"
on public.farm_inventory_movements;

create policy "farm_inventory_movements_insert_warehouse_entries"
on public.farm_inventory_movements for insert to authenticated
with check (
  movement_type = 'ENTRADA_BODEGA'
  and shed_id is null
  and registered_by = auth.uid()
  and public.user_can_manage_farm_inventory(farm_id)
);

alter table public.flock_cycles enable row level security;
alter table public.flock_events enable row level security;

create policy "flock_cycles_select_assigned_sheds"
on public.flock_cycles for select to authenticated
using (public.can_access_shed(farm_id, shed_id));

create policy "flock_cycles_insert_farm_admins"
on public.flock_cycles for insert to authenticated
with check (
  created_by = auth.uid()
  and public.is_farm_admin(farm_id)
  and public.can_access_shed(farm_id, shed_id)
);

create policy "flock_events_select_assigned_sheds"
on public.flock_events for select to authenticated
using (public.can_access_shed(farm_id, shed_id));

revoke all on public.flock_cycles, public.flock_events from anon, authenticated;
grant select, insert on public.flock_cycles to authenticated;
grant select on public.flock_events to authenticated;

create or replace function public.current_flock_population(target_cycle_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select cycle.initial_birds - coalesce(sum(event.quantity), 0)::integer
  from public.flock_cycles cycle
  left join public.flock_events event
    on event.cycle_id = cycle.id
    and event.event_type in ('MORTALITY', 'EXIT')
  where cycle.id = target_cycle_id
    and public.can_access_shed(cycle.farm_id, cycle.shed_id)
  group by cycle.initial_birds;
$$;

create or replace function public.validate_operational_report_data()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  data_kind text := new.operational_data ->> 'type';
  target_cycle_id uuid;
  target_item_id uuid;
  event_quantity numeric;
  current_population integer;
  cycle_row public.flock_cycles%rowtype;
  farm_plan text;
begin
  if new.operational_data = '{}'::jsonb then
    if left(new.action_label, char_length('Suministro de alimento / concentrado')) =
        'Suministro de alimento / concentrado'
      or left(new.action_label, char_length('Retiro y conteo de mortalidad')) =
        'Retiro y conteo de mortalidad' then
      raise exception using errcode = '23514',
        message = 'STRUCTURED_REPORT_REQUIRED: Registra la cantidad para continuar.';
    end if;
    return new;
  end if;

  if data_kind not in ('feed', 'mortality') then
    raise exception using errcode = '23514',
      message = 'INVALID_OPERATIONAL_DATA: El tipo de registro no es válido.';
  end if;

  target_cycle_id := (new.operational_data ->> 'cycle_id')::uuid;
  event_quantity := (new.operational_data ->> 'quantity')::numeric;

  select cycle.*
  into cycle_row
  from public.flock_cycles cycle
  where cycle.id = target_cycle_id
    and cycle.farm_id = new.farm_id
    and cycle.shed_id = new.shed_id
    and cycle.status = 'active'
  for update;

  if not found then
    raise exception using errcode = '23514',
      message = 'ACTIVE_FLOCK_REQUIRED: Registra un lote activo para este galpón antes de continuar.';
  end if;

  if event_quantity is null or event_quantity <= 0 then
    raise exception using errcode = '23514',
      message = 'INVALID_EVENT_QUANTITY: La cantidad debe ser mayor que cero.';
  end if;

  if data_kind = 'feed' then
    if left(new.action_label, char_length('Suministro de alimento / concentrado')) <>
        'Suministro de alimento / concentrado' then
      raise exception using errcode = '23514',
        message = 'INVALID_FEED_REPORT: El reporte de alimento no es válido.';
    end if;

    select farm.plan_tier
    into farm_plan
    from public.farms farm
    where farm.id = new.farm_id;

    if farm_plan is null or farm_plan not in ('operational', 'integral') then
      raise exception using errcode = '42501',
        message = 'FEED_REPORT_PLAN_REQUIRED: El registro de alimento requiere el Plan Operativo o Integral.';
    end if;

    target_item_id := (new.operational_data ->> 'inventory_item_id')::uuid;
    if not exists (
      select 1
      from public.farm_inventory_items item
      where item.id = target_item_id
        and item.farm_id = new.farm_id
        and item.category = 'ALIMENTO'
    ) then
      raise exception using errcode = '23503',
        message = 'FEED_ITEM_REQUIRED: Selecciona un alimento registrado en esta granja.';
    end if;
  elsif data_kind = 'mortality' then
    if left(new.action_label, char_length('Retiro y conteo de mortalidad')) <>
        'Retiro y conteo de mortalidad'
      or event_quantity <> trunc(event_quantity) then
      raise exception using errcode = '23514',
        message = 'INVALID_MORTALITY_REPORT: Registra un número entero de aves.';
    end if;

    current_population := public.current_flock_population(target_cycle_id);
    if current_population is null or event_quantity > current_population then
      raise exception using errcode = '23514',
        message = 'MORTALITY_EXCEEDS_POPULATION: La cantidad supera las aves registradas en el lote.';
    end if;
  end if;

  return new;
end;
$$;

create trigger reports_validate_operational_data
before insert on public.reports
for each row execute function public.validate_operational_report_data();

create or replace function public.record_flock_report_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_cycle_id uuid;
  target_item_id uuid;
  event_quantity numeric;
  data_kind text := new.operational_data ->> 'type';
  item_unit text;
begin
  if data_kind is null then
    return new;
  end if;

  target_cycle_id := (new.operational_data ->> 'cycle_id')::uuid;
  event_quantity := (new.operational_data ->> 'quantity')::numeric;

  if data_kind = 'feed' then
    target_item_id := (new.operational_data ->> 'inventory_item_id')::uuid;
    select item.unit
    into item_unit
    from public.farm_inventory_items item
    where item.id = target_item_id
      and item.farm_id = new.farm_id;

    insert into public.farm_inventory_movements (
      client_uuid, farm_id, item_id, shed_id, movement_type,
      quantity, notes, registered_by, report_id
    ) values (
      coalesce(new.client_uuid, gen_random_uuid()),
      new.farm_id,
      target_item_id,
      new.shed_id,
      'CONSUMO_GALPON',
      event_quantity,
      coalesce(nullif(new.notes, ''), 'Consumo registrado desde el reporte del galpón.'),
      new.created_by,
      new.id
    );

    insert into public.flock_events (
      cycle_id, farm_id, shed_id, report_id, event_type, quantity,
      unit, metadata, created_by, occurred_at
    ) values (
      target_cycle_id, new.farm_id, new.shed_id, new.id, 'FEED',
      event_quantity, item_unit,
      jsonb_build_object('inventory_item_id', target_item_id),
      new.created_by, new.created_at
    );
  else
    insert into public.flock_events (
      cycle_id, farm_id, shed_id, report_id, event_type, quantity,
      unit, metadata, created_by, occurred_at
    ) values (
      target_cycle_id, new.farm_id, new.shed_id, new.id, 'MORTALITY',
      event_quantity, 'aves', '{}'::jsonb, new.created_by, new.created_at
    );
  end if;

  return new;
end;
$$;

create trigger reports_record_flock_event
after insert on public.reports
for each row execute function public.record_flock_report_event();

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
    'CONSUMO_GALPON',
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
        message = 'INSUFFICIENT_FARM_STOCK: El consumo supera el inventario disponible.';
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

create or replace function public.close_flock_cycle(target_cycle_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cycle_row public.flock_cycles%rowtype;
  remaining_birds integer;
begin
  select cycle.*
  into cycle_row
  from public.flock_cycles cycle
  where cycle.id = target_cycle_id
  for update;

  if not found or not public.is_farm_admin(cycle_row.farm_id) then
    raise exception using errcode = '42501',
      message = 'Only a farm administrator can close this flock cycle.';
  end if;

  if cycle_row.status <> 'active' then
    raise exception using errcode = '23514',
      message = 'FLOCK_CYCLE_ALREADY_CLOSED: Este lote ya está cerrado.';
  end if;

  remaining_birds := public.current_flock_population(target_cycle_id);
  if remaining_birds > 0 then
    insert into public.flock_events (
      cycle_id, farm_id, shed_id, event_type, quantity,
      unit, metadata, created_by
    ) values (
      cycle_row.id, cycle_row.farm_id, cycle_row.shed_id, 'EXIT',
      remaining_birds, 'aves', '{}'::jsonb, auth.uid()
    );
  end if;

  update public.flock_cycles
  set status = 'closed', closed_at = now()
  where id = target_cycle_id;

  return remaining_birds;
end;
$$;

revoke all on function public.current_flock_population(uuid)
  from public, anon;
grant execute on function public.current_flock_population(uuid)
  to authenticated;
revoke all on function public.close_flock_cycle(uuid)
  from public, anon;
grant execute on function public.close_flock_cycle(uuid)
  to authenticated;
revoke all on function public.validate_operational_report_data()
  from public, anon, authenticated;
revoke all on function public.record_flock_report_event()
  from public, anon, authenticated;
revoke all on function public.apply_inventory_movement()
  from public, anon, authenticated;

commit;
