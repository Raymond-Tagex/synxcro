import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { Wordmark } from "@/components/Wordmark";
import { getContext } from "@/lib/company";
import { loadSpares, spareState } from "@/lib/om/spares";
import { sastDate, sastTime } from "@/lib/om/visits";

export const metadata = { title: "Service ticket" };

/**
 * The service ticket form (Tagex ticketform.js: the same format as the job card): the fault, the site, every visit for
 * it and what was done, the resolution, and space to sign. With ?report=1 it is the service ticket report (Tagex
 * ticketreport.js): every visit with its status, the activity log and the resolution dates. Never shows the money.
 */
export default async function TicketForm({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ report?: string }> }) {
  const { id } = await params;
  const report = (await searchParams).report === "1";
  const ctx = await getContext();
  if (!ctx.can("tickets", "view")) notFound();
  const { data } = await ctx.supabase
    .from("tickets")
    .select("*, jobs(jc_number, title, sites(name, address, clients(name, contact_name, phone)))")
    .eq("id", id)
    .eq("company_id", ctx.companyId)
    .maybeSingle();
  if (!data) notFound();
  const t = data as any;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const job = one(t.jobs);
  const site = one(job?.sites);
  const client = one(site?.clients);
  const hide = (col: string) => ctx.hidden("clients", col);
  const { data: visitRows } = await ctx.supabase
    .from("site_visits")
    .select("id, starts_at, ends_at, status, visit_type, notes, work_done, visit_technicians(name)")
    .eq("ticket_id", id)
    .eq("company_id", ctx.companyId)
    .order("starts_at");
  const visits = ((visitRows ?? []) as any[]).filter((v) => report || !["Cancelled", "Rescheduled"].includes(v.status));
  const { data: eventRows } = report
    ? await ctx.supabase.from("ticket_events").select("id, kind, text, by_name, created_at").eq("ticket_id", id).eq("company_id", ctx.companyId).neq("kind", "Cost").order("created_at")
    : { data: [] };
  const events = (eventRows ?? []) as any[];
  const spares = (await loadSpares(ctx, id)).filter((x) => report || !x.removed);
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" }) : "—");

  return (
    <main className="on-light">
      <div className="noprint row" style={{ justifyContent: "center" }}>
        <Link className="btn ghost" href={`/app/tickets/${t.id}`}>← Back to ticket</Link>
        <Link className="btn ghost" href={report ? `/print/ticket/${t.id}` : `/print/ticket/${t.id}?report=1`}>{report ? "Ticket form" : "Full report"}</Link>
        <PrintButton />
      </div>
      <article className="doc">
        <header>
          <div className="stack" style={{ gap: 6 }}>
            <p className="label">{report ? "Service ticket report" : "Service ticket"}</p>
            <h1 style={{ fontSize: 28 }}>{t.ticket_ref}</h1>
            <p className="muted small">{t.category} · {t.priority} priority · {t.status}</p>
          </div>
          <div style={{ textAlign: "right" }} className="stack">
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <img src="/mark.svg" alt="" width={28} height={28} />
              <Wordmark size={20} />
            </div>
            <strong>{ctx.companyName}</strong>
            <span className="small muted">Printed {new Date().toLocaleDateString("en-ZA")}</span>
          </div>
        </header>

        <div className="meta small">
          <div><span className="label">Client</span><div>{client?.name ?? "—"}</div></div>
          <div><span className="label">Job card</span><div>{job ? `${job.jc_number ?? "No JC"} · ${job.title}` : "—"}</div></div>
          <div><span className="label">Site</span><div>{site?.name ?? "—"}{!hide("address") && site?.address ? `, ${site.address}` : ""}</div></div>
          <div><span className="label">Contact</span><div>{[hide("contact_name") ? null : client?.contact_name, hide("phone") ? null : client?.phone].filter(Boolean).join(" · ") || "—"}</div></div>
          <div><span className="label">Reported</span><div>{when(t.reported_at)}{t.reported_by ? ` · ${t.reported_by}` : ""}{t.contact_number ? ` · ${t.contact_number}` : ""}</div></div>
          <div><span className="label">Via</span><div>{t.channel ?? "—"}{t.channel_detail ? ` · ${t.channel_detail}` : ""}</div></div>
          <div><span className="label">Equipment / error code</span><div>{t.asset ?? "—"}{t.error_code ? ` · ${t.error_code}` : ""}</div></div>
          <div><span className="label">Assigned to</span><div>{t.assigned_name ?? "—"}</div></div>
        </div>
        <p className="small" style={{ whiteSpace: "pre-line" }}><strong>Fault:</strong> {t.subject}{t.description ? `\n${t.description}` : ""}</p>

        <div className="tablewrap">
          <table>
            <thead><tr><th>Date</th><th>Time</th><th>Type</th><th>Technicians</th>{report && <th>Status</th>}<th>Found and done</th></tr></thead>
            <tbody>
              {visits.length === 0 && <tr><td colSpan={report ? 6 : 5} className="muted">No visits booked.</td></tr>}
              {visits.map((v) => (
                <tr key={v.id}>
                  <td>{sastDate(v.starts_at)}</td>
                  <td>{sastTime(v.starts_at)}–{sastTime(v.ends_at)}</td>
                  <td>{v.visit_type}</td>
                  <td>{(v.visit_technicians ?? []).map((x: any) => x.name).join(", ")}</td>
                  {report && <td>{v.status}</td>}
                  <td style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{v.work_done ?? (v.notes ? `Notes: ${v.notes}` : "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {spares.length > 0 && (
          <div className="tablewrap" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>Code</th><th>Spare</th><th>Asked</th><th>Issued</th><th>Fitted</th><th>Status</th></tr></thead>
              <tbody>
                {spares.map((x) => {
                  const st = spareState(x);
                  return (
                    <tr key={x.id}>
                      <td>{x.code ?? "—"}</td>
                      <td style={{ overflowWrap: "anywhere" }}>{x.description}</td>
                      <td>{x.qty_requested}{x.unit ? ` ${x.unit}` : ""}</td>
                      <td>{x.slip?.locked && x.slip.status !== "Cancelled" ? x.slip.qty_picked ?? 0 : ""}</td>
                      <td>{x.qty_fitted ?? ""}</td>
                      <td>{st.word}{st.detail ? ` · ${st.detail}` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {report && (
          <div className="tablewrap" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>When</th><th>Activity</th><th>By</th></tr></thead>
              <tbody>
                {events.length === 0 && <tr><td colSpan={3} className="muted">No activity recorded.</td></tr>}
                {events.map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{when(e.created_at)}</td>
                    <td style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{e.text}</td>
                    <td>{e.by_name ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="sigbox" style={{ minHeight: 100 }}>
          <span className="label">Resolution</span>
          {t.resolution && <p className="small" style={{ whiteSpace: "pre-line", margin: "6px 0 0" }}>{t.resolution}</p>}
          {report && (t.resolved_at || t.monitoring_ends || t.closed_at || t.cancel_reason) && (
            <p className="small muted" style={{ margin: "6px 0 0" }}>
              {[t.resolved_at && `Resolved ${when(t.resolved_at)}`, t.monitoring_ends && `Monitored by ${t.monitored_by ?? "—"} until ${t.monitoring_ends}`, t.closed_at && `Closed ${when(t.closed_at)}`, t.cancel_reason && `Cancelled: ${t.cancel_reason}`].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <div className="grid cols-2" style={{ marginTop: 12 }}>
          <div className="sigbox stack" style={{ gap: 4, minHeight: 90 }}>
            <span className="label">Technician</span>
            <span className="small muted">Name, signature, date and time out</span>
          </div>
          <div className="sigbox stack" style={{ gap: 4, minHeight: 90 }}>
            <span className="label">Client</span>
            <span className="small muted">Name, signature and date: fault attended to</span>
          </div>
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>Generated by SYNxCRO · {t.ticket_ref}</p>
      </article>
    </main>
  );
}
