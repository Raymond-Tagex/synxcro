import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext, todayISO } from "@/lib/company";
import { companyPeople } from "@/lib/om/people";
import { PRIORITY_TONE, VISIT_TONE, addDays, isDate, mondayOf, sastDate, sastDayBounds, sastTime } from "@/lib/om/visits";

export const metadata = { title: "Schedule" };

type View = "month" | "week" | "day";
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d + "T00:00:00").toLocaleDateString("en-ZA", o);

/** The site visit calendar (Tagex O&M scheduler): month, week or day, everyone's or one technician's. */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; tech?: string; message?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("jobs", "view")) notFound();
  const today = todayISO();
  const view: View = sp.view === "month" || sp.view === "day" ? sp.view : "week";
  const date = isDate(sp.date) ? (sp.date as string) : today;

  // The range on screen.
  let from: string, to: string, prev: string, next: string, title: string;
  if (view === "day") {
    from = date; to = date; prev = addDays(date, -1); next = addDays(date, 1);
    title = fmt(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  } else if (view === "week") {
    from = mondayOf(date); to = addDays(from, 6); prev = addDays(from, -7); next = addDays(from, 7);
    title = `${fmt(from, { day: "numeric", month: "short" })} – ${fmt(to, { day: "numeric", month: "short", year: "numeric" })}`;
  } else {
    const first = date.slice(0, 8) + "01";
    from = mondayOf(first); to = addDays(from, 41);
    const m = new Date(first + "T00:00:00Z");
    prev = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
    next = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
    title = fmt(first, { month: "long", year: "numeric" });
  }

  const people = await companyPeople(ctx);
  const tech = sp.tech === "me" ? ctx.userId : sp.tech && people.some((p) => p.user_id === sp.tech) ? sp.tech : "";
  let q = ctx.supabase
    .from("site_visits")
    .select("id, starts_at, ends_at, status, priority, visit_type, job_id, jobs(jc_number, title, sites(name)), visit_technicians(user_id, name)")
    .eq("company_id", ctx.companyId)
    .gte("starts_at", sastDayBounds(from).from)
    .lt("starts_at", sastDayBounds(to).to)
    .order("starts_at")
    .limit(1000);
  const { data } = await q;
  let visits = (data ?? []) as any[];
  if (tech) visits = visits.filter((v) => (v.visit_technicians ?? []).some((t: any) => t.user_id === tech));
  const byDay = new Map<string, any[]>();
  for (const v of visits) byDay.set(sastDate(v.starts_at), [...(byDay.get(sastDate(v.starts_at)) ?? []), v]);

  const link = (o: Record<string, string>) => `/app/schedule?${new URLSearchParams({ view, date, ...(tech ? { tech: sp.tech === "me" ? "me" : tech } : {}), ...o }).toString()}`;
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const card = (v: any, full = false) => {
    const job = one(v.jobs);
    const techs = (v.visit_technicians ?? []).map((t: any) => t.name).join(", ");
    return (
      <Link key={v.id} href={`/app/schedule/visit/${v.id}`} className="wjob" style={{ display: "block", color: "inherit", textDecoration: "none", opacity: ["Cancelled", "Rescheduled"].includes(v.status) ? 0.55 : 1 }}>
        <div className="small num muted">{sastTime(v.starts_at)}–{sastTime(v.ends_at)} · {v.visit_type}</div>
        <strong>{job?.jc_number ? `${job.jc_number} · ` : ""}{job?.title ?? "Job card"}</strong>
        <div className="small muted">{one(job?.sites)?.name ?? "No site"}{techs ? ` · ${techs}` : " · no technician"}</div>
        <div className="row" style={{ gap: 4, marginTop: 4 }}>
          <span className={`pill ${VISIT_TONE[v.status] ?? ""}`}>{v.status}</span>
          {(full || v.priority !== "Normal") && <span className={`pill ${PRIORITY_TONE[v.priority] ?? ""}`}>{v.priority}</span>}
        </div>
      </Link>
    );
  };
  const days = view === "day" ? [date] : Array.from({ length: view === "week" ? 7 : 42 }, (_, i) => addDays(from, i));
  const monthOf = date.slice(0, 7);

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Schedule · site visits</p>
          <h1>{title}</h1>
        </div>
        <div className="row">
          {ctx.can("jobs", "create") && <Link className="btn primary small" href={`/app/schedule/visit/new?date=${view === "day" ? date : today}`}>Book a visit</Link>}
          <Link className="btn ghost small" href="/app/schedule/jobs">Job cards</Link>
        </div>
      </div>
      {sp.message && <p className="notice">{sp.message}</p>}

      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="row" role="tablist" aria-label="Calendar view">
          {(["month", "week", "day"] as View[]).map((v) => (
            <Link key={v} className={`btn small ${view === v ? "dark" : "ghost"}`} href={`/app/schedule?${new URLSearchParams({ view: v, date, ...(sp.tech ? { tech: sp.tech } : {}) })}`} aria-current={view === v ? "page" : undefined}>
              {v[0].toUpperCase() + v.slice(1)}
            </Link>
          ))}
        </div>
        <div className="row">
          <Link className="btn ghost small" href={link({ date: prev })} aria-label="Earlier">← Earlier</Link>
          <Link className="btn ghost small" href={link({ date: today })}>Today</Link>
          <Link className="btn ghost small" href={link({ date: next })} aria-label="Later">Later →</Link>
        </div>
        <form className="row" action="/app/schedule">
          <input type="hidden" name="view" value={view} />
          <input type="hidden" name="date" value={date} />
          <select name="tech" defaultValue={sp.tech ?? ""} aria-label="Technician" style={{ maxWidth: 220 }}>
            <option value="">Every technician</option>
            <option value="me">My visits</option>
            {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
          </select>
          <button className="btn ghost small" type="submit">Show</button>
        </form>
      </div>

      {view === "day" ? (
        <div className="stack" style={{ gap: 8 }}>
          {(byDay.get(date) ?? []).length === 0 && <p className="card empty">No visits on this day.</p>}
          {(byDay.get(date) ?? []).map((v) => card(v, true))}
        </div>
      ) : (
        <>
        {view === "month" && visits.length === 0 && <p className="card empty">No visits in this month{tech ? " for this technician" : ""}.</p>}
        <div className={view === "week" ? "week" : "month"}>
          {view === "month" && ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="label month-head">{d}</div>)}
          {days.map((d) => {
            const list = byDay.get(d) ?? [];
            const out = view === "month" && d.slice(0, 7) !== monthOf;
            return (
              <section key={d} className={`day${d === today ? " today" : ""}`} aria-label={fmt(d, { weekday: "long", day: "numeric", month: "long" })} style={out ? { opacity: 0.5 } : undefined}>
                <h3>
                  <Link href={`/app/schedule?${new URLSearchParams({ view: "day", date: d, ...(sp.tech ? { tech: sp.tech } : {}) })}`} style={{ color: "inherit" }}>
                    {view === "month" ? fmt(d, { day: "numeric" }) : fmt(d, { weekday: "short", day: "numeric", month: "short" })}
                  </Link>
                  {d === today ? " · Today" : ""}
                </h3>
                {view === "week" && list.length === 0 && <p className="small muted">No visits</p>}
                {(view === "month" ? list.slice(0, 3) : list).map((v) => card(v))}
                {view === "month" && list.length > 3 && <Link className="small" href={`/app/schedule?view=day&date=${d}`}>+{list.length - 3} more</Link>}
              </section>
            );
          })}
        </div>
        </>
      )}
    </div>
  );
}
