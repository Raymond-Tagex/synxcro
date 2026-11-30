"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext, todayISO, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/tagex/session";
import { actorName, appendNote, entered, stamp } from "@/lib/warehouse/slips";
import {
  AWAITING_CLOSE,
  CANCELLABLE,
  DECLARATIONS,
  ROLES,
  VARIANCE_REASONS,
  signaturesByRole,
  type SignRole,
} from "@/lib/warehouse/delivery";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);

function refresh(id: string) {
  revalidatePath(`/app/deliver/${id}`);
  revalidatePath("/app/deliver");
  revalidatePath("/app");
}

async function load(ctx: Context, id: string) {
  const { data: note } = await ctx.supabase.from("deliveries").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!note) notFound();
  const [{ data: items }, { data: signoffs }] = await Promise.all([
    ctx.supabase.from("delivery_items").select("*").eq("delivery_id", id).order("line_no"),
    ctx.supabase.from("signoffs").select("*").eq("delivery_id", id),
  ]);
  return { note: note as any, items: (items ?? []) as any[], signed: signaturesByRole(signoffs as any[]) };
}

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

/**
 * One signature, by role. Warehouse records who issued the stock and does not move the note.
 * Driver takes it Out for Delivery. Site Installer records what arrived on every line, with a reason
 * for any difference, and the note becomes Delivered or Partially Delivered.
 */
