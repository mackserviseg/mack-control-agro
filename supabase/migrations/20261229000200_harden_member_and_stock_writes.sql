-- Altas y cambios de membresía solo pasan por las Edge Functions (service_role),
-- que validan quién puede tocar cada cuenta. El panel solo necesita leer y quitar.
revoke insert, update on public.farm_members from authenticated;

-- Un administrador de granja no puede quitar a otro; organización y plataforma sí.
create policy "farm_members_protect_farm_admins"
on public.farm_members as restrictive for delete to authenticated
using (
  role <> 'farm_admin'
  or user_id = auth.uid()
  or public.is_platform_admin()
  or public.is_organization_admin(
    (select farm.organization_id from public.farms farm where farm.id = farm_members.farm_id)
  )
);

-- El stock solo cambia mediante movimientos, para que todo faltante quede auditado.
revoke insert, update on public.farm_inventory_items from authenticated;
grant insert (farm_id, name, category, unit, stock_minimo, barcode, description, supplier)
  on public.farm_inventory_items to authenticated;
grant update (name, category, unit, stock_minimo, barcode, description, supplier)
  on public.farm_inventory_items to authenticated;

-- Funciones de trigger: no deben quedar expuestas como RPC (avisos 0028/0029 de Supabase).
-- Los triggers siguen ejecutándose: el permiso no se revisa al dispararse.
revoke execute on function
  public.enforce_custom_role_scope(),
  public.enforce_farm_membership_limits(),
  public.enforce_farm_membership_plan(),
  public.enforce_organization_farm_starter_plan(),
  public.enforce_paid_farm_quota(),
  public.enforce_report_permissions_and_geofence(),
  public.prevent_last_farm_admin_removal(),
  public.protect_subscription_fields(),
  public.set_reporter_snapshot(),
  public.sync_profile_from_auth()
from public, anon, authenticated;
