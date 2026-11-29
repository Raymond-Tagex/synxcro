import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { findUserByEmail, resolveAccess, simpleRoleFor, type IamUser } from "./iam";

type Access = NonNullable<Awaited<ReturnType<typeof resolveAccess>>>;

/** Write the member's Tagex Access Levels into SYNxCRO (server only, bypasses RLS on purpose). */
export async function syncMembership(userId: string, companyId: string, user: IamUser, access: Access) {
  const admin = createAdminClient();
  const row = {
    company_id: companyId,
    user_id: userId,
    role: simpleRoleFor(access),
    full_name: user.fields["Full Name"] || null,
    source: "tagex_iam",
    role_label: access.roleName,
    permissions: access.permissions,
    can_manage_users: access.canManageUsers,
    flags: access.flags,
    iam_record_id: user.id,
    iam_synced_at: new Date().toISOString(),
  };
  const { error } = await admin.from("memberships").upsert(row, { onConflict: "company_id,user_id" });
  if (error) throw new Error(error.message);
}

/** Remove every right from a member whose Tagex account is gone, inactive or has no role. */
export async function revokeMembership(userId: string, companyId: string) {
  const admin = createAdminClient();
  await admin
    .from("memberships")
    .update({ permissions: {}, can_manage_users: false, role: "viewer", iam_synced_at: new Date().toISOString() })
    .eq("company_id", companyId)
    .eq("user_id", userId);
}

/** Re-read the user from Tagex. Returns false when they may no longer use SYNxCRO. */
export async function refreshFromIam(userId: string, companyId: string, email: string) {
  const user = await findUserByEmail(email);
  const access = user && user.fields.Status === "Active" ? await resolveAccess(user) : null;
  if (!user || !access) {
    await revokeMembership(userId, companyId);
    return false;
  }
  await syncMembership(userId, companyId, user, access);
  return true;
}

export async function audit(e: { email?: string; companyId?: string | null; action: string; result: string; reason?: string; ip?: string | null }) {
  try {
    await createAdminClient().from("auth_events").insert({
      email: e.email ?? null,
      company_id: e.companyId ?? null,
      action: e.action,
      result: e.result,
      reason: e.reason ?? null,
      ip: e.ip ?? null,
    });
  } catch {
    // auditing must never block sign-in
  }
}
