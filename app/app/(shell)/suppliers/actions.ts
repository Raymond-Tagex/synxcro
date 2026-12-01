"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (text: string) => redirect(`/app/suppliers?message=${encodeURIComponent(text)}`);

function fields(f: FormData) {
  const code = str(f, "code").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return {
    name: str(f, "name"),
    code: code || null,
    contact_name: str(f, "contact_name") || null,
    email: str(f, "email") || null,
    phone: str(f, "phone") || null,
    vat_number: str(f, "vat_number") || null,
    address: str(f, "address") || null,
    notes: str(f, "notes") || null,
  };
}

const clash = (msg: string, name: string, code: string | null) =>
  msg.includes("suppliers_name_unique") ? `There is already a supplier called ${name}.` : msg.includes("suppliers_code_unique") ? `The code ${code} is already used by another supplier.` : msg;

export async function createSupplier(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.can("suppliers", "create")) back("Your role can't add suppliers.");
  const f = fields(formData);
  if (f.name.length < 2) back("Give the supplier's name.");
  const { error } = await ctx.supabase.from("suppliers").insert({ ...f, company_id: ctx.companyId });
  if (error) back(clash(error.message, f.name, f.code));
  revalidatePath("/app/suppliers");
  back(`${f.name} added.`);
}

export async function updateSupplier(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.can("suppliers", "edit")) back("Your role can't edit suppliers.");
  const id = str(formData, "id");
  const f = fields(formData);
  if (f.name.length < 2) back("Give the supplier's name.");
  const { error } = await ctx.supabase
    .from("suppliers")
    .update({ ...f, active: formData.get("active") === "on" })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(clash(error.message, f.name, f.code));
  revalidatePath("/app/suppliers");
  back(`${f.name} saved.`);
}
