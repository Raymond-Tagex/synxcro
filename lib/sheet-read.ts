/**
 * Reads the first sheet of an .xlsx file, or a .csv file, into rows of text. Runs in the browser:
 * an .xlsx is a ZIP of XML parts, unpacked with the browser's own DecompressionStream, so no library is needed.
 * Old .xls (binary) files are not read; save them as .xlsx or .csv first.
 */

export type Rows = string[][];

export async function readSheetFile(file: File): Promise<Rows> {
  const name = file.name.toLowerCase();
  const buf = new Uint8Array(await file.arrayBuffer());
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b; // "PK"
  if (isZip) return readXlsx(buf);
  if (name.endsWith(".xls") && buf[0] === 0xd0 && buf[1] === 0xcf) {
    throw new Error("This is an old .xls file. In Excel choose File → Save As → Excel Workbook (.xlsx), then upload that.");
  }
  return parseCsv(new TextDecoder("utf-8").decode(buf).replace(/^﻿/, ""));
}

// ── CSV ───────────────────────────────────────────────────────────────────
export function parseCsv(text: string): Rows {
  // Excel in South Africa often saves with ";" — use whichever separator the header line has more of.
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: Rows = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// ── XLSX ──────────────────────────────────────────────────────────────────
type Entry = { name: string; method: number; size: number; offset: number };

function entries(buf: Uint8Array): Map<string, Entry> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This file could not be opened as an Excel workbook.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Entry>();
  const dec = new TextDecoder("utf-8");
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    // The data starts after the LOCAL header, whose name and extra lengths can differ from the central one.
    const lNameLen = dv.getUint16(local + 26, true);
    const lExtraLen = dv.getUint16(local + 28, true);
    out.set(name, { name, method, size, offset: local + 30 + lNameLen + lExtraLen });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function text(buf: Uint8Array, all: Map<string, Entry>, name: string): Promise<string | null> {
  const e = all.get(name);
  if (!e) return null;
  const raw = buf.subarray(e.offset, e.offset + e.size);
  if (e.method === 0) return new TextDecoder("utf-8").decode(raw);
  if (e.method !== 8) throw new Error("This Excel file uses a compression SYNxCRO can't read. Save it again from Excel.");
  const stream = new Blob([raw.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const xml = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const byTag = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagName(tag));
const colIndex = (ref: string) => {
  const letters = ref.replace(/[0-9]/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

async function readXlsx(buf: Uint8Array): Promise<Rows> {
  const all = entries(buf);
  // The first sheet, as the workbook lists it (not necessarily sheet1.xml).
  let sheetPath = "xl/worksheets/sheet1.xml";
  const wb = await text(buf, all, "xl/workbook.xml");
  const rels = await text(buf, all, "xl/_rels/workbook.xml.rels");
  if (wb && rels) {
    const first = byTag(xml(wb), "sheet")[0];
    const rid = first?.getAttribute("r:id") ?? first?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const rel = byTag(xml(rels), "Relationship").find((r) => r.getAttribute("Id") === rid);
    const target = rel?.getAttribute("Target");
    if (target) sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
  }
  const sheet = await text(buf, all, sheetPath);
  if (!sheet) throw new Error("The workbook has no sheet SYNxCRO can read.");

  const sharedXml = await text(buf, all, "xl/sharedStrings.xml");
  const shared = sharedXml ? byTag(xml(sharedXml), "si").map((si) => byTag(si, "t").map((t) => t.textContent ?? "").join("")) : [];

  const rows: Rows = [];
  for (const row of byTag(xml(sheet), "row")) {
    const r = Number(row.getAttribute("r") ?? rows.length + 1) - 1;
    const cells: string[] = [];
    let next = 0;
    for (const c of byTag(row, "c")) {
      const ref = c.getAttribute("r");
      const i = ref ? colIndex(ref) : next;
      next = i + 1;
      const type = c.getAttribute("t");
      const v = byTag(c, "v")[0]?.textContent ?? "";
      let value = v;
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = byTag(c, "t").map((t) => t.textContent ?? "").join("");
      else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
      cells[i] = value;
    }
    rows[r] = Array.from(cells, (x) => x ?? "");
  }
  return Array.from(rows, (x) => x ?? []);
}
