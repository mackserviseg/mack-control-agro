-- Las Edge Functions usan service_role en el servidor. Estos permisos no se
-- conceden a anon ni authenticated y no modifican roles de negocio.
grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.platform_admins,
  public.farms,
  public.organization_members,
  public.farm_members,
  public.profiles,
  public.custom_roles,
  public.sheds,
  public.farm_member_sheds
to service_role;

grant execute on function public.apply_user_farm_access(uuid, uuid, jsonb)
  to service_role;
grant execute on function public.apply_user_inventory_permissions(uuid, jsonb)
  to service_role;
