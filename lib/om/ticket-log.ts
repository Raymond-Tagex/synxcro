import "server-only";
import type { Context } from "@/lib/company";
import { actorName } from "@/lib/warehouse/slips";
import { statusAfterVisitBooked } from "@/lib/om/tickets";

type Kind = "Logged" | "Status" | "Note" | "Visit" | "Details" | "Cost" | "Spares";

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
 * Second Visit Scheduled) and, when the ticket has no job card yet, attach the visit's. Spares asked for before any
 * visit existed now belong to this trip (Tagex adopts them), and then the ticket waits for them (Awaiting Spares).
 */
export async function ticketVisitBooked(ctx: Context, ticketId: string, jobId: string, when: string, visitId?: string) {
  const { data: t } = await ctx.supabase.from("tickets").select("id, status, job_id").eq("id", ticketId).eq("company_id", ctx.companyId).maybeSingle();
  if (!t) return;
  let adopted = 0;
  if (visitId) {
    const { data } = await ctx.supabase
      .from("ticket_spares")
      .update({ visit_id: visitId })
      .eq("ticket_id", ticketId)
      .eq("company_id", ctx.companyId)
      .is("visit_id", null)
      .eq("removed", false)
      .is("qty_fitted", null)
      .select("id");
    adopted = (data ?? []).length;
  }
  let next = statusAfterVisitBooked(t.status);
  if (adopted && next) next = "Awaiting Spares";
  if (next === t.status) next = null;
  const patch: Record<string, unknown> = {};
  if (next) patch.status = next;
  if (!t.job_id) patch.job_id = jobId;
  if (Object.keys(patch).length) await ctx.supabase.from("tickets").update(patch).eq("id", ticketId).eq("company_id", ctx.companyId);
  await logTicket(ctx, ticketId, "Visit", `Visit booked for ${when}.${adopted ? ` ${adopted} spare${adopted === 1 ? "" : "s"} already asked for go with it.` : ""}`, next ? t.status : null, next);
}
