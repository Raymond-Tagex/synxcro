import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import {
  DOC_KEYS, DOC_STATUSES, DOC_TONE, EQUIPMENT_STATUSES, EQUIPMENT_TONE, EQUIPMENT_TYPES, PROFILE_GROUPS, SYSTEM_TONE,
  serviceOverdue, warrantyState, type ProfileField,
} from "@/lib/om/site-info";
import { TICKET_TONE } from "@/lib/om/tickets";
import { JOB_TYPES, Status } from "@/components/Status";
import { addEquipment, saveEquipment, saveSiteProfile } from "../info-actions";
import { archiveSiteFile } from "../file-actions";
import { SiteFileUpload } from "@/components/SiteFileUpload";
import { SITE_FILES_BUCKET, fileSize, isImage } from "@/lib/om/site-files";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Site" };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" }) : "—");
const show = (f: ProfileField, v: unknown) => (v === null || v === undefined || v === "" ? "—" : f.kind === "date" ? String(v) : String(v));

function Input({ f, value }: { f: ProfileField; value: unknown }) {
  const v = value === null || value === undefined ? "" : String(value);
  if (f.kind === "select")
    return (
      <select name={f.key} defaultValue={v}>
        <option value="">—</option>
        {f.options!.map((o) => <option key={o}>{o}</option>)}
      </select>
    );
  if (f.kind === "textarea") return <textarea name={f.key} rows={2} defaultValue={v} />;
  const type = f.kind === "int" || f.kind === "num" ? "number" : f.kind === "date" ? "date" : f.kind === "email" ? "email" : f.kind === "tel" ? "tel" : "text";
  return <input name={f.key} type={type} step={f.kind === "num" ? "0.01" : f.kind === "int" ? "1" : undefined} min={f.kind === "int" || f.kind === "num" ? 0 : undefined} defaultValue={v} />;
}

