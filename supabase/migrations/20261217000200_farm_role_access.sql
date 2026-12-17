begin;

alter table public.farms
  add column if not exists enabled_roles jsonb not null default
    '{"vigilante":true,"galponero":false,"aux_galpon":false,"mantenimiento":false,"aux_mantenimiento":false,"veterinario":false,"agronomo":false,"vacunador":false,"personalizado":false}'::jsonb;

update public.farms
set enabled_roles = case plan_tier
  when 'operational' then
    '{"vigilante":true,"galponero":true,"aux_galpon":true,"mantenimiento":true,"aux_mantenimiento":true,"veterinario":false,"agronomo":false,"vacunador":false,"personalizado":false}'::jsonb
  when 'integral' then
    '{"vigilante":true,"galponero":true,"aux_galpon":true,"mantenimiento":true,"aux_mantenimiento":true,"veterinario":true,"agronomo":true,"vacunador":true,"personalizado":true}'::jsonb
  else
    '{"vigilante":true,"galponero":false,"aux_galpon":false,"mantenimiento":false,"aux_mantenimiento":false,"veterinario":false,"agronomo":false,"vacunador":false,"personalizado":false}'::jsonb
end;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'farms_enabled_roles_object'
      and conrelid = 'public.farms'::regclass
  ) then
    alter table public.farms
      add constraint farms_enabled_roles_object
      check (jsonb_typeof(enabled_roles) = 'object');
  end if;
end;
$$;

commit;
