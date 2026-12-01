import "server-only";
import type { Context } from "@/lib/company";

/**
 * Warehouse reports, from picking slip and delivery note lines (the Tagex delivery app's stock allocation report,
 * C:\Projects\dl-deploy, mod-stock-manage.js, plus delivery variances and serial numbers).
 *
 * THE SAME STOCK MOVES ONCE. A delivery note raised from a picking slip is that slip's lines leaving the building,
 * so with both kinds asked for, a slip that became a note is counted once, as the note. Cancelled documents are left out.
 */

export type ReportKind = "both" | "ps" | "dn";
export type Line = {
  kind: "Picking slip" | "Delivery note";
  docId: string;
  doc: string;
  date: string; // yyyy-mm-dd, or "" when the document has none
  site: string;
  jc: string;
  client: string;
  status: string;
  code: string;
  desc: string;
  unit: string;
  qty: number; // what was allocated: picked (else required) on a slip, sent on a note
  received: number | null; // the site's count on a note, when signed for
  serial: string;
  varianceReason: string;
  varianceNote: string;
};

const one = (x: any) => (Array.isArray(x) ? x[0] : x);
const oneLine = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const day = (v: unknown) => (v ? String(v).slice(0, 10) : "");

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

export async function readLines(ctx: Context, kind: ReportKind): Promise<Line[]> {
  const rows: Line[] = [];
  if (kind !== "dn" && ctx.can("slips", "view") && ctx.can("slip_lines", "view")) {
    const lines = await all<any>((from, to) =>
      ctx.supabase
        .from("picking_slip_lines")
        .select("code, description, unit, qty_required, qty_picked, serial_number, picking_slips!inner(id, number, status, site_name, client_name, required_by, created_at, jobs(jc_number, title))")
        .eq("company_id", ctx.companyId)
        .neq("picking_slips.status", "Cancelled")
        .order("id")
        .range(from, to),
    );
    for (const l of lines) {
      const s = one(l.picking_slips);
      if (!s) continue;
      if (kind === "both" && s.status === "Converted To Delivery Note") continue;
      const job = one(s.jobs);
      rows.push({
        kind: "Picking slip",
        docId: s.id,
        doc: s.number,
        date: day(s.required_by ?? s.created_at),
        site: oneLine(s.site_name) || "—",
        jc: job?.jc_number || "—",
        client: oneLine(s.client_name) || "—",
        status: s.status,
        code: l.code ?? "",
        desc: l.description ?? "",
        unit: l.unit ?? "",
        qty: Number(l.qty_picked ?? l.qty_required ?? 0),
        received: null,
        serial: l.serial_number ?? "",
        varianceReason: "",
        varianceNote: "",
      });
    }
  }
  if (kind !== "ps" && ctx.can("deliveries", "view") && ctx.can("delivery_items", "view")) {
    const items = await all<any>((from, to) =>
      ctx.supabase
        .from("delivery_items")
        .select(
          "code, description, unit, quantity, delivered_quantity, serial_number, variance_reason, variance_note, deliveries!inner(id, dn_number, reference, status, planned_date, received_date, site_name, sites(name), clients(name), jobs(jc_number, title))",
        )
        .eq("company_id", ctx.companyId)
        .neq("deliveries.status", "Cancelled")
        .order("id")
        .range(from, to),
    );
    for (const it of items) {
      const d = one(it.deliveries);
      if (!d) continue;
      const job = one(d.jobs);
      rows.push({
        kind: "Delivery note",
        docId: d.id,
        doc: d.dn_number || d.reference || "Delivery",
        date: day(d.received_date ?? d.planned_date),
        site: oneLine(one(d.sites)?.name ?? d.site_name) || "—",
        jc: job?.jc_number || "—",
        client: oneLine(one(d.clients)?.name) || "—",
        status: d.status,
        code: it.code ?? "",
        desc: it.description ?? "",
        unit: it.unit ?? "",
        qty: Number(it.quantity ?? 0),
        received: it.delivered_quantity === null || it.delivered_quantity === undefined ? null : Number(it.delivered_quantity),
        serial: it.serial_number ?? "",
        varianceReason: it.variance_reason ?? "",
        varianceNote: it.variance_note ?? "",
      });
    }
  }
  return rows;
}

// ── Choosing and grouping ──────────────────────────────────────────────────
export const REPORTS = {
  allocation: "Stock sent to sites",
  variances: "Delivery variances",
  serials: "Serial numbers",
} as const;
export type ReportKey = keyof typeof REPORTS;

