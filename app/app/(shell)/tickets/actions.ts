"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { companyPeople } from "@/lib/om/people";
import { logTicket } from "@/lib/om/ticket-log";
import { TICKET_CATEGORIES, TICKET_CHANNELS, TICKET_STATUSES, saToday, type TicketStatus } from "@/lib/om/tickets";
import { VISIT_PRIORITIES } from "@/lib/om/visits";
import { audit } from "@/lib/tagex/session";
import { actorName } from "@/lib/warehouse/slips";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const has = (list: readonly string[], v: string) => list.includes(v);

function refresh(id?: string) {
  revalidatePath("/app/tickets");
  revalidatePath("/app");
  if (id) revalidatePath(`/app/tickets/${id}`);
}

async function loadTicket(ctx: Context, id: string) {
  const { data } = await ctx.supabase.from("tickets").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!data) back("/app/tickets", "That ticket was not found.");
  return data as any;
}

/** The job card, if one was chosen: must be this company's. */
async function checkJob(ctx: Context, jobId: string) {
  if (!jobId) return null;
  const { data } = await ctx.supabase.from("jobs").select("id").eq("id", jobId).eq("company_id", ctx.companyId).maybeSingle();
  return data ? jobId : undefined;
}

/** Equipment named on a ticket: must be this company's. */
async function checkEquipment(ctx: Context, id: string, path: string) {
  if (!id) return null;
  const { data } = await ctx.supabase.from("site_equipment").select("id").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!data) back(path, "That equipment was not found.");
  return id;
}

/** Log a fault: numbered TKT-2026-0001, status New (or Assigned when someone is given it). */
export async function createTicket(formData: FormData) {
  const ctx = await getContext();
  if (!ctx.can("tickets", "create")) back("/app/tickets/new", "Your role can't log tickets.");
  const category = str(formData, "category");
  const subject = str(formData, "subject");
  if (!has(TICKET_CATEGORIES, category) || subject.length < 3) back("/app/tickets/new", "Category and subject are required.");
  const channel = str(formData, "channel");
  if (channel && !has(TICKET_CHANNELS, channel)) back("/app/tickets/new", "Choose how this was reported.");
  const priority = str(formData, "priority") || "Normal";
  if (!has(VISIT_PRIORITIES, priority)) back("/app/tickets/new", "Choose a priority.");
  const jobId = await checkJob(ctx, str(formData, "job_id"));
  if (jobId === undefined) back("/app/tickets/new", "That job card was not found.");
  const assignee = str(formData, "assigned_to");
  const person = assignee ? (await companyPeople(ctx)).find((p) => p.user_id === assignee) : null;
  if (assignee && !person) back("/app/tickets/new", "The person chosen is not in this company.");

  const reportedAt = str(formData, "reported_at");
  const ref = await nextNumber(ctx.companyId, "TKT");
  const { data, error } = await ctx.supabase
    .from("tickets")
    .insert({
      company_id: ctx.companyId,
      ticket_ref: ref,
      job_id: jobId,
      channel: channel || null,
      channel_detail: str(formData, "channel_detail") || null,
      reported_by: str(formData, "reported_by") || null,
      reported_at: reportedAt ? new Date(`${reportedAt}:00+02:00`).toISOString() : new Date().toISOString(),
      contact_number: str(formData, "contact_number") || null,
      category,
      subject,
      description: str(formData, "description") || null,
      asset: str(formData, "asset") || null,
      error_code: str(formData, "error_code") || null,
      priority,
      status: person ? "Assigned" : "New",
      assigned_to: person?.user_id ?? null,
      assigned_name: person?.name ?? null,
      created_by_email: ctx.email,
      created_by_name: actorName(ctx),
    })
    .select("id")
    .single();
  if (error || !data) back("/app/tickets/new", error?.message ?? "Could not log the ticket.");
  await logTicket(ctx, data!.id, "Logged", `${ref} logged${channel ? ` (${channel})` : ""}${person ? `, assigned to ${person.name}` : ""}.`, null, person ? "Assigned" : "New");
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Ticket logged ${ref}`, result: "Allowed" });
  refresh();
  back(`/app/tickets/${data!.id}`, `Ticket ${ref} logged.`);
}

/** The fault's details: what, where, who reported it. Not the status. */
export async function saveTicketDetails(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("tickets", "edit")) back(path, "Your role can't change tickets.");
  const t = await loadTicket(ctx, id);
  if (["Closed", "Cancelled"].includes(t.status)) back(path, `A ${t.status} ticket can't be changed.`);
  const category = str(formData, "category");
  const subject = str(formData, "subject");
  if (!has(TICKET_CATEGORIES, category) || subject.length < 3) back(path, "Category and subject are required.");
  const channel = str(formData, "channel");
  if (channel && !has(TICKET_CHANNELS, channel)) back(path, "Choose how this was reported.");
  const priority = str(formData, "priority");
  if (!has(VISIT_PRIORITIES, priority)) back(path, "Choose a priority.");
  const jobId = await checkJob(ctx, str(formData, "job_id"));
  if (jobId === undefined) back(path, "That job card was not found.");
  const fields = {
    category, subject, priority,
    channel: channel || null,
    channel_detail: str(formData, "channel_detail") || null,
    reported_by: str(formData, "reported_by") || null,
    contact_number: str(formData, "contact_number") || null,
    description: str(formData, "description") || null,
    asset: str(formData, "asset") || null,
    error_code: str(formData, "error_code") || null,
    job_id: jobId,
    ...(formData.has("equipment_id") ? { equipment_id: await checkEquipment(ctx, str(formData, "equipment_id"), path) } : {}),
  };
  const changed = Object.entries(fields).filter(([k, v]) => (t[k] ?? null) !== v).map(([k]) => k.replace(/_/g, " "));
  if (!changed.length) back(path, "Nothing changed.");
  const { error } = await ctx.supabase.from("tickets").update(fields).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await logTicket(ctx, id, "Details", `Changed: ${changed.join(", ")}.`);
  refresh(id);
  back(path, "Ticket saved.");
}

