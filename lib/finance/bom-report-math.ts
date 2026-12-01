/**
 * BOM finance reports: CEO summary, cash flow by fortnight, supplier commitments, category breakdown.
 * Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/bomreport.js), kept apart from the database so it
 * can be checked on its own. Every figure is a BOM line's, added up; nothing is priced again here.
 *
 *   stock       what comes from the shelf, at the line's snapshot cost
 *   purchases   what is bought, at the chosen price ex VAT (a line with no chosen price adds nothing and is flagged)
 *   ordered     what is marked ordered, at the chosen price; received counted up to what was ordered (an Over delivery is
 *               not a bigger bill until someone agrees it); outstanding = ordered - received
 *   notOrdered  bought but not yet ordered: the cash still to commit
 *   fortnight   the calendar fortnight (from Monday 1 Jan 2024) of the line's "needed by" date: a purchase is paid for
 *               then. Every BOM uses the same fortnights, so they add up across BOMs.
 * Differences from Tagex: no "already issued" (DELV) bucket, as SYNxCRO does not yet track stock issued against a BOM.
 */

import { BOM_CATEGORIES, UNCATEGORISED, categoryOf, fromStock, toOrder, warehouseValue } from "@/lib/warehouse/bom";

const DAY = 86400000;
export const FN_EPOCH = Date.UTC(2024, 0, 1); // a Monday
/** To the cent; the tiny nudge rounds 6.325 up, as a person would (in binary it is 6.32499...). */
const r2 = (n: number) => Math.round(((Number(n) || 0) + Number.EPSILON * 100) * 100) / 100;
const pctOf = (a: number, b: number) => (b > 0 ? r2((a / b) * 100) : null);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The calendar fortnight a date (yyyy-mm-dd) falls in: its Monday, and the Friday of its second week. */
export function fortnightOf(date: string | null | undefined) {
  if (!date) return null;
  const t = Date.parse(String(date).slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(t)) return null;
  const start = FN_EPOCH + Math.floor((t - FN_EPOCH) / (14 * DAY)) * 14 * DAY;
  return { start: iso(start), end: iso(start + 11 * DAY) };
}

export type ReportLineInput = {
  id: string;
  bom_id: string;
  line_no: number;
  code: string | null;
  description: string;
  category: string | null;
  line_type: string;
  qty_required: number | string;
  qty_warehouse: number | string | null;
  warehouse_unit_cost: number | string | null;
  needed_by: string | null;
  ordered_at: string | null;
  qty_ordered: number | string | null;
  qty_received: number | string | null;
  /** The chosen price, when the line's choice is on a standing quote. */
  price: number | null;
  supplier: string | null;
};

export function lineFigures(l: ReportLineInput, vat: number) {
  const stock = warehouseValue(l) ?? 0;
  const order = toOrder(l);
  const buys = order > 0;
  const chosen = l.price !== null;
  const purchases = buys && chosen ? r2(order * (l.price as number)) : 0;
  const isOrdered = !!l.ordered_at;
  const qOrd = Number(l.qty_ordered ?? 0);
  const qRec = Math.max(0, Number(l.qty_received ?? 0));
  const ordered = isOrdered && chosen ? r2(qOrd * (l.price as number)) : 0;
  const received = isOrdered && chosen ? r2(Math.min(qRec, qOrd) * (l.price as number)) : 0;
  return {
    id: l.id,
    bomId: l.bom_id,
    category: categoryOf(l.category),
    supplier: buys && chosen ? l.supplier ?? "(no supplier)" : "",
    fortnight: fortnightOf(l.needed_by),
    stock: r2(stock),
    purchases,
    purchasesIncl: r2(purchases * (1 + vat)),
    total: r2(stock + purchases),
    ordered,
    received,
    outstanding: r2(ordered - received),
    notOrdered: buys && chosen && !isOrdered ? purchases : 0,
    noSupplier: buys && !chosen,
    noCost: fromStock(l) > 0 && l.warehouse_unit_cost === null,
    noDate: (buys || fromStock(l) > 0) && !l.needed_by,
  };
}
export type LineFig = ReturnType<typeof lineFigures>;

