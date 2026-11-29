import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { combineRoles, effectivePermissions, type Role } from "@/lib/tagex/permissions";

export type LevelRow = {
  id: string;
  name: string;
  permissions: any;
  can_manage_users: boolean;
  can_edit_permissions: boolean;
  can_delete_records: boolean;
  can_export_data: boolean;
  can_view_restricted: boolean;
  approval_limit: number;
  default_scope: string | null;
  active: boolean;
};

/** A level in the shape the (ported) Tagex engine expects. */
function asRole(l: LevelRow): Role {
  return {
    id: l.id,
    "Role Name": l.name,
    Permissions: JSON.stringify(l.permissions ?? {}),
    Active: l.active,
    "Can Manage Users": l.can_manage_users,
    "Can Edit Permissions": l.can_edit_permissions,
    "Can Delete Records": l.can_delete_records,
    "Can Export Data": l.can_export_data,
    "Can View Restricted Documents": l.can_view_restricted,
    "Approval Limit (R)": Number(l.approval_limit) || 0,
    ...(l.default_scope ? { "Default Record Scope": l.default_scope } : {}),
  };
}

/** Everything a person may do, merged across their 1 to 5 Access Levels exactly as Tagex merges them. */
export function accessFor(person: any, levels: LevelRow[]) {
  const role = combineRoles(levels.map(asRole));
  if (!role || role.Active === false) return null;
  return {
    roleName: String(role["Role Name"] || ""),
    canManageUsers: role["Can Manage Users"] === true,
    permissions: effectivePermissions(role.Permissions, person.permission_overrides),
    flags: {
      canEditPermissions: role["Can Edit Permissions"] === true,
      canDeleteRecords: role["Can Delete Records"] === true,
      canExportData: role["Can Export Data"] === true,
      canViewRestricted: role["Can View Restricted Documents"] === true && person.can_view_restricted === true,
      approvalLimit: Number(role["Approval Limit (R)"]) || 0,
      defaultScope: role["Default Record Scope"] ?? null,
    },
  };
}

export async function loadPerson(personId: string) {
  const admin = createAdminClient();
  const { data: person } = await admin.from("people").select("*").eq("id", personId).maybeSingle();
  if (!person) return null;
  const { data: links } = await admin.from("person_levels").select("access_levels(*)").eq("person_id", personId);
  const levels = ((links ?? []) as any[]).map((l) => (Array.isArray(l.access_levels) ? l.access_levels[0] : l.access_levels)).filter(Boolean) as LevelRow[];
  return { person, levels };
}

/** Bring a person's SYNxCRO membership in line with their directory record. Safe to call any time. */
export async function syncPerson(personId: string) {
  const admin = createAdminClient();
  const loaded = await loadPerson(personId);
  if (!loaded || !loaded.person.auth_user_id) return;
  const { person, levels } = loaded;
  const access = person.status === "Active" ? accessFor(person, levels) : null;
  const blocked = !access || person.must_change_password;
  await admin.from("memberships").upsert(
    {
      company_id: person.company_id,
      user_id: person.auth_user_id,
      role: access?.canManageUsers && !blocked ? "owner" : blocked ? "viewer" : "office",
      full_name: person.full_name,
      source: "directory",
      role_label: access?.roleName ?? "No access",
      permissions: blocked ? {} : access!.permissions,
      can_manage_users: !blocked && access!.canManageUsers,
      flags: access?.flags ?? {},
      iam_synced_at: new Date().toISOString(),
    },
    { onConflict: "company_id,user_id" },
  );
}

export async function syncLevelHolders(levelId: string) {
  const admin = createAdminClient();
  const { data } = await admin.from("person_levels").select("person_id").eq("level_id", levelId);
  for (const row of data ?? []) await syncPerson(row.person_id);
}

/** Active people who would still be able to manage users. Used so the last Admin can never be locked out. */
export async function activeAdminCount(companyId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("person_levels")
    .select("person_id, people!inner(status, company_id), access_levels!inner(can_manage_users, active)")
    .eq("people.company_id", companyId)
    .eq("people.status", "Active")
    .eq("access_levels.can_manage_users", true)
    .eq("access_levels.active", true);
  return new Set((data ?? []).map((r: any) => r.person_id)).size;
}