export const GROUPS = {
  site: { label: "Site", of: (r: Line) => r.site },
  jc: { label: "Job card", of: (r: Line) => r.jc },
  doc: { label: "Document", of: (r: Line) => r.doc },
  item: { label: "Stock item", of: (r: Line) => (r.code ? `${r.code} — ` : "") + r.desc },
  client: { label: "Client", of: (r: Line) => r.client },
  date: { label: "Date", of: (r: Line) => r.date || "—" },
} as const;
export type GroupKey = keyof typeof GROUPS;

export const SORTS = {
  "qty-desc": "Most quantity first",
  "qty-asc": "Least quantity first",
  "name-asc": "Name A–Z / number low–high",
  "name-desc": "Name Z–A / number high–low",
  "date-desc": "Newest first",
  "date-asc": "Oldest first",
  "lines-desc": "Most lines first",
  "docs-desc": "Most documents first",
} as const;
export type SortKey = keyof typeof SORTS;

export type Params = { report: ReportKey; kind: ReportKind; group: GroupKey; sort: SortKey; from: string; to: string; q: string };

const pick = <T extends string>(v: string | undefined, allowed: readonly T[], fallback: T): T => (v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);
const isDate = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");

export function readParams(sp: Record<string, string | undefined>): Params {
  return {
    report: pick(sp.report, Object.keys(REPORTS) as ReportKey[], "allocation"),
    kind: pick(sp.kind, ["both", "ps", "dn"] as const, "both"),
    group: pick(sp.group, Object.keys(GROUPS) as GroupKey[], "site"),
    sort: pick(sp.sort, Object.keys(SORTS) as SortKey[], "qty-desc"),
    from: isDate(sp.from),
    to: isDate(sp.to),
    q: (sp.q ?? "").trim().slice(0, 100),
  };
}

const norm = (s: string) => s.toLowerCase();

/** The lines a report shows, after the date range, the search and the report's own rule. */
export function filterLines(rows: Line[], p: Params): Line[] {
  const q = norm(p.q);
  return rows.filter((r) => {
    if (p.from && (!r.date || r.date < p.from)) return false;
    if (p.to && (!r.date || r.date > p.to)) return false;
    if (q && !norm(`${r.code} ${r.desc} ${r.site} ${r.jc} ${r.client} ${r.doc} ${r.serial}`).includes(q)) return false;
    if (p.report === "variances") return r.kind === "Delivery note" && r.received !== null && r.received !== r.qty;
    if (p.report === "serials") return r.serial.trim() !== "";
    return true;
  });
}

export type Group = { key: string; qty: number; lines: number; docs: number; sites: number; last: string; unit: string };

const byName = (a: Group, b: Group) => a.key.localeCompare(b.key, "en", { numeric: true, sensitivity: "base" });
const SORT_FN: Record<SortKey, (a: Group, b: Group) => number> = {
  "qty-desc": (a, b) => b.qty - a.qty,
  "qty-asc": (a, b) => a.qty - b.qty,
  "name-asc": byName,
  "name-desc": (a, b) => byName(b, a),
  "date-desc": (a, b) => b.last.localeCompare(a.last),
  "date-asc": (a, b) => (a.last || "9999").localeCompare(b.last || "9999"),
  "lines-desc": (a, b) => b.lines - a.lines,
  "docs-desc": (a, b) => b.docs - a.docs,
};

export function groupLines(rows: Line[], group: GroupKey, sort: SortKey): Group[] {
  const of = GROUPS[group].of;
  const map = new Map<string, { qty: number; lines: number; docs: Set<string>; sites: Set<string>; last: string; units: Set<string> }>();
  for (const r of rows) {
    const k = of(r);
    const g = map.get(k) ?? { qty: 0, lines: 0, docs: new Set(), sites: new Set(), last: "", units: new Set() };
    g.qty = Math.round((g.qty + r.qty) * 1000) / 1000;
    g.lines++;
    g.docs.add(r.doc);
    g.sites.add(r.site);
    if (r.date > g.last) g.last = r.date;
    if (r.unit) g.units.add(r.unit);
    map.set(k, g);
  }
  return [...map.entries()]
    .map(([key, g]) => ({ key, qty: g.qty, lines: g.lines, docs: g.docs.size, sites: g.sites.size, last: g.last, unit: g.units.size === 1 ? [...g.units][0] : "" }))
    .sort(SORT_FN[sort]);
}

/** The query string for a report, so the screen and the Excel export run the same thing. */
export function toQuery(p: Params) {
  const u = new URLSearchParams();
  u.set("report", p.report);
  u.set("kind", p.kind);
  u.set("group", p.group);
  u.set("sort", p.sort);
  if (p.from) u.set("from", p.from);
  if (p.to) u.set("to", p.to);
  if (p.q) u.set("q", p.q);
  return u.toString();
}
