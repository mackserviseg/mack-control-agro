begin;

do $$
declare
  target_organization_id uuid;
  demo_admin_id uuid;
begin
  select id
  into target_organization_id
  from public.organizations
  where lower(name) = lower('prueba 5')
    and archived_at is null;

  if target_organization_id is null then
    raise exception 'La avicola de prueba "prueba 5" no existe o esta archivada.';
  end if;

  select user_id
  into demo_admin_id
  from public.platform_admins
  order by created_at, user_id
  limit 1;

  if demo_admin_id is null then
    raise exception 'No hay una cuenta SuperAdmin para asociar los datos de demostracion.';
  end if;

  perform set_config('request.jwt.claim.sub', demo_admin_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end;
$$;

update public.organizations
set max_farms = greatest(max_farms, 3)
where lower(name) = lower('prueba 5')
  and archived_at is null;

insert into public.farms (organization_id, name, city, plan_tier, enabled_roles)
select organization.id, farm_spec.name, 'Prueba 5', 'operational',
  '{
    "vigilante": true,
    "galponero": true,
    "aux_galpon": true,
    "mantenimiento": true,
    "aux_mantenimiento": true,
    "veterinario": true,
    "agronomo": true,
    "vacunador": true,
    "personalizado": true
  }'::jsonb
from public.organizations organization
cross join (values
  ('DEMO - Metricas Norte'),
  ('DEMO - Metricas Sur')
) as farm_spec(name)
where lower(organization.name) = lower('prueba 5')
  and organization.archived_at is null
  and not exists (
    select 1
    from public.farms existing
    where existing.organization_id = organization.id
      and existing.name = farm_spec.name
  );

insert into public.sheds (farm_id, name)
select farm.id, shed_spec.name
from public.farms farm
join public.organizations organization on organization.id = farm.organization_id
cross join (values
  ('Galpon DEMO 1'),
  ('Galpon DEMO 2'),
  ('Galpon DEMO 3')
) as shed_spec(name)
where lower(organization.name) = lower('prueba 5')
  and organization.archived_at is null
  and farm.name in ('DEMO - Metricas Norte', 'DEMO - Metricas Sur')
  and not exists (
    select 1
    from public.sheds existing
    where existing.farm_id = farm.id
      and existing.name = shed_spec.name
  );

insert into public.farm_inventory_items (
  farm_id, name, category, unit, stock_minimo, description, supplier
)
select farm.id, catalog.name, catalog.category, catalog.unit, catalog.minimum,
  catalog.description, 'Proveedor de demostracion'
from public.farms farm
join public.organizations organization on organization.id = farm.organization_id
cross join (values
  ('Concentrado iniciador', 'ALIMENTO', 'kg', 250::numeric, 'Alimento para inicio del ciclo.'),
  ('Concentrado crecimiento', 'ALIMENTO', 'kg', 300::numeric, 'Alimento de etapa de crecimiento.'),
  ('Concentrado finalizador', 'ALIMENTO', 'kg', 250::numeric, 'Alimento para etapa final.'),
  ('Vitaminas y electrolitos', 'VETERINARIO', 'litros', 10::numeric, 'Suplemento de uso veterinario.'),
  ('Vacuna Newcastle', 'VACUNA', 'dosis', 50::numeric, 'Vacuna para registro de ejemplo.'),
  ('Desinfectante avicola', 'LIMPIEZA', 'litros', 20::numeric, 'Producto de limpieza de ejemplo.'),
  ('Cal hidratada', 'BIOSEGURIDAD', 'kg', 100::numeric, 'Insumo de bioseguridad.'),
  ('Cascarilla de arroz', 'CAMA', 'bultos', 20::numeric, 'Material de cama para galpon.'),
  ('Bebedero automatico', 'EQUIPO', 'unidades', 2::numeric, 'Equipo para galpon.'),
  ('Repuesto de comedero', 'REPUESTO', 'unidades', 2::numeric, 'Repuesto de equipo.'),
  ('Insumo propio de prueba', 'OTRO', 'unidades', 5::numeric, 'Insumo personalizado para pruebas.')
) as catalog(name, category, unit, minimum, description)
where lower(organization.name) = lower('prueba 5')
  and organization.archived_at is null
  and not exists (
    select 1
    from public.farm_inventory_items existing
    where existing.farm_id = farm.id
      and existing.name = catalog.name
  );

insert into public.farm_inventory_movements (
  client_uuid, farm_id, item_id, movement_type, quantity, notes, registered_by
)
select gen_random_uuid(), item.farm_id, item.id, 'ENTRADA_BODEGA',
  case
    when item.category = 'ALIMENTO' then 1800
    when item.category = 'VACUNA' then 500
    when item.category in ('VETERINARIO', 'LIMPIEZA') then 80
    else 120
  end,
  'DEMO PRUEBA 5 - inventario inicial',
  auth.uid()
from public.farm_inventory_items item
join public.farms farm on farm.id = item.farm_id
join public.organizations organization on organization.id = farm.organization_id
where lower(organization.name) = lower('prueba 5')
  and organization.archived_at is null
  and item.name in (
    'Concentrado iniciador',
    'Concentrado crecimiento',
    'Concentrado finalizador',
    'Vitaminas y electrolitos',
    'Vacuna Newcastle',
    'Desinfectante avicola',
    'Cal hidratada',
    'Cascarilla de arroz',
    'Bebedero automatico',
    'Repuesto de comedero',
    'Insumo propio de prueba'
  )
  and not exists (
    select 1
    from public.farm_inventory_movements existing
    where existing.item_id = item.id
      and existing.notes = 'DEMO PRUEBA 5 - inventario inicial'
  );

