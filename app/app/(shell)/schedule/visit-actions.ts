"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getContext, type Context } from "@/lib/company";
import { nextNumber } from "@/lib/numbers";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/tagex/session";
import { actorName } from "@/lib/warehouse/slips";
import { ACTIVE_STATUSES, NEXT_STEPS, VISIT_PRIORITIES, VISIT_TYPES, isDate, sastTime, sastToIso, type VisitStatus } from "@/lib/om/visits";
import { companyPeople } from "@/lib/om/people";
import { ticketVisitBooked } from "@/lib/om/ticket-log";

export type VisitFormState = { error?: string; conflicts?: string[] };

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (path: string, text: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}message=${encodeURIComponent(text)}`);
const JOB_TYPES = ["om", "ci", "residential", "general"];

function refresh(visitId?: string, jobId?: string) {
  revalidatePath("/app/schedule");
  revalidatePath("/app/schedule/jobs");
  revalidatePath("/app");
  if (visitId) revalidatePath(`/app/schedule/visit/${visitId}`);
  if (jobId) revalidatePath(`/app/schedule/jobs/${jobId}`);
}

/**
 * Active visits (Scheduled, Confirmed, In Progress) that put one of these technicians somewhere else in [start, end).
 * Read with the service client, filtered to the company: a technician who sees only their own visits must still be
 * told when a colleague is double-booked.
 */
async function findConflicts(companyId: string, userIds: string[], startIso: string, endIso: string, excludeVisitId?: string) {
  if (!userIds.length) return [];
  const { data } = await createAdminClient()
    .from("visit_technicians")
    .select("user_id, name, site_visits!inner(id, starts_at, ends_at, status, company_id, jobs(jc_number, title))")
    .eq("company_id", companyId)
    .in("user_id", userIds)
    .eq("site_visits.company_id", companyId)
    .in("site_visits.status", ACTIVE_STATUSES)
    .lt("site_visits.starts_at", endIso)
    .gt("site_visits.ends_at", startIso);
  return ((data ?? []) as any[])
    .map((t) => ({ t, v: Array.isArray(t.site_visits) ? t.site_visits[0] : t.site_visits }))
    .filter(({ v }) => v && v.id !== excludeVisitId)
    .map(({ t, v }) => {
      const job = Array.isArray(v.jobs) ? v.jobs[0] : v.jobs;
      return `${t.name ?? "A technician"} is on ${job?.jc_number ?? "another job card"}${job?.title ? ` (${job.title})` : ""} ${sastTime(v.starts_at)}–${sastTime(v.ends_at)}, ${v.status}`;
    });
}

/**
 * New visit, or a change to one. Returns what went wrong instead of redirecting, so the form keeps what was typed:
 * a double booking is refused until a reason is given, and the clashes are listed.
 */
export async function saveVisit(_prev: VisitFormState, formData: FormData): Promise<VisitFormState> {
  const ctx = await getContext();
  const visitId = str(formData, "visit_id");
  if (!ctx.can("jobs", visitId ? "edit" : "create")) return { error: "Your role can't book site visits." };

  let existing: any = null;
  if (visitId) {
    const { data } = await ctx.supabase.from("site_visits").select("*").eq("id", visitId).eq("company_id", ctx.companyId).maybeSingle();
    if (!data) return { error: "That visit was not found." };
    existing = data;
    if (["Completed", "Cancelled", "Rescheduled"].includes(existing.status)) return { error: `This visit is ${existing.status}: it can't be changed.` };
  }

  const date = str(formData, "date");
  const endDate = str(formData, "end_date") || date;
  const startsAt = sastToIso(date, str(formData, "start"));
  const endsAt = sastToIso(endDate, str(formData, "end"));
  if (!isDate(date) || !startsAt) return { error: "Give the date and the start time." };
  if (!endsAt) return { error: "Give the end time." };
  if (Date.parse(endsAt) <= Date.parse(startsAt)) return { error: "The visit must end after it starts." };
  const visitType = str(formData, "visit_type");
  if (!(VISIT_TYPES as readonly string[]).includes(visitType)) return { error: "Choose the type of visit." };
  const priority = str(formData, "priority");
  if (!(VISIT_PRIORITIES as readonly string[]).includes(priority)) return { error: "Choose a priority." };

  // Technicians: people of this company only.
  const people = await companyPeople(ctx);
  const picked = [...new Set(formData.getAll("tech").map(String))];
  const techs = people.filter((p) => picked.includes(p.user_id));
  if (techs.length !== picked.length) return { error: "A technician chosen is not in this company. Reload the page and try again." };

  const reason = str(formData, "conflict_reason");
  const conflicts = await findConflicts(ctx.companyId, techs.map((t) => t.user_id), startsAt, endsAt, visitId || undefined);
  if (conflicts.length && reason.length < 6) return { conflicts, error: "A technician is already booked at that time. Change the time or technicians, or say why it is booked anyway." };

  // The job card: chosen, or made here.
  let jobId = visitId ? existing.job_id : str(formData, "job_id");
  if (!visitId && (!jobId || jobId === "new")) {
    const title = str(formData, "job_title");
    if (title.length < 2) return { error: "Give the new job card a title, or choose an existing job card." };
    const jobType = str(formData, "job_type");
    const typed = str(formData, "jc_number").toUpperCase();
    const jc = ctx.canManageUsers && typed ? typed : await nextNumber(ctx.companyId, "JC");
    const { data: job, error } = await ctx.supabase
      .from("jobs")
      .insert({ company_id: ctx.companyId, jc_number: jc, title, job_type: JOB_TYPES.includes(jobType) ? jobType : "om", site_id: str(formData, "site_id") || null, scheduled_date: date })
      .select("id")
      .single();
    if (error || !job) return { error: error?.code === "23505" ? `Job card ${jc} already exists.` : error?.message ?? "Could not make the job card." };
    jobId = job.id;
  } else if (!visitId) {
    const { data: job } = await ctx.supabase.from("jobs").select("id").eq("id", jobId).eq("company_id", ctx.companyId).maybeSingle();
    if (!job) return { error: "Choose the job card." };
  }

  // A visit for a service ticket: the ticket must be this company's and still open.
  const ticketId = visitId ? null : str(formData, "ticket_id") || null;
  if (ticketId) {
    const { data: tk } = await ctx.supabase.from("tickets").select("id, status").eq("id", ticketId).eq("company_id", ctx.companyId).maybeSingle();
    if (!tk) return { error: "That ticket was not found." };
    if (["Closed", "Cancelled"].includes(tk.status)) return { error: `The ticket is ${tk.status}: book no more visits for it.` };
  }

  const status = str(formData, "status");
  const fields = {
    starts_at: startsAt,
    ends_at: endsAt,
    visit_type: visitType,
    priority,
    notes: str(formData, "notes") || null,
    conflict_reason: conflicts.length ? reason : existing?.conflict_reason ?? null,
  };
  let id = visitId;
  if (visitId) {
    const { error } = await ctx.supabase.from("site_visits").update(fields).eq("id", visitId).eq("company_id", ctx.companyId);
    if (error) return { error: error.message };
  } else {
    const { data: v, error } = await ctx.supabase
      .from("site_visits")
      .insert({ ...fields, company_id: ctx.companyId, job_id: jobId, ticket_id: ticketId, status: status === "Draft" ? "Draft" : "Scheduled", created_by_email: ctx.email, created_by_name: actorName(ctx) })
      .select("id")
      .single();
    if (error || !v) return { error: error?.message ?? "Could not save the visit." };
    id = v.id;
  }

  // Technicians: add the new, take off the ones no longer on it.
  const { data: on } = await ctx.supabase.from("visit_technicians").select("user_id").eq("visit_id", id);
  const had = new Set(((on ?? []) as any[]).map((t) => t.user_id));
  const off = [...had].filter((u) => !picked.includes(u));
  if (off.length) await ctx.supabase.from("visit_technicians").delete().eq("visit_id", id).in("user_id", off);
  const add = techs.filter((t) => !had.has(t.user_id));
  if (add.length) {
    const { error } = await ctx.supabase.from("visit_technicians").insert(add.map((t) => ({ visit_id: id, company_id: ctx.companyId, user_id: t.user_id, name: t.name, email: t.email })));
    if (error) return { error: `The visit was saved but its technicians were not: ${error.message}` };
  }
  if (ticketId && status !== "Draft") await ticketVisitBooked(ctx, ticketId, jobId, `${date} ${str(formData, "start")}`, id);
  if (ticketId) revalidatePath(`/app/tickets/${ticketId}`);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Visit ${visitId ? "changed" : "booked"} ${date} ${str(formData, "start")}${conflicts.length ? " (double booking accepted)" : ""}`, result: "Allowed", reason: conflicts.length ? reason : undefined });
  refresh(id, jobId);
  redirect(`/app/schedule/visit/${id}?message=${encodeURIComponent(visitId ? "Visit saved." : "Visit booked.")}`);
}

async function loadVisit(ctx: Context, id: string) {
  const { data } = await ctx.supabase.from("site_visits").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!data) back("/app/schedule", "That visit was not found.");
  return data as any;
}

/** Schedule, confirm or start a visit. */
export async function setVisitStatus(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/schedule/visit/${id}`;
  if (!ctx.can("jobs", "edit")) back(path, "Your role can't change visits.");
  const v = await loadVisit(ctx, id);
  const to = str(formData, "to") as VisitStatus;
  if (!(NEXT_STEPS[v.status as VisitStatus] ?? []).some((s) => s.to === to)) back(path, `A ${v.status} visit can't go to ${to}.`);
  const { error } = await ctx.supabase
    .from("site_visits")
    .update({ status: to, ...(to === "In Progress" ? { started_at: new Date().toISOString() } : {}) })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  refresh(id, v.job_id);
  back(path, `Visit ${to === "In Progress" ? "started" : to.toLowerCase()}.`);
}

