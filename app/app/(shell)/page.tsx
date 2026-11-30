import Link from "next/link";
import { Status, JOB_TYPES } from "@/components/Status";
import { DocStatus } from "@/components/DocStatus";
import { getContext, todayISO, formatDate } from "@/lib/company";

export const metadata = { title: "Today" };

export default async function Today() {
  const { supabase, companyName, fullName, can } = await getContext();
  const today = todayISO();

  const [jobs, deliveries, openDeliveries] = await Promise.all([
    supabase.from("jobs").select("id, title, job_type, status, start_time, crew, sites(name)").eq("scheduled_date", today).order("start_time", { ascending: true }),
    supabase.from("deliveries").select("id, dn_number, reference, status, driver, site_name, sites(name)").eq("planned_date", today).order("created_at"),
    supabase.from("deliveries").select("id", { count: "exact", head: true }).in("status", ["Ready for Delivery", "Out for Delivery"]),
  ]);

  const jobRows = (jobs.data ?? []) as any[];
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
          {can("jobs", "create") && <Link className="btn primary" href="/app/schedule#new">New job</Link>}
          {can("deliveries", "create") && <Link className="btn ghost" href="/app/deliver#new">New delivery</Link>}
        </div>
      </div>

      <div className="grid cols-3">
        <div className="card stat"><p className="label">Jobs today</p><p className="value num">{jobRows.length}</p></div>
        <div className="card stat"><p className="label">Deliveries today</p><p className="value num">{deliveryRows.length}</p></div>
        <div className="card stat"><p className="label">Deliveries not signed off</p><p className="value num">{openDeliveries.count ?? 0}</p></div>
      </div>

      <div className="grid cols-2">
        <section className="card stack">
          <h2>Today&apos;s jobs</h2>
          {jobRows.length === 0 ? (
            <p className="empty">Nothing scheduled today. <Link href="/app/schedule#new">Add a job</Link></p>
          ) : (
            jobRows.map((j) => (
              <div key={j.id} className="row" style={{ justifyContent: "space-between" }}>
                <div>
                  <strong>{j.title}</strong>
                  <div className="small muted">
                    {j.start_time ? String(j.start_time).slice(0, 5) + " · " : ""}
                    {JOB_TYPES[j.job_type]} · {siteName(j.sites)}
                    {j.crew ? " · " + j.crew : ""}
                  </div>
                </div>
                <Status value={j.status} />
              </div>
            ))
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
