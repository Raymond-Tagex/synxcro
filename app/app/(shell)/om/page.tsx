import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext, todayISO } from "@/lib/company";
import { AGE_BUCKETS, addDays, siteStats, ticketStats, visitStats } from "@/lib/om/om-math";
import { SYSTEM_TONE } from "@/lib/om/site-info";
import { TICKET_TONE } from "@/lib/om/tickets";

export const metadata = { title: "O&M overview" };

function Stat({ label, value, href, tone }: { label: string; value: number | string; href?: string; tone?: "bad" | "warn" }) {
  const style = tone === "bad" && value ? { color: "var(--danger)" } : tone === "warn" && value ? { color: "var(--warning)" } : undefined;
  const body = <><p className="label">{label}</p><p className="value num" style={style}>{value}</p></>;
  return href ? <Link href={href} className="card stat" style={{ color: "inherit", textDecoration: "none" }}>{body}</Link> : <div className="card stat">{body}</div>;
}

/** A labelled bar list: the word and the number are always shown; the bar only adds shape. */
function Bars({ rows, tone, link }: { rows: [string, number][]; tone?: Record<string, string>; link?: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  if (!rows.length) return <p className="muted small" style={{ margin: 0 }}>Nothing to show.</p>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rows.map(([k, n]) => (
        <div key={k} className="small">
          <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
            {link ? <Link href={link(k)}>{k}</Link> : <span>{k}</span>}
            <strong className="num">{n}</strong>
          </div>
          <div style={{ height: 6, background: "var(--surface-sunk)", borderRadius: 3 }} aria-hidden="true">
            <div className={tone?.[k] ? `pill ${tone[k]}` : undefined} style={{ height: 6, width: `${(n / max) * 100}%`, background: "currentColor", borderRadius: 3, padding: 0, border: 0, display: "block", color: tone?.[k] ? undefined : "var(--circuit)" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** O&M at a glance (Tagex O&M platform): tickets, visits, and the state of the sites. Each section respects access. */
export default async function OmPage() {
  const ctx = await getContext();
  const canT = ctx.can("tickets", "view");
  const canV = ctx.can("jobs", "view");
  const canS = ctx.can("site_information", "view");
  if (!canT && !canV && !canS) notFound();
  const today = todayISO();
  const from = new Date(Date.parse(addDays(today, -62) + "T00:00:00+02:00")).toISOString();
  const to = new Date(Date.parse(addDays(today, 31) + "T00:00:00+02:00")).toISOString();

  const [tk, vs, pf, eq, sites] = await Promise.all([
    canT ? ctx.supabase.from("tickets").select("id, status, category, priority, created_at, resolved_at, closed_at, monitoring_ends, assigned_name").eq("company_id", ctx.companyId).order("created_at", { ascending: false }).limit(5000) : Promise.resolve({ data: [] }),
    canV ? ctx.supabase.from("site_visits").select("id, starts_at, status, visit_technicians(name)").eq("company_id", ctx.companyId).gte("starts_at", from).lt("starts_at", to).limit(5000) : Promise.resolve({ data: [] }),
    canS ? ctx.supabase.from("site_profiles").select("site_id, system_status, next_service_date, documents").eq("company_id", ctx.companyId) : Promise.resolve({ data: [] }),
    canS ? ctx.supabase.from("site_equipment").select("id, site_id, status, warranty_expiry, equipment_type, manufacturer, model, serial_number").eq("company_id", ctx.companyId) : Promise.resolve({ data: [] }),
    canS ? ctx.supabase.from("sites").select("id, name").eq("company_id", ctx.companyId) : Promise.resolve({ data: [] }),
  ]);
  const t = ticketStats((tk.data ?? []) as any[], today);
  const v = visitStats(((vs.data ?? []) as any[]).map((x) => ({ id: x.id, starts_at: x.starts_at, status: x.status, technicians: (x.visit_technicians ?? []).map((y: any) => y.name) })), today);
  const s = siteStats((pf.data ?? []) as any[], (eq.data ?? []) as any[], today);
  const siteName = new Map(((sites.data ?? []) as any[]).map((x) => [x.id, x.name]));
  const profiles = new Map(((pf.data ?? []) as any[]).map((p) => [p.site_id, p]));

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Operations · O&amp;M</p>
          <h1>O&amp;M overview</h1>
          <p className="muted">Tickets, visits and the sites&apos; systems, as of today.</p>
        </div>
        {canT && (
          <div className="row">
            <a className="btn ghost small" href="/print/tickets">Print ticket list</a>
            <a className="btn ghost small" href="/api/tickets/xlsx">Tickets to Excel</a>
          </div>
        )}
      </div>

      {canT && (
        <section className="stack">
          <h2>Service tickets</h2>
          <div className="grid cols-3">
            <Stat label="Open" value={t.open} href="/app/tickets" />
            <Stat label="Open, high or urgent" value={t.urgent} tone="warn" href="/app/tickets" />
            <Stat label="Open, nobody assigned" value={t.unassigned} tone="warn" href="/app/tickets" />
            <Stat label="Monitoring" value={t.monitoring} href="/app/tickets?show=monitoring" />
            <Stat label="Monitoring ended, not closed" value={t.monitoringOverdue} tone="bad" href="/app/tickets?show=monitoring" />
            <Stat label="Opened / resolved this month" value={`${t.openedThisMonth} / ${t.resolvedThisMonth}`} />
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            Average time to resolve (resolved this month): {t.avgDaysToResolve === null ? "no tickets resolved yet" : `${t.avgDaysToResolve} day${t.avgDaysToResolve === 1 ? "" : "s"}`}.
          </p>
          <div className="grid cols-2">
            <div className="card stack"><h3>Open by status</h3><Bars rows={t.byStatus} tone={TICKET_TONE} /></div>
            <div className="card stack"><h3>Open by category</h3><Bars rows={t.byCategory} link={(k) => `/app/tickets?category=${encodeURIComponent(k)}`} /></div>
            <div className="card stack"><h3>How long open</h3><Bars rows={t.aging.map((a) => [a.label, a.count] as [string, number])} tone={{ [AGE_BUCKETS[2]]: "partial", [AGE_BUCKETS[3]]: "failed" }} /></div>
            <div className="card stack"><h3>Open by person</h3><Bars rows={t.byTechnician} /></div>
          </div>
        </section>
      )}

      {canV && (
        <section className="stack">
          <h2>Site visits</h2>
          <div className="grid cols-3">
            <Stat label="Today" value={v.today} href={`/app/schedule?view=day&date=${today}`} />
            <Stat label="This week" value={v.thisWeek} href={`/app/schedule?view=week&date=${today}`} />
            <Stat label="Completed this month" value={v.completedThisMonth} href={`/app/schedule?view=month&date=${today}`} />
            <Stat label="Next 14 days, no technician" value={v.noTechnicianSoon} tone="warn" />
            <Stat label="Past, not completed or cancelled" value={v.overdueOpen} tone="bad" />
          </div>
          <div className="card stack"><h3>Visits this week, by technician</h3><Bars rows={v.perTechnicianThisWeek} /></div>
        </section>
      )}

      {canS && (
        <section className="stack">
          <h2>Sites and systems</h2>
          <div className="grid cols-3">
            <Stat label="Offline or partly working" value={s.offline} tone="bad" />
            <Stat label="Service overdue" value={s.serviceOverdue.length} tone="bad" />
            <Stat label="Service due in 30 days" value={s.serviceDue30.length} tone="warn" />
            <Stat label="Faulty, RMA or warranty claim" value={s.faultyEquipment} tone="warn" />
            <Stat label="Warranties expired" value={s.warrantyExpired} />
            <Stat label="Documents missing" value={`${s.missingDocuments} on ${s.sitesWithMissing} site${s.sitesWithMissing === 1 ? "" : "s"}`} />
          </div>
          <div className="grid cols-2">
            <div className="card stack"><h3>Systems by status</h3><Bars rows={s.byStatus} tone={SYSTEM_TONE} /></div>
            <div className="card stack">
              <h3>Services overdue or due in 30 days</h3>
              {[...s.serviceOverdue, ...s.serviceDue30].length === 0 ? <p className="muted small" style={{ margin: 0 }}>None.</p> : (
                <div className="stack small" style={{ gap: 6 }}>
                  {[...s.serviceOverdue, ...s.serviceDue30]
                    .map((id) => ({ id, date: profiles.get(id)?.next_service_date as string }))
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map(({ id, date }) => (
                      <div key={id} className="row" style={{ justifyContent: "space-between" }}>
                        <Link href={`/app/sites/${id}`}>{siteName.get(id) ?? "Site"}</Link>
                        <span style={date < today ? { color: "var(--danger)", fontWeight: 600 } : undefined}>{date}{date < today ? " · overdue" : ""}</span>
                      </div>
                    ))}
                </div>
              )}
            </div>
            <div className="card stack" style={{ gridColumn: "1 / -1" }}>
              <h3>Warranties ending in the next 90 days</h3>
              {s.warrantyEnding90.length === 0 ? <p className="muted small" style={{ margin: 0 }}>None.</p> : (
                <div className="tablewrap">
                  <table className="list">
                    <thead><tr><th>Site</th><th>Equipment</th><th>Serial</th><th>Warranty ends</th></tr></thead>
                    <tbody>
                      {[...s.warrantyEnding90].sort((a, b) => a.warranty_expiry!.localeCompare(b.warranty_expiry!)).map((e: any) => (
                        <tr key={e.id}>
                          <td><Link href={`/app/sites/${e.site_id}`}>{siteName.get(e.site_id) ?? "Site"}</Link></td>
                          <td className="small">{[e.equipment_type, e.manufacturer, e.model].filter(Boolean).join(" ")}</td>
                          <td className="small">{e.serial_number ?? "—"}</td>
                          <td className="small">{e.warranty_expiry}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
