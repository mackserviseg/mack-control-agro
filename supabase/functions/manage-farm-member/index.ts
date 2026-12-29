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
    const farmId = String(body.farmId ?? "");
    const userId = String(body.userId ?? "");
    const fullName = String(body.fullName ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const role = String(body.role ?? "");
    const customRoleId = role === "personalizado" ? String(body.customRoleId ?? "") : null;
    if (!farmId || !userId || !fullName || fullName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !allowedRoles.has(role) ||
      (role === "personalizado" && !customRoleId)) {
      return Response.json({ error: "Invalid member details." }, { status: 400, headers: corsHeaders });
    }

    const callerId = authData.user.id;
    const [platformAdminResult, farmResult, membershipResult] = await Promise.all([
      admin.from("platform_admins").select("user_id").eq("user_id", callerId).maybeSingle(),
      admin.from("farms").select("id, organization_id, enabled_roles").eq("id", farmId).maybeSingle(),
      admin.from("farm_members").select("role").eq("farm_id", farmId).eq("user_id", userId).maybeSingle(),
    ]);
    if (platformAdminResult.error) throw platformAdminResult.error;
    if (farmResult.error) throw farmResult.error;
    if (membershipResult.error) throw membershipResult.error;
    const farm = farmResult.data;
    const membership = membershipResult.data;
    if (!farm || !membership) {
      return Response.json({ error: "Farm member not found." }, { status: 404, headers: corsHeaders });
    }

    const isPlatformAdmin = Boolean(platformAdminResult.data);
    const { data: organizationAdmin, error: organizationAdminError } = await admin.from("organization_members")
      .select("organization_id").eq("organization_id", farm.organization_id)
      .eq("user_id", callerId).eq("role", "organization_admin").maybeSingle();
    if (organizationAdminError) throw organizationAdminError;
    const canManageOrganization = isPlatformAdmin || Boolean(organizationAdmin);
    if (body.canManageInventory !== undefined &&
      typeof body.canManageInventory !== "boolean") {
      return Response.json({ error: "Inventory permission must be a boolean." }, { status: 400, headers: corsHeaders });
    }
    if (body.canManageInventory !== undefined && !canManageOrganization) {
      return Response.json({ error: "Only a platform or organization administrator can change inventory permissions." }, { status: 403, headers: corsHeaders });
    }

    if (!canManageOrganization) {
      const { data: callerMembership, error: callerMembershipError } = await admin.from("farm_members")
        .select("role").eq("farm_id", farmId).eq("user_id", callerId).maybeSingle();
      if (callerMembershipError) throw callerMembershipError;
      if (callerMembership?.role !== "farm_admin") {
        return Response.json({ error: "You cannot manage members in this farm." }, { status: 403, headers: corsHeaders });
      }
      if (userId === callerId && role !== membership.role) {
        return Response.json({ error: "You cannot change your own farm role." }, { status: 403, headers: corsHeaders });
      }
      if (userId !== callerId && membership.role === "farm_admin") {
        return Response.json({ error: "Only an organization administrator can modify another farm administrator." }, { status: 403, headers: corsHeaders });
      }
    }
    if (role === "farm_admin" && !canManageOrganization && membership.role !== "farm_admin") {
      return Response.json({ error: "Only an organization administrator can assign farm administrator access." }, { status: 403, headers: corsHeaders });
    }
    if (role !== "farm_admin" && farm.enabled_roles?.[role] !== true) {
      return Response.json({ error: "This role is disabled by the farm plan." }, { status: 403, headers: corsHeaders });
    }
    if (customRoleId) {
      const { data: customRole, error: customRoleError } = await admin.from("custom_roles")
        .select("id, organization_id").eq("id", customRoleId).maybeSingle();
      if (customRoleError) throw customRoleError;
      if (!customRole || customRole.organization_id !== farm.organization_id) {
        return Response.json({ error: "The custom role does not belong to this organization." }, { status: 400, headers: corsHeaders });
      }
    }

    const { data: targetAuthData, error: targetAuthError } = await admin.auth.admin.getUserById(userId);
    if (targetAuthError || !targetAuthData.user) {
      throw targetAuthError ?? new Error("Member account was not found.");
    }

    const emailChanged = email !== (targetAuthData.user.email ?? "").toLowerCase();
    if (emailChanged && userId !== callerId) {
      const allowed = canControlAccount({
        isPlatformAdmin,
        isOrganizationAdmin: Boolean(organizationAdmin),
        organizationId: farm.organization_id,
        adminFarmIds: canManageOrganization ? [] : await loadAdminFarmIds(admin, callerId),
      }, await loadAccountScope(admin, userId));
      if (!allowed) {
        return Response.json({
          error: "You cannot change the email of this account because it has access beyond your administration.",
        }, { status: 403, headers: corsHeaders });
      }
    }

    const { error: authUpdateError } = await admin.auth.admin.updateUserById(userId, {
      email,
      user_metadata: { ...targetAuthData.user.user_metadata, full_name: fullName },
    });
    if (authUpdateError) throw authUpdateError;

    const { error: profileError } = await admin.from("profiles")
      .update({ email, full_name: fullName, updated_at: new Date().toISOString() })
      .eq("id", userId);
    if (profileError) throw profileError;

    const update: Record<string, unknown> = {
      role,
      custom_role_id: customRoleId,
    };
    if (typeof body.canManageInventory === "boolean") {
      update.can_manage_inventory = body.canManageInventory;
    }
    if (role === "farm_admin") update.all_sheds = true;
    const { error: roleError } = await admin.from("farm_members")
      .update(update).eq("farm_id", farmId).eq("user_id", userId);
    if (roleError) throw roleError;
    if (role === "farm_admin") {
      const { error: shedScopeError } = await admin.from("farm_member_sheds")
        .delete().eq("farm_id", farmId).eq("user_id", userId);
      if (shedScopeError) throw shedScopeError;
    }

    return Response.json({
      userId,
      fullName,
      email,
      role,
      customRoleId,
      ...(typeof body.canManageInventory === "boolean"
        ? { canManageInventory: body.canManageInventory }
        : {}),
    }, { headers: corsHeaders });
  } catch (error) {
    console.error("manage-farm-member failed:", error);
    return Response.json({
      error: error instanceof Error ? error.message : "Unexpected member update error.",
    }, { status: 500, headers: corsHeaders });
  }
});
