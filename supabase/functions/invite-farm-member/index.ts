import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { canControlAccount, loadAccountScope, loadAdminFarmIds } from "../_shared/account-policy.ts";

const allowedRoles = new Set([
  "farm_admin",
  "vigilante",
  "galponero",
  "aux_galpon",
  "mantenimiento",
  "aux_mantenimiento",
  "veterinario",
  "agronomo",
  "vacunador",
  "personalizado",
]);

const allowedOrigins = (Deno.env.get("APP_ALLOWED_ORIGINS") ??
  "https://mackserviseg.github.io,http://localhost:8765,http://127.0.0.1:8765").split(",");

Deno.serve(async (request) => {
  const origin = request.headers.get("origin") ?? "";
  const corsHeaders = {
    "Access-Control-Allow-Origin": allowedOrigins.includes(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };

  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: corsHeaders });
  }

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new Error("Supabase function secrets are not configured.");

    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) {
      return Response.json({ error: "Authentication required." }, { status: 401, headers: corsHeaders });
    }

    const admin = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) {
      return Response.json({ error: "Invalid session." }, { status: 401, headers: corsHeaders });
    }

    const body = await request.json();
    const organizationId = String(body.organizationId ?? "");
    const existingUserId = body.existingUserId ? String(body.existingUserId) : "";
    const fullName = String(body.fullName ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const role = String(body.role ?? "");
    if (!organizationId || !fullName || fullName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json({ error: "Invalid member details." }, { status: 400, headers: corsHeaders });
    }
    if (body.canManageInventory !== undefined &&
      typeof body.canManageInventory !== "boolean") {
      return Response.json({ error: "Inventory permission must be a boolean." }, { status: 400, headers: corsHeaders });
    }

    const callerId = authData.user.id;
    const { data: platformAdmin, error: platformError } = await admin.from("platform_admins")
      .select("user_id").eq("user_id", callerId).maybeSingle();
    if (platformError) throw platformError;
    const isPlatformAdmin = Boolean(platformAdmin);

    if (role === "organization_admin") {
      if (!isPlatformAdmin) {
        return Response.json({ error: "Only a platform administrator can create an organization administrator." }, { status: 403, headers: corsHeaders });
      }
      const { data: organization, error: organizationError } = await admin.from("organizations")
        .select("id").eq("id", organizationId).maybeSingle();
      if (organizationError) throw organizationError;
      if (!organization) {
        return Response.json({ error: "Organization not found." }, { status: 404, headers: corsHeaders });
      }
      const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
        redirectTo: Deno.env.get("APP_URL") ?? "https://mackserviseg.github.io/mack-control-agro/",
      });
      if (inviteError) throw inviteError;
      if (!inviteData.user) throw new Error("Supabase did not return the invited user.");

      const { error: memberError } = await admin.from("organization_members").upsert({
        organization_id: organizationId,
        user_id: inviteData.user.id,
        role: "organization_admin",
      });
      if (memberError) {
        console.error("Invitation sent but organization assignment failed:", memberError);
        return Response.json({
          error: `Invitation sent, but organization assignment failed: ${memberError.message}`,
        }, { status: 500, headers: corsHeaders });
      }
      return Response.json({ email, userId: inviteData.user.id }, { headers: corsHeaders });
    }

    const assignments = Array.isArray(body.assignments) ? body.assignments : [];
    if (!allowedRoles.has(role) || assignments.length < 1 || assignments.length > 30) {
      return Response.json({ error: "Invalid role or farm assignments." }, { status: 400, headers: corsHeaders });
    }

    const farmIds = [...new Set(assignments.map((item: { farmId?: unknown }) => String(item?.farmId ?? "")))];
    if (farmIds.length !== assignments.length || farmIds.some((id) => !id)) {
      return Response.json({ error: "Each farm must appear only once in the assignments." }, { status: 400, headers: corsHeaders });
    }

    const [{ data: farms, error: farmsError }, { data: orgAdmin, error: orgAdminError }] = await Promise.all([
      admin.from("farms").select("id, organization_id, name, plan_tier, enabled_roles")
        .in("id", farmIds),
      admin.from("organization_members").select("organization_id")
        .eq("organization_id", organizationId).eq("user_id", callerId)
        .eq("role", "organization_admin").maybeSingle(),
    ]);
    if (farmsError) throw farmsError;
    if (orgAdminError) throw orgAdminError;
    if (farms.length !== farmIds.length ||
      farms.some((farm) => farm.organization_id !== organizationId)) {
      return Response.json({ error: "All assigned farms must belong to this organization." }, { status: 400, headers: corsHeaders });
    }

    const canManageOrganization = isPlatformAdmin || Boolean(orgAdmin);
    const grantInventoryPermission = body.canManageInventory === true;
    if (grantInventoryPermission && !canManageOrganization) {
      return Response.json({ error: "Only a platform or organization administrator can grant inventory management." }, { status: 403, headers: corsHeaders });
    }
    if (!canManageOrganization) {
      const { data: callerMemberships, error: callerMembershipError } = await admin.from("farm_members")
        .select("farm_id, role").eq("user_id", callerId).in("farm_id", farmIds);
      if (callerMembershipError) throw callerMembershipError;
      if (callerMemberships.length !== farmIds.length ||
        callerMemberships.some((membership) => membership.role !== "farm_admin")) {
        return Response.json({ error: "You cannot manage members in all selected farms." }, { status: 403, headers: corsHeaders });
      }
    }

    if (role === "farm_admin" && !canManageOrganization) {
      return Response.json({ error: "Only an organization administrator can assign farm administrator access." }, { status: 403, headers: corsHeaders });
    }

    const customRoleId = role === "personalizado" ? String(body.customRoleId ?? "") : "";
    if (role === "personalizado" && !customRoleId) {
      return Response.json({ error: "Choose a custom role for this profile." }, { status: 400, headers: corsHeaders });
    }
    if (customRoleId) {
      const { data: customRole, error: customRoleError } = await admin.from("custom_roles")
        .select("id, organization_id").eq("id", customRoleId).maybeSingle();
      if (customRoleError) throw customRoleError;
      if (!customRole || customRole.organization_id !== organizationId) {
        return Response.json({ error: "The selected custom role does not belong to this organization." }, { status: 400, headers: corsHeaders });
      }
    }

    const normalizedAssignments = [];
    for (const assignment of assignments) {
      const farm = farms.find((item) => item.id === assignment.farmId);
      if (!farm) throw new Error("An assigned farm could not be validated.");
      if (role !== "farm_admin" && farm.enabled_roles?.[role] !== true) {
        return Response.json({ error: `The selected role is disabled by the plan for ${farm.name ?? "a farm"}.` }, { status: 403, headers: corsHeaders });
      }
      const allSheds = role === "farm_admin" || assignment.allSheds === true;
      const shedIds = allSheds
        ? []
        : [...new Set(Array.isArray(assignment.shedIds) ? assignment.shedIds.map(String) : [])];
      if (!allSheds && !shedIds.length) {
        return Response.json({ error: "Choose at least one shed or allow access to all sheds." }, { status: 400, headers: corsHeaders });
      }
      if (!allSheds) {
        const { data: sheds, error: shedsError } = await admin.from("sheds").select("id")
          .eq("farm_id", farm.id).in("id", shedIds);
        if (shedsError) throw shedsError;
        if (sheds.length !== shedIds.length) {
          return Response.json({ error: "A selected shed does not belong to its farm." }, { status: 400, headers: corsHeaders });
        }
      }
      if (role === "farm_admin") {
        const { count, error: countError } = await admin.from("farm_members")
          .select("user_id", { count: "exact", head: true })
          .eq("farm_id", farm.id).eq("role", "farm_admin");
        if (countError) throw countError;
        if ((count ?? 0) >= 3) {
          return Response.json({ error: `The farm ${farm.name ?? ""} already has three administrators.` }, { status: 409, headers: corsHeaders });
        }
      }
      normalizedAssignments.push({
        farmId: farm.id,
        role,
        customRoleId,
        allSheds,
        shedIds,
        canManageInventory: grantInventoryPermission,
      });
    }

    // Re-invitar una cuenta pendiente reemplaza sus asignaciones dentro de la organización.
    if (!canManageOrganization) {
      const { data: existing, error: existingError } = await admin.from("profiles")
        .select("id").eq("email", email).maybeSingle();
      if (existingError) throw existingError;
      if (existing && !canControlAccount({
        isPlatformAdmin: false,
        isOrganizationAdmin: false,
        organizationId,
        adminFarmIds: await loadAdminFarmIds(admin, callerId),
      }, await loadAccountScope(admin, existing.id))) {
        return Response.json({
          error: "This email already has access beyond your farms. Ask an organization administrator to assign it.",
        }, { status: 403, headers: corsHeaders });
      }
    }

    let targetUserId = existingUserId;
    if (existingUserId) {
      const { data: existingAuthData, error: existingAuthError } =
        await admin.auth.admin.getUserById(existingUserId);
      if (existingAuthError || !existingAuthData.user) {
        return Response.json({ error: "The selected account was not found." }, { status: 404, headers: corsHeaders });
      }
      if ((existingAuthData.user.email ?? "").toLowerCase() !== email) {
        return Response.json({ error: "The selected account email does not match." }, { status: 400, headers: corsHeaders });
      }
    } else {
      const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
        redirectTo: Deno.env.get("APP_URL") ?? "https://mackserviseg.github.io/mack-control-agro/",
      });
      if (inviteError) throw inviteError;
      if (!inviteData.user) throw new Error("Supabase did not return the invited user.");
      targetUserId = inviteData.user.id;
    }

    let rpcAssignments = normalizedAssignments;
    if (existingUserId) {
      const [{ data: existingMemberships, error: existingMembershipError },
        { data: existingShedScopes, error: existingShedScopeError },
        { data: organizationFarms, error: organizationFarmsError }] = await Promise.all([
        admin.from("farm_members")
          .select("farm_id, role, custom_role_id, all_sheds, can_manage_inventory")
          .eq("user_id", existingUserId),
        admin.from("farm_member_sheds")
          .select("farm_id, shed_id")
          .eq("user_id", existingUserId),
        admin.from("farms")
          .select("id")
          .eq("organization_id", organizationId),
      ]);
      if (existingMembershipError) throw existingMembershipError;
      if (existingShedScopeError) throw existingShedScopeError;
      if (organizationFarmsError) throw organizationFarmsError;
      const selectedFarmIds = new Set(normalizedAssignments.map((assignment) => assignment.farmId));
      const organizationFarmIds = new Set((organizationFarms ?? []).map((farm) => farm.id));
      const shedScopes = new Map<string, string[]>();
      for (const scope of existingShedScopes ?? []) {
        const values = shedScopes.get(scope.farm_id) ?? [];
        values.push(scope.shed_id);
        shedScopes.set(scope.farm_id, values);
      }
      rpcAssignments = [
        ...(existingMemberships ?? [])
          .filter((membership) =>
            organizationFarmIds.has(membership.farm_id) && !selectedFarmIds.has(membership.farm_id))
          .map((membership) => ({
            farmId: membership.farm_id,
            role: membership.role,
            customRoleId: membership.custom_role_id,
            allSheds: membership.all_sheds === true,
            shedIds: shedScopes.get(membership.farm_id) ?? [],
            canManageInventory: membership.can_manage_inventory === true,
          })),
        ...normalizedAssignments,
      ];
    }

    const { error: assignmentError } = await admin.rpc("apply_user_farm_access", {
      target_user_id: targetUserId,
      target_organization_id: organizationId,
      assignments: rpcAssignments,
    });
    if (assignmentError) {
      console.error("Invitation sent but farm assignments failed:", assignmentError);
      return Response.json({
        error: `Invitation sent, but farm assignment failed: ${assignmentError.message}`,
      }, { status: 500, headers: corsHeaders });
    }
    const { error: inventoryPermissionError } = await admin.rpc("apply_user_inventory_permissions", {
      target_user_id: targetUserId,
      assignments: normalizedAssignments.map((assignment) => ({
        farmId: assignment.farmId,
        canManageInventory: assignment.canManageInventory,
      })),
    });
    if (inventoryPermissionError) {
      console.error("Invitation sent but inventory permissions failed:", inventoryPermissionError);
      return Response.json({
        error: `Invitation sent, but inventory permissions could not be saved: ${inventoryPermissionError.message}`,
      }, { status: 500, headers: corsHeaders });
    }

    return Response.json({ email, userId: targetUserId, existing: Boolean(existingUserId) }, { headers: corsHeaders });
  } catch (error) {
    console.error("invite-farm-member failed:", error);
    return Response.json({
      error: error instanceof Error ? error.message : "Unexpected invitation error.",
    }, { status: 500, headers: corsHeaders });
  }
});
