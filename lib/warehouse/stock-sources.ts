import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { IGNORED, LAYOUT, convert, norm, type LayoutColumn } from "./stock-layout";

// Where a company's stock list can come from. The list itself is generic (stock_items):
//   1. a CSV file the Admin uploads (any company, any stock system that can export a spreadsheet),
//   2. items captured by hand on the Stock list screen,
//   3. an Airtable stock table, read-only (Tagex: the "TAGEX – Palladium Stock Master" base).
// SYNxCRO never writes to Airtable.
const TOKEN = () => process.env.TAGEX_STOCK_AIRTABLE_TOKEN || "";
const BASE = () => process.env.TAGEX_STOCK_BASE || "appeEsQofgu9tgngN";
const TABLE = () => process.env.TAGEX_STOCK_TABLE || "tblunrbqwZld0rO1J";

export const airtableStockConfigured = () => Boolean(TOKEN());

/** Builds stock_items rows from records keyed by heading, using the default layout. Nothing is lost:
 *  columns the layout has no place for go into `extra`. */
function buildRows(companyId: string, records: { id?: string; cells: Record<string, unknown> }[], source: "upload" | "airtable") {
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const rows: any[] = [];
  const noCode: string[] = [];
  const repeated: string[] = [];
  const ignored = new Set(IGNORED.map(norm));
  const byHeading = new Map<string, LayoutColumn>();
  for (const c of LAYOUT) for (const h of c.headings) if (!byHeading.has(norm(h))) byHeading.set(norm(h), c);

  for (const rec of records) {
    const row: any = { company_id: companyId, source, synced_at: now, updated_at: now, extra: {} };
    for (const [heading, raw] of Object.entries(rec.cells)) {
      const key = norm(heading);
      const col = byHeading.get(key);
      if (col) {
        if (row[col.column] !== undefined) continue; // the first matching heading wins
        const v = convert(col.kind, raw);
        if (v !== undefined) row[col.column] = v;
      } else if (!ignored.has(key)) {
        const v = convert("text", raw);
        if (v !== undefined && v !== "0") row.extra[heading] = v;
      }
    }
    if (typeof row.code === "string") row.code = row.code.trim();
    if (!row.name && row.description) row.name = row.description;
    if (!row.code) {
      noCode.push(String(row.name ?? "(no name)"));
      continue;
    }
    if (!row.name) row.name = row.code;
    const k = String(row.code).toUpperCase();
    if (seen.has(k)) {
      repeated.push(row.code);
      continue;
    }
    seen.add(k);
    if (rec.id) row.source_id = rec.id;
    rows.push(row);
  }
  return { rows, noCode, repeated };
}

async function save(rows: any[]) {
  const admin = createAdminClient();
  // Rows are saved in groups with the same columns, so a blank cell never wipes a stored value.
  const groups = new Map<string, any[]>();
  for (const r of rows) {
    const key = Object.keys(r).sort().join(",");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += 500) {
      const { error } = await admin.from("stock_items").upsert(group.slice(i, i + 500), { onConflict: "company_id,code" });
      if (error) throw new Error(`Saving the stock list failed: ${error.message}`);
    }
  }
}

export type ImportResult = { read: number; saved: number; noCode: string[]; repeated: string[] };

export async function importFromAirtable(companyId: string): Promise<ImportResult> {
  if (!airtableStockConfigured()) throw new Error("The Airtable stock token (TAGEX_STOCK_AIRTABLE_TOKEN) isn't set in Vercel.");
  const records: { id: string; fields: Record<string, any> }[] = [];
  let offset = "";
  do {
    const qs = new URLSearchParams({ pageSize: "100" });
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

  const startedAt = new Date().toISOString();
  const { rows, noCode, repeated } = buildRows(companyId, records.map((r) => ({ id: r.id, cells: r.fields })), "airtable");
  await save(rows);
  // Imported items no longer in the source are marked, never deleted: old requests and notes still name them.
  await createAdminClient().from("stock_items").update({ status: "Not in source list" })
    .eq("company_id", companyId).eq("source", "airtable").lt("synced_at", startedAt);
  return { read: records.length, saved: rows.length, noCode, repeated };
}

// ── CSV upload ──────────────────────────────────────────────────────────────────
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

/** Adds or updates items from an uploaded CSV in the default layout (or any file with code and name columns).
 *  Matched on stock code. Never deletes anything. */
export async function importFromCsv(companyId: string, csv: string): Promise<ImportResult> {
  const table = parseCsv(csv);
  if (table.length < 2) throw new Error("That file has no rows under the headings.");
  const headers = table[0].map((h) => h.trim());
  const known = new Set(LAYOUT.flatMap((c) => c.headings.map(norm)));
  const codeHeads = new Set(LAYOUT[0].headings.map(norm));
  const nameHeads = new Set(LAYOUT.find((c) => c.column === "name")!.headings.map(norm));
  if (!headers.some((h) => codeHeads.has(norm(h))) || !headers.some((h) => nameHeads.has(norm(h)) || norm(h) === "short description")) {
    throw new Error("The file needs a stock code column and a name column. Download the template to see the layout.");
  }
  void known;
  const records = table.slice(1).map((r) => ({ cells: Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""])) }));
  const { rows, noCode, repeated } = buildRows(companyId, records, "upload");
  await save(rows);
  return { read: records.length, saved: rows.length, noCode, repeated };
}
