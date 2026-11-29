"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";

const val = (f: FormData, k: string) => String(f.get(k) ?? "").trim() || null;

export async function createClientRecord(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  if (!can("clients", "create")) redirect("/app/sites?message=" + encodeURIComponent("Your role can't add clients."));
  const name = val(formData, "name");
  if (!name) redirect("/app/sites?message=" + encodeURIComponent("Enter the client's name."));
  const { error } = await supabase.from("clients").insert({
    company_id: companyId,
    name,
    contact_name: val(formData, "contact_name"),
    phone: val(formData, "phone"),
    email: val(formData, "email"),
  });
  if (error) redirect("/app/sites?message=" + encodeURIComponent(error.message));
  revalidatePath("/app/sites");
}

export async function createSite(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  if (!can("sites", "create")) redirect("/app/sites?message=" + encodeURIComponent("Your role can't add sites."));
  const name = val(formData, "name");
  if (!name) redirect("/app/sites?message=" + encodeURIComponent("Enter the site's name."));
  const { error } = await supabase.from("sites").insert({
    company_id: companyId,
    name,
    client_id: val(formData, "client_id"),
    address: val(formData, "address"),
    notes: val(formData, "notes"),
  });
  if (error) redirect("/app/sites?message=" + encodeURIComponent(error.message));
  revalidatePath("/app/sites");
}
