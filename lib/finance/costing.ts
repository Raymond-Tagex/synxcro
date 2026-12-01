import "server-only";
import type { Context } from "@/lib/company";
import { fromStock, toOrder, warehouseValue } from "@/lib/warehouse/bom";
import { costJob, type BomFigures, type JobInput } from "@/lib/finance/costing-math";

/** Every page of a query (Supabase returns at most 1000 rows at a time). */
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
const chunks = <T,>(xs: T[], n = 300) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/**
 * Costing for the company's job cards. jobIds: just these; otherwise every job with a budget, a quote, a cost, a BOM
 * or a return (allJobs: every job card too). The money tables are read with the person's own access (RLS:
 * project_costing), so someone without the key gets no figures.
 */
export async function loadCosting(ctx: Context, opts: { jobIds?: string[]; allJobs?: boolean } = {}) {
  const sb = ctx.supabase;
  const cid = ctx.companyId;
  const only = opts.jobIds;
  const scope = <Q,>(q: Q) => (only ? (q as any).in("job_id", only) : q) as Q;

  const [costing, entries, boms, returns] = await Promise.all([
    all<any>((f, t) => scope(sb.from("job_costing").select("job_id, budget, project_value, notes, updated_by, updated_at").eq("company_id", cid)).range(f, t)),
    all<any>((f, t) => scope(sb.from("job_cost_entries").select("*").eq("company_id", cid).eq("voided", false)).order("cost_date").range(f, t)),
    all<any>((f, t) => scope(sb.from("boms").select("id, number, status, job_id").eq("company_id", cid).neq("status", "Cancelled").not("job_id", "is", null)).range(f, t)),
    all<any>((f, t) => scope(sb.from("stock_returns").select("id, number, status, credit_value, job_id, dn_number").eq("company_id", cid).not("job_id", "is", null)).range(f, t)),
  ]);

  // BOM lines and the prices they are bought at.
  const lines: any[] = [];
  for (const ids of chunks(boms.map((b) => b.id))) {
    lines.push(...(await all<any>((f, t) => sb.from("bom_lines").select("id, bom_id, line_type, qty_required, qty_warehouse, warehouse_unit_cost, chosen_quote_line_id").in("bom_id", ids).range(f, t))));
  }
  const price = new Map<string, number>();
  for (const ids of chunks(lines.map((l) => l.chosen_quote_line_id).filter(Boolean))) {
    const qls = await all<any>((f, t) => sb.from("quote_lines").select("id, unit_price, supplier_quotes!inner(status)").in("id", ids).range(f, t));
    for (const ql of qls) {
      const q = Array.isArray(ql.supplier_quotes) ? ql.supplier_quotes[0] : ql.supplier_quotes;
      if (q?.status === "Received") price.set(ql.id, Number(ql.unit_price));
    }
  }
  const linesBy = new Map<string, any[]>();
  for (const l of lines) linesBy.set(l.bom_id, [...(linesBy.get(l.bom_id) ?? []), l]);

  const bomFig = (b: any): BomFigures => {
    const ls = linesBy.get(b.id) ?? [];
    let stock = 0, purchases = 0, noCost = 0, noPrice = 0;
    for (const l of ls) {
      const v = warehouseValue(l);
      if (fromStock(l) > 0 && v === null) noCost++;
      stock += v ?? 0;
      const order = toOrder(l);
      if (order > 0) {
        const p = l.chosen_quote_line_id ? price.get(l.chosen_quote_line_id) : undefined;
        if (p === undefined) noPrice++;
        else purchases += order * p;
      }
    }
    return { id: b.id, number: b.number, status: b.status, lines: ls.length, stock: Math.round(stock * 100) / 100, purchases: Math.round(purchases * 100) / 100, noCost, noPrice };
  };

  // Which job cards.
  const ids = new Set<string>(only ?? []);
  if (!only) for (const x of [...costing, ...entries, ...boms, ...returns]) ids.add(x.job_id);
  let jobQuery = sb.from("jobs").select("id, jc_number, title, status, scheduled_date, sites(name)").eq("company_id", cid);
  const jobRows: any[] = [];
  if (opts.allJobs && !only) {
    jobRows.push(...(await all<any>((f, t) => sb.from("jobs").select("id, jc_number, title, status, scheduled_date, sites(name)").eq("company_id", cid).neq("status", "cancelled").order("scheduled_date", { ascending: false }).range(f, t))));
    for (const j of jobRows) ids.add(j.id);
  }
  const missing = [...ids].filter((id) => !jobRows.some((j) => j.id === id));
  for (const part of chunks(missing)) {
    jobQuery = sb.from("jobs").select("id, jc_number, title, status, scheduled_date, sites(name)").eq("company_id", cid);
    const { data } = await jobQuery.in("id", part);
    jobRows.push(...((data ?? []) as any[]));
  }

  const by = <T extends { job_id: string }>(rows: T[], id: string) => rows.filter((r) => r.job_id === id);
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const rows = jobRows.map((j) => {
    const c = costing.find((x) => x.job_id === j.id);
    const input: JobInput = {
      id: j.id,
      ref: j.jc_number ?? "",
      title: j.title ?? "",
      site: one(j.sites)?.name ?? "",
      jobStatus: j.status ?? "",
      budget: c?.budget === null || c?.budget === undefined ? null : Number(c.budget),
      quoted: c?.project_value === null || c?.project_value === undefined ? null : Number(c.project_value),
      boms: by(boms, j.id).map(bomFig),
      returns: by(returns, j.id).map((r) => ({ id: r.id, number: r.number, status: r.status, credit: ["Received", "Closed"].includes(r.status) ? Number(r.credit_value ?? 0) : 0 })),
      entries: by(entries, j.id).map((e) => ({ category: e.category, amount: Number(e.amount) })),
    };
    return { ...costJob(input), costing: c ?? null, entryRows: by(entries, j.id), returnRows: by(returns, j.id) };
  });
  return rows.sort((a, b) => (a.ref || a.title).localeCompare(b.ref || b.title, "en", { numeric: true }));
}
export type CostingRow = Awaited<ReturnType<typeof loadCosting>>[number];