/**
 * Move a ticket. Resolved / Monitoring / Closed need the resolution; Monitoring needs who and an end date that has not
 * passed (Tagex guards.js); Cancelled needs a reason. Assigned needs someone.
 */
export async function setTicketStatus(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("tickets", "edit")) back(path, "Your role can't change tickets.");
  const t = await loadTicket(ctx, id);
  const to = str(formData, "to") as TicketStatus;
  if (!has(TICKET_STATUSES, to)) back(path, "Choose a status.");
  if (to === t.status) back(path, `The ticket is already ${to}.`);
  if (t.status === "Cancelled") back(path, "A cancelled ticket stays cancelled. Log a new ticket instead.");

  const patch: Record<string, unknown> = { status: to };
  const resolution = str(formData, "resolution") || t.resolution || "";
  if (["Resolved", "Monitoring", "Closed"].includes(to)) {
    if (resolution.length < 3) back(path, "Say how the fault was resolved first.");
    patch.resolution = resolution;
    if (!t.resolved_at) patch.resolved_at = new Date().toISOString();
  }
  if (to === "Monitoring") {
    const by = str(formData, "monitored_by");
    const ends = str(formData, "monitoring_ends");
    if (!by || !/^\d{4}-\d{2}-\d{2}$/.test(ends)) back(path, "A ticket goes to Monitoring with who is monitoring it and the date monitoring ends.");
    if (ends < saToday()) back(path, `Monitoring cannot end on ${ends}: that date has passed.`);
    patch.monitored_by = by;
    patch.monitoring_ends = ends;
  }
  if (to === "Closed") patch.closed_at = new Date().toISOString();
  if (to === "Cancelled") {
    const reason = str(formData, "cancel_reason");
    if (reason.length < 6) back(path, "Say why the ticket is cancelled.");
    patch.cancel_reason = reason;
  }
  if (to === "Assigned" && !t.assigned_to) back(path, "Assign the ticket to someone first (below).");
  // Reopened: it is no longer closed.
  if (["Closed", "Resolved", "Monitoring"].includes(t.status) && !["Closed", "Resolved", "Monitoring"].includes(to)) patch.closed_at = null;

  const { error } = await ctx.supabase.from("tickets").update(patch).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  const note = str(formData, "note");
  const extra = to === "Monitoring" ? ` Monitored by ${patch.monitored_by} until ${patch.monitoring_ends}.` : to === "Cancelled" ? ` ${patch.cancel_reason}` : "";
  await logTicket(ctx, id, "Status", `${t.status} → ${to}.${extra}${note ? ` ${note}` : ""}`, t.status, to);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Ticket ${t.ticket_ref}: ${t.status} -> ${to}`, result: "Allowed" });
  refresh(id);
  back(path, `Ticket moved to ${to}.`);
}

/** Give the ticket to someone (a company person). A New ticket becomes Assigned. */
export async function assignTicket(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("tickets", "edit")) back(path, "Your role can't change tickets.");
  const t = await loadTicket(ctx, id);
  if (["Closed", "Cancelled"].includes(t.status)) back(path, `A ${t.status} ticket can't be reassigned.`);
  const who = str(formData, "assigned_to");
  const person = who ? (await companyPeople(ctx)).find((p) => p.user_id === who) : null;
  if (who && !person) back(path, "The person chosen is not in this company.");
  const patch: Record<string, unknown> = { assigned_to: person?.user_id ?? null, assigned_name: person?.name ?? null };
  if (person && t.status === "New") patch.status = "Assigned";
  const { error } = await ctx.supabase.from("tickets").update(patch).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await logTicket(ctx, id, "Details", person ? `Assigned to ${person.name}.` : "No longer assigned.", patch.status ? t.status : null, (patch.status as string) ?? null);
  refresh(id);
  back(path, person ? `Assigned to ${person.name}.` : "Unassigned.");
}

