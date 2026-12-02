import "server-only";
import type { Context } from "@/lib/company";
import { actorName } from "@/lib/warehouse/slips";
import { statusAfterVisitBooked } from "@/lib/om/tickets";

type Kind = "Logged" | "Status" | "Note" | "Visit" | "Details" | "Cost";

/** One line on a ticket's history. Never edited. */
export async function logTicket(ctx: Context, ticketId: string, kind: Kind, text: string, from?: string | null, to?: string | null) {
  await ctx.supabase.from("ticket_events").insert({
    company_id: ctx.companyId,
    ticket_id: ticketId,
    kind,
    text,
    from_status: from ?? null,
    to_status: to ?? null,
    by_name: actorName(ctx),
    by_email: ctx.email,
  });
}

/**
 * A visit was booked for this ticket: log it, move the ticket on (New … -> Visit Scheduled, Second Visit Required ->
 * Second Visit Scheduled) and, when the ticket has no job card yet, attach the visit's.
 */
export async function ticketVisitBooked(ctx: Context, ticketId: string, jobId: string, when: string) {
  const { data: t } = await ctx.supabase.from("tickets").select("id, status, job_id").eq("id", ticketId).eq("company_id", ctx.companyId).maybeSingle();
  if (!t) return;
  const next = statusAfterVisitBooked(t.status);
  const patch: Record<string, unknown> = {};
  if (next) patch.status = next;
  if (!t.job_id) patch.job_id = jobId;
  if (Object.keys(patch).length) await ctx.supabase.from("tickets").update(patch).eq("id", ticketId).eq("company_id", ctx.companyId);
  await logTicket(ctx, ticketId, "Visit", `Visit booked for ${when}.`, next ? t.status : null, next);
}
