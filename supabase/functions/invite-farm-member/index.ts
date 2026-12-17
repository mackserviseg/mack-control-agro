import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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
    const fullName = String(body.fullName ?? "").trim();
    const email = String(body.email ?? "").trim().toLowerCase();
    const role = String(body.role ?? "");
    if (!farmId || !fullName || fullName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !allowedRoles.has(role)) {
      return Response.json({ error: "Invalid member details." }, { status: 400, headers: corsHeaders });
    }

    const callerId = authData.user.id;
    const [platformAdminResult, farmResult] = await Promise.all([
      admin.from("platform_admins").select("user_id").eq("user_id", callerId).maybeSingle(),
      admin.from("farms").select("id, plan_tier, enabled_roles").eq("id", farmId).maybeSingle(),
    ]);
    if (platformAdminResult.error) throw platformAdminResult.error;
    if (farmResult.error) throw farmResult.error;
    const platformAdmin = platformAdminResult.data;
    const farm = farmResult.data;
    if (!farm) {
      return Response.json({ error: "Farm not found." }, { status: 404, headers: corsHeaders });
    }
    const isPlatformAdmin = Boolean(platformAdmin);
    if (!isPlatformAdmin) {
      const { data: membership, error: membershipError } = await admin.from("farm_members")
        .select("role").eq("farm_id", farmId).eq("user_id", callerId).maybeSingle();
      if (membershipError) throw membershipError;
      if (membership?.role !== "farm_admin") {
        return Response.json({ error: "You cannot manage members in this farm." }, { status: 403, headers: corsHeaders });
      }
    }
    if (role === "farm_admin" && !isPlatformAdmin) {
      return Response.json({ error: "Only a platform administrator can create farm administrators." }, { status: 403, headers: corsHeaders });
    }
    if (role !== "farm_admin" && farm.enabled_roles?.[role] !== true) {
      return Response.json({ error: "This role is disabled by the farm plan." }, { status: 403, headers: corsHeaders });
    }
    if (role === "farm_admin") {
      const { count, error: countError } = await admin.from("farm_members")
        .select("user_id", { count: "exact", head: true })
        .eq("farm_id", farmId).eq("role", "farm_admin");
      if (countError) throw countError;
      if ((count ?? 0) >= 3) {
        return Response.json({ error: "This farm already has three administrators." }, { status: 409, headers: corsHeaders });
      }
    }

    const appUrl = Deno.env.get("APP_URL") ?? "https://mackserviseg.github.io/mack-control-agro/";
    const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName },
      redirectTo: appUrl,
    });
    if (inviteError) throw inviteError;
    if (!inviteData.user) throw new Error("Supabase did not return the invited user.");

    const { error: memberError } = await admin.from("farm_members").insert({
      farm_id: farmId,
      user_id: inviteData.user.id,
      role,
    });
    if (memberError) {
      console.error("Invitation sent but farm membership could not be created:", memberError);
      return Response.json({
        error: `Invitation sent, but farm assignment failed: ${memberError.message}`,
      }, { status: 500, headers: corsHeaders });
    }

    return Response.json({ email, userId: inviteData.user.id }, { headers: corsHeaders });
  } catch (error) {
    console.error("invite-farm-member failed:", error);
    return Response.json({
      error: error instanceof Error ? error.message : "Unexpected invitation error.",
    }, { status: 500, headers: corsHeaders });
  }
});
