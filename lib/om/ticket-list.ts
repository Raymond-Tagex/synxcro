import "server-only";
import type { Context } from "@/lib/company";
import { OPEN_TICKET_STATUSES, TICKET_CATEGORIES } from "@/lib/om/tickets";

export const TICKET_SHOWS = { open: "Open", monitoring: "Monitoring", resolved: "Resolved", closed: "Closed or cancelled", all: "All" } as const;
export const TICKET_SORTS = { ref: "Ticket number", date: "Date reported", tech: "Technician" } as const;
export type TicketListParams = { show?: string; category?: string; mine?: string; q?: string; sort?: string };

export type TicketListRow = {
  id: string; ticket_ref: string; subject: string; category: string; priority: string; status: string;
  assigned_name: string | null; reported_at: string; reported_by: string | null; channel: string | null;
  monitoring_ends: string | null; resolved_at: string | null; closed_at: string | null; resolution: string | null;
  jc: string | null; site: string | null; client: string | null; visits: number;
};

/**
 * The ticket list for the reports (Tagex ticket-report.js): the same filters as the Tickets page, sorted by number,
 * date reported or technician. Never reads the cost.
 */
export async function loadTicketList(ctx: Context, p: TicketListParams) {
  const show = (p.show && p.show in TICKET_SHOWS ? p.show : "open") as keyof typeof TICKET_SHOWS;
  const sort = (p.sort && p.sort in TICKET_SORTS ? p.sort : "ref") as keyof typeof TICKET_SORTS;
  const category = p.category && (TICKET_CATEGORIES as readonly string[]).includes(p.category) ? p.category : "";
  let q = ctx.supabase
    .from("tickets")
    .select("id, ticket_ref, subject, category, priority, status, assigned_name, reported_at, reported_by, channel, monitoring_ends, resolved_at, closed_at, resolution, jobs(jc_number, title, sites(name, clients(name))), site_visits(id, status)")
    .eq("company_id", ctx.companyId);
  if (show === "open") q = q.in("status", OPEN_TICKET_STATUSES);
  if (show === "monitoring") q = q.eq("status", "Monitoring");
  if (show === "resolved") q = q.eq("status", "Resolved");
  if (show === "closed") q = q.in("status", ["Closed", "Cancelled"]);
  if (category) q = q.eq("category", category);
  if (p.mine) q = q.eq("assigned_to", ctx.userId);
  const term = (p.q ?? "").replace(/[%_,()]/g, "").trim();
  if (term) q = q.or(`ticket_ref.ilike.%${term}%,subject.ilike.%${term}%,reported_by.ilike.%${term}%`);
  const { data } = await q.order("created_at", { ascending: false }).limit(2000);
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const rows: TicketListRow[] = ((data ?? []) as any[]).map((t) => {
    const job = one(t.jobs);
    const site = one(job?.sites);
    return {
      id: t.id, ticket_ref: t.ticket_ref, subject: t.subject, category: t.category, priority: t.priority, status: t.status,
      assigned_name: t.assigned_name, reported_at: t.reported_at, reported_by: t.reported_by, channel: t.channel,
      monitoring_ends: t.monitoring_ends, resolved_at: t.resolved_at, closed_at: t.closed_at, resolution: t.resolution,
      jc: job?.jc_number ?? null, site: site?.name ?? job?.title ?? null, client: one(site?.clients)?.name ?? null,
      visits: ((t.site_visits ?? []) as any[]).filter((v) => !["Cancelled", "Rescheduled"].includes(v.status)).length,
    };
  });
  rows.sort((a, b) =>
    sort === "date" ? b.reported_at.localeCompare(a.reported_at)
    : sort === "tech" ? (a.assigned_name ?? "~").localeCompare(b.assigned_name ?? "~") || a.ticket_ref.localeCompare(b.ticket_ref)
    : a.ticket_ref.localeCompare(b.ticket_ref));
  const filter = [TICKET_SHOWS[show], category, p.mine ? "assigned to me" : "", term ? `matching "${term}"` : ""].filter(Boolean).join(" · ");
  return { rows, show, sort, filter };
}

/** The query string the report links carry from the Tickets page filters. */
export const reportQuery = (p: TicketListParams) =>
  new URLSearchParams(Object.entries(p).filter(([k, v]) => v && ["show", "category", "mine", "q", "sort"].includes(k)) as [string, string][]).toString();

export const saDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" }) : "");
