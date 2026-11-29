"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";

const ROLES = ["office", "field", "viewer"];
const back = (text: string) => redirect("/app/team?message=" + encodeURIComponent(text));

export async function inviteMember(formData: FormData) {
  const { supabase, companyId, canManageUsers, source } = await getContext();
  if (source === "tagex_iam") back("Tagex staff are added in the Tagex Admin screen, not here.");
  if (!canManageUsers) back("Your role can't invite people.");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const fullName = String(formData.get("full_name") ?? "").trim() || null;
  const newRole = String(formData.get("role") ?? "field");
  if (!email.includes("@")) back("Enter a valid email address.");
  const { error } = await supabase.from("invites").insert({
    company_id: companyId,
    email,
    full_name: fullName,
    role: ROLES.includes(newRole) ? newRole : "field",
  });
  if (error) back(error.code === "23505" ? `${email} has already been invited.` : error.message);
  revalidatePath("/app/team");
  redirect("/app/team?invited=" + encodeURIComponent(email));
}

export async function cancelInvite(formData: FormData) {
  const { supabase, companyId } = await getContext();
  await supabase.from("invites").delete().eq("id", String(formData.get("id") ?? "")).eq("company_id", companyId);
  revalidatePath("/app/team");
}

export async function changeRole(formData: FormData) {
  const { supabase, companyId, role, userId, source } = await getContext();
  if (source === "tagex_iam") return;
  const target = String(formData.get("user_id") ?? "");
  const newRole = String(formData.get("role") ?? "");
  if (role !== "owner" || target === userId || !ROLES.includes(newRole)) return;
  await supabase.from("memberships").update({ role: newRole }).eq("company_id", companyId).eq("user_id", target);
  revalidatePath("/app/team");
}

export async function removeMember(formData: FormData) {
  const { supabase, companyId, role, userId, source } = await getContext();
  if (source === "tagex_iam") return;
  const target = String(formData.get("user_id") ?? "");
  if (role !== "owner" || target === userId) return;
  await supabase.from("memberships").delete().eq("company_id", companyId).eq("user_id", target);
  revalidatePath("/app/team");
}
