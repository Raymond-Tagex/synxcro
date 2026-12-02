"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { activeAdminCount, syncLevelHolders, syncPerson } from "@/lib/directory";
import { hashPassword, tempPassword } from "@/lib/passwords";
import { importFromTagex } from "@/lib/tagex/import";
import { audit } from "@/lib/tagex/session";
import { OPS } from "@/lib/tagex/permissions";

const LAST_ADMIN = "That would leave nobody who can manage users. Keep at least one active Admin.";

async function requireAdmin() {
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  return ctx;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);

/** Hand the Admin a temporary password once, via a 5-minute cookie that only the Admin pages read. */
async function showTempPassword(personId: string, password: string) {
  (await cookies()).set("synx_temp", JSON.stringify({ personId, password }), {
    httpOnly: true, secure: true, sameSite: "strict", path: "/app/admin", maxAge: 300,
  });
}

export async function runImport(formData: FormData) {
  const ctx = await requireAdmin();
  const mode = str(formData, "mode") === "all" ? "all" : "new";
  let result;
  try {
    result = await importFromTagex(ctx.companyId, mode);
  } catch (e: any) {
    back("/app/admin", `Import failed: ${e?.message ?? "unknown error"}`);
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: import from Tagex (${mode})`, result: "Allowed" });
  revalidatePath("/app/admin");
  redirect(
    `/app/admin?imported=${encodeURIComponent(
      `${result!.added} people added, ${result!.updated} updated, ${result!.skipped} skipped. ${result!.levelsAdded} new access levels.`,
    )}`,
  );
}

async function setLevels(personId: string, levelIds: string[]) {
  const admin = createAdminClient();
  await admin.from("person_levels").delete().eq("person_id", personId);
  if (levelIds.length) await admin.from("person_levels").insert(levelIds.map((level_id) => ({ person_id: personId, level_id })));
}

export async function addPerson(formData: FormData) {
  const ctx = await requireAdmin();
  const email = str(formData, "email").toLowerCase();
  const levels = formData.getAll("levels").map(String).slice(0, 5);
  if (!email.includes("@")) back("/app/admin", "Enter a valid email address.");
  if (!levels.length) back("/app/admin", "Give the person at least one access level.");
  const admin = createAdminClient();
  const { data: person, error } = await admin
    .from("people")
    .insert({
      company_id: ctx.companyId,
      email,
      full_name: str(formData, "full_name") || null,
      job_title: str(formData, "job_title") || null,
      status: "Active",
      must_change_password: true,
    })
    .select("id")
    .single();
  if (error || !person) back("/app/admin", error?.code === "23505" ? `${email} already exists.` : error?.message ?? "Could not add.");
  await setLevels(person!.id, levels);
  const pw = tempPassword();
  await admin.from("credentials").upsert({ person_id: person!.id, password_hash: await hashPassword(pw) });
  // No domain mapping needed: sign-in finds people in the directory by their exact email.
  await showTempPassword(person!.id, pw);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: add ${email}`, result: "Allowed" });
  redirect(`/app/admin/people/${person!.id}`);
}

export async function savePerson(formData: FormData) {
  const ctx = await requireAdmin();
  const id = str(formData, "id");
  const path = `/app/admin/people/${id}`;
  const admin = createAdminClient();
  const { data: before } = await admin.from("people").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!before) notFound();
  const { data: beforeLinks } = await admin.from("person_levels").select("level_id").eq("person_id", id);

  const levels = formData.getAll("levels").map(String);
  if (!levels.length || levels.length > 5) back(path, "Give the person one to five access levels.");
  const status = ["Active", "Disabled", "Invited"].includes(str(formData, "status")) ? str(formData, "status") : before.status;

  await admin.from("people").update({
    full_name: str(formData, "full_name") || null,
    job_title: str(formData, "job_title") || null,
    status,
    can_view_restricted: formData.get("can_view_restricted") === "on",
    must_change_password: formData.get("must_change_password") === "on",
    updated_at: new Date().toISOString(),
  }).eq("id", id);
  await setLevels(id, levels);

  if ((await activeAdminCount(ctx.companyId)) === 0) {
    await admin.from("people").update(before).eq("id", id);
    await setLevels(id, (beforeLinks ?? []).map((l: any) => l.level_id));
    back(path, LAST_ADMIN);
  }
  await syncPerson(id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: update ${before.email}`, result: "Allowed" });
  revalidatePath("/app/admin");
  back(path, "Saved.");
}

export async function resetPassword(formData: FormData) {
  const ctx = await requireAdmin();
  const id = str(formData, "id");
  const admin = createAdminClient();
  const { data: person } = await admin.from("people").select("email").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!person) notFound();
  const pw = tempPassword();
  await admin.from("credentials").upsert({ person_id: id, password_hash: await hashPassword(pw), updated_at: new Date().toISOString() });
  await admin.from("people").update({ must_change_password: true, status: "Active" }).eq("id", id).eq("status", "Invited");
  await admin.from("people").update({ must_change_password: true }).eq("id", id);
  await admin.from("login_failures").delete().eq("email", person.email);
  await syncPerson(id);
  await showTempPassword(id, pw);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: reset password for ${person.email}`, result: "Allowed" });
  redirect(`/app/admin/people/${id}`);
}

export async function unlockPerson(formData: FormData) {
  const ctx = await requireAdmin();
  const id = str(formData, "id");
  const admin = createAdminClient();
  const { data: person } = await admin.from("people").select("email").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!person) notFound();
  await admin.from("login_failures").delete().eq("email", person.email);
  back(`/app/admin/people/${id}`, "Unlocked. They can sign in again now.");
}

