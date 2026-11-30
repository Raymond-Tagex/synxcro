"use client";

import { useState } from "react";
import { readSheetFile, type Rows } from "@/lib/sheet-read";
import { RETURN_UPLOAD_HEADINGS } from "@/lib/warehouse/returns";

type Line = { id: string; code: string | null; description: string; left: number };
type Report = { filled: string[]; over: string[]; unmatched: string[]; skipped: number } | null;

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
const tight = (s: unknown) => norm(s).replace(/\s+/g, "");
const toNum = (s: string) => {
  const t = String(s ?? "").trim().replace(/\s/g, "").replace(",", ".");
  return t === "" ? null : Number(t);
};

/** Finds the heading row (within the first ten) and the columns it names. */
function columns(rows: Rows) {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const heads = (rows[r] ?? []).map(norm);
    const find = (names: readonly string[]) => heads.findIndex((h) => names.includes(h));
    const code = find(RETURN_UPLOAD_HEADINGS.code);
    const description = find(RETURN_UPLOAD_HEADINGS.description);
    const qty = find(RETURN_UPLOAD_HEADINGS.qty);
    if (qty >= 0 && (code >= 0 || description >= 0)) return { header: r, code, description, qty, note: find(RETURN_UPLOAD_HEADINGS.note) };
  }
  return null;
}

/**
 * "Fill from Excel" on a stock return: reads the uploaded sheet in the browser and fills the return form's
 * quantities and notes, matching each row to a line of the delivery note by Stock Code, then by Description.
 * Nothing is saved here; Raise return still checks every quantity on the server.
 */
export function ReturnUpload({ lines, templateHref }: { lines: Line[]; templateHref: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report>(null);

  async function onFile(file: File | undefined) {
    setError("");
    setReport(null);
    if (!file) return;
    setBusy(true);
    try {
      const rows = await readSheetFile(file);
      const cols = columns(rows);
      if (!cols) throw new Error("No heading row found. The sheet needs a Stock Code (or Description) column and a Qty Returning column. Use the template.");

      // Total asked per delivery line; a code that appears twice adds up.
      const want = new Map<string, { qty: number; notes: string[]; label: string }>();
      const unmatched: string[] = [];
      let skipped = 0;
      for (const row of rows.slice(cols.header + 1)) {
        if (!row || row.every((c) => norm(c) === "")) continue;
        const qty = toNum(row[cols.qty] ?? "");
        const code = cols.code >= 0 ? row[cols.code] ?? "" : "";
        const desc = cols.description >= 0 ? row[cols.description] ?? "" : "";
        const label = String(code || desc).trim() || "(blank row)";
        if (qty === null || qty === 0) { skipped++; continue; }
        if (!Number.isFinite(qty) || qty < 0) { unmatched.push(`${label}: "${row[cols.qty]}" is not a quantity`); continue; }
        const line =
          (code && lines.find((l) => l.code && tight(l.code) === tight(code))) ||
          (desc && lines.find((l) => norm(l.description) === norm(desc))) ||
          null;
        if (!line) { unmatched.push(`${label}: not on this delivery note`); continue; }
        const w = want.get(line.id) ?? { qty: 0, notes: [], label: line.code || line.description };
        w.qty = Math.round((w.qty + qty) * 1000) / 1000;
        const note = cols.note >= 0 ? String(row[cols.note] ?? "").trim() : "";
        if (note) w.notes.push(note);
        want.set(line.id, w);
      }

      // Fill the form: clear what was there, then put in what the sheet asks for, if it fits.
      const filled: string[] = [];
      const over: string[] = [];
      for (const l of lines) {
        const qtyInput = document.querySelector<HTMLInputElement>(`input[name="qty_${l.id}"]`);
        const noteInput = document.querySelector<HTMLInputElement>(`input[name="note_${l.id}"]`);
        if (qtyInput) qtyInput.value = "";
        if (noteInput) noteInput.value = "";
        const w = want.get(l.id);
        if (!w) continue;
        if (!qtyInput || w.qty > l.left) { over.push(`${w.label}: ${w.qty} asked, ${l.left} left to return`); continue; }
        qtyInput.value = String(w.qty);
        if (noteInput && w.notes.length) noteInput.value = w.notes.join("; ").slice(0, 200);
        filled.push(`${w.label}: ${w.qty}`);
      }
      setReport({ filled, over, unmatched, skipped });
    } catch (e: any) {
      setError(e?.message ?? "The file could not be read.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack" style={{ gap: 10 }}>
      <h2 style={{ margin: 0 }}>Fill from Excel</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Download the template for this delivery note, fill in <strong>Qty Returning</strong> (and a note if you like), then upload it here.
        A sheet of your own also works if it has a Stock Code (or Description) column and a Qty Returning column. Nothing is saved until you press Raise return.
      </p>
      <div className="row">
        <a className="btn ghost small" href={templateHref}>Download template (.xlsx)</a>
        <label className="btn ghost small" style={{ cursor: "pointer" }}>
          {busy ? "Reading…" : "Upload filled template"}
          <input
            type="file"
            accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            className="visually-hidden"
            onChange={(e: { currentTarget: HTMLInputElement }) => {
              const f = e.currentTarget.files?.[0];
              void onFile(f);
              e.currentTarget.value = "";
            }}
          />
        </label>
      </div>
      {error && <p className="notice" role="alert">{error}</p>}
      {report && (
        <div className="notice small stack" role="status" style={{ gap: 4 }}>
          <strong>
            {report.filled.length === 0
              ? report.over.length + report.unmatched.length > 0
                ? "Nothing was filled. Check the rows below."
                : "Nothing was filled. Enter Qty Returning in the template, then upload it again."
              : `${report.filled.length} line${report.filled.length === 1 ? "" : "s"} filled from the file.${
                  report.over.length + report.unmatched.length > 0 ? " Check the rows below." : " Check the quantities, then press Raise return."
                }`}
          </strong>
          {report.filled.length > 0 && <span>Filled: {report.filled.join(" · ")}</span>}
          {report.over.length > 0 && <span>More than is left, not filled: {report.over.join(" · ")}</span>}
          {report.unmatched.length > 0 && <span>Not used: {report.unmatched.join(" · ")}</span>}
          {report.skipped > 0 && <span className="muted">{report.skipped} row{report.skipped === 1 ? "" : "s"} with no quantity skipped.</span>}
        </div>
      )}
    </section>
  );
}