function EquipmentFields({ e = {} }: { e?: Record<string, any> }) {
  return (
    <div className="grid cols-3">
      <label className="field"><span>Type</span><select name="equipment_type" defaultValue={e.equipment_type ?? ""} required><option value="" disabled>Choose</option>{EQUIPMENT_TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
      <label className="field"><span>Manufacturer</span><input name="manufacturer" defaultValue={e.manufacturer ?? ""} /></label>
      <label className="field"><span>Model</span><input name="model" defaultValue={e.model ?? ""} /></label>
      <label className="field"><span>Serial number</span><input name="serial_number" defaultValue={e.serial_number ?? ""} /></label>
      <label className="field"><span>Quantity</span><input name="quantity" type="number" min={1} step={1} defaultValue={e.quantity ?? 1} /></label>
      <label className="field"><span>Status</span><select name="status" defaultValue={e.status ?? "Active"}>{EQUIPMENT_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="field"><span>Installed</span><input name="installation_date" type="date" defaultValue={e.installation_date ?? ""} /></label>
      <label className="field"><span>Warranty expires</span><input name="warranty_expiry" type="date" defaultValue={e.warranty_expiry ?? ""} /></label>
      <label className="field"><span>Notes</span><input name="notes" defaultValue={e.notes ?? ""} /></label>
    </div>
  );
}

export default async function SitePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("sites", "view")) notFound();
  const { data: site } = await ctx.supabase.from("sites").select("id, name, address, notes, clients(name, contact_name, phone, email)").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!site) notFound();
  const s = site as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const client = one(s.clients);
  const canInfo = ctx.can("site_information", "view");
  const canEdit = ctx.can("site_information", "edit") || ctx.can("site_information", "create");
  const canEditEquipment = ctx.can("site_information", "edit");

  const [{ data: profile }, { data: eqRows }, { data: events }, { data: jobRows }] = await Promise.all([
    canInfo ? ctx.supabase.from("site_profiles").select("*").eq("site_id", id).maybeSingle() : Promise.resolve({ data: null }),
    canInfo ? ctx.supabase.from("site_equipment").select("*").eq("site_id", id).eq("company_id", ctx.companyId).order("equipment_type").order("created_at") : Promise.resolve({ data: [] }),
    canInfo ? ctx.supabase.from("site_events").select("*").eq("site_id", id).eq("company_id", ctx.companyId).order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [] }),
    ctx.can("jobs", "view") ? ctx.supabase.from("jobs").select("id, jc_number, title, job_type, status").eq("site_id", id).eq("company_id", ctx.companyId).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
  ]);
  const p = (profile ?? {}) as Record<string, any>;
  const equipment = (eqRows ?? []) as any[];
  const jobs = (jobRows ?? []) as any[];
  const { data: ticketRows } = ctx.can("tickets", "view") && jobs.length
    ? await ctx.supabase.from("tickets").select("id, ticket_ref, subject, status").in("job_id", jobs.map((j) => j.id)).eq("company_id", ctx.companyId).order("created_at", { ascending: false }).limit(50)
    : { data: [] };
  const tickets = (ticketRows ?? []) as any[];
  const docs = (p.documents ?? {}) as Record<string, string>;
  // Files: the record says what is there; short-lived signed links open them (the bucket is private).
  const { data: fileRows } = canInfo
    ? await ctx.supabase.from("site_files").select("*").eq("site_id", id).eq("company_id", ctx.companyId).order("created_at", { ascending: false }).limit(500)
    : { data: [] };
  const files = (fileRows ?? []) as any[];
  const activeFiles = files.filter((f) => f.status === "Active");
  const links = new Map<string, string>();
  if (activeFiles.length) {
    const { data: signed } = await createAdminClient().storage.from(SITE_FILES_BUCKET).createSignedUrls(activeFiles.map((f) => f.path), 3600);
    for (const x of signed ?? []) if (x.path && x.signedUrl) links.set(x.path, x.signedUrl);
  }
  const photos = activeFiles.filter((f) => f.kind === "Photo");
  const documents = activeFiles.filter((f) => f.kind === "Document");
  const archived = files.filter((f) => f.status === "Archived");
  const filesFor = (k: string) => documents.filter((f) => f.doc_key === k);
  const missingDocs = DOC_KEYS.filter((k) => docs[k] === "Missing").length;
  const warrantyIssues = equipment.filter((e) => !["Removed", "Replaced"].includes(e.status) && ["expired", "soon"].includes(warrantyState(e.warranty_expiry) ?? "")).length;
  const hideAddress = ctx.hidden("clients", "address");

  return (
    <div className="stack">
      <p className="small"><Link href="/app/sites">← Clients &amp; sites</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Site information{client?.name ? ` · ${client.name}` : ""}</p>
          <h1>{s.name} {p.system_status && <span className={`pill ${SYSTEM_TONE[p.system_status] ?? ""}`}>{p.system_status}</span>}</h1>
          <p className="muted">{hideAddress ? "" : s.address ?? "No address"}{p.sub_sol_number ? ` · ${p.sub_sol_number}` : ""}</p>
        </div>
        <div className="row">
          {ctx.can("jobs", "create") && jobs[0] && <Link className="btn ghost small" href={`/app/schedule/visit/new?job=${jobs[0].id}`}>Book a visit</Link>}
          {ctx.can("tickets", "create") && jobs[0] && <Link className="btn ghost small" href={`/app/tickets/new?job=${jobs[0].id}`}>Log a ticket</Link>}
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      {s.notes && <p className="notice" style={{ whiteSpace: "pre-line" }}>{s.notes}</p>}

      {!canInfo ? (
        <p className="muted">Your access level does not include site information.</p>
      ) : (
        <>
          <div className="grid cols-3">
            <div className="card stat"><p className="label">Equipment in service</p><p className="value num">{equipment.filter((e) => !["Removed", "Replaced"].includes(e.status)).length}</p></div>
            <div className="card stat"><p className="label">Warranties expired or ending in 90 days</p><p className="value num" style={warrantyIssues ? { color: "var(--warning)" } : undefined}>{warrantyIssues}</p></div>
            <div className="card stat">
              <p className="label">Next service</p>
              <p className="value num" style={{ fontSize: 28, ...(serviceOverdue(p.next_service_date) ? { color: "var(--danger)" } : {}) }}>{p.next_service_date ?? "—"}</p>
              {serviceOverdue(p.next_service_date) && <p className="small" style={{ margin: 0, color: "var(--danger)", fontWeight: 600 }}>Overdue</p>}
            </div>
          </div>

          {PROFILE_GROUPS.map((g) => (
            <section key={g.title} className="card stack" style={{ gap: 8 }}>
              <h2>{g.title}</h2>
              <div className="grid cols-3 small">
                {g.fields.filter((f) => f.kind !== "textarea").map((f) => (
                  <div key={f.key}><span className="label">{f.label}</span><div>{show(f, p[f.key])}</div></div>
                ))}
              </div>
              {g.fields.filter((f) => f.kind === "textarea" && p[f.key]).map((f) => (
                <p key={f.key} className="small" style={{ whiteSpace: "pre-line", margin: 0 }}><strong>{f.label}:</strong> {p[f.key]}</p>
              ))}
              {g.title === "Client & site" && client && (
                <p className="small muted" style={{ margin: 0 }}>
                  Client: {client.name}
                  {!ctx.hidden("clients", "contact_name") && client.contact_name ? ` · ${client.contact_name}` : ""}
                  {!ctx.hidden("clients", "phone") && client.phone ? ` · ${client.phone}` : ""}
                </p>
              )}
            </section>
          ))}

          <section className="card stack" style={{ gap: 8 }}>
            <h2>Documents {missingDocs > 0 && <span className="pill failed">{missingDocs} missing</span>}</h2>
            <div className="grid cols-3 small">
              {DOC_KEYS.map((k) => (
                <div key={k} className="stack" style={{ gap: 2 }}>
                  <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                    <span>{k}</span>
                    {docs[k] ? <span className={`pill ${DOC_TONE[docs[k]] ?? ""}`}>{docs[k]}</span> : <span className="muted">Not set</span>}
                  </div>
                  {(k === "Site Photos" ? [] : filesFor(k)).map((f) => (
                    <a key={f.id} href={links.get(f.path)} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: "anywhere" }}>{f.file_name}</a>
                  ))}
                  {k === "Site Photos" && photos.length > 0 && <span className="muted">{photos.length} photo{photos.length === 1 ? "" : "s"} below</span>}
                </div>
              ))}
            </div>
            <p className="small muted" style={{ margin: 0 }}>Filing a document under a heading marks it Complete.</p>
          </section>

          <section className="stack">
            <h2>Documents ({documents.length})</h2>
            {documents.length === 0 ? <p className="muted small">No documents uploaded.</p> : (
              <div className="tablewrap">
                <table className="list">
                  <thead><tr><th>File</th><th>Filed as</th><th>Added</th><th></th></tr></thead>
                  <tbody>
                    {documents.map((f) => (
                      <tr key={f.id}>
                        <td><a href={links.get(f.path)} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: "anywhere" }}><strong>{f.file_name}</strong></a><div className="small muted">{fileSize(f.size_bytes)}{f.caption ? ` · ${f.caption}` : ""}</div></td>
                        <td className="small">{f.doc_key ?? "Other"}</td>
                        <td className="small">{when(f.created_at)}<div className="muted">{f.uploaded_by}</div></td>
                        <td>{canEditEquipment && <ArchiveFile siteId={s.id} fileId={f.id} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="stack">
            <h2>Photos ({photos.length})</h2>
            {photos.length === 0 ? <p className="muted small">No photos uploaded.</p> : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(160px, 100%), 1fr))", gap: 10 }}>
                {photos.map((f) => (
                  <figure key={f.id} className="card" style={{ margin: 0, padding: 8, display: "grid", gap: 6 }}>
                    <a href={links.get(f.path)} target="_blank" rel="noopener noreferrer" aria-label={`Open ${f.file_name}`}>
                      {isImage(f.mime_type) && links.get(f.path)
                        ? <img src={links.get(f.path)} alt={f.caption ?? f.file_name} loading="lazy" style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "cover", borderRadius: "var(--radius-sm)", display: "block" }} />
                        : <div className="small muted" style={{ aspectRatio: "4 / 3", display: "grid", placeItems: "center", background: "var(--surface-sunk)", borderRadius: "var(--radius-sm)" }}>Open {f.file_name.split(".").pop()?.toUpperCase()}</div>}
                    </a>
                    <figcaption className="small">
                      <strong>{f.photo_category ?? "Not sorted"}</strong>{f.caption ? ` · ${f.caption}` : ""}
                      <div className="muted">{new Date(f.created_at).toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg" })} · {f.uploaded_by}</div>
                    </figcaption>
                    {canEditEquipment && <ArchiveFile siteId={s.id} fileId={f.id} />}
                  </figure>
                ))}
              </div>
            )}
          </section>

          {canEdit && <SiteFileUpload siteId={s.id} />}

          {archived.length > 0 && (
            <details className="card">
              <summary>Archived files ({archived.length})</summary>
              <div className="stack small" style={{ gap: 6, marginTop: 8 }}>
                {archived.map((f) => <div key={f.id}><strong>{f.file_name}</strong> <span className="muted">archived by {f.archived_by} · {when(f.archived_at)}: {f.archived_reason}</span></div>)}
              </div>
            </details>
          )}

          {canEdit && (
            <details className="card">
              <summary><strong>Edit site information</strong></summary>
              <form action={saveSiteProfile} className="stack" style={{ marginTop: 12 }}>
                <input type="hidden" name="site_id" value={s.id} />
                {PROFILE_GROUPS.map((g) => (
                  <fieldset key={g.title} className="stack" style={{ border: "1px solid var(--line)", borderRadius: "var(--radius-md)", padding: 12 }}>
                    <legend className="label">{g.title}</legend>
                    <div className="grid cols-3">
                      {g.fields.map((f) => (
                        <label key={f.key} className="field" style={f.kind === "textarea" ? { gridColumn: "1 / -1" } : undefined}><span>{f.label}</span><Input f={f} value={p[f.key]} /></label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <fieldset className="stack" style={{ border: "1px solid var(--line)", borderRadius: "var(--radius-md)", padding: 12 }}>
                  <legend className="label">Documents</legend>
                  <div className="grid cols-3">
                    {DOC_KEYS.map((k) => (
                      <label key={k} className="field"><span>{k}</span>
                        <select name={`doc_${k}`} defaultValue={docs[k] ?? ""}><option value="">Not set</option>{DOC_STATUSES.map((d) => <option key={d}>{d}</option>)}</select>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div><SubmitButton pendingText="Saving…">Save site information</SubmitButton></div>
              </form>
            </details>
          )}

          <section className="stack">
            <h2>Equipment</h2>
            <div className="tablewrap">
              <table className="list">
                <thead><tr><th>Type</th><th>Make / model</th><th>Serial</th><th className="num">Qty</th><th>Warranty</th><th>Status</th></tr></thead>
                <tbody>
                  {equipment.length === 0 && <tr><td colSpan={6} className="muted">No equipment recorded.</td></tr>}
                  {equipment.map((e) => {
                    const w = ["Removed", "Replaced"].includes(e.status) ? null : warrantyState(e.warranty_expiry);
                    return (
                      <tr key={e.id} style={["Removed", "Replaced"].includes(e.status) ? { opacity: 0.6 } : undefined}>
                        <td>
                          <strong>{e.equipment_type}</strong>
                          {canEditEquipment && (
                            <details className="small">
                              <summary>Change</summary>
                              <form action={saveEquipment} className="stack" style={{ marginTop: 8, minWidth: 280 }}>
                                <input type="hidden" name="site_id" value={s.id} />
                                <input type="hidden" name="equipment_id" value={e.id} />
                                <EquipmentFields e={e} />
                                <div><SubmitButton className="btn ghost small" pendingText="Saving…">Save</SubmitButton></div>
                              </form>
                            </details>
                          )}
                        </td>
                        <td className="small">{[e.manufacturer, e.model].filter(Boolean).join(" ") || "—"}{e.notes && <div className="muted">{e.notes}</div>}</td>
                        <td className="small">{e.serial_number ?? "—"}</td>
                        <td className="num">{e.quantity}</td>
                        <td className="small">
                          {e.warranty_expiry ?? "—"}
                          {w === "expired" && <div style={{ color: "var(--danger)", fontWeight: 600 }}>Expired</div>}
                          {w === "soon" && <div style={{ color: "var(--warning)", fontWeight: 600 }}>Ends within 90 days</div>}
                        </td>
                        <td><span className={`pill ${EQUIPMENT_TONE[e.status] ?? ""}`}>{e.status}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {canEdit && (
              <details className="card">
                <summary><strong>Add equipment</strong></summary>
                <form action={addEquipment} className="stack" style={{ marginTop: 12 }}>
                  <input type="hidden" name="site_id" value={s.id} />
                  <EquipmentFields />
                  <label className="row small" style={{ gap: 8 }}><input type="checkbox" name="allow_duplicate" style={{ width: 20, minHeight: 20 }} /> Record it anyway if the serial number is already on file</label>
                  <div><SubmitButton className="btn ghost" pendingText="Adding…">Add equipment</SubmitButton></div>
                </form>
              </details>
            )}
          </section>
        </>
      )}

      {(jobs.length > 0 || tickets.length > 0) && (
        <div className="grid cols-2">
          <section className="stack">
            <h2>Job cards</h2>
            {jobs.length === 0 ? <p className="muted small">None.</p> : (
              <div className="card stack" style={{ gap: 8 }}>
                {jobs.map((j) => (
                  <div key={j.id} className="row small" style={{ justifyContent: "space-between" }}>
                    <Link href={`/app/schedule/jobs/${j.id}`}><strong>{j.jc_number ?? "No JC"}</strong> · {j.title}</Link>
                    <span className="row" style={{ gap: 6 }}><span className="muted">{JOB_TYPES[j.job_type]}</span><Status value={j.status} /></span>
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="stack">
            <h2>Service tickets</h2>
            {tickets.length === 0 ? <p className="muted small">None.</p> : (
              <div className="card stack" style={{ gap: 8 }}>
                {tickets.map((t) => (
                  <div key={t.id} className="row small" style={{ justifyContent: "space-between" }}>
                    <Link href={`/app/tickets/${t.id}`}><strong>{t.ticket_ref}</strong> · {t.subject}</Link>
                    <span className={`pill ${TICKET_TONE[t.status] ?? ""}`}>{t.status}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {canInfo && (
        <section className="stack">
          <h2>History</h2>
          <div className="card stack" style={{ gap: 10 }}>
            {((events ?? []) as any[]).map((e) => (
              <div key={e.id} className="small"><span className="muted">{when(e.created_at)} · {e.by_name ?? "—"}</span><div>{e.text}</div></div>
            ))}
            {(events ?? []).length === 0 && <p className="muted small" style={{ margin: 0 }}>Nothing yet.</p>}
          </div>
          {p.updated_by && <p className="small muted" style={{ margin: 0 }}>Profile last saved by {p.updated_by} · {when(p.updated_at)}</p>}
        </section>
      )}
    </div>
  );
}

function ArchiveFile({ siteId, fileId }: { siteId: string; fileId: string }) {
  return (
    <details className="small">
      <summary>Archive</summary>
      <form action={archiveSiteFile} className="stack" style={{ gap: 6, marginTop: 6 }}>
        <input type="hidden" name="site_id" value={siteId} />
        <input type="hidden" name="file_id" value={fileId} />
        <input name="reason" required minLength={4} placeholder="Why (e.g. wrong site, duplicate)" aria-label="Why the file is archived" />
        <SubmitButton className="btn ghost small" pendingText="Archiving…">Archive file</SubmitButton>
      </form>
    </details>
  );
}
