import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { listAll } from "./iam";

/**
 * Copy the Tagex Identity & Access base into SYNxCRO's own directory. READ-ONLY on Airtable.
 * "all" updates everyone from Tagex (overwrites SYNxCRO changes); "new" only adds people and levels SYNxCRO doesn't have yet.
 */
export async function importFromTagex(companyId: string, mode: "all" | "new") {
  const admin = createAdminClient();
  const [levels, users] = await Promise.all([listAll("levels"), listAll("users")]);

  // Access Levels
  const { data: existingLevels } = await admin.from("access_levels").select("id, name, source_id").eq("company_id", companyId);
  const levelBySource = new Map<string, string>();
  for (const l of existingLevels ?? []) if (l.source_id) levelBySource.set(l.source_id, l.id);
  const levelByName = new Map<string, string>((existingLevels ?? []).map((l: any) => [l.name, l.id]));
  let levelsAdded = 0;
  for (const rec of levels) {
    const f = rec.fields;
    const name = String(f["Role Name"] || "").trim();
    if (!name) continue;
    let permissions: any = {};
    try {
      permissions = typeof f.Permissions === "string" ? JSON.parse(f.Permissions) : f.Permissions ?? {};
    } catch {
      permissions = {}; // a corrupt blob denies, as in Tagex
    }
    const row = {
      company_id: companyId,
      name,
      description: f.Description ?? null,
      permissions,
      can_manage_users: f["Can Manage Users"] === true,
      can_edit_permissions: f["Can Edit Permissions"] === true,
      can_delete_records: f["Can Delete Records"] === true,
      can_export_data: f["Can Export Data"] === true,
      can_view_restricted: f["Can View Restricted Documents"] === true,
      approval_limit: Number(f["Approval Limit (R)"]) || 0,
      default_scope: f["Default Record Scope"] ?? null,
      active: f.Active !== false,
      source_id: rec.id,
      updated_at: new Date().toISOString(),
    };
    const existing = levelBySource.get(rec.id) ?? levelByName.get(name);
    if (existing) {
      if (mode === "all") await admin.from("access_levels").update(row).eq("id", existing);
      levelBySource.set(rec.id, existing);
    } else {
      const { data } = await admin.from("access_levels").insert(row).select("id").single();
      if (data) {
        levelBySource.set(rec.id, data.id);
        levelsAdded++;
      }
    }
  }

  // People
  const { data: existingPeople } = await admin.from("people").select("id, email").eq("company_id", companyId);
  const personByEmail = new Map<string, string>((existingPeople ?? []).map((p: any) => [p.email, p.id]));
  let added = 0, updated = 0, skipped = 0;
  for (const rec of users) {
    const f = rec.fields;
    const email = String(f.Email || "").toLowerCase().trim();
    if (!email.includes("@")) { skipped++; continue; }
    const status = f.Status === "Active" ? "Active" : f.Status === "Invited" ? "Invited" : "Disabled";
    const row = {
      company_id: companyId,
      email,
      full_name: f["Full Name"] ?? null,
      job_title: f["Job Title"] ?? null,
      status,
      must_change_password: f["Must Change Password"] === true,
      mfa_enabled: f["MFA Enabled"] === true && !!f["MFA Secret"],
      can_view_restricted: f["Can View Restricted Documents"] === true,
      permission_overrides: (() => {
        const raw = f["Permission Overrides"];
        if (!raw) return null;
        try { return typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
      })(),
      source_id: rec.id,
      updated_at: new Date().toISOString(),
    };
    let personId = personByEmail.get(email) as string | undefined;
    if (personId) {
      if (mode === "new") { skipped++; continue; }
      await admin.from("people").update(row).eq("id", personId);
      updated++;
    } else {
      const { data } = await admin.from("people").insert(row).select("id").single();
      if (!data) { skipped++; continue; }
      personId = data.id as string;
      added++;
    }
    await admin.from("credentials").upsert({
      person_id: personId,
      password_hash: f["Password Hash"] ?? null,
      mfa_secret: f["MFA Enabled"] === true ? f["MFA Secret"] ?? null : null,
      updated_at: new Date().toISOString(),
    });
    const links = (Array.isArray(f["Access Level"]) ? f["Access Level"] : [])
      .map((id: string) => levelBySource.get(id))
      .filter(Boolean)
      .slice(0, 5) as string[];
    await admin.from("person_levels").delete().eq("person_id", personId);
    if (links.length) await admin.from("person_levels").insert(links.map((level_id) => ({ person_id: personId, level_id })));
  }

  // From now on, this company signs in against SYNxCRO's own directory.
  await admin.from("companies").update({ identity_provider: "directory" }).eq("id", companyId);
  return { levels: levels.length, levelsAdded, users: users.length, added, updated, skipped };
}