const blank = () => ({ lines: 0, stock: 0, purchases: 0, purchasesIncl: 0, total: 0, ordered: 0, received: 0, outstanding: 0, notOrdered: 0, noSupplier: 0, noCost: 0, noDate: 0 });
type Sum = ReturnType<typeof blank>;
function addTo(acc: Sum, x: LineFig) {
  acc.lines += 1;
  for (const k of ["stock", "purchases", "purchasesIncl", "total", "ordered", "received", "outstanding", "notOrdered"] as const) acc[k] = r2(acc[k] + x[k]);
  for (const k of ["noSupplier", "noCost", "noDate"] as const) acc[k] += x[k] ? 1 : 0;
  return acc;
}
const groupBy = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return [...m.entries()];
};
const catRank = (c: string) => {
  const i = (BOM_CATEGORIES as readonly string[]).indexOf(c);
  return i < 0 ? 99 : i;
};

export type BomMeta = { id: string; number: string; status: string; vat: number; site: string | null; jobId: string | null; pos: Record<string, string> };

/** The four reports over the BOMs given (one BOM, or all of them). */
export function buildReport(boms: BomMeta[], lines: ReportLineInput[], today = Date.now()) {
  const vatOf = new Map(boms.map((b) => [b.id, b.vat]));
  const xs = lines.filter((l) => vatOf.has(l.bom_id)).map((l) => lineFigures(l, vatOf.get(l.bom_id) ?? 0.15));
  const per = new Map<string, Sum>();
  for (const x of xs) per.set(x.bomId, addTo(per.get(x.bomId) ?? blank(), x));

  // CEO summary
  const t = { boms: boms.length, approved: 0, approvedTotal: 0, openTotal: 0, totalIncl: 0, ...blank() };
  for (const x of xs) addTo(t, x);
  // Incl VAT per BOM, on its total to buy, as the BOM page and its purchase orders work it out (not line by line,
  // which can differ by a cent).
  t.purchasesIncl = 0;
  for (const b of boms) {
    const s = per.get(b.id) ?? blank();
    const incl = r2(s.purchases * (1 + b.vat));
    t.purchasesIncl = r2(t.purchasesIncl + incl);
    t.totalIncl = r2(t.totalIncl + s.stock + incl);
    if (b.status === "Approved") { t.approved++; t.approvedTotal = r2(t.approvedTotal + s.total); }
    else t.openTotal = r2(t.openTotal + s.total);
  }
  const summary = { ...t, orderedPct: pctOf(t.ordered, t.purchases), receivedPct: pctOf(t.received, t.purchases) };
  const perBom = boms.map((b) => ({ ...b, ...(per.get(b.id) ?? blank()) })).sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));

  // Cash flow by fortnight: dated ones in order, then the undated.
  const dated = groupBy(xs.filter((x) => x.fortnight && (x.stock > 0 || x.purchases > 0)), (x) => x.fortnight!.start)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([start, g]) => {
      const s = g.reduce(addTo, blank());
      const end = g[0].fortnight!.end;
      return { key: start, label: `${start} to ${end}`, start, end, past: Date.parse(end + "T23:59:59Z") < today, ...s };
    });
  const undatedLines = xs.filter((x) => !x.fortnight && (x.stock > 0 || x.purchases > 0));
  const fortnights = undatedLines.length
    ? [...dated, { key: "none", label: "No needed-by date", start: null, end: null, past: false, ...undatedLines.reduce(addTo, blank()) }]
    : dated;

  // Suppliers: what is committed to each, and how far it has got.
  const suppliers = groupBy(xs.filter((x) => x.purchases > 0 || x.ordered > 0), (x) => x.supplier || "(no supplier)")
    .map(([supplier, g]) => {
      const s = g.reduce(addTo, blank());
      const bomIds = [...new Set(g.map((x) => x.bomId))];
      const pos = bomIds.map((id) => boms.find((b) => b.id === id)?.pos[supplier]).filter(Boolean) as string[];
      return { supplier, boms: bomIds.map((id) => boms.find((b) => b.id === id)?.number ?? "").filter(Boolean), pos, lines: s.lines, committed: s.purchases, committedIncl: s.purchasesIncl, ordered: s.ordered, received: s.received, outstanding: s.outstanding, notOrdered: s.notOrdered };
    })
    .sort((a, b) => b.committed - a.committed);

  // Categories: where the money goes.
  const categories = groupBy(xs, (x) => x.category)
    .map(([category, g]) => ({ category, ...g.reduce(addTo, blank()), pct: null as number | null }))
    .sort((a, b) => catRank(a.category) - catRank(b.category) || a.category.localeCompare(b.category));
  for (const c of categories) c.pct = pctOf(c.total, summary.total);

  return { summary, perBom, fortnights, suppliers, categories, uncategorised: categories.find((c) => c.category === UNCATEGORISED)?.lines ?? 0 };
}
export type BomReport = ReturnType<typeof buildReport>;