/** A note on the ticket's history. */
export async function addTicketNote(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/tickets/${id}`;
  if (!ctx.can("tickets", "edit") && !ctx.can("tickets", "create")) back(path, "Your role can't add notes.");
  await loadTicket(ctx, id);
  const text = str(formData, "text");
  if (text.length < 2) back(path, "Write the note first.");
  await logTicket(ctx, id, "Note", text);
  refresh(id);
  back(path, "Note added.");
}

/** Whether the client pays, and what the ticket cost. Only for people allowed to see the money (RLS: ticket_costs). */
export async function saveTicketCost(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/tickets/${id}`;
  if (ctx.hidden("tickets", "cost_recoverable") || !ctx.can("tickets", "edit")) back(path, "Your role can't set a ticket's cost.");
  await loadTicket(ctx, id);
  const raw = str(formData, "cost").replace(/[\sR,]/g, "");
  const cost = raw ? Number(raw) : null;
  if (cost !== null && (!Number.isFinite(cost) || cost < 0)) back(path, "Enter the cost as a number, e.g. 1500.00.");
  const recoverable = formData.get("cost_recoverable") === "on";
  const { error } = await ctx.supabase
    .from("ticket_costs")
    .upsert({ ticket_id: id, company_id: ctx.companyId, cost_recoverable: recoverable, cost: cost === null ? null : Math.round(cost * 100) / 100, updated_by: actorName(ctx), updated_at: new Date().toISOString() });
  if (error) back(path, error.code === "42501" ? "Your role can't set a ticket's cost." : error.message);
  // The history is read by everyone on the ticket, technicians too: say that the money changed, never what it is.
  await logTicket(ctx, id, "Cost", "Cost details updated.");
  refresh(id);
  back(path, "Cost saved.");
}
