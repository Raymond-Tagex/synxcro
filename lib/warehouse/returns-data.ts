import "server-only";
import type { Context } from "@/lib/company";
import { returnable } from "@/lib/warehouse/returns";

/** A delivery note's lines and every return line already on them, with the status of the return each is on. */
export async function loadReturnable(ctx: Context, deliveryId: string) {
  const { data: note } = await ctx.supabase
    .from("deliveries")
    .select("id, dn_number, status, job_id, client_id, site_name, sites(name)")
    .eq("id", deliveryId)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!note) return null;
  const { data: items } = await ctx.supabase
    .from("delivery_items")
    .select("id, line_no, stock_item_id, code, description, unit, serial_number, unit_cost, quantity, delivered_quantity")
    .eq("delivery_id", deliveryId);
  const ids = (items ?? []).map((i: any) => i.id);
  const { data: rls } = ids.length
    ? await ctx.supabase.from("stock_return_lines").select("delivery_item_id, qty_returned, qty_received, stock_returns(status)").in("delivery_item_id", ids)
    : { data: [] as any[] };
  const lines = returnable(
    items ?? [],
    (rls ?? []).map((r: any) => ({ ...r, status: (Array.isArray(r.stock_returns) ? r.stock_returns[0] : r.stock_returns)?.status ?? "" })),
  );
  return { note: note as any, lines };
}
