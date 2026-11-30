"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { audit } from "@/lib/tagex/session";
import { actorName, appendNote, entered, makeSlip, settleRequest, stamp } from "@/lib/warehouse/slips";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const OPEN_FOR_COUNTS = ["Requested", "Part Picked"];

type InLine = { stock_item_id: string | null; code: string; description: string; unit: string; qty: string };

/** Checks and matches lines from the editor: stock list items by id; typed or pasted ones by code, then by name. */
async function cleanLines(ctx: Context, raw: string) {
  let input: InLine[] = [];
  try {
    input = JSON.parse(raw || "[]");
  } catch {
    return { error: "The lines could not be read. Please try again." };
  }
  const out: { stock_item_id: string | null; code: string | null; description: string; unit: string | null; qty_required: number }[] = [];
  for (const [i, l] of input.entries()) {
    const qty = Number(String(l.qty ?? "").replace(",", "."));
    if (!Number.isFinite(qty) || qty <= 0) return { error: `Line ${i + 1}: enter a quantity above 0.` };
    let item: any = null;
    if (l.stock_item_id) {
      item = (await ctx.supabase.from("stock_items").select("id, code, name, unit").eq("id", l.stock_item_id).maybeSingle()).data;
    } else {
      const text = (l.code || l.description || "").trim();
      if (text) {
        item = (await ctx.supabase.from("stock_items").select("id, code, name, unit").ilike("code", text.replace(/[%_]/g, "")).limit(1).maybeSingle()).data
          ?? (await ctx.supabase.from("stock_items").select("id, code, name, unit").ilike("name", text.replace(/[%_]/g, "")).limit(1).maybeSingle()).data;
      }
    }
    const description = (item?.name ?? l.description ?? "").trim() || (l.code ?? "").trim();
    if (!description) return { error: `Line ${i + 1}: describe the item or pick it from the stock list.` };
    out.push({
      stock_item_id: item?.id ?? null,
      code: item?.code ?? ((l.code ?? "").trim() || null),
      description,
      unit: (l.unit ?? "").trim() || item?.unit || null,
      qty_required: qty,
    });
  }
  return { lines: out };
}

async function load(ctx: Context, id: string) {
  const { data: req } = await ctx.supabase.from("stock_requests").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!req) notFound();
  const { data: lines } = await ctx.supabase.from("stock_request_lines").select("*").eq("request_id", id).eq("removed", false).order("line_no");
  return { req, lines: (lines ?? []) as any[] };
}

export async function createRequest(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.can("requests", "create")) back("/app/requests", "Your role can't create stock requests.");
  const cleaned = await cleanLines(ctx, String(formData.get("lines") ?? ""));
  if ("error" in cleaned) back("/app/requests/new", cleaned.error!);
  const lines = cleaned.lines!;
  if (!lines.length) back("/app/requests/new", "Add at least one line.");

  const siteId = str(formData, "site_id") || null;
  let clientId: string | null = null;
  let siteName = str(formData, "request_site");
  if (siteId) {
    const { data: site } = await ctx.supabase.from("sites").select("name, client_id").eq("id", siteId).maybeSingle();
    clientId = site?.client_id ?? null;
    siteName = siteName || site?.name || "";
  }
  const number = await nextNumber(ctx.companyId, "SR");
  const { data: req, error } = await ctx.supabase
    .from("stock_requests")
    .insert({
      company_id: ctx.companyId,
      number,
      job_id: str(formData, "job_id") || null,
      site_id: siteId,
      client_id: clientId,
      request_site: siteName || null,
      requested_by: str(formData, "requested_by") || actorName(ctx),
      required_by: str(formData, "required_by") || null,
      priority: str(formData, "priority") === "Urgent" ? "Urgent" : "Normal",
      notes: str(formData, "notes") || null,
      entered_by_email: ctx.email,
    })
    .select("id")
    .single();
  if (error || !req) back("/app/requests/new", error?.message ?? "Could not save the request.");
  const { error: lineError } = await ctx.supabase
    .from("stock_request_lines")
    .insert(lines.map((l, i) => ({ ...l, company_id: ctx.companyId, request_id: req!.id, line_no: i + 1 })));
  if (lineError) back(`/app/requests/${req!.id}`, `The request was saved but its lines were not: ${lineError.message}`);
  revalidatePath("/app/requests");
  back(`/app/requests/${req!.id}`, `${number} saved with ${lines.length} line${lines.length === 1 ? "" : "s"}.`);
}

