import "server-only";
import type { Context } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";

export type Spare = {
  id: string; ticket_id: string; visit_id: string | null; stock_item_id: string | null; code: string | null; description: string;
  unit: string | null; qty_requested: number; request_line_id: string | null; qty_fitted: number | null; fitted_by: string | null;
  note: string | null; removed: boolean; removed_reason: string | null; created_by_name: string | null; created_at: string;
  // From the warehouse, read live:
  sr?: { id: string; number: string; status: string } | null;
  notSupplied?: boolean;
  slip?: { id: string; number: string; status: string; locked: boolean; qty_picked: number | null } | null;
};

/** Where a spare is, as a word (status never by colour alone), and the tone for its pill. */
export function spareState(s: Spare): { word: string; tone: string; detail?: string } {
  if (s.removed) return { word: "Taken off", tone: "cancelled", detail: s.removed_reason ?? undefined };
  if (s.qty_fitted !== null) return { word: "Fitted", tone: "done", detail: `${s.qty_fitted} fitted${s.fitted_by ? ` by ${s.fitted_by}` : ""}` };
  if (s.slip && s.slip.status !== "Cancelled") {
    if (s.slip.locked) return { word: "Issued", tone: "done", detail: `${s.slip.qty_picked ?? 0} on ${s.slip.number}` };
    return { word: "Being picked", tone: "partial", detail: s.slip.number };
  }
  if (s.sr) {
    if (s.sr.status === "Cancelled") return { word: "Request cancelled", tone: "failed", detail: s.sr.number };
    if (s.notSupplied) return { word: "Not supplied", tone: "failed", detail: s.sr.number };
    return { word: "With warehouse", tone: "partial", detail: s.sr.number };
  }
  return { word: "Requested", tone: "pending", detail: "not sent to the warehouse yet" };
}

/**
 * A ticket's spares with their warehouse progress. The warehouse tables are read with the service client (filtered
 * by company) so a technician sees where their part is without needing the warehouse pages.
 */
export async function loadSpares(ctx: Context, ticketId: string): Promise<Spare[]> {
  const { data } = await ctx.supabase.from("ticket_spares").select("*").eq("ticket_id", ticketId).eq("company_id", ctx.companyId).order("created_at");
  const rows = (data ?? []) as Spare[];
  const lineIds = rows.map((r) => r.request_line_id).filter(Boolean) as string[];
  if (!lineIds.length) return rows;
  const admin = createAdminClient();
  const [{ data: lines }, { data: slipLines }] = await Promise.all([
    admin.from("stock_request_lines").select("id, not_required, stock_requests(id, number, status)").in("id", lineIds).eq("company_id", ctx.companyId),
    admin.from("picking_slip_lines").select("request_line_id, qty_picked, picking_slips(id, number, status, locked)").in("request_line_id", lineIds).eq("company_id", ctx.companyId),
  ]);
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const byLine = new Map(((lines ?? []) as any[]).map((l) => [l.id, l]));
  const slipBy = new Map<string, any>();
  for (const l of (slipLines ?? []) as any[]) {
    const slip = one(l.picking_slips);
    if (!slip) continue;
    const had = slipBy.get(l.request_line_id);
    if (!had || had.status === "Cancelled") slipBy.set(l.request_line_id, { ...slip, qty_picked: l.qty_picked });
  }
  return rows.map((r) => {
    if (!r.request_line_id) return r;
    const l = byLine.get(r.request_line_id);
    const sr = one(l?.stock_requests);
    return { ...r, sr: sr ? { id: sr.id, number: sr.number, status: sr.status } : null, notSupplied: !!l?.not_required, slip: slipBy.get(r.request_line_id) ?? null };
  });
}
