"use client";

import { useEffect, useRef, useState } from "react";

export type EditorLine = { stock_item_id: string | null; code: string; description: string; unit: string; qty: string };

/** One item per line: code or description, then an optional quantity after a tab, semicolon or the last comma. */
function parsePaste(text: string): EditorLine[] {
  return text
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const parts = r.split(/\t|;|,(?=[^,]*$)/).map((s) => s.trim());
      const qty = parts.length > 1 && !isNaN(Number(parts[parts.length - 1].replace(",", "."))) ? parts.pop()! : "1";
      return { stock_item_id: null, code: "", description: parts.join(" ").trim(), unit: "", qty };
    });
}
type Hit = { id: string; code: string; name: string; unit: string | null; current_stock: number | null; bin_number: string | null; storage_location: string | null };

/**
 * Builds the lines of a stock request: look items up on the stock list, add free-text lines,
 * or paste a list. Submits them as JSON in a hidden "lines" field; the server checks every line.
 */
export function LineEditor({ initial = [], searchUrl = "/api/stock/search" }: { initial?: EditorLine[]; searchUrl?: string }) {
  const [lines, setLines] = useState<EditorLine[]>(initial);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState("");
  const timer = useRef<any>(null);

  useEffect(() => {
    clearTimeout(timer.current);
    if (q.trim().length < 2) {
      setHits([]);
      return;
    }
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetch(`${searchUrl}${searchUrl.includes("?") ? "&" : "?"}q=${encodeURIComponent(q.trim())}`);
        const data = await res.json();
        setHits(data.items ?? []);
      } catch {
        setHits([]);
      } finally {
        setBusy(false);
      }
    }, 250);
  }, [q, searchUrl]);

  const update = (i: number, patch: Partial<EditorLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const add = (h: Hit) => {
    setLines([...lines, { stock_item_id: h.id, code: h.code, description: h.name, unit: h.unit ?? "", qty: "1" }]);
    setQ("");
    setHits([]);
  };
  const addFree = () => setLines([...lines, { stock_item_id: null, code: "", description: "", unit: "", qty: "1" }]);
  // Text still in the paste box counts too: it is sent with the lines on save, so nothing pasted is lost
  // when "Add these lines" was not pressed.
  const pending = parsePaste(paste);
  const addPasted = () => {
    setLines([...lines, ...pending]);
    setPaste("");
  };
  const total = lines.length + pending.length;

  return (
    <div className="stack">
      <input type="hidden" name="lines" value={JSON.stringify([...lines, ...pending])} />
      {/* Stops an empty save in the browser, so the rest of the form is not cleared by a round trip. */}
      <input
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        required={total === 0}
        value={total === 0 ? "" : "ok"}
        onChange={() => {}}
        onInvalid={(e: { currentTarget: HTMLInputElement }) => e.currentTarget.setCustomValidity("Add at least one line: find stock, add a line, or paste a list.")}
        onInput={(e: { currentTarget: HTMLInputElement }) => e.currentTarget.setCustomValidity("")}
      />
      <div className="stack" style={{ gap: 6, position: "relative" }}>
        <label className="field"><span>Find stock (code, name or part number)</span>
          <input value={q} onChange={(e: { target: { value: string } }) => setQ(e.target.value)} placeholder="e.g. 6mm cable" autoComplete="off" aria-autocomplete="list" />
        </label>
        {busy && <span className="small muted">Searching…</span>}
        {hits.length > 0 && (
          <ul className="card stack" role="listbox" style={{ listStyle: "none", padding: 8, gap: 2, maxHeight: 320, overflowY: "auto" }}>
            {hits.map((h) => (
              <li key={h.id}>
                <button type="button" className="btn ghost small" style={{ width: "100%", justifyContent: "flex-start", textAlign: "left" }} onClick={() => add(h)}>
                  <strong>{h.code}</strong>&nbsp;{h.name}
                  <span className="muted">&nbsp;· {h.unit ?? ""}{h.current_stock !== null ? ` · ${h.current_stock} on hand` : ""}{h.bin_number ? ` · bin ${h.bin_number}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.trim().length >= 2 && !busy && hits.length === 0 && <span className="small muted">Not on the stock list. Use “Add a line not on the list”.</span>}
      </div>

      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>#</th><th>Code</th><th>Description</th><th>Unit</th><th className="num">Qty</th><th></th></tr></thead>
          <tbody>
            {lines.length === 0 && <tr><td colSpan={6} className="muted">No lines yet.</td></tr>}
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{l.stock_item_id ? <strong>{l.code}</strong> : <input value={l.code} onChange={(e: { target: { value: string } }) => update(i, { code: e.target.value })} aria-label={`Code, line ${i + 1}`} style={{ minWidth: 90 }} />}</td>
                <td>{l.stock_item_id ? l.description : <input value={l.description} onChange={(e: { target: { value: string } }) => update(i, { description: e.target.value })} aria-label={`Description, line ${i + 1}`} style={{ minWidth: 200 }} />}</td>
                <td><input value={l.unit} onChange={(e: { target: { value: string } }) => update(i, { unit: e.target.value })} aria-label={`Unit, line ${i + 1}`} style={{ width: 80 }} /></td>
                <td className="num"><input value={l.qty} onChange={(e: { target: { value: string } }) => update(i, { qty: e.target.value })} inputMode="decimal" aria-label={`Quantity, line ${i + 1}`} style={{ width: 80 }} /></td>
                <td><button type="button" className="btn ghost small" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button type="button" className="btn ghost small" onClick={addFree}>Add a line not on the list</button>
      </div>
      <details>
        <summary className="small">Paste a list</summary>
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          <textarea value={paste} onChange={(e: { target: { value: string } }) => setPaste(e.target.value)} rows={6} placeholder={"One item per line: code or description, then quantity\nCAB-6MM-100, 3\n16A MCB single pole, 12"} />
          <p className="small muted">
            Pasted lines are matched to the stock list by code (then by name) when you save.
            {pending.length > 0 && ` ${pending.length} pasted line${pending.length === 1 ? "" : "s"} will be saved with the request.`}
          </p>
          <div><button type="button" className="btn ghost small" onClick={addPasted} disabled={!paste.trim()}>Add these lines</button></div>
        </div>
      </details>
    </div>
  );
}
