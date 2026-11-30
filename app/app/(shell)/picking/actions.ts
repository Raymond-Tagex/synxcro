"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext, todayISO, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/tagex/session";
import { actorName, appendNote, entered, settleRequest, stamp } from "@/lib/warehouse/slips";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const PICKING = ["Draft", "Submitted", "Partially Picked"];

async function load(ctx: Context, id: string) {
  const { data: slip } = await ctx.supabase.from("picking_slips").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!slip) notFound();
  const { data: lines } = await ctx.supabase.from("picking_slip_lines").select("*").eq("slip_id", id).order("line_no");
  return { slip, lines: (lines ?? []) as any[] };
}

export async function submitSlip(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/picking/${id}`;
  if (!ctx.can("slips", "edit")) back(path, "Your role can't change picking slips.");
  const { slip } = await load(ctx, id);
  if (slip.status !== "Draft") back(path, `${slip.number} is already ${slip.status}.`);
  await ctx.supabase.from("picking_slips").update({ status: "Submitted" }).eq("id", id);
  revalidatePath(path);
  back(path, `${slip.number} sent to the warehouse for picking.`);
}

export async function savePicks(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/picking/${id}`;
  if (!ctx.can("slip_lines", "edit")) back(path, "Your role can't record picked quantities.");
  const { slip, lines } = await load(ctx, id);
  if (slip.locked && !ctx.canManageUsers) back(path, `${slip.number} was signed by the warehouse and is locked. An Admin can amend it.`);
  if (!PICKING.includes(slip.status) && !(slip.locked && ctx.canManageUsers && slip.status !== "Converted To Delivery Note"))
    back(path, `${slip.number} is ${slip.status}; picked quantities can't be changed.`);
  let changed = 0;
  for (const l of lines) {
    const raw = formData.get(`picked_${l.id}`);
    if (raw === null) continue;
    const v = String(raw).trim().replace(",", ".");
    const next = v === "" ? null : Number(v);
    if (next !== null && (!Number.isFinite(next) || next < 0)) back(path, `Line ${l.line_no}: a picked quantity must be 0 or more.`);
    const serial = str(formData, `serial_${l.id}`) || null;
    if ((l.qty_picked === null ? null : Number(l.qty_picked)) !== next || (l.serial_number ?? null) !== serial) {
      await ctx.supabase.from("picking_slip_lines").update({ qty_picked: next, serial_number: serial }).eq("id", l.id);
      changed++;
    }
  }
  const after = ((await ctx.supabase.from("picking_slip_lines").select("qty_picked").eq("slip_id", id)).data ?? []) as any[];
  if (!slip.locked && after.some((l) => entered(l.qty_picked)) && slip.status !== "Partially Picked") {
    await ctx.supabase.from("picking_slips").update({ status: "Partially Picked" }).eq("id", id);
  }
  if (slip.locked && changed) await audit({ email: ctx.email, companyId: ctx.companyId, action: `${slip.number}: signed slip amended (Admin)`, result: "Allowed" });
  revalidatePath(path);
  back(path, changed ? `Saved (${changed} line${changed === 1 ? "" : "s"}).` : "Nothing changed.");
}

/** The warehouse signs for what was counted: every line needs a picked quantity (0 is an answer). */
export async function signSlip(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/picking/${id}`;
  if (!ctx.can("slips", "edit")) back(path, "Your role can't sign picking slips.");
  const { slip, lines } = await load(ctx, id);
  if (slip.locked) back(path, `${slip.number} is already signed.`);
  if (!PICKING.includes(slip.status)) back(path, `${slip.number} is ${slip.status}.`);
  if (!lines.length) back(path, `${slip.number} has no lines, so there is nothing to sign for.`);
  const blank = lines.filter((l) => !entered(l.qty_picked));
  if (blank.length) back(path, `Enter how many were picked on every line first (0 if none). Missing: line${blank.length === 1 ? "" : "s"} ${blank.slice(0, 8).map((l) => l.line_no).join(", ")}.`);
  const name = str(formData, "picked_by");
  if (!name) back(path, "Enter the name of the person who picked.");
  const short = lines.some((l) => Number(l.qty_picked) < Number(l.qty_required));
  await ctx.supabase.from("picking_slips").update({
    locked: true,
    status: short ? "Short" : "Picked",
    picked_by: name,
    picked_at: new Date().toISOString(),
    signature: str(formData, "signature") || null,
  }).eq("id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${slip.number}: signed ${short ? "short" : "picked"}`, result: "Allowed" });
  revalidatePath(path);
  back(path, `${slip.number} signed as ${short ? "Short" : "Picked"}.`);
}

