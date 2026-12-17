begin;

insert into public.organizations (slug, name)
values ('avicola-prueba-1', 'Avicola Prueba 1')
on conflict (slug) do nothing;

insert into public.farms (organization_id, name, city, plan_tier, enabled_roles)
select
  id,
  'granja prueba 1',
  '',
  'starter',
  '{
    "vigilante": true,
    "galponero": false,
    "aux_galpon": false,
    "mantenimiento": false,
    "aux_mantenimiento": false,
    "veterinario": false,
    "agronomo": false,
    "vacunador": false,
    "personalizado": false
  }'::jsonb
from public.organizations
where slug = 'avicola-prueba-1'
on conflict (organization_id, name) do nothing;

insert into public.sheds (farm_id, name)
select farm.id, 'galpon prueba 1'
from public.farms farm
join public.organizations organization on organization.id = farm.organization_id
where organization.slug = 'avicola-prueba-1'
  and farm.name = 'granja prueba 1'
on conflict (farm_id, name) do nothing;

commit;
