begin;

update public.custom_roles role
set capabilities = coalesce((
  select array_agg(capability.capability order by capability.position)
  from unnest(role.capabilities) with ordinality as capability(capability, position)
  where capability.capability = any(array[
    'vigilante.0',
    'vigilante.1',
    'vigilante.2'
  ]::text[])
), '{}'::text[])
where not (role.capabilities <@ array[
  'vigilante.0',
  'vigilante.1',
  'vigilante.2'
]::text[]);

alter table public.custom_roles
  drop constraint custom_roles_capabilities_check,
  add constraint custom_roles_security_capabilities_check
    check (capabilities <@ array[
      'vigilante.0',
      'vigilante.1',
      'vigilante.2'
    ]::text[]);

commit;
