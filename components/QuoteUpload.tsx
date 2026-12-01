"use client";

import { useRef, useState } from "react";
import { readSheetFile, type Rows } from "@/lib/sheet-read";
import { QUOTE_UPLOAD_HEADINGS, parseMoney } from "@/lib/warehouse/bom";

type Line = { id: string; line_no: number; code: string | null; description: string };
type Report = { filled: string[]; unmatched: string[]; bad: string[]; skipped: number } | null;

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
const tight = (s: unknown) => norm(s).replace(/[\s\-_/.]+/g, "");

/** The heading row (within the first fifteen: suppliers put a letterhead above the table) and the columns it names. */
function columns(rows: Rows) {
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const heads = (rows[r] ?? []).map(norm);
    const find = (names: readonly string[]) => heads.findIndex((h) => names.includes(h));
    const price = find(QUOTE_UPLOAD_HEADINGS.price);
    const code = find(QUOTE_UPLOAD_HEADINGS.code);
    const description = find(QUOTE_UPLOAD_HEADINGS.description);
    const line = find(QUOTE_UPLOAD_HEADINGS.line);
    if (price >= 0 && (code >= 0 || description >= 0 || line >= 0)) {
      return { header: r, price, code, description, line, lead: find(QUOTE_UPLOAD_HEADINGS.lead), note: find(QUOTE_UPLOAD_HEADINGS.note) };
    }
  }
  return null;
}

/**
 * Upload a supplier's quote (the template filled in, or the supplier's own Excel / CSV) into the quote form it sits in:
 * each row is matched to a BOM line by Line number, then Stock Code, then Description, and fills that line's unit price,
 * lead time and note. Nothing is saved until the form's Save quote; the server checks every price again.
 */
export function QuoteUpload({ lines, templateHref }: { lines: Line[]; templateHref: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report>(null);

  async function onFile(file: File | undefined) {
    setError("");
    setReport(null);
    if (!file) return;
    const form = host.current?.closest("form");
    if (!form) return;
    setBusy(true);
    try {
      const rows = await readSheetFile(file);
      const cols = columns(rows);
      if (!cols) throw new Error("No heading row found. The sheet needs a price column (e.g. Unit price) and a Stock Code, Description or Line column. Use the template.");
      const filled: string[] = [];
      const unmatched: string[] = [];
      const bad: string[] = [];
      let skipped = 0;
      const done = new Set<string>();
      for (const row of rows.slice(cols.header + 1)) {
        if (!row || row.every((c) => norm(c) === "")) continue;
        const price = parseMoney(row[cols.price]);
        const code = cols.code >= 0 ? row[cols.code] ?? "" : "";
        const desc = cols.description >= 0 ? row[cols.description] ?? "" : "";
        const lineNo = cols.line >= 0 ? Number(String(row[cols.line] ?? "").trim()) : NaN;
        const label = String(code || desc || (Number.isFinite(lineNo) ? `line ${lineNo}` : "")).trim() || "(a row)";
        if (price === null) { skipped++; continue; }
        if (Number.isNaN(price) || price < 0) { bad.push(`${label}: "${row[cols.price]}" is not a price`); continue; }
        const line =
          (Number.isFinite(lineNo) && lines.find((l) => l.line_no === lineNo && (!code || !l.code || tight(l.code) === tight(code)))) ||
          (code && lines.find((l) => l.code && tight(l.code) === tight(code))) ||
          (desc && lines.find((l) => norm(l.description) === norm(desc))) ||
          null;
        if (!line) { unmatched.push(`${label}: not a line to buy on this BOM`); continue; }
        if (done.has(line.id)) { bad.push(`${label}: line ${line.line_no} is priced twice in the file; the first price is used`); continue; }
        done.add(line.id);
        const set = (name: string, v: string) => {
          const el = form.querySelector<HTMLInputElement>(`input[name="${name}_${line.id}"]`);
          if (el) el.value = v;
        };
        set("price", String(Math.round(price * 100) / 100));
        if (cols.lead >= 0) {
          const lead = parseInt(String(row[cols.lead] ?? "").replace(/[^0-9]/g, ""), 10);
          set("lead", Number.isFinite(lead) ? String(lead) : "");
        }
        if (cols.note >= 0) set("qnote", String(row[cols.note] ?? "").trim().slice(0, 200));
        filled.push(`#${line.line_no} R${(Math.round(price * 100) / 100).toFixed(2)}`);
      }
      setReport({ filled, unmatched, bad, skipped });
    } catch (e: any) {
      setError(e?.message ?? "The file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={host} className="stack" style={{ gap: 8 }}>
      <div className="row">
        <a className="btn ghost small" href={templateHref}>Download quote template (.xlsx)</a>
        <label className="btn ghost small" style={{ cursor: "pointer" }}>
          {busy ? "Reading…" : "Upload the supplier's quote"}
          <input
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="visually-hidden"
            onChange={(e: { currentTarget: HTMLInputElement }) => {
              void onFile(e.currentTarget.files?.[0]);
              e.currentTarget.value = "";
            }}
          />
        </label>
        <span className="small muted">Excel or CSV: the template filled in, or the supplier's own sheet with a price column.</span>
      </div>
      {error && <p className="notice" role="alert" style={{ margin: 0 }}>{error}</p>}
      {report && (
        <div className="notice small stack" role="status" style={{ gap: 4, margin: 0 }}>
          <strong>
            {report.filled.length
              ? `${report.filled.length} price${report.filled.length === 1 ? "" : "s"} filled from the file. Check them, then press Save quote.`
              : "Nothing was filled. Check the file has prices against this BOM's lines."}
          </strong>
          {report.filled.length > 0 && <span>{report.filled.join(" · ")}</span>}
          {report.unmatched.length > 0 && <span>Not used: {report.unmatched.join(" · ")}</span>}
          {report.bad.length > 0 && <span>Check: {report.bad.join(" · ")}</span>}
          {report.skipped > 0 && <span className="muted">{report.skipped} row{report.skipped === 1 ? "" : "s"} with no price skipped.</span>}
        </div>
      )}
    </div>
  );
}