/** Done on site: what was found and done is required. */
export async function completeVisit(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/schedule/visit/${id}`;
  if (!ctx.can("jobs", "edit")) back(path, "Your role can't complete visits.");
  const v = await loadVisit(ctx, id);
  if (!["Scheduled", "Confirmed", "In Progress"].includes(v.status)) back(path, `A ${v.status} visit can't be completed.`);
  const work = str(formData, "work_done");
  if (work.length < 3) back(path, "Say what was found and done on site.");
  const { error } = await ctx.supabase
    .from("site_visits")
    .update({ status: "Completed", work_done: work, completed_at: new Date().toISOString(), completed_by: actorName(ctx), started_at: v.started_at ?? new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Visit completed (${id})`, result: "Allowed" });
  refresh(id, v.job_id);
  back(path, "Visit completed.");
}

/** Cancelled with a reason; never deleted. */
export async function cancelVisit(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/schedule/visit/${id}`;
  if (!ctx.can("jobs", "edit")) back(path, "Your role can't cancel visits.");
  const v = await loadVisit(ctx, id);
  if (["Completed", "Cancelled", "Rescheduled"].includes(v.status)) back(path, `A ${v.status} visit can't be cancelled.`);
  const why = str(formData, "reason");
  if (why.length < 6) back(path, "Say why the visit is cancelled.");
  const { error } = await ctx.supabase.from("site_visits").update({ status: "Cancelled", cancel_reason: why }).eq("id", id).eq("company_id", ctx.companyId);
  if (error) back(path, error.message);
  await audit({ email: ctx.email, companyId: ctx.companyId, action: `Visit cancelled (${id})`, result: "Allowed", reason: why });
  refresh(id, v.job_id);
  back(path, "Visit cancelled.");
}

/**
 * Rescheduled: this visit is kept, marked Rescheduled, and a new one is booked at the new time with the same job card,
 * technicians, type and priority. The double-booking check applies to the new time.
 */
export async function rescheduleVisit(formData: FormData) {
  const ctx = await getContext();
  const id = str(formData, "id");
  const path = `/app/schedule/visit/${id}`;
  if (!ctx.can("jobs", "edit") || !ctx.can("jobs", "create")) back(path, "Your role can't reschedule visits.");
  const v = await loadVisit(ctx, id);
  if (!["Draft", "Scheduled", "Confirmed"].includes(v.status)) back(path, `A ${v.status} visit can't be rescheduled.`);
  const date = str(formData, "date");
  const startsAt = sastToIso(date, str(formData, "start"));
  const endsAt = sastToIso(str(formData, "end_date") || date, str(formData, "end"));
  if (!startsAt || !endsAt || Date.parse(endsAt) <= Date.parse(startsAt)) back(path, "Give the new date, a start time and an end time after it.");
  const { data: on } = await ctx.supabase.from("visit_technicians").select("user_id, name, email").eq("visit_id", id);
  const techs = (on ?? []) as any[];
  const reason = str(formData, "conflict_reason");
  const conflicts = await findConflicts(ctx.companyId, techs.map((t) => t.user_id), startsAt!, endsAt!, id);
  if (conflicts.length && reason.length < 6) back(path, `Not rescheduled: ${conflicts.join("; ")}. Choose another time, or give a reason to book it anyway.`);

  const { data: nv, error } = await ctx.supabase
    .from("site_visits")
    .insert({
      company_id: ctx.companyId, job_id: v.job_id, ticket_id: v.ticket_id ?? null, starts_at: startsAt, ends_at: endsAt, visit_type: v.visit_type, priority: v.priority,
      status: "Scheduled", notes: v.notes, conflict_reason: conflicts.length ? reason : null, created_by_email: ctx.email, created_by_name: actorName(ctx),
    })
    .select("id")
    .single();
  if (error || !nv) back(path, error?.message ?? "Could not book the new visit.");
  if (techs.length) await ctx.supabase.from("visit_technicians").insert(techs.map((t) => ({ visit_id: nv!.id, company_id: ctx.companyId, user_id: t.user_id, name: t.name, email: t.email })));
  await ctx.supabase.from("site_visits").update({ status: "Rescheduled", cancel_reason: str(formData, "why") || `Moved to ${date} ${str(formData, "start")}` }).eq("id", id).eq("company_id", ctx.companyId);
  refresh(id, v.job_id);
  redirect(`/app/schedule/visit/${nv!.id}?message=${encodeURIComponent(`Rescheduled to ${date} ${str(formData, "start")}. The old visit is kept, marked Rescheduled.`)}`);
}

