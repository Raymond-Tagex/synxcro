"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { logTicket } from "@/lib/om/ticket-log";
import { OPEN_TICKET_STATUSES, type TicketStatus } from "@/lib/om/tickets";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/tagex/session";
import { cleanLines } from "@/lib/warehouse/lines";
import { actorName } from "@/lib/warehouse/slips";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}#spares`);
const list = (lines: { qty: number | string; code: string | null; description: string }[]) =>
  lines.map((l) => `${l.qty} × ${l.code ? `${l.code} ` : ""}${l.description}`).join("\n");

async function loadTicket(ctx: Context, id: string, path: string) {
  const { data } = await ctx.supabase.from("tickets").select("id, ticket_ref, status, priority, job_id").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!data) back("/app/tickets", "That ticket was not found.");
  return data as any;
}

function refresh(id: string, visitId?: string | null) {
  revalidatePath(`/app/tickets/${id}`);
  revalidatePath("/app/tickets");
  if (visitId) revalidatePath(`/app/schedule/visit/${visitId}`);
}

/**
 * Ask for spares on a ticket (Tagex: "Spares requested"). Lines come from the stock list or are typed. A ticket still
 * being worked, or being monitored, moves to Awaiting Spares; a closed or cancelled ticket takes no spares.
 */
export async function addSpares(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "ticket_id");
  const path = `/app/tickets/${id}`;
  if (!(ctx.can("tickets", "create") || ctx.can("tickets", "edit"))) back(path, "Your role can't ask for spares.");
  const t = await loadTicket(ctx, id, path);
  if (["Closed", "Cancelled"].includes(t.status)) back(path, `The ticket is ${t.status.toLowerCase()}: reopen it before asking for spares.`);
  let visitId: string | null = str(formData, "visit_id") || null;
  if (visitId) {
    const { data: v } = await ctx.supabase.from("site_visits").select("id").eq("id", visitId).eq("ticket_id", id).eq("company_id", ctx.companyId).maybeSingle();
    if (!v) back(path, "That visit is not on this ticket.");
  }
  const cleaned = await cleanLines(ctx, str(formData, "lines"), createAdminClient());
  if ("error" in cleaned) back(path, cleaned.error!);
  const lines = cleaned.lines!;
  if (!lines.length) back(path, "Add at least one spare.");
  const { error } = await ctx.supabase.from("ticket_spares").insert(
    lines.map((l) => ({
      company_id: ctx.companyId, ticket_id: id, visit_id: visitId, stock_item_id: l.stock_item_id, code: l.code, description: l.description,
      unit: l.unit, qty_requested: l.qty_required, note: str(formData, "note") || null, created_by_name: actorName(ctx), created_by_email: ctx.email,
    })),
  );
  if (error) back(path, error.message);

  let moved: TicketStatus | null = null;
  if ((OPEN_TICKET_STATUSES.includes(t.status) || t.status === "Monitoring") && t.status !== "Awaiting Spares") moved = "Awaiting Spares";
  if (moved) {
    const patch: Record<string, unknown> = { status: moved };
    if (t.status === "Monitoring") Object.assign(patch, { monitored_by: null, monitoring_ends: null });
    await ctx.supabase.from("tickets").update(patch).eq("id", id).eq("company_id", ctx.companyId);
  }
  await logTicket(ctx, id, "Spares", `Spares requested${visitId ? " for a visit" : ""}:\n${list(lines.map((l) => ({ qty: l.qty_required, code: l.code, description: l.description })))}`, moved ? t.status : null, moved);
  refresh(id, visitId);
  back(path, `${lines.length} spare${lines.length === 1 ? "" : "s"} requested.${moved ? " Ticket moved to Awaiting Spares." : ""}`);
}

/**
 * Send the spares not yet sent to the warehouse as one stock request (SR), on the ticket's job card and site, so the
 * warehouse picks and issues them through the usual SR -> PS -> DN.
 */
