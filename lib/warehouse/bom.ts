/**
 * BOMs (phase 1): what a counted stock request leaves to be bought, and the quotes for it.
 * Follows the Tagex delivery app (C:\Projects\dl-deploy, api/_lib/bom.js). One definition for pages, actions and print.
 */

/** The Tagex BOM categories, in their order on the sheet. */
export const BOM_CATEGORIES = [
  "1. PV & MOUNTING", "2. INVERTERS & BESS", "3. DC SYSTEM", "4. AC SWITCHGEAR", "5. EARTHING",
  "6. BONDING", "7. COMMS & EMS", "8. CIVIL", "9. SECURITY", "10. TOOLS & HIRE",
  "11. CONSUMABLES", "12. LABOUR", "13. TRAVEL & ACCOM", "14. PROFESSIONAL SERVICES",
  "15. VSD", "16. PF & HARMONICS",
] as const;
/** Bought as a service: no stock code, nothing for the warehouse to count. */
export const SERVICE_CATEGORIES: readonly string[] = ["12. LABOUR", "13. TRAVEL & ACCOM", "14. PROFESSIONAL SERVICES"];
export const UNCATEGORISED = "Uncategorised";

export const BOM_STATUSES = ["Draft", "Quoting", "Awaiting Approval", "Approved", "Cancelled"] as const;
/** Lines, quotes and choices may change only while a BOM is open. */
export const BOM_OPEN = ["Draft", "Quoting"];
/** A request the warehouse has counted; a BOM is built from one of these. */
export const COUNTED_REQUEST = ["Checked", "Converted To Picking Slip"];

const q3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type BomLineFigures = {
  line_type: string;
  qty_required: number | string;
  qty_warehouse: number | string | null;
  warehouse_unit_cost: number | string | null;
};

/** From the shelf: the smaller of what is asked for and what the warehouse counted. A service line has none. */
export function fromStock(l: BomLineFigures) {
  if (l.line_type === "Service") return 0;
  const req = Number(l.qty_required ?? 0);
  const wh = l.qty_warehouse === null || l.qty_warehouse === undefined || l.qty_warehouse === "" ? 0 : Number(l.qty_warehouse);
  return q3(Math.max(0, Math.min(req, wh)));
}
/** To buy: what the shelf does not cover. */
export function toOrder(l: BomLineFigures) {
  return q3(Math.max(0, Number(l.qty_required ?? 0) - fromStock(l)));
}
/** What the stock taken off the shelf is worth, at the line's snapshot cost. */
export function warehouseValue(l: BomLineFigures) {
  const cost = l.warehouse_unit_cost === null || l.warehouse_unit_cost === undefined ? null : Number(l.warehouse_unit_cost);
  return cost === null ? null : r2(fromStock(l) * cost);
}

export type BomTotals = {
  warehouseValue: number;
  toBuyExVat: number;
  vat: number;
  toBuyInclVat: number;
  linesToBuy: number;
  linesUnpriced: number; // to buy, but no supplier chosen
  linesNoCost: number; // from stock, but no warehouse cost on the line
};

/** BOM totals. `chosenPrice(line)` is the chosen unit price ex VAT, or null when none is chosen. */
export function bomTotals(lines: (BomLineFigures & { id: string })[], chosenPrice: (lineId: string) => number | null, vatRate: number): BomTotals {
  let wh = 0;
  let buy = 0;
  let linesToBuy = 0;
  let linesUnpriced = 0;
  let linesNoCost = 0;
  for (const l of lines) {
    const v = warehouseValue(l);
    if (fromStock(l) > 0 && v === null) linesNoCost++;
    wh += v ?? 0;
    const order = toOrder(l);
    if (order > 0) {
      linesToBuy++;
      const price = chosenPrice(l.id);
      if (price === null) linesUnpriced++;
      else buy += order * price;
    }
  }
  const toBuyExVat = r2(buy);
  const vat = r2(toBuyExVat * vatRate);
  return { warehouseValue: r2(wh), toBuyExVat, vat, toBuyInclVat: r2(toBuyExVat + vat), linesToBuy, linesUnpriced, linesNoCost };
}

