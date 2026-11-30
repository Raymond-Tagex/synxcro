"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";

export async function createDelivery(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  if (!can("deliveries", "create")) redirect("/app/deliver?message=" + encodeURIComponent("Your role can't add deliveries."));
  const dn = await nextNumber(companyId, "DN");
  const { data, error } = await supabase
    .from("deliveries")
    .insert({
      company_id: companyId,
      dn_number: dn,
      reference: String(formData.get("reference") ?? "").trim() || null,
      site_id: String(formData.get("site_id") ?? "") || null,
      planned_date: String(formData.get("planned_date") ?? "") || null,
      driver: String(formData.get("driver") ?? "").trim() || null,
      notes: String(formData.get("notes") ?? "").trim() || null,
    })
    .select("id")
    .single();
  if (error || !data) redirect("/app/deliver?message=" + encodeURIComponent(error?.message ?? "Could not save the delivery."));

  const items = [];
  for (let i = 0; i < 8; i++) {
    const description = String(formData.get(`item_${i}`) ?? "").trim();
    const qty = Number(formData.get(`qty_${i}`) ?? 1);
    if (description) items.push({ company_id: companyId, delivery_id: data.id, line_no: items.length + 1, description, quantity: Number.isFinite(qty) && qty >= 0 ? qty : 1 });
  }
  if (items.length) await supabase.from("delivery_items").insert(items);

  revalidatePath("/app/deliver");
  revalidatePath("/app");
  redirect(`/app/deliver/${data.id}`);
}

export async function dispatchDelivery(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  if (!can("deliveries", "edit")) return;
  const id = String(formData.get("id") ?? "");
  await supabase.from("deliveries").update({ status: "dispatched" }).eq("id", id).eq("company_id", companyId).eq("status", "pending");
  revalidatePath(`/app/deliver/${id}`);
  revalidatePath("/app/deliver");
}

export async function signOffDelivery(formData: FormData) {
  const { supabase, companyId, can } = await getContext();
  const id = String(formData.get("id") ?? "");
  if (!can("signoffs", "create")) redirect(`/app/deliver/${id}?message=` + encodeURIComponent("Your role can't sign off deliveries."));
  const receivedBy = String(formData.get("received_by") ?? "").trim();
  if (!receivedBy) redirect(`/app/deliver/${id}?message=` + encodeURIComponent("Enter the name of the person receiving the delivery."));

  const { data: items } = await supabase.from("delivery_items").select("id, quantity").eq("delivery_id", id);
  let partial = false;
  for (const item of items ?? []) {
    const raw = formData.get(`delivered_${item.id}`);
    const delivered = raw === null || raw === "" ? Number(item.quantity) : Number(raw);
    if (delivered < Number(item.quantity)) partial = true;
    await supabase.from("delivery_items").update({ delivered_quantity: delivered }).eq("id", item.id).eq("company_id", companyId);
  }

  const { error } = await supabase.from("signoffs").insert({
    company_id: companyId,
    delivery_id: id,
    received_by: receivedBy,
    signature: String(formData.get("signature") ?? "") || null,
    notes: String(formData.get("notes") ?? "").trim() || null,
  });
  if (error) redirect(`/app/deliver/${id}?message=` + encodeURIComponent(error.message));

  await supabase.from("deliveries").update({ status: partial ? "partial" : "delivered" }).eq("id", id).eq("company_id", companyId);
  revalidatePath(`/app/deliver/${id}`);
  revalidatePath("/app/deliver");
  revalidatePath("/app");
  redirect(`/app/deliver/${id}`);
}