export async function sendSparesToWarehouse(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "ticket_id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("requests", "create")) back(path, "Your role can't raise stock requests. Ask the warehouse or an Admin.");
  const t = await loadTicket(ctx, id, path);
  const { data: spares } = await ctx.supabase
    .from("ticket_spares")
    .select("id, stock_item_id, code, description, unit, qty_requested, visit_id, site_visits(starts_at)")
    .eq("ticket_id", id)
    .eq("company_id", ctx.companyId)
    .eq("removed", false)
    .is("request_line_id", null)
    .is("qty_fitted", null)
    .order("created_at");
  const rows = (spares ?? []) as any[];
  if (!rows.length) back(path, "Every spare has already been sent to the warehouse.");

  let siteId: string | null = null, clientId: string | null = null, siteName: string | null = null;
  if (t.job_id) {
    const { data: job } = await ctx.supabase.from("jobs").select("site_id, sites(name, client_id)").eq("id", t.job_id).maybeSingle();
    const site = Array.isArray((job as any)?.sites) ? (job as any).sites[0] : (job as any)?.sites;
    siteId = (job as any)?.site_id ?? null;
    clientId = site?.client_id ?? null;
    siteName = site?.name ?? null;
  }
  // Needed by the first visit that takes one of these parts, if any is booked.
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const firstVisit = rows.map((r) => one(r.site_visits)?.starts_at).filter(Boolean).sort()[0] as string | undefined;
  const requiredBy = firstVisit ? new Date(Date.parse(firstVisit) + 2 * 3600000).toISOString().slice(0, 10) : null;

  const number = await nextNumber(ctx.companyId, "SR");
  const { data: req, error } = await ctx.supabase
    .from("stock_requests")
    .insert({
      company_id: ctx.companyId, number, job_id: t.job_id, site_id: siteId, client_id: clientId, request_site: siteName, ticket_id: id,
      requested_by: actorName(ctx), required_by: requiredBy, priority: ["High", "Urgent"].includes(t.priority) ? "Urgent" : "Normal",
      notes: `Spares for service ticket ${t.ticket_ref}.`, entered_by_email: ctx.email,
    })
    .select("id")
    .single();
  if (error || !req) back(path, error?.message ?? "Could not raise the stock request.");
  const { data: lines, error: lineError } = await ctx.supabase
    .from("stock_request_lines")
    .insert(rows.map((r, i) => ({ company_id: ctx.companyId, request_id: req!.id, line_no: i + 1, stock_item_id: r.stock_item_id, code: r.code, description: r.description, unit: r.unit, qty_required: r.qty_requested })))
    .select("id, line_no");
  if (lineError || !lines) back(path, `${number} was raised but its lines were not: ${lineError?.message ?? "unknown error"}`);
  // Server-owned link from each spare to its request line.
  const admin = createAdminClient();
  for (const l of lines as any[]) {
    await admin.from("ticket_spares").update({ request_line_id: l.id }).eq("id", rows[l.line_no - 1].id).eq("company_id", ctx.companyId);
  }
  await logTicket(ctx, id, "Spares", `${number} raised for the warehouse:\n${list(rows.map((r) => ({ qty: r.qty_requested, code: r.code, description: r.description })))}`);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `${number} raised from ${t.ticket_ref} (${rows.length} spares)`, result: "Allowed" });
  revalidatePath("/app/requests");
  refresh(id);
  back(path, `${number} raised with ${rows.length} line${rows.length === 1 ? "" : "s"}. The warehouse picks it as usual.`);
}

/** What was fitted on site. 0 is an answer (not used); it can be corrected, and the history keeps each entry. */
export async function recordSpareFitted(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "ticket_id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("tickets", "edit")) back(path, "Your role can't record fitted spares.");
  const raw = str(formData, "qty_fitted").replace(",", ".");
  const qty = Number(raw);
  if (raw === "" || !Number.isFinite(qty) || qty < 0) back(path, "Enter how many were fitted (0 if none).");
  const { data: s } = await ctx.supabase.from("ticket_spares").select("id, code, description, removed, visit_id").eq("id", str(formData, "spare_id")).eq("ticket_id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!s) back(path, "That spare was not found.");
  if (s!.removed) back(path, "That spare was taken off.");
  const { error } = await ctx.supabase.from("ticket_spares").update({ qty_fitted: qty, fitted_by: actorName(ctx), fitted_at: new Date().toISOString() }).eq("id", s!.id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await logTicket(ctx, id, "Spares", `Fitted: ${qty} × ${s!.code ? `${s!.code} ` : ""}${s!.description}.`);
  refresh(id, s!.visit_id);
  back(path, "Fitted quantity saved.");
}

/** Take a spare off the ticket with a reason. Never deleted; a line already with the warehouse stays on its SR. */
export async function removeSpare(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "ticket_id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("tickets", "edit")) back(path, "Your role can't take spares off.");
  const reason = str(formData, "reason");
  if (reason.length < 4) back(path, "Say why the spare is taken off.");
  const { data: s } = await ctx.supabase.from("ticket_spares").select("id, code, description, removed, request_line_id, visit_id").eq("id", str(formData, "spare_id")).eq("ticket_id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!s) back(path, "That spare was not found.");
  if (s!.removed) back(path, "That spare is already off.");
  const { error } = await ctx.supabase.from("ticket_spares").update({ removed: true, removed_reason: reason, removed_by: actorName(ctx) }).eq("id", s!.id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await logTicket(ctx, id, "Spares", `Taken off: ${s!.code ? `${s!.code} ` : ""}${s!.description}. ${reason}`);
  refresh(id, s!.visit_id);
  back(path, s!.request_line_id ? "Spare taken off. It is still on the stock request: tell the warehouse if it should not be picked." : "Spare taken off.");
}