export const categoryOf = (c?: string | null) => (c && c.trim() ? c : UNCATEGORISED);
/** Sheet order: by category in the list's order, then line number. */
export function categoryRank(c?: string | null) {
  const i = (BOM_CATEGORIES as readonly string[]).indexOf(categoryOf(c));
  return i < 0 ? BOM_CATEGORIES.length : i;
}

/** Best guess at a line's category from the stock list's own category text (the stock list's categories differ). */
export function guessCategory(stockCategory?: string | null): string | null {
  const s = (stockCategory ?? "").toLowerCase();
  if (!s) return null;
  const rules: [RegExp, string][] = [
    [/pv|panel|module|mount|rail|clamp/, "1. PV & MOUNTING"],
    [/inverter|batter|bess|storage/, "2. INVERTERS & BESS"],
    [/\bdc\b|fuse|isolator|combiner|solar cable/, "3. DC SYSTEM"],
    [/breaker|switchgear|\bac\b|db board|distribution|contactor/, "4. AC SWITCHGEAR"],
    [/earth/, "5. EARTHING"],
    [/bond/, "6. BONDING"],
    [/comm|ems|meter|logger|network|router|gateway/, "7. COMMS & EMS"],
    [/civil|concrete|trench|cement|plaster/, "8. CIVIL"],
    [/secur|cctv|alarm/, "9. SECURITY"],
    [/tool|hire|ladder/, "10. TOOLS & HIRE"],
    [/consum|lug|cable tie|tape|screw|bolt|washer|ferrule|heat shrink|trunk/, "11. CONSUMABLES"],
    [/vsd|drive/, "15. VSD"],
    [/harmonic|power factor|\bpf\b/, "16. PF & HARMONICS"],
  ];
  return rules.find(([re]) => re.test(s))?.[1] ?? null;
}

/** Problems a delivery may come with (Tagex RECEIVE_ISSUES). */
export const RECEIVE_ISSUES = ["Short", "Damaged", "Incorrect Item", "Over", "Other"] as const;

/**
 * PO-2026-50001-ABC: the BOM's number and the supplier's short code (else the first three letters of its name).
 * Worked out, not stored: there is one purchase order per supplier per BOM.
 */
export function poNumber(bomNumber: string, supplier: { code?: string | null; name?: string | null }) {
  const code = (supplier.code || (supplier.name ?? "").replace(/[^A-Za-z]/g, "").slice(0, 3) || "SUP").toUpperCase();
  return `PO-${bomNumber.replace(/^BOM-/, "")}-${code}`;
}

// ── Supplier quote upload ──────────────────────────────────────────────────
/** The quote template: the BOM's lines to buy; the supplier fills Unit price, Lead time and Note. */
export const QUOTE_TEMPLATE_HEADINGS = ["Line", "Stock Code", "Description", "Unit", "Qty", "Unit price ex VAT (R)", "Lead time (days)", "Note"] as const;
export const QUOTE_TEMPLATE_INPUT_COLUMNS = [5, 6, 7];

/** Headings accepted on upload, so a supplier's own quote sheet also works. */
export const QUOTE_UPLOAD_HEADINGS = {
  line: ["line", "line no", "#", "no", "item no"],
  code: ["stock code", "code", "item code", "product code", "part no", "part number", "sku", "palladium stock code", "our code"],
  description: ["description", "item description", "product name", "product", "item", "name"],
  price: ["unit price ex vat (r)", "unit price ex vat", "unit price", "price", "price ex vat", "unit cost", "rate", "price each", "excl price", "nett price"],
  lead: ["lead time (days)", "lead time", "lead days", "delivery (days)", "days"],
  note: ["note", "notes", "comment", "comments", "remarks"],
} as const;

/**
 * A price as people type it: "R 1 234,50", "1,234.50", "1234.5", "95". Returns null when the cell is empty, NaN when it
 * is not a price. A comma is the decimal mark unless a dot also appears (then commas are thousands).
 */
export function parseMoney(raw: unknown): number | null {
  let t = String(raw ?? "").trim();
  if (!t) return null;
  t = t.replace(/^r\s*/i, "").replace(/[\s ']/g, "");
  if (t.includes(",") && t.includes(".")) t = t.replace(/,/g, "");
  else if (t.includes(",")) t = t.replace(",", ".");
  return /^-?\d*\.?\d+$/.test(t) ? Number(t) : NaN;
}
