import "server-only";
import type { Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { createAdminClient } from "@/lib/supabase/admin";

export const actorName = (ctx: Context) => ctx.fullName || ctx.email;
export const stamp = () =>
  new Date().toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });
export const appendNote = (notes: string | null, line: string) => [notes?.trim(), line].filter(Boolean).join("\n");

/** True when a count or picked quantity has actually been entered. 0 is an answer; blank means nobody looked. */
export const entered = (v: unknown) => v !== null && v !== undefined && v !== "";

/**
 * Creates a Draft picking slip from request lines and marks each line with the slip that took it (once).
 * `qtyOf` decides the quantity for each line.
 */
export async function makeSlip(ctx: Context, request: any, lines: any[], qtyOf: (l: any) => number) {
  const { supabase, companyId } = ctx;
  const number = await nextNumber(companyId, "PS");
  const ids = lines.map((l) => l.stock_item_id).filter(Boolean);
  const { data: items } = ids.length
    ? await supabase.from("stock_items").select("id, storage_location, bin_number").in("id", ids)
    : { data: [] as any[] };
  const where = new Map((items ?? []).map((i: any) => [i.id, [i.storage_location, i.bin_number].filter(Boolean).join(" · ")]));

  const { data: slip, error } = await supabase
    .from("picking_slips")
    .insert({
      company_id: companyId,
      number,
      request_id: request.id,
      job_id: request.job_id,
      site_id: request.site_id,
      client_id: request.client_id,
      site_name: request.request_site,
      priority: request.priority,
      required_by: request.required_by,
      special_instructions: request.notes,
      created_by_email: ctx.email,
    })
    .select("id, number")
    .single();
  if (error || !slip) throw new Error(error?.message ?? "Could not create the picking slip.");

  const rows = lines.map((l, i) => ({
    company_id: companyId,
    slip_id: slip.id,
    line_no: i + 1,
    request_line_id: l.id,
    stock_item_id: l.stock_item_id,
    code: l.code,
    description: l.description,
    unit: l.unit,
    warehouse_location: where.get(l.stock_item_id) || null,
    qty_required: qtyOf(l),
  }));
  const { error: lineError } = await supabase.from("picking_slip_lines").insert(rows);
  if (lineError) throw new Error(lineError.message);
  // Each request line records the slip that took it -- only once. Written by the server, not the user's rights.
  await createAdminClient().from("stock_request_lines").update({ picking_slip_id: slip.id }).in("id", lines.map((l) => l.id)).is("picking_slip_id", null);
  return slip;
}

/** Works out a request's status from its lines after a slip is made or cancelled. */
export async function settleRequest(ctx: Context, requestId: string) {
  // The request's status follows its lines; the server sets it whatever the user's own rights on requests.
  const supabase = createAdminClient();
  const { data: req } = await supabase.from("stock_requests").select("status").eq("id", requestId).eq("company_id", ctx.companyId).maybeSingle();
  if (!req || ["Cancelled", "Stock Check Only"].includes(req.status)) return;
  const { data: lines } = await supabase.from("stock_request_lines").select("qty_found, picking_slip_id").eq("request_id", requestId).eq("removed", false);
  const all = (lines ?? []) as any[];
  const onSlip = all.filter((l) => l.picking_slip_id);
  const counted = all.every((l) => entered(l.qty_found));
  // Done when every line is on a slip, or was counted at 0 (what was short is bought, not put on a later slip).
  const done = all.every((l) => l.picking_slip_id || (entered(l.qty_found) && Number(l.qty_found) === 0));
  let status = req.status;
  if (onSlip.length) status = done ? "Converted To Picking Slip" : "Part Picked";
  else if (req.status === "Converted To Picking Slip" || req.status === "Part Picked") status = counted ? "Checked" : "Requested";
  if (status !== req.status) await supabase.from("stock_requests").update({ status }).eq("id", requestId);
}
