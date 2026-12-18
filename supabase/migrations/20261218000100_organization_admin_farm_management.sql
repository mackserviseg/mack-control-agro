begin;

create policy "organizations_update_organization_admins"
on public.organizations for update to authenticated
using (public.is_organization_admin(id))
with check (public.is_organization_admin(id));

create policy "farms_manage_organization_admins"
on public.farms for update to authenticated
using (public.is_organization_admin(organization_id))
with check (public.is_organization_admin(organization_id));

create policy "farms_delete_organization_admins"
on public.farms for delete to authenticated
using (public.is_organization_admin(organization_id));

commit;
