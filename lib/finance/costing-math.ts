/**
 * Project costing arithmetic, kept apart from the database so it can be checked on its own.
 * Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/projectcosting.js compute / totals).
 *
 *   materials = the job's BOMs (cancelled left out): stock from the shelf at its cost + what is bought at the chosen
 *               price ex VAT, less the credit of stock returns received back on the shelf (Received or Closed).
 *   other     = Labour, Transport, Accommodation, Rental and Other entries (not voided), ex VAT.
 *   actual    = materials + other.
 *   status    = loss (actual above the client's quote), over (above budget), watch (above 90% of budget),
 *               unset (neither budget nor quote), else ok.
 */

export const COST_CATEGORIES = ["Labour", "Transport", "Accommodation", "Rental", "Other"] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const WATCH_AT = 0.9;

export const COSTING_STATUS: Record<string, string> = {
  loss: "Loss: cost above quote",
  over: "Over budget",
  watch: "Above 90% of budget",
  ok: "On track",
  unset: "No budget or quote",
};

/** Pill colour for each status; the pill always carries the words too. */
export const STATUS_TONE: Record<string, string> = { loss: "failed", over: "failed", watch: "partial", ok: "done", unset: "pending" };

const r2 = (n: number) => Math.round(n * 100) / 100;

export type BomFigures = { id: string; number: string; status: string; lines: number; stock: number; purchases: number; noCost: number; noPrice: number };
export type ReturnFigures = { id: string; number: string; status: string; credit: number };
export type EntryFigures = { category: string; amount: number };

export type JobInput = {
  id: string;
  ref: string;
  title: string;
  site: string;
  jobStatus: string;
  budget: number | null;
  quoted: number | null;
  boms: BomFigures[];
  returns: ReturnFigures[];
  entries: EntryFigures[];
};

export function costJob(j: JobInput) {
  const add = <T,>(rows: T[], f: (r: T) => number) => r2(rows.reduce((t, r) => t + (f(r) || 0), 0));
  const stock = add(j.boms, (b) => b.stock);
  const purchases = add(j.boms, (b) => b.purchases);
  const returnsCredit = add(j.returns, (r) => r.credit);
  const materials = r2(stock + purchases - returnsCredit);
  const other = Object.fromEntries(COST_CATEGORIES.map((c) => [c, add(j.entries.filter((e) => e.category === c), (e) => e.amount)])) as Record<CostCategory, number>;
  const otherTotal = r2(COST_CATEGORIES.reduce((t, c) => t + other[c], 0));
  const actual = r2(materials + otherTotal);
  const budgetVar = j.budget === null ? null : r2(j.budget - actual);
  const margin = j.quoted === null ? null : r2(j.quoted - actual);
  let status = "ok";
  if (j.quoted !== null && actual > j.quoted) status = "loss";
  else if (j.budget !== null && actual > j.budget) status = "over";
  else if (j.budget !== null && j.budget > 0 && actual > j.budget * WATCH_AT) status = "watch";
  else if (j.budget === null && j.quoted === null) status = "unset";
  return {
    ...j,
    stock,
    purchases,
    returnsCredit,
    materials,
    other,
    otherTotal,
    actual,
    budgetVar,
    budgetUsedPct: j.budget ? r2((actual / j.budget) * 100) : null,
    margin,
    marginPct: j.quoted ? r2(((margin ?? 0) / j.quoted) * 100) : null,
    plannedMargin: j.quoted !== null && j.budget !== null ? r2(j.quoted - j.budget) : null,
    status,
    incomplete: j.boms.reduce((t, b) => t + b.noCost + b.noPrice, 0),
    unapproved: j.boms.filter((b) => b.status !== "Approved").length,
  };
}
export type CostedJob = ReturnType<typeof costJob>;

/** The CEO figures over the jobs given. A variance is over the jobs that carry both sides, so blanks don't flatter it. */
export function costTotals(rows: CostedJob[]) {
  const add = (rs: CostedJob[], f: (r: CostedJob) => number | null) => r2(rs.reduce((t, r) => t + (f(r) ?? 0), 0));
  const budgeted = rows.filter((r) => r.budget !== null);
  const quoted = rows.filter((r) => r.quoted !== null);
  const budget = add(budgeted, (r) => r.budget);
  const quotedSum = add(quoted, (r) => r.quoted);
  const actualBudgeted = add(budgeted, (r) => r.actual);
  const actualQuoted = add(quoted, (r) => r.actual);
  const margin = r2(quotedSum - actualQuoted);
  return {
    jobs: rows.length,
    budget,
    quoted: quotedSum,
    actual: add(rows, (r) => r.actual),
    materials: add(rows, (r) => r.materials),
    other: add(rows, (r) => r.otherTotal),
    returnsCredit: add(rows, (r) => r.returnsCredit),
    budgetVar: r2(budget - actualBudgeted),
    budgetUsedPct: budget ? r2((actualBudgeted / budget) * 100) : null,
    margin,
    marginPct: quotedSum ? r2((margin / quotedSum) * 100) : null,
    loss: rows.filter((r) => r.status === "loss").length,
    over: rows.filter((r) => r.status === "over").length,
    watch: rows.filter((r) => r.status === "watch").length,
    unset: rows.filter((r) => r.status === "unset").length,
  };
}

/** A rand amount typed on the page: 0 up to ten billion, or blank to clear. */
export function parseAmount(raw: string): { ok: true; value: number | null } | { ok: false } {
  let t = raw.trim();
  if (!t) return { ok: true, value: null };
  t = t.replace(/^r\s*/i, "").replace(/[\s\u00a0']/g, "");
  if (t.includes(",") && t.includes(".")) t = t.replace(/,/g, "");
  else if (t.includes(",")) t = t.replace(",", ".");
  if (!/^\d*\.?\d+$/.test(t)) return { ok: false };
  const n = Number(t);
  return n >= 0 && n < 1e10 ? { ok: true, value: Math.round(n * 100) / 100 } : { ok: false };
}
