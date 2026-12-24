begin;

create or replace function public.protect_subscription_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'organizations' then
    if auth.uid() is not null and not public.is_platform_admin()
      and new.max_farms is distinct from old.max_farms then
      raise exception using errcode = '42501',
        message = 'Only a platform administrator can change the paid farm quota.';
    end if;

    if new.max_farms < (
      select count(*)::integer
      from public.farms farm
      where farm.organization_id = new.id
        and farm.archived_at is null
    ) then
      raise exception using errcode = '23514',
        message = 'The paid farm quota cannot be lower than the number of active farms.';
    end if;
  elsif tg_table_name = 'farms' then
    if auth.uid() is not null and not public.is_platform_admin()
      and (
        new.plan_tier is distinct from old.plan_tier
        or new.enabled_roles is distinct from old.enabled_roles
      ) then
      raise exception using errcode = '42501',
        message = 'Only a platform administrator can change a farm subscription or its roles.';
    end if;
  end if;
  return new;
end;
$$;

alter table public.flock_cycles
  drop constraint flock_cycles_breed_code_check,
  add constraint flock_cycles_breed_code_check
    check (breed_code in ('ROSS_308', 'COBB_500', 'OTHER')),
  add column area_m2 numeric
    check (area_m2 is null or area_m2 > 0),
  add column closure_data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(closure_data) = 'object');

alter table public.flock_events
  drop constraint flock_events_event_type_check,
  add constraint flock_events_event_type_check
    check (event_type in ('FEED', 'MORTALITY', 'EXIT', 'DISCARD'));

drop function if exists public.close_flock_cycle(uuid);

create or replace function public.close_flock_cycle(
  target_cycle_id uuid,
  closing_data jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cycle_row public.flock_cycles%rowtype;
  remaining_birds integer;
  discarded_birds integer := 0;
  dispatched_input integer;
  dispatched_birds integer;
  unexplained_birds integer;
  stored_closing_data jsonb;
  field_name text;
  field_value numeric;
  integer_fields text[] := array[
    'discarded_birds',
    'dispatched_birds',
    'sanitation_days',
    'lona_bags_received',
    'lona_bags_returned',
    'empty_lonas_count',
    'strips_count',
    'vaccine_doses'
  ];
  numeric_fields text[] := array[
    'average_final_weight_kg',
    'total_live_weight_kg',
    'medication_cost_cop'
  ];
  text_fields text[] := array[
    'supervisor_signature',
    'veterinarian_signature',
    'management_signature'
  ];
begin
  if closing_data is null or jsonb_typeof(closing_data) is distinct from 'object' then
    raise exception using errcode = '22023',
      message = 'CLOSING_DATA_INVALID: Los datos del cierre deben tener un formato válido.';
  end if;

  select cycle.*
  into cycle_row
  from public.flock_cycles cycle
  where cycle.id = target_cycle_id
  for update;

  if not found then
    raise exception using errcode = '23503',
      message = 'FLOCK_CYCLE_NOT_FOUND: No se encontró el lote.';
  end if;
  if not public.is_farm_admin(cycle_row.farm_id) then
    raise exception using errcode = '42501',
      message = 'Only a farm administrator can close this flock cycle.';
  end if;
  if cycle_row.status <> 'active' then
    raise exception using errcode = '23514',
      message = 'FLOCK_CYCLE_ALREADY_CLOSED: Este lote ya está cerrado.';
  end if;

  foreach field_name in array integer_fields || numeric_fields loop
    if closing_data ? field_name and closing_data -> field_name <> 'null'::jsonb then
      if jsonb_typeof(closing_data -> field_name) is distinct from 'number' then
        raise exception using errcode = '22023',
          message = 'CLOSING_DATA_INVALID: Revisa las cantidades y pesos del cierre.';
      end if;
      field_value := (closing_data ->> field_name)::numeric;
      if field_value < 0 or (
        field_name = any(integer_fields) and field_value <> trunc(field_value)
      ) then
        raise exception using errcode = '22023',
          message = 'CLOSING_DATA_INVALID: Las cantidades deben ser enteras y los valores no pueden ser negativos.';
      end if;
      if field_name = any(array['average_final_weight_kg', 'total_live_weight_kg'])
        and field_value = 0 then
        raise exception using errcode = '22023',
          message = 'CLOSING_DATA_INVALID: El peso debe ser mayor que cero.';
      end if;
    end if;
  end loop;

  foreach field_name in array text_fields loop
    if closing_data ? field_name
      and char_length(coalesce(closing_data ->> field_name, '')) > 120 then
      raise exception using errcode = '22023',
        message = 'CLOSING_DATA_INVALID: Cada nombre de firma debe tener menos de 120 caracteres.';
    end if;
  end loop;

  if closing_data ? 'discarded_birds'
    and closing_data -> 'discarded_birds' <> 'null'::jsonb then
    discarded_birds := (closing_data ->> 'discarded_birds')::integer;
  end if;
  if closing_data ? 'dispatched_birds'
    and closing_data -> 'dispatched_birds' <> 'null'::jsonb then
    dispatched_input := (closing_data ->> 'dispatched_birds')::integer;
  end if;

  remaining_birds := public.current_flock_population(target_cycle_id);
  if remaining_birds is null then
    raise exception using errcode = '42501',
      message = 'No tienes acceso a este lote.';
  end if;
  if discarded_birds > remaining_birds then
    raise exception using errcode = '23514',
      message = 'DISCARDS_EXCEED_POPULATION: Los descartes superan las aves que quedan en el lote.';
  end if;

  if dispatched_input is null then
    dispatched_birds := remaining_birds - discarded_birds;
  else
    dispatched_birds := dispatched_input;
  end if;
  if dispatched_birds > remaining_birds - discarded_birds then
    raise exception using errcode = '23514',
      message = 'DISPATCH_EXCEEDS_POPULATION: Las aves despachadas y descartadas superan las aves disponibles.';
  end if;

  unexplained_birds := remaining_birds - discarded_birds - dispatched_birds;
  stored_closing_data := closing_data || jsonb_build_object(
    'dispatched_birds_recorded', dispatched_input is not null,
    'estimated_dispatched_birds', dispatched_birds,
    'unexplained_birds', case
      when dispatched_input is null then null
      else unexplained_birds
    end
  );

  if discarded_birds > 0 then
    insert into public.flock_events (
      cycle_id, farm_id, shed_id, event_type, quantity,
      unit, metadata, created_by
    ) values (
      cycle_row.id, cycle_row.farm_id, cycle_row.shed_id, 'DISCARD',
      discarded_birds, 'aves', jsonb_build_object('source', 'cycle_closure'), auth.uid()
    );
  end if;

  if dispatched_birds > 0 then
    insert into public.flock_events (
      cycle_id, farm_id, shed_id, event_type, quantity,
      unit, metadata, created_by
    ) values (
      cycle_row.id, cycle_row.farm_id, cycle_row.shed_id, 'EXIT',
      dispatched_birds, 'aves', jsonb_build_object('source', 'cycle_closure'), auth.uid()
    );
  end if;

  update public.flock_cycles
  set status = 'closed',
      closed_at = now(),
      closure_data = stored_closing_data
  where id = target_cycle_id;

  return dispatched_birds;
end;
$$;

revoke all on function public.close_flock_cycle(uuid, jsonb)
  from public, anon;
grant execute on function public.close_flock_cycle(uuid, jsonb)
  to authenticated;

commit;