/** The warehouse count at the store. 0 is an answer; blank means not counted yet. */
export async function saveCounts(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  if (!ctx.can("request_lines", "edit")) back(path, "Your role can't record counts.");
  const { req, lines } = await load(ctx, id);
  if (!OPEN_FOR_COUNTS.includes(req.status)) back(path, `${req.number} is ${req.status}; counts can't be changed now.`);
  let changed = 0;
  for (const l of lines) {
    if (l.picking_slip_id) continue; // once on a slip, a line's count stands
    const raw = formData.get(`count_${l.id}`);
    if (raw === null) continue;
    const v = String(raw).trim().replace(",", ".");
    const next = v === "" ? null : Number(v);
    if (next !== null && (!Number.isFinite(next) || next < 0)) back(path, `Line ${l.line_no}: a count must be 0 or more.`);
    if ((l.qty_found === null ? null : Number(l.qty_found)) !== next) {
      await ctx.supabase.from("stock_request_lines").update({ qty_found: next }).eq("id", l.id);
      changed++;
    }
  }
  revalidatePath(path);
  back(path, changed ? `Counts saved (${changed} line${changed === 1 ? "" : "s"}).` : "Nothing changed.");
}

export async function markChecked(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  if (!ctx.can("requests", "edit")) back(path, "Your role can't check requests.");
  const { req, lines } = await load(ctx, id);
  if (!OPEN_FOR_COUNTS.includes(req.status)) back(path, `${req.number} is ${req.status}.`);
  const blank = lines.filter((l) => !entered(l.qty_found));
  if (blank.length) back(path, `Every line needs a count first (0 is fine). Not counted: line${blank.length === 1 ? "" : "s"} ${blank.slice(0, 8).map((l) => l.line_no).join(", ")}${blank.length > 8 ? "…" : ""}.`);
  const first = !req.checked_at;
  await ctx.supabase.from("stock_requests").update({
    status: "Checked",
    checked_by: actorName(ctx),
    ...(first ? { checked_at: new Date().toISOString() } : {}),
  }).eq("id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: checked`, result: "Allowed" });
  revalidatePath(path);
  back(path, `${req.number} is checked.`);
}

/** Closes a checked request that was only ever a count, or reopens it. A reason is required both ways. */
export async function stockCheckOnly(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  const reason = str(formData, "reason");
  if (!ctx.can("requests", "edit")) back(path, "Your role can't change requests.");
  if (!reason) back(path, "Give a reason.");
  const { req } = await load(ctx, id);
  const reopen = req.status === "Stock Check Only";
  if (!reopen && req.status !== "Checked") back(path, "Only a checked request can be closed as a stock check.");
  await ctx.supabase.from("stock_requests").update({
    status: reopen ? "Checked" : "Stock Check Only",
    notes: appendNote(req.notes, `${stamp()} ${actorName(ctx)}: ${reopen ? "reopened" : "closed as stock check only"} (${reason})`),
  }).eq("id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: ${reopen ? "reopen stock check" : "stock check only"}`, result: "Allowed" });
  revalidatePath(path);
  back(path, reopen ? "Reopened as Checked." : "Closed as a stock check only.");
}

/** Full slip (from Checked): every line not yet on a slip, at the quantity asked. */
export async function createSlip(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  if (!ctx.can("slips", "create")) back(path, "Your role can't create picking slips.");
  const { req, lines } = await load(ctx, id);
  if (req.status !== "Checked") back(path, "A full picking slip is made from a checked request.");
  const take = lines.filter((l) => !l.picking_slip_id);
  if (!take.length) back(path, "Every line is already on a picking slip.");
  let slip;
  try {
    slip = await makeSlip(ctx, req, take, (l) => Number(l.qty_required));
  } catch (e: any) {
    back(path, e?.message ?? "Could not create the picking slip.");
  }
  await settleRequest(ctx, id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: picking slip ${slip!.number}`, result: "Allowed" });
  revalidatePath(path);
  redirect(`/app/picking/${slip!.id}?message=${encodeURIComponent(`${slip!.number} created from ${req.number}.`)}`);
}

/** Part slip (Requested or Part Picked): every line counted above 0 and not on a slip, for the quantity found. */
export async function createPartSlip(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  if (!ctx.can("slips", "create")) back(path, "Your role can't create picking slips.");
  const { req, lines } = await load(ctx, id);
  if (!OPEN_FOR_COUNTS.includes(req.status)) back(path, "A part picking slip is made while the request is Requested or Part Picked.");
  const take = lines.filter((l) => !l.picking_slip_id && entered(l.qty_found) && Number(l.qty_found) > 0);
  if (!take.length) back(path, "No counted lines with stock found are waiting for a slip. Save counts first.");
  let slip;
  try {
    slip = await makeSlip(ctx, req, take, (l) => Math.min(Number(l.qty_found), Number(l.qty_required)));
  } catch (e: any) {
    back(path, e?.message ?? "Could not create the picking slip.");
  }
  await settleRequest(ctx, id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: part picking slip ${slip!.number}`, result: "Allowed" });
  revalidatePath(path);
  redirect(`/app/picking/${slip!.id}?message=${encodeURIComponent(`${slip!.number} created for ${take.length} line${take.length === 1 ? "" : "s"} of ${req.number}.`)}`);
}

export async function cancelRequest(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  const reason = str(formData, "reason");
  if (!ctx.can("requests", "cancel") && !ctx.canManageUsers) back(path, "Your role can't cancel requests.");
  if (!reason) back(path, "Give a reason for cancelling.");
  const { req } = await load(ctx, id);
  const standing = (await ctx.supabase.from("picking_slips").select("number").eq("request_id", id).neq("status", "Cancelled")).data as any[] | null;
  if ((standing ?? []).length) back(path, `Cancel the picking slip${standing!.length === 1 ? "" : "s"} first: ${standing!.map((s) => s.number).join(", ")}.`);
  await ctx.supabase.from("stock_requests").update({
    status: "Cancelled",
    notes: appendNote(req.notes, `${stamp()} ${actorName(ctx)}: cancelled (${reason})`),
  }).eq("id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: cancelled`, result: "Allowed" });
  revalidatePath(path);
  back(path, `${req.number} is cancelled. It stays on record.`);
}

/**
 * Admin RESET. FULL when no picking slip stands: counts cleared, back to Requested.
 * REOPEN when one does: lines on standing slips are untouched; the others' counts are cleared and the
 * request goes to Part Picked so the warehouse can count again and make a part slip.
 */
export async function resetRequest(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  const reason = str(formData, "reason");
  if (!ctx.canManageUsers) notFound();
  if (!reason) back(path, "Give a reason for the reset.");
  const { req, lines } = await load(ctx, id);
  if (req.status === "Cancelled") back(path, "A cancelled request can't be reset.");
  const slips = (await ctx.supabase.from("picking_slips").select("id, status").eq("request_id", id)).data as any[] | null;
  const standing = new Set((slips ?? []).filter((s) => s.status !== "Cancelled").map((s) => s.id));
  const free = lines.filter((l) => !l.picking_slip_id || !standing.has(l.picking_slip_id));
  if (standing.size && !free.length) back(path, "Every line is on a standing picking slip; there is nothing to reopen.");
  for (const l of free) await ctx.supabase.from("stock_request_lines").update({ qty_found: null, picking_slip_id: null }).eq("id", l.id);
  const full = standing.size === 0;
  await ctx.supabase.from("stock_requests").update({
    status: full ? "Requested" : "Part Picked",
    checked_by: null,
    checked_at: null,
    notes: appendNote(req.notes, `--- ${full ? "RESET TO REQUESTED" : "REOPENED FOR PART PICKING SLIPS"} (Admin) --- ${stamp()} ${actorName(ctx)}: ${reason}`),
  }).eq("id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: ${full ? "reset" : "reopen"} (${free.length} lines cleared)`, result: "Allowed" });
  revalidatePath(path);
  back(path, full ? "Reset to Requested. Lines can be counted, added or taken off again." : "Reopened for part picking slips.");
}

/** A request is open (its first stage) while Requested, nothing counted and nothing on a slip. */
const isOpen = (req: any, lines: any[]) => req.status === "Requested" && lines.every((l) => !entered(l.qty_found) && !l.picking_slip_id);

/** Admin: add lines to an open request. */
export async function addLines(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/requests/${id}`;
  if (!ctx.canManageUsers) notFound();
  const { req, lines } = await load(ctx, id);
  if (!isOpen(req, lines)) back(path, "Lines can only be changed while the request is open (Requested, nothing counted). Use RESET first.");
  const cleaned = await cleanLines(ctx, String(formData.get("lines") ?? ""));
  if ("error" in cleaned) back(path, cleaned.error!);
  const { data: last } = await ctx.supabase.from("stock_request_lines").select("line_no").eq("request_id", id).order("line_no", { ascending: false }).limit(1).maybeSingle();
  const start = (last?.line_no ?? 0) + 1;
  const { error } = await ctx.supabase.from("stock_request_lines").insert(cleaned.lines!.map((l, i) => ({ ...l, company_id: ctx.companyId, request_id: id, line_no: start + i })));
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: ${cleaned.lines!.length} lines added (Admin)`, result: "Allowed" });
  revalidatePath(path);
  back(path, `${cleaned.lines!.length} line${cleaned.lines!.length === 1 ? "" : "s"} added.`);
}

/** Admin: take a line off an open request. It is marked removed, never deleted. */
export async function removeLine(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const lineId = str(formData, "line_id");
  const path = `/app/requests/${id}`;
  if (!ctx.canManageUsers) notFound();
  const { req, lines } = await load(ctx, id);
  if (!isOpen(req, lines)) back(path, "Lines can only be taken off while the request is open. Use RESET first.");
  if (lines.length <= 1) back(path, "A request needs at least one line. Cancel the request instead.");
  await ctx.supabase.from("stock_request_lines").update({ removed: true }).eq("id", lineId).eq("request_id", id);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${req.number}: line taken off (Admin)`, result: "Allowed" });
  revalidatePath(path);
  back(path, "Line taken off. It stays on record.");
}
