import "server-only";
import type { Context } from "@/lib/company";
import { bomTotals, categoryOf, categoryRank, fromStock, poNumber, toOrder, warehouseValue } from "@/lib/warehouse/bom";

export type QuoteView = { id: string; supplier_id: string; supplier_name: string; status: string; quote_ref: string | null; quote_date: string | null; valid_until: string | null; notes: string | null; withdrawn_reason: string | null };
export type QuoteLineView = { id: string; quote_id: string; bom_line_id: string; unit_price: number; lead_time_days: number | null; note: string | null };

/**
 * A BOM with everything its page and printout show: lines in sheet order (category, then line number), quotes,
 * every price, and the figures worked out once here so the screen and the paper agree.
 * Quote lines are read on their own (not embedded): bom_lines and quote_lines point at each other.
 */
export async function loadBomView(ctx: Context, id: string) {
  const { data: bom } = await ctx.supabase.from("boms").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!bom) return null;
  const [{ data: lineRows }, { data: quoteRows }] = await Promise.all([
    ctx.supabase.from("bom_lines").select("*").eq("bom_id", id).order("line_no"),
    ctx.supabase.from("supplier_quotes").select("*").eq("bom_id", id).order("created_at"),
  ]);
  const quotes = (quoteRows ?? []) as QuoteView[];
  const { data: qlRows } = quotes.length
    ? await ctx.supabase.from("quote_lines").select("id, quote_id, bom_line_id, unit_price, lead_time_days, note").in("quote_id", quotes.map((q) => q.id))
    : { data: [] as any[] };
  const quoteLines = ((qlRows ?? []) as any[]).map((q) => ({ ...q, unit_price: Number(q.unit_price) })) as QuoteLineView[];
  const quoteById = new Map(quotes.map((q) => [q.id, q]));
  const qlById = new Map(quoteLines.map((q) => [q.id, q]));
  const standing = (ql: QuoteLineView) => quoteById.get(ql.quote_id)?.status === "Received";

  const chosen = (line: any) => {
    const ql = line.chosen_quote_line_id ? qlById.get(line.chosen_quote_line_id) : null;
    return ql && standing(ql) ? { ql, quote: quoteById.get(ql.quote_id)! } : null;
  };
  const lines = ((lineRows ?? []) as any[])
    .map((l) => {
      const c = chosen(l);
      const order = toOrder(l);
      return {
        ...l,
        category: categoryOf(l.category),
        categorySet: !!l.category,
        fromStock: fromStock(l),
        toOrder: order,
        warehouseValue: warehouseValue(l),
        chosen: c,
        lineTotal: c ? Math.round(order * c.ql.unit_price * 100) / 100 : null,
        prices: quoteLines.filter((ql) => ql.bom_line_id === l.id && standing(ql)).sort((a, b) => a.unit_price - b.unit_price),
      };
    })
    .sort((a, b) => categoryRank(a.category) - categoryRank(b.category) || a.line_no - b.line_no);

  const vatRate = Number((bom as any).vat_rate ?? 0.15);
  const totals = bomTotals(lines, (lineId) => lines.find((l) => l.id === lineId)?.chosen?.ql.unit_price ?? null, vatRate);

  // Per supplier: what would be bought from each at the chosen prices.
  const bySupplier = new Map<string, { name: string; lines: number; exVat: number }>();
  for (const l of lines) {
    if (!l.chosen || l.toOrder <= 0) continue;
    const key = l.chosen.quote.supplier_id;
    const s = bySupplier.get(key) ?? { name: l.chosen.quote.supplier_name, lines: 0, exVat: 0 };
    s.lines++;
    s.exVat = Math.round((s.exVat + (l.lineTotal ?? 0)) * 100) / 100;
    bySupplier.set(key, s);
  }

  // Purchase orders: the lines to buy, grouped by the quote their chosen price is on (one standing quote per supplier).
  const supplierIds = [...new Set(quotes.map((q) => q.supplier_id))];
  const { data: supplierRows } = supplierIds.length
    ? await ctx.supabase.from("suppliers").select("id, name, code, contact_name, email, phone, vat_number, address").in("id", supplierIds)
    : { data: [] as any[] };
  const supplierById = new Map(((supplierRows ?? []) as any[]).map((s) => [s.id, s]));
  const orderMap = new Map<string, { quote: QuoteView; supplier: any; po: string; lines: typeof lines }>();
  const unordered: typeof lines = [];
  for (const l of [...lines].sort((a, b) => a.line_no - b.line_no)) {
    if (l.toOrder <= 0 && !l.ordered_at) continue;
    if (!l.chosen) { if (l.toOrder > 0) unordered.push(l); continue; }
    const q = l.chosen.quote;
    const supplier = supplierById.get(q.supplier_id) ?? { name: q.supplier_name };
    const o = orderMap.get(q.id) ?? { quote: q, supplier, po: poNumber((bom as any).number, supplier), lines: [] as typeof lines };
    o.lines.push(l);
    orderMap.set(q.id, o);
  }
  const orders = [...orderMap.values()]
    .map((o) => {
      const exVat = Math.round(o.lines.reduce((t, l) => t + (l.lineTotal ?? 0), 0) * 100) / 100;
      const vat = Math.round(exVat * vatRate * 100) / 100;
      const ordered = o.lines.filter((l) => l.ordered_at).length;
      const received = o.lines.filter((l) => l.ordered_at && Number(l.qty_received) >= Number(l.qty_ordered)).length;
      return { ...o, exVat, vat, inclVat: Math.round((exVat + vat) * 100) / 100, ordered, received };
    })
    .sort((a, b) => String(a.quote.supplier_name).localeCompare(String(b.quote.supplier_name)));

  return { bom: bom as any, lines, quotes, quoteLines, totals, vatRate, bySupplier: [...bySupplier.values()].sort((a, b) => b.exVat - a.exVat), orders, noSupplier: unordered };
}

export type BomView = NonNullable<Awaited<ReturnType<typeof loadBomView>>>;