with target_sheds as (
  select farm.id as farm_id, shed.id as shed_id,
    row_number() over (order by farm.name, shed.name) as sequence_number
  from public.farms farm
  join public.organizations organization on organization.id = farm.organization_id
  join public.sheds shed on shed.farm_id = farm.id
  where lower(organization.name) = lower('prueba 5')
    and organization.archived_at is null
    and farm.archived_at is null
    and shed.archived_at is null
)
insert into public.flock_cycles (
  farm_id, shed_id, name, breed_code, sex, initial_birds,
  started_at, status, created_by
)
select target.farm_id, target.shed_id, 'DEMO Metricas - Ciclo de referencia',
  'ROSS_308', 'MIXED', 3200 + (target.sequence_number * 400)::integer,
  now() - (14 + (target.sequence_number % 18)) * interval '1 day',
  'active', auth.uid()
from target_sheds target
where not exists (
  select 1
  from public.flock_cycles existing
  where existing.shed_id = target.shed_id
    and existing.status = 'active'
)
and not exists (
  select 1
  from public.flock_cycles existing
  where existing.shed_id = target.shed_id
    and existing.name = 'DEMO Metricas - Ciclo de referencia'
);

with demo_cycles as (
  select cycle.id as cycle_id, cycle.farm_id, cycle.shed_id,
    item.id as item_id,
    row_number() over (order by farm.name, shed.name) as sequence_number
  from public.flock_cycles cycle
  join public.farms farm on farm.id = cycle.farm_id
  join public.organizations organization on organization.id = farm.organization_id
  join public.sheds shed on shed.id = cycle.shed_id
  join public.farm_inventory_items item
    on item.farm_id = farm.id
    and item.name = 'Concentrado crecimiento'
  where lower(organization.name) = lower('prueba 5')
    and organization.archived_at is null
    and cycle.name = 'DEMO Metricas - Ciclo de referencia'
    and cycle.status = 'active'
)
insert into public.reports (
  farm_id, shed_id, created_by, action_label, report_type, notes,
  created_at, client_uuid, operational_data
)
select demo.farm_id, demo.shed_id, auth.uid(),
  'Suministro de alimento / concentrado: 65 kg',
  'ok',
  'DEMO PRUEBA 5 - consumo de alimento',
  now() - (demo.sequence_number % 7) * interval '1 day',
  gen_random_uuid(),
  jsonb_build_object(
    'type', 'feed',
    'cycle_id', demo.cycle_id,
    'inventory_item_id', demo.item_id,
    'quantity', 65
  )
from demo_cycles demo
where not exists (
  select 1
  from public.reports existing
  where existing.shed_id = demo.shed_id
    and existing.notes = 'DEMO PRUEBA 5 - consumo de alimento'
);

with demo_cycles as (
  select cycle.id as cycle_id, cycle.farm_id, cycle.shed_id,
    row_number() over (order by farm.name, shed.name) as sequence_number
  from public.flock_cycles cycle
  join public.farms farm on farm.id = cycle.farm_id
  join public.organizations organization on organization.id = farm.organization_id
  join public.sheds shed on shed.id = cycle.shed_id
  where lower(organization.name) = lower('prueba 5')
    and organization.archived_at is null
    and cycle.name = 'DEMO Metricas - Ciclo de referencia'
    and cycle.status = 'active'
)
insert into public.reports (
  farm_id, shed_id, created_by, action_label, report_type, notes,
  created_at, client_uuid, operational_data
)
select demo.farm_id, demo.shed_id, auth.uid(),
  'Retiro y conteo de mortalidad: 3 aves',
  'alert',
  'DEMO PRUEBA 5 - mortalidad de ejemplo',
  now() - (demo.sequence_number % 7) * interval '1 day',
  gen_random_uuid(),
  jsonb_build_object(
    'type', 'mortality',
    'cycle_id', demo.cycle_id,
    'quantity', 3
  )
from demo_cycles demo
where not exists (
  select 1
  from public.reports existing
  where existing.shed_id = demo.shed_id
    and existing.notes = 'DEMO PRUEBA 5 - mortalidad de ejemplo'
);

with demo_cycles as (
  select cycle.farm_id, cycle.shed_id,
    row_number() over (order by farm.name, shed.name) as sequence_number
  from public.flock_cycles cycle
  join public.farms farm on farm.id = cycle.farm_id
  join public.organizations organization on organization.id = farm.organization_id
  join public.sheds shed on shed.id = cycle.shed_id
  where lower(organization.name) = lower('prueba 5')
    and organization.archived_at is null
    and cycle.name = 'DEMO Metricas - Ciclo de referencia'
    and cycle.status = 'active'
)
insert into public.reports (
  farm_id, shed_id, created_by, action_label, report_type, notes, created_at, client_uuid
)
select demo.farm_id, demo.shed_id, auth.uid(),
  'Vacunación de lote completada',
  'ok',
  'DEMO PRUEBA 5 - vacunacion de ejemplo',
  now() - (demo.sequence_number % 7) * interval '1 day',
  gen_random_uuid()
from demo_cycles demo
where not exists (
  select 1
  from public.reports existing
  where existing.shed_id = demo.shed_id
    and existing.notes = 'DEMO PRUEBA 5 - vacunacion de ejemplo'
);

commit;