/** Turns a signed slip into a delivery note: the picked quantities, with unit costs snapshotted now. */
export async function convertToDeliveryNote(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/picking/${id}`;
  if (!ctx.can("deliveries", "create")) back(path, "Your role can't create delivery notes.");
  const { slip, lines } = await load(ctx, id);
  if (!slip.locked || !["Picked", "Short"].includes(slip.status)) back(path, "Sign the picking slip first.");
  const take = lines.filter((l) => Number(l.qty_picked) > 0);
  if (!take.length) back(path, "Nothing was picked, so there is nothing to deliver.");
  const ids = take.map((l) => l.stock_item_id).filter(Boolean);
  const { data: items } = ids.length ? await ctx.supabase.from("stock_items").select("id, unit_cost, category").in("id", ids) : { data: [] as any[] };
  const byId = new Map<string, any>(((items ?? []) as any[]).map((i: any) => [i.id, i]));

  const dn = await nextNumber(ctx.companyId, "DN");
  const { data: note, error } = await ctx.supabase
    .from("deliveries")
    .insert({
      company_id: ctx.companyId,
      dn_number: dn,
      reference: dn,
      picking_slip_id: slip.id,
      site_id: slip.site_id,
      site_name: slip.site_name,
      job_id: slip.job_id,
      client_id: slip.client_id,
      planned_date: todayISO(),
      warehouse_controller: actorName(ctx),
      notes: slip.special_instructions,
    })
    .select("id")
    .single();
  if (error || !note) back(path, error?.message ?? "Could not create the delivery note.");
  const { error: lineError } = await ctx.supabase.from("delivery_items").insert(
    take.map((l, i) => ({
      company_id: ctx.companyId,
      delivery_id: note!.id,
      line_no: i + 1,
      stock_item_id: l.stock_item_id,
      code: l.code,
      description: l.description,
      unit: l.unit,
      category: byId.get(l.stock_item_id)?.category ?? null,
      serial_number: l.serial_number,
      quantity: Number(l.qty_picked),
      unit_cost: byId.get(l.stock_item_id)?.unit_cost ?? null,
    })),
  );
  if (lineError) back(path, `The delivery note was created but its lines were not: ${lineError.message}`);
  await ctx.supabase.from("picking_slips").update({ status: "Converted To Delivery Note", delivery_id: note!.id }).eq("id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${slip.number}: delivery note ${dn}`, result: "Allowed" });
  revalidatePath("/app/deliver");
  redirect(`/app/deliver/${note!.id}?message=${encodeURIComponent(`${dn} created from ${slip.number}.`)}`);
}

/** Cancelled is a status, never a deletion. The request lines are freed for a new slip. */
export async function cancelSlip(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/picking/${id}`;
  const reason = str(formData, "reason");
  if (!ctx.can("slips", "cancel") && !ctx.canManageUsers) back(path, "Your role can't cancel picking slips.");
  if (!reason) back(path, "Give a reason for cancelling.");
  const { slip } = await load(ctx, id);
  if (slip.status === "Converted To Delivery Note") back(path, "This slip is already on a delivery note. Cancel the delivery note instead.");
  if (slip.status === "Cancelled") back(path, "Already cancelled.");
  if (slip.locked && !ctx.canManageUsers) back(path, "A signed slip can only be cancelled by an Admin.");
  await ctx.supabase.from("picking_slips").update({
    status: "Cancelled",
    warehouse_notes: appendNote(slip.warehouse_notes, `${stamp()} ${actorName(ctx)}: cancelled (${reason})`),
  }).eq("id", id);
  if (slip.request_id) {
    await createAdminClient().from("stock_request_lines").update({ picking_slip_id: null }).eq("picking_slip_id", id).eq("company_id", ctx.companyId);
    await settleRequest(ctx, slip.request_id);
  }
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${slip.number}: cancelled`, result: "Allowed" });
  revalidatePath(path);
  back(path, `${slip.number} is cancelled. It stays on record.`);
}
