import "server-only";
import type { Context } from "@/lib/company";
import { loadCosting } from "@/lib/finance/costing";
import { buildReport, type BomMeta, type ReportLineInput } from "@/lib/finance/bom-report-math";
import { poNumber } from "@/lib/warehouse/bom";

const chunks = <T,>(xs: T[], n = 300) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

/**
 * The reports for one BOM (bomId) or every BOM not cancelled, with the job cards behind them (quote, budget, actual
 * from project costing). Read with the person's own access.
 */
export async function loadBomReport(ctx: Context, bomId?: string) {
  const sb = ctx.supabase;
  let bq = sb.from("boms").select("id, number, status, vat_rate, site_name, job_id, request_number").eq("company_id", ctx.companyId).neq("status", "Cancelled");
  if (bomId) bq = bq.eq("id", bomId);
  const boms = ((await bq.order("number")).data ?? []) as any[];

  const lines: any[] = [];
  for (const ids of chunks(boms.map((b) => b.id))) {
    lines.push(...(await all<any>((f, t) => sb.from("bom_lines").select("*").in("bom_id", ids).order("line_no").range(f, t))));
  }
  // The chosen prices on standing quotes, and who they are from.
  const qls: any[] = [];
  for (const ids of chunks(lines.map((l) => l.chosen_quote_line_id).filter(Boolean))) {
    qls.push(...(await all<any>((f, t) => sb.from("quote_lines").select("id, unit_price, quote_id, supplier_quotes!inner(id, status, supplier_id, supplier_name)").in("id", ids).range(f, t))));
  }
  const chosen = new Map<string, { price: number; supplier: string; supplierId: string }>();
  for (const ql of qls) {
    const q = Array.isArray(ql.supplier_quotes) ? ql.supplier_quotes[0] : ql.supplier_quotes;
    if (q?.status === "Received") chosen.set(ql.id, { price: Number(ql.unit_price), supplier: q.supplier_name, supplierId: q.supplier_id });
  }
  const supplierIds = [...new Set([...chosen.values()].map((c) => c.supplierId))];
  const { data: supplierRows } = supplierIds.length ? await sb.from("suppliers").select("id, name, code").in("id", supplierIds) : { data: [] as any[] };
  const supplierById = new Map(((supplierRows ?? []) as any[]).map((s) => [s.id, s]));

  const input: ReportLineInput[] = lines.map((l) => {
    const c = l.chosen_quote_line_id ? chosen.get(l.chosen_quote_line_id) : undefined;
    return { ...l, price: c ? c.price : null, supplier: c ? c.supplier : null };
  });
  const meta: BomMeta[] = boms.map((b) => {
    const pos: Record<string, string> = {};
    for (const l of lines.filter((x) => x.bom_id === b.id)) {
      const c = l.chosen_quote_line_id ? chosen.get(l.chosen_quote_line_id) : undefined;
      if (c && !pos[c.supplier]) pos[c.supplier] = poNumber(b.number, supplierById.get(c.supplierId) ?? { name: c.supplier });
    }
    return { id: b.id, number: b.number, status: b.status, vat: Number(b.vat_rate ?? 0.15), site: b.site_name, jobId: b.job_id, pos };
  });
  const report = buildReport(meta, input);

  // The job cards behind these BOMs, once each: their quote, budget and actual are the whole job's.
  const jobIds = [...new Set(boms.map((b) => b.job_id).filter(Boolean))] as string[];
  const jobs = jobIds.length && ctx.can("costing", "view") ? await loadCosting(ctx, { jobIds }) : [];
  return { ...report, boms: meta, jobs };
}
export type LoadedBomReport = Awaited<ReturnType<typeof loadBomReport>>;