export async function signDelivery(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/deliver/${id}`;
  if (!ctx.can("signoffs", "create")) back(path, "Your role can't sign delivery notes.");
  const role = str(formData, "role") as SignRole;
  if (!ROLES.includes(role)) back(path, "Choose who is signing.");
  const { note, items, signed } = await load(ctx, id);

  if (["Cancelled", "Closed", "Rejected"].includes(note.status)) back(path, `${note.dn_number} is ${note.status}: it can't be signed.`);
  if (signed[role]) back(path, `The ${role} signature is already on ${note.dn_number}.`);
  if (role === "Driver" && !["Draft", "Ready for Delivery"].includes(note.status)) back(path, "The driver signs before the note goes out.");
  if (role === "Site Installer" && !["Ready for Delivery", "Out for Delivery"].includes(note.status)) back(path, "The site signs once the note is ready or out for delivery.");

  const name = str(formData, "person_name");
  const company = str(formData, "company");
  const position = str(formData, "position");
  const vehicle = str(formData, "vehicle_reg");
  const phone = str(formData, "driver_phone");
  const signature = str(formData, "signature");
  if (!name) back(path, "A name is required.");
  if (role === "Driver" && !vehicle) back(path, "Enter the vehicle registration.");
  if (role === "Site Installer" && !company) back(path, "A company is required for the site signature.");
  if (formData.get("confirm") !== "on") back(path, "Tick the confirmation to sign.");
  if (!signature) back(path, "Please sign in the box.");

  // The site's count: every line answered (0 is an answer), and a reason wherever it differs from what was sent.
  let short = false;
  const lineUpdates: { id: string; delivered_quantity: number; variance_reason: string | null; variance_note: string | null }[] = [];
  if (role === "Site Installer") {
    const missing: number[] = [];
    const noReason: number[] = [];
    for (const [i, it] of items.entries()) {
      const raw = str(formData, `received_${it.id}`).replace(",", ".");
      if (!entered(raw) || !Number.isFinite(Number(raw)) || Number(raw) < 0) {
        missing.push(i + 1);
        continue;
      }
      const received = Number(raw);
      const differs = received !== Number(it.quantity);
      const reason = str(formData, `reason_${it.id}`);
      if (differs && !VARIANCE_REASONS.includes(reason as any)) noReason.push(i + 1);
      if (differs) short = true;
      lineUpdates.push({
        id: it.id,
        delivered_quantity: received,
        variance_reason: differs ? reason : null,
        variance_note: str(formData, `vnote_${it.id}`) || null,
      });
    }
    if (missing.length) back(path, `Enter what arrived on every line (0 if none). Missing: line${missing.length > 1 ? "s" : ""} ${missing.join(", ")}.`);
    if (noReason.length) back(path, `Give a reason where what arrived differs from what was sent: line${noReason.length > 1 ? "s" : ""} ${noReason.join(", ")}.`);
  }

  const { error } = await ctx.supabase.from("signoffs").insert({
    company_id: ctx.companyId,
    delivery_id: id,
    role,
    received_by: name,
    company: company || null,
    position: position || null,
    vehicle_reg: vehicle || null,
    signature,
    declaration: DECLARATIONS[role],
    notes: str(formData, "notes") || null,
  });
  if (error) back(path, error.message.includes("signoffs_one_per_role") ? `The ${role} signature is already on ${note.dn_number}.` : error.message);

  for (const u of lineUpdates) {
    const { id: lineId, ...patch } = u;
    await ctx.supabase.from("delivery_items").update(patch).eq("id", lineId).eq("company_id", ctx.companyId);
  }

  const patch: Record<string, unknown> = {};
  if (role === "Warehouse") patch.warehouse_controller = name;
  if (role === "Driver") Object.assign(patch, { status: "Out for Delivery", driver: name, vehicle_reg: vehicle, driver_phone: phone || null });
  if (role === "Site Installer")
    Object.assign(patch, { status: short ? "Partially Delivered" : "Delivered", receiver_name: name, received_date: todayISO() });
  const { error: noteError } = await ctx.supabase.from("deliveries").update(patch).eq("id", id).eq("company_id", ctx.companyId);
  if (noteError) back(path, `The signature was saved but the note was not updated: ${noteError.message}`);

  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${note.dn_number}: ${role} signed (${name})`, result: "Allowed" });
  refresh(id);
  back(path, role === "Site Installer" ? `Site signature recorded: ${short ? "Partially Delivered" : "Delivered"}.` : `${role} signature recorded.`);
}

/** Closes a signed-for note. Without all three signatures only an Admin may, and the reason is kept on the note. */
export async function closeDelivery(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/deliver/${id}`;
  if (!ctx.can("deliveries", "edit")) back(path, "Your role can't close delivery notes.");
  const { note, signed } = await load(ctx, id);
  if (!AWAITING_CLOSE.includes(note.status)) back(path, "Only a Delivered or Partially Delivered note can be closed.");

  const missing = ROLES.filter((r) => !signed[r]);
  const force = formData.get("force") === "1";
  let reason = "";
  if (missing.length) {
    if (!force) back(path, `Still to sign: ${missing.join(", ")}.`);
    if (!ctx.canManageUsers) back(path, "Only an Admin can close a note without every signature.");
    reason = str(formData, "reason");
    if (reason.length < 6) back(path, "Say why this note is being closed without the signature. It is kept on the note.");
  }

  const who = actorName(ctx);
  const { error } = await ctx.supabase
    .from("deliveries")
    .update({
      status: "Closed",
      closed_at: new Date().toISOString(),
      closed_by: who,
      close_override_reason: missing.length ? `Closed without ${missing.join(", ")}: ${reason}` : null,
      notes: missing.length ? appendNote(note.notes, `${stamp()} · Closed by ${who} without ${missing.join(", ")} signature: ${reason}`) : note.notes,
    })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${note.dn_number}: closed${missing.length ? ` without ${missing.join(", ")} (Admin)` : ""}`, result: "Allowed", reason: reason || undefined });
  refresh(id);
  back(path, `${note.dn_number} closed.`);
}

/** Cancel with a reason, before anything is signed for on site. Never a deletion. */
export async function cancelDelivery(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/deliver/${id}`;
  if (!ctx.can("deliveries", "edit")) back(path, "Your role can't cancel delivery notes.");
  const { note } = await load(ctx, id);
  if (!CANCELLABLE.includes(note.status)) back(path, `A ${note.status} note can't be cancelled.`);
  const reason = str(formData, "reason");
  if (reason.length < 3) back(path, "Give a reason for cancelling.");
  const who = actorName(ctx);
  const { error } = await ctx.supabase
    .from("deliveries")
    .update({
      status: "Cancelled",
      cancelled_at: new Date().toISOString(),
      cancel_reason: reason,
      notes: appendNote(note.notes, `${stamp()} · Cancelled by ${who}: ${reason}`),
    })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${note.dn_number}: cancelled`, result: "Allowed", reason });
  refresh(id);
  back(path, `${note.dn_number} cancelled.`);
}

/**
 * Counts a print of the delivery note (shown as REPRINT on later copies, as in the Tagex app).
 * Anyone who may view the note may print it, so the count is a server-owned write through the service client,
 * after the note is confirmed to belong to the person's company.
 */
export async function recordDeliveryPrint(id: string) {
  const ctx = await getContext();
  if (!ctx.can("deliveries", "view")) return;
  const { data: note } = await ctx.supabase.from("deliveries").select("id, reprint_count").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!note) return;
  const admin = createAdminClient();
  await admin.from("deliveries").update({ reprint_count: Number(note.reprint_count ?? 0) + 1 }).eq("id", id).eq("company_id", ctx.companyId);
  revalidatePath(`/app/deliver/${id}`);
}

/** The stock system's transfer reference, typed in by the office. */
export async function saveTransferRef(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/deliver/${id}`;
  if (!ctx.can("deliveries", "edit")) back(path, "Your role can't edit delivery notes.");
  const { note } = await load(ctx, id);
  if (["Closed", "Cancelled"].includes(note.status)) back(path, `${note.dn_number} is ${note.status}.`);
  const { error } = await ctx.supabase.from("deliveries").update({ transfer_ref: str(formData, "transfer_ref") || null }).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  refresh(id);
  back(path, "Transfer reference saved.");
}
