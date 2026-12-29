// Decide si quien llama puede alterar la cuenta o las asignaciones de otra persona.
// Cambiar el correo de una cuenta equivale a controlarla (basta pedir "recuperar contraseña").

export interface AccountScope {
  isPlatformAdmin: boolean;
  organizationRoles: { organization_id: string; role: string }[];
  farmMemberships: { farm_id: string; role: string; organization_id: string }[];
}

export interface CallerScope {
  isPlatformAdmin: boolean;
  isOrganizationAdmin: boolean;
  organizationId: string;
  adminFarmIds: string[];
}

export function canControlAccount(caller: CallerScope, target: AccountScope): boolean {
  if (caller.isPlatformAdmin) return true;
  if (target.isPlatformAdmin) return false;
  if (target.organizationRoles.some((item) =>
    item.role === "organization_admin" || item.organization_id !== caller.organizationId)) return false;
  if (caller.isOrganizationAdmin) {
    return target.farmMemberships.every((item) => item.organization_id === caller.organizationId);
  }
  return target.farmMemberships.every((item) =>
    item.role !== "farm_admin" && caller.adminFarmIds.includes(item.farm_id));
}

// deno-lint-ignore no-explicit-any
export async function loadAccountScope(admin: any, userId: string): Promise<AccountScope> {
  const [platform, organizations, farms] = await Promise.all([
    admin.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle(),
    admin.from("organization_members").select("organization_id, role").eq("user_id", userId),
    admin.from("farm_members").select("farm_id, role, farms(organization_id)").eq("user_id", userId),
  ]);
  const error = platform.error ?? organizations.error ?? farms.error;
  if (error) throw error;
  return {
    isPlatformAdmin: Boolean(platform.data),
    organizationRoles: organizations.data ?? [],
    // deno-lint-ignore no-explicit-any
    farmMemberships: (farms.data ?? []).map((item: any) => ({
      farm_id: item.farm_id,
      role: item.role,
      organization_id: item.farms?.organization_id ?? "",
    })),
  };
}

// deno-lint-ignore no-explicit-any
export async function loadAdminFarmIds(admin: any, userId: string): Promise<string[]> {
  const { data, error } = await admin.from("farm_members")
    .select("farm_id").eq("user_id", userId).eq("role", "farm_admin");
  if (error) throw error;
  return (data ?? []).map((item: { farm_id: string }) => item.farm_id);
}
