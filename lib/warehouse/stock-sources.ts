import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// Where a company's stock list can come from. The list itself is generic (stock_items):
//   1. a CSV file the Admin uploads (any company, any stock system that can export a spreadsheet),
//   2. items captured by hand on the Stock list screen,
//   3. an Airtable stock table, read-only (Tagex: the "TAGEX – Palladium Stock Master" base).
// SYNxCRO never writes to Airtable.
const TOKEN = () => process.env.TAGEX_STOCK_AIRTABLE_TOKEN || "";
const BASE = () => process.env.TAGEX_STOCK_BASE || "appeEsQofgu9tgngN";
const TABLE = () => process.env.TAGEX_STOCK_TABLE || "tblunrbqwZld0rO1J";

export const airtableStockConfigured = () => Boolean(TOKEN());

const FIELDS = [
  "Palladium Stock Code", "Product Name", "Short Description", "Unit of Measure", "Main Category", "Sub Category",
  "Department", "Stock Type", "Status", "Current Stock", "Warehouse", "Storage Location", "Bin Number",
  "Manufacturer", "Manufacturer Part Number", "Inventory Unit Cost", "Last Purchase Price", "Selling Price",
];

const text = (v: unknown) => {
  if (v === null || v === undefined) return null;
  if (typeof v === "object" && v && "name" in (v as any)) return String((v as any).name);
  if (Array.isArray(v)) return v.map(String).join(", ") || null;
  const s = String(v).trim();
  return s || null;
};
const num = (v: unknown) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));

export async function importFromAirtable(companyId: string) {
  if (!airtableStockConfigured()) throw new Error("The Airtable stock token (TAGEX_STOCK_AIRTABLE_TOKEN) isn't set in Vercel.");
  const records: { id: string; fields: Record<string, any> }[] = [];
  let offset = "";
  do {
    const qs = new URLSearchParams({ pageSize: "100" });
    for (const f of FIELDS) qs.append("fields[]", f);
    if (offset) qs.set("offset", offset);
    const res = await fetch(`https://api.airtable.com/v0/${BASE()}/${TABLE()}?${qs}`, {
      headers: { Authorization: `Bearer ${TOKEN()}` },
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Reading the Airtable stock list failed (${res.status}). Check the token can read that base.`);
    const data = await res.json();
    records.push(...(data.records ?? []));
    offset = data.offset ?? "";
  } while (offset);

  const now = new Date().toISOString();
  const seen = new Set<string>();
  const rows: any[] = [];
  let skipped = 0;
  for (const r of records) {
    const f = r.fields;
    const code = text(f["Palladium Stock Code"]);
    const name = text(f["Product Name"]) ?? text(f["Short Description"]);
    if (!code || !name || seen.has(code.toUpperCase())) {
      skipped++;
      continue;
    }
    seen.add(code.toUpperCase());
    rows.push({
      company_id: companyId,
      code,
      name,
      description: text(f["Short Description"]),
      unit: text(f["Unit of Measure"]),
      category: text(f["Main Category"]),
      sub_category: text(f["Sub Category"]),
      department: text(f["Department"]),
      stock_type: text(f["Stock Type"]),
      status: text(f["Status"]),
      current_stock: num(f["Current Stock"]),
      warehouse: text(f["Warehouse"]),
      storage_location: text(f["Storage Location"]),
      bin_number: text(f["Bin Number"]),
      manufacturer: text(f["Manufacturer"]),
      manufacturer_part: text(f["Manufacturer Part Number"]),
      unit_cost: num(f["Inventory Unit Cost"]),
      last_purchase_price: num(f["Last Purchase Price"]),
      selling_price: num(f["Selling Price"]),
      source: "airtable",
      source_id: r.id,
      synced_at: now,
    });
  }

  const admin = createAdminClient();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("stock_items").upsert(rows.slice(i, i + 500), { onConflict: "company_id,code" });
    if (error) throw new Error(`Saving the stock list failed: ${error.message}`);
  }
  // Imported items no longer in the source are marked, never deleted: old requests and notes still name them.
  await admin.from("stock_items").update({ status: "Not in source list" }).eq("company_id", companyId).eq("source", "airtable").lt("synced_at", now);
  return { read: records.length, saved: rows.length, skipped };
}

// ── CSV upload ──────────────────────────────────────────────────────────────────
/** Column headings we recognise (case and spacing ignored). Code and name are required. */
const HEADINGS: Record<string, string[]> = {
  code: ["code", "stock code", "item code", "palladium stock code", "sku", "part number", "product code"],
  name: ["name", "product name", "item name", "description", "item description", "item"],
  description: ["short description", "long description", "details"],
  unit: ["unit", "unit of measure", "uom", "units"],
  category: ["category", "main category", "group", "product group"],
  sub_category: ["sub category", "subcategory"],
  department: ["department"],
  stock_type: ["stock type", "type"],
  status: ["status"],
  current_stock: ["current stock", "on hand", "qty on hand", "quantity on hand", "stock", "qty"],
  warehouse: ["warehouse", "store"],
  storage_location: ["storage location", "location"],
  bin_number: ["bin", "bin number"],
  manufacturer: ["manufacturer", "brand"],
  manufacturer_part: ["manufacturer part number", "mpn", "manufacturer part"],
  unit_cost: ["unit cost", "cost", "inventory unit cost", "cost price", "average cost"],
  last_purchase_price: ["last purchase price", "purchase price"],
  selling_price: ["selling price", "price", "sell price"],
};
const NUMERIC = new Set(["current_stock", "unit_cost", "last_purchase_price", "selling_price"]);

/** Parses CSV text (commas or semicolons, quoted fields, Excel "Save as CSV"). */
export function parseCsv(input: string): string[][] {
  const textIn = input.replace(/^\uFEFF/, "");
  const firstLine = textIn.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const ch = textIn[i];
    if (quoted) {
      if (ch === '"' && textIn[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && textIn[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
const money = (v: string) => {
  const cleaned = v.replace(/[R$€£\s]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".");
  return cleaned === "" || isNaN(Number(cleaned)) ? null : Number(cleaned);
};

/** Adds or updates items from an uploaded CSV, matched on stock code. Never deletes anything. */
export async function importFromCsv(companyId: string, csv: string) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new Error("That file has no rows under the headings.");
  const headers = rows[0].map(norm);
  const col: Record<string, number> = {};
  for (const [key, names] of Object.entries(HEADINGS)) {
    const i = headers.findIndex((h) => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  if (col.code === undefined || col.name === undefined) {
    throw new Error("The file needs a stock code column and a name or description column (e.g. 'Code' and 'Name').");
  }
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const out: any[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const code = (r[col.code] ?? "").trim();
    const name = (r[col.name] ?? "").trim();
    if (!code || !name || seen.has(code.toUpperCase())) { skipped++; continue; }
    seen.add(code.toUpperCase());
    const item: any = { company_id: companyId, code, name, source: "upload", synced_at: now, updated_at: now };
    for (const [key, i] of Object.entries(col)) {
      if (key === "code" || key === "name") continue;
      const v = (r[i] ?? "").trim();
      if (!v) continue;
      item[key] = NUMERIC.has(key) ? money(v) : v;
    }
    out.push(item);
  }
  const admin = createAdminClient();
  for (let i = 0; i < out.length; i += 500) {
    const { error } = await admin.from("stock_items").upsert(out.slice(i, i + 500), { onConflict: "company_id,code" });
    if (error) throw new Error(`Saving the stock list failed: ${error.message}`);
  }
  return { read: rows.length - 1, saved: out.length, skipped, columns: Object.keys(col) };
}
