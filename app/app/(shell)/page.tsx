import Link from "next/link";
import { DocStatus } from "@/components/DocStatus";
import { getContext, todayISO, formatDate } from "@/lib/company";
import { OPEN_TICKET_STATUSES } from "@/lib/om/tickets";
import { PRIORITY_TONE, VISIT_TONE, sastDayBounds, sastTime } from "@/lib/om/visits";

export const metadata = { title: "Today" };

export default async function Today() {
  const { supabase, companyId, companyName, fullName, can } = await getContext();
  const today = todayISO();
  const day = sastDayBounds(today);

  const [jobs, deliveries, openDeliveries, openTickets] = await Promise.all([
    // Visits on site today (row-level security shows a technician with "Assigned Only" just their own).
    supabase
      .from("site_visits")
      .select("id, starts_at, ends_at, status, priority, visit_type, jobs(jc_number, title, sites(name)), visit_technicians(name)")
      .eq("company_id", companyId)
      .lt("starts_at", day.to)
      .gt("ends_at", day.from)
      .not("status", "in", "(Cancelled,Rescheduled)")
      .order("starts_at"),
    supabase.from("deliveries").select("id, dn_number, reference, status, driver, site_name, sites(name)").eq("planned_date", today).order("created_at"),
    supabase.from("deliveries").select("id", { count: "exact", head: true }).in("status", ["Ready for Delivery", "Out for Delivery"]),
    can("tickets", "view")
      ? supabase.from("tickets").select("id", { count: "exact", head: true }).eq("company_id", companyId).in("status", OPEN_TICKET_STATUSES)
      : Promise.resolve({ count: null }),
  ]);

  const visitRows = (jobs.data ?? []) as any[];
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const deliveryRows = (deliveries.data ?? []) as any[];
  const siteName = (s: any, typed?: string | null) => (Array.isArray(s) ? s[0]?.name : s?.name) ?? typed ?? "No site";

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">{formatDate(today)}</p>
          <h1>{fullName ? `Morning, ${fullName.split(" ")[0]}` : companyName}</h1>
        </div>
        <div className="row">
          {can("jobs", "create") && <Link className="btn primary" href="/app/schedule/visit/new">Book a visit</Link>}
          {can("deliveries", "create") && <Link className="btn ghost" href="/app/deliver#new">New delivery</Link>}
        </div>
      </div>

      <div className="grid cols-3">
        <div className="card stat"><p className="label">Site visits today</p><p className="value num">{visitRows.length}</p></div>
        <div className="card stat"><p className="label">Deliveries today</p><p className="value num">{deliveryRows.length}</p></div>
        <div className="card stat"><p className="label">Deliveries not signed off</p><p className="value num">{openDeliveries.count ?? 0}</p></div>
        {openTickets.count !== null && (
          <Link href="/app/tickets" className="card stat" style={{ color: "inherit", textDecoration: "none" }}><p className="label">Open service tickets</p><p className="value num">{openTickets.count}</p></Link>
        )}
      </div>

      <div className="grid cols-2">
        <section className="card stack">
          <h2>Today&apos;s site visits</h2>
          {visitRows.length === 0 ? (
            <p className="empty">No visits today. <Link href="/app/schedule/visit/new">Book a visit</Link></p>
          ) : (
            visitRows.map((v) => {
              const job = one(v.jobs);
              return (
                <Link key={v.id} href={`/app/schedule/visit/${v.id}`} className="row" style={{ justifyContent: "space-between", color: "inherit", textDecoration: "none" }}>
                  <div>
                    <strong>{job?.jc_number ? `${job.jc_number} · ` : ""}{job?.title ?? "Visit"}</strong>
                    <div className="small muted">
                      {sastTime(v.starts_at)}–{sastTime(v.ends_at)} · {v.visit_type} · {siteName(job?.sites)}
                      {(v.visit_technicians ?? []).length ? " · " + v.visit_technicians.map((t: any) => t.name).join(", ") : ""}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {v.priority !== "Normal" && <span className={`pill ${PRIORITY_TONE[v.priority] ?? ""}`}>{v.priority}</span>}
                    <span className={`pill ${VISIT_TONE[v.status] ?? ""}`}>{v.status}</span>
                  </div>
                </Link>
              );
            })
          )}
        </section>
        <section className="card stack">
          <h2>Today&apos;s deliveries</h2>
          {deliveryRows.length === 0 ? (
            <p className="empty">No deliveries planned today. <Link href="/app/deliver#new">Add a delivery</Link></p>
          ) : (
            deliveryRows.map((d) => (
              <Link key={d.id} href={`/app/deliver/${d.id}`} className="row" style={{ justifyContent: "space-between", color: "inherit", textDecoration: "none" }}>
                <div>
                  <strong>{d.dn_number || d.reference || "Delivery"}</strong>
                  <div className="small muted">{siteName(d.sites, d.site_name)}{d.driver ? " · " + d.driver : ""}</div>
                </div>
                <DocStatus value={d.status} />
              </Link>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
