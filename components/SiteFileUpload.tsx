"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { finishSiteUpload, prepareSiteUpload, type UploadFiling } from "@/app/app/(shell)/sites/file-actions";
import { DOC_KEYS } from "@/lib/om/site-info";
import { MAX_FILES_PER_UPLOAD, PHOTO_CATEGORIES, fileSize } from "@/lib/om/site-files";

type Row = { name: string; size: number; pct: number; state: "waiting" | "sending" | "done" | "failed"; error?: string };

/** PUT one file to its signed upload URL, reporting progress. */
function put(url: string, file: File, type: string, onPct: (n: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    if (type) x.setRequestHeader("Content-Type", type);
    x.setRequestHeader("x-upsert", "false");
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(x.responseText?.slice(0, 160) || `HTTP ${x.status}`)));
    x.onerror = () => reject(new Error("The connection dropped."));
    x.send(file);
  });
}

/**
 * Add documents or photos to a site. The server checks the person and issues one-time upload links; the files go
 * straight from this browser to private storage (so phone photos of any size up to 25 MB work), then the server
 * confirms each one arrived and records it.
 */
export function SiteFileUpload({ siteId }: { siteId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<"Document" | "Photo">("Photo");
  const [docKey, setDocKey] = useState("");
  const [photoCategory, setPhotoCategory] = useState("");
  const [caption, setCaption] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const patch = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));

  async function send() {
    const files = Array.from(input.current?.files ?? []);
    setMessage(null);
    if (!files.length) return setMessage({ text: "Choose the files first.", error: true });
    if (files.length > MAX_FILES_PER_UPLOAD) return setMessage({ text: `Up to ${MAX_FILES_PER_UPLOAD} files at a time.`, error: true });
    const filing: UploadFiling = { kind, docKey: kind === "Document" ? docKey : undefined, photoCategory: kind === "Photo" ? photoCategory : undefined, caption };
    setBusy(true);
    setRows(files.map((f) => ({ name: f.name, size: f.size, pct: 0, state: "waiting" })));
    try {
      const prep = await prepareSiteUpload(siteId, files.map((f) => ({ name: f.name, size: f.size, type: f.type })), filing);
      if (prep.error || !prep.tickets) throw new Error(prep.error ?? "Could not start the upload.");
      const done: { path: string; name: string; size: number; type: string }[] = [];
      // Two at a time: quick on good signal, kind to a phone on site.
      let next = 0;
      const worker = async () => {
        while (next < files.length) {
          const i = next++;
          const t = prep.tickets![i];
          patch(i, { state: "sending" });
          try {
            await put(t.signedUrl, files[i], t.type, (pct) => patch(i, { pct }));
            patch(i, { state: "done", pct: 100 });
            done.push({ path: t.path, name: files[i].name, size: files[i].size, type: t.type });
          } catch (e) {
            patch(i, { state: "failed", error: (e as Error).message });
          }
        }
      };
      await Promise.all([worker(), worker()]);
      if (!done.length) throw new Error("No file was uploaded. Check the connection and try again.");
      const fin = await finishSiteUpload(siteId, done, filing);
      if (fin.error) throw new Error(fin.error);
      const failed = files.length - done.length;
      setMessage({ text: `${fin.saved} file${fin.saved === 1 ? "" : "s"} added.${failed ? ` ${failed} failed: try those again.` : ""}`, error: failed > 0 });
      if (!failed && input.current) input.current.value = "";
      setCaption("");
      router.refresh();
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card stack">
      <h3>Add documents or photos</h3>
      <div className="grid cols-3">
        <label className="field">
          <span>What they are</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as "Document" | "Photo")} disabled={busy}>
            <option value="Photo">Photos</option>
            <option value="Document">Documents</option>
          </select>
        </label>
        {kind === "Document" ? (
          <label className="field">
            <span>Which document</span>
            <select value={docKey} onChange={(e) => setDocKey(e.target.value)} disabled={busy}>
              <option value="">Other / not on the checklist</option>
              {DOC_KEYS.filter((k) => k !== "Site Photos").map((k) => <option key={k}>{k}</option>)}
            </select>
          </label>
        ) : (
          <label className="field">
            <span>Photo category</span>
            <select value={photoCategory} onChange={(e) => setPhotoCategory(e.target.value)} disabled={busy}>
              <option value="">Not sorted yet</option>
              {PHOTO_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
        )}
        <label className="field"><span>Caption (optional, for all)</span><input value={caption} onChange={(e) => setCaption(e.target.value)} disabled={busy} /></label>
      </div>
      <label className="field">
        <span>Files (photos, PDF, Word, Excel; up to 25 MB each, {MAX_FILES_PER_UPLOAD} at a time)</span>
        <input ref={input} type="file" multiple accept={kind === "Photo" ? "image/*" : undefined} disabled={busy} />
      </label>
      <p className="small muted" style={{ margin: 0 }}>No ID documents, bank details or other FICA papers here: site information is operational only.</p>
      <div className="row">
        <button type="button" className="btn primary" onClick={send} disabled={busy} aria-busy={busy}>
          {busy ? <><span className="spinner" aria-hidden="true" /> Uploading…</> : "Upload"}
        </button>
      </div>
      {message && <p className={`notice${message.error ? " error" : ""}`} role="status" style={{ margin: 0 }}>{message.text}</p>}
      {rows.length > 0 && (
        <div className="stack" style={{ gap: 6 }}>
          {rows.map((r, i) => (
            <div key={i} className="small">
              <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                <span style={{ overflowWrap: "anywhere" }}>{r.name} <span className="muted">{fileSize(r.size)}</span></span>
                <strong>{r.state === "done" ? "Uploaded" : r.state === "failed" ? "Failed" : r.state === "sending" ? `${r.pct}%` : "Waiting"}</strong>
              </div>
              <div style={{ height: 4, background: "var(--surface-sunk)", borderRadius: 2 }} aria-hidden="true">
                <div style={{ height: 4, width: `${r.pct}%`, background: r.state === "failed" ? "var(--danger)" : "var(--circuit)", borderRadius: 2 }} />
              </div>
              {r.error && <div style={{ color: "var(--danger)" }}>{r.error}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
