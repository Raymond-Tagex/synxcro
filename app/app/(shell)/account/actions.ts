"use server";

import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncPerson } from "@/lib/directory";
import { hashPassword, passwordProblem } from "@/lib/passwords";
import { verifyPassword } from "@/lib/tagex/iam";
import { audit } from "@/lib/tagex/session";

const back = (text: string, required = false) =>
  redirect(`/app/account?${required ? "required=1&" : ""}message=${encodeURIComponent(text)}`);

export async function changePassword(formData: FormData) {
  const ctx = await getContext();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const required = formData.get("required") === "1";
  if (next !== confirm) back("The two new passwords don't match.", required);
  const problem = passwordProblem(next);
  if (problem) back(problem, required);

  if (ctx.source === "directory") {
    const admin = createAdminClient();
    const { data: person } = await admin.from("people").select("id").eq("company_id", ctx.companyId).eq("email", ctx.email.toLowerCase()).maybeSingle();
    if (!person) back("Your directory record wasn't found. Ask your Admin.", required);
    const { data: cred } = await admin.from("credentials").select("password_hash").eq("person_id", person!.id).maybeSingle();
    if (!(await verifyPassword(current, cred?.password_hash))) {
      await audit({ email: ctx.email, companyId: ctx.companyId, action: "Change password", result: "Denied" });
      back("Your current password is wrong.", required);
    }
    if (current === next) back("Choose a password different from the current one.", required);
    await admin.from("credentials").upsert({ person_id: person!.id, password_hash: await hashPassword(next) }, { onConflict: "person_id" });
    await admin.from("people").update({ must_change_password: false, updated_at: new Date().toISOString() }).eq("id", person!.id);
    await syncPerson(person!.id);
  } else if (ctx.source === "tagex_iam") {
    back("Your password is managed in the Tagex apps.", required);
  } else {
    const { error } = await ctx.supabase.auth.updateUser({ password: next });
    if (error) back(error.message, required);
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: "Change password", result: "Allowed" });
  redirect(required ? "/app" : "/app/account?message=" + encodeURIComponent("Password changed."));
}
