"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { importFromAirtable, importFromCsv } from "@/lib/warehouse/stock-sources";
import { audit } from "@/lib/tagex/session";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => {
  const v = str(f, k).replace(",", ".");
  return v === "" || isNaN(Number(v)) ? null : Number(v);
};
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);

function itemFields(f: FormData) {
  return {
    name: str(f, "name"),
    description: str(f, "description") || null,
    unit: str(f, "unit") || null,
    category: str(f, "category") || null,
    sub_category: str(f, "sub_category") || null,
    stock_type: str(f, "stock_type") || null,
    status: str(f, "status") || "Active",
    current_stock: num(f, "current_stock"),
    warehouse: str(f, "warehouse") || null,
    storage_location: str(f, "storage_location") || null,
    bin_number: str(f, "bin_number") || null,
    manufacturer: str(f, "manufacturer") || null,
    manufacturer_part: str(f, "manufacturer_part") || null,
    unit_cost: num(f, "unit_cost"),
    selling_price: num(f, "selling_price"),
    updated_at: new Date().toISOString(),
  };
}

export async function addItem(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.can("stock", "create")) back("/app/stock", "Your role can't add stock items.");
  const code = str(formData, "code").toUpperCase();
  const fields = itemFields(formData);
  if (!code || !fields.name) back("/app/stock", "A stock item needs a code and a name.");
  const { data, error } = await ctx.supabase
    .from("stock_items")
    .insert({ company_id: ctx.companyId, code, source: "manual", ...fields })
    .select("id")
    .single();
  if (error || !data) back("/app/stock", error?.code === "23505" ? `Stock code ${code} is already on the list.` : error?.message ?? "Could not add.");
  revalidatePath("/app/stock");
  redirect(`/app/stock/${data!.id}?message=${encodeURIComponent("Added.")}`);
}

export async function saveItem(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  if (!ctx.can("stock", "edit")) notFound();
  const fields = itemFields(formData);
  if (!fields.name) back(`/app/stock/${id}`, "A stock item needs a name.");
  const { error } = await ctx.supabase.from("stock_items").update(fields).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(`/app/stock/${id}`, error.message);
  revalidatePath("/app/stock");
  back(`/app/stock/${id}`, "Saved.");
}

export async function uploadStockCsv(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.canManageUsers && !(ctx.can("stock", "create") && ctx.can("stock", "edit"))) notFound();
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) back("/app/stock", "Choose a CSV file to upload.");
  if ((file as File).size > 10 * 1024 * 1024) back("/app/stock", "That file is over 10 MB. Split it into smaller files.");
  let result;
  try {
    result = await importFromCsv(ctx.companyId, await (file as File).text());
  } catch (e: any) {
    back("/app/stock", e?.message ?? "The upload failed.");
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Stock list: CSV upload (${result!.saved} items)`, result: "Allowed" });
  revalidatePath("/app/stock");
  back("/app/stock", `Upload done: ${result!.saved} items added or updated, ${result!.skipped} rows skipped (no code or name, or a repeated code).`);
}

export async function runAirtableImport() {
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  let result;
  try {
    result = await importFromAirtable(ctx.companyId);
  } catch (e: any) {
    back("/app/stock", e?.message ?? "The import failed.");
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Stock list: Airtable import (${result!.saved} items)`, result: "Allowed" });
  revalidatePath("/app/stock");
  back("/app/stock", `Import done: ${result!.saved} items copied, ${result!.skipped} skipped. Airtable was only read.`);
}