export async function turnOffMfa(formData: FormData) {
  const ctx = await requireAdmin();
  const id = str(formData, "id");
  const admin = createAdminClient();
  const { data: person } = await admin.from("people").select("email").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!person) notFound();
  await admin.from("people").update({ mfa_enabled: false }).eq("id", id);
  await admin.from("credentials").update({ mfa_secret: null }).eq("person_id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: turn off MFA for ${person.email}`, result: "Allowed" });
  back(`/app/admin/people/${id}`, "Authenticator code turned off for this person.");
}

export async function createLevel(formData: FormData) {
  const ctx = await requireAdmin();
  const name = str(formData, "name");
  if (!name) back("/app/admin/levels", "Give the access level a name.");
  const admin = createAdminClient();
  let permissions: any = {};
  const copyFrom = str(formData, "copy_from");
  if (copyFrom) {
    const { data } = await admin.from("access_levels").select("permissions").eq("id", copyFrom).eq("company_id", ctx.companyId).maybeSingle();
    permissions = data?.permissions ?? {};
  }
  const { data, error } = await admin.from("access_levels").insert({ company_id: ctx.companyId, name, permissions }).select("id").single();
  if (error || !data) back("/app/admin/levels", error?.code === "23505" ? "That name is already used." : error?.message ?? "Could not create.");
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: create level ${name}`, result: "Allowed" });
  redirect(`/app/admin/levels/${data!.id}`);
}

export async function saveLevel(formData: FormData) {
  const ctx = await requireAdmin();
  const id = str(formData, "id");
  const path = `/app/admin/levels/${id}`;
  const admin = createAdminClient();
  const { data: before } = await admin.from("access_levels").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!before) notFound();

  // Start from the stored rules so keys the matrix doesn't show (scope, sensitivity, signatures) are kept.
  const permissions: Record<string, any> = JSON.parse(JSON.stringify(before.permissions ?? {}));
  const modules = formData.getAll("module").map(String);
  for (const m of modules) {
    const rule = permissions[m] ?? {};
    for (const op of OPS) rule[op] = formData.get(`${m}:${op}`) === "on";
    const deny = str(formData, `${m}:deny_read`);
    rule.fields = { ...(rule.fields ?? {}), deny_read: deny ? deny.split(",").map((s) => s.trim()).filter(Boolean) : [] };
    if (!rule.fields.deny_write) rule.fields.deny_write = [];
    // A module with no rights at all is removed: deny by default.
    if (OPS.every((op) => !rule[op])) delete permissions[m];
    else permissions[m] = rule;
  }
  const add = str(formData, "add_module");
  if (add && /^[a-z_]+$/.test(add) && !permissions[add]) permissions[add] = { view: true, fields: { deny_read: [], deny_write: [] } };

  const row = {
    name: str(formData, "name") || before.name,
    description: str(formData, "description") || null,
    permissions,
    can_manage_users: formData.get("can_manage_users") === "on",
    can_edit_permissions: formData.get("can_edit_permissions") === "on",
    can_delete_records: formData.get("can_delete_records") === "on",
    can_export_data: formData.get("can_export_data") === "on",
    can_view_restricted: formData.get("can_view_restricted") === "on",
    approval_limit: Number(str(formData, "approval_limit")) || 0,
    active: formData.get("active") === "on",
    updated_at: new Date().toISOString(),
  };
  const { error } = await admin.from("access_levels").update(row).eq("id", id);
  if (error) back(path, error.message);
  if ((await activeAdminCount(ctx.companyId)) === 0) {
    await admin.from("access_levels").update(before).eq("id", id);
    back(path, LAST_ADMIN);
  }
  await syncLevelHolders(id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: update level ${row.name}`, result: "Allowed" });
  back(path, "Saved. Everyone with this level has the new rules now.");
}

export async function saveLevelJson(formData: FormData) {
  const ctx = await requireAdmin();
  const id = str(formData, "id");
  const path = `/app/admin/levels/${id}`;
  let permissions: any;
  try {
    permissions = JSON.parse(String(formData.get("json") ?? ""));
    if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) throw new Error();
  } catch {
    back(path, "That isn't valid JSON. Nothing was changed.");
  }
  const admin = createAdminClient();
  const { error } = await admin.from("access_levels").update({ permissions, updated_at: new Date().toISOString() }).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await syncLevelHolders(id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Admin: edit level JSON`, result: "Allowed" });
  back(path, "Saved.");
}

/** Starting numbers for SR, PS, DN and job cards. Raising one never reuses a number already issued. */
export async function saveNumbering(formData: FormData) {
  const ctx = await requireAdmin();
  const admin = createAdminClient();
  for (const t of ["SR", "PS", "DN", "JC", "SRN", "BOM", "TKT"]) {
    const v = Number(str(formData, `start_${t}`));
    const max = t === "DN" ? 999 : t === "TKT" ? 9999 : 99999;
    if (!Number.isInteger(v) || v < 1 || v > max) back("/app/admin/numbering", `${t}: enter a whole number from 1 to ${max}.`);
    await admin.from("doc_number_settings").upsert({ company_id: ctx.companyId, doc_type: t, start_at: v, updated_at: new Date().toISOString() });
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: "Admin: numbering changed", result: "Allowed" });
  back("/app/admin/numbering", "Saved. New documents use these starting numbers.");
}
