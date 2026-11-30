import { Status, JOB_TYPES } from "@/components/Status";
import { formatDate, getContext, todayISO } from "@/lib/company";
import { createJob, setJobStatus } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Schedule" };

const NEXT: Record<string, { status: string; label: string }> = {
  planned: { status: "in_progress", label: "Start" },
  in_progress: { status: "done", label: "Mark done" },
};

function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function mondayOf(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  const back = (d.getUTCDay() + 6) % 7; // Monday = 0
  return addDays(iso, -back);
}

function ViewTabs({ week }: { week: boolean }) {
  return (
    <div className="row" role="tablist" aria-label="Schedule view">
      <a className={`btn small ${week ? "dark" : "ghost"}`} href="/app/schedule?view=week" aria-current={week ? "page" : undefined}>Week</a>
      <a className={`btn small ${week ? "ghost" : "dark"}`} href="/app/schedule" aria-current={week ? undefined : "page"}>List</a>
    </div>
  );
}

async function WeekView({ start }: { start?: string }) {
  const { supabase, hidden } = await getContext();
  const today = todayISO();
  const monday = mondayOf(start && /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : today);
  const sunday = addDays(monday, 6);
  const { data } = await supabase
    .from("jobs")
    .select("id, jc_number, title, job_type, status, scheduled_date, start_time, crew, sites(name)")
    .gte("scheduled_date", monday)
    .lte("scheduled_date", sunday)
    .order("start_time", { ascending: true, nullsFirst: true })
    .limit(500);
  const rows = (data ?? []) as any[];
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const siteName = (s: any) => (Array.isArray(s) ? s[0]?.name : s?.name) ?? "No site";
  const hideCrew = hidden("jobs", "crew");
  const label = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Schedule · Week</p>
          <h1>{label(monday)} – {label(sunday)}</h1>
        </div>
        <div className="row">
          <a className="btn ghost small" href={`/app/schedule?view=week&start=${addDays(monday, -7)}`} aria-label="Previous week">← Previous</a>
          <a className="btn ghost small" href="/app/schedule?view=week">This week</a>
          <a className="btn ghost small" href={`/app/schedule?view=week&start=${addDays(monday, 7)}`} aria-label="Next week">Next →</a>
          <ViewTabs week />
        </div>
      </div>
      <div className="week">
        {days.map((d) => {
          const list = rows.filter((j) => j.scheduled_date === d);
          return (
            <section key={d} className={`day${d === today ? " today" : ""}`} aria-label={formatDate(d)}>
              <h3>{formatDate(d)}{d === today ? " · Today" : ""}</h3>
              {list.length === 0 && <p className="small muted">No jobs</p>}
              {list.map((j) => (
                <div key={j.id} className="wjob">
                  <div className="small num muted">{j.start_time ? String(j.start_time).slice(0, 5) : "Any time"} · {JOB_TYPES[j.job_type]}</div>
                  <strong>{j.jc_number ? `${j.jc_number} · ` : ""}{j.title}</strong>
                  <div className="small muted">{siteName(j.sites)}{j.crew && !hideCrew ? " · " + j.crew : ""}</div>
                  <Status value={j.status} />
                </div>
              ))}
            </section>
          );
        })}
      </div>
      <p className="small"><a href="/app/schedule#new">Add a job</a></p>
    </div>
  );
}

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; show?: string; view?: string; start?: string }>;
}) {
  const { message, show, view, start } = await searchParams;
  if (view === "week") return <WeekView start={start} />;
  const { supabase, can, hidden, canManageUsers } = await getContext();
  const today = todayISO();
  const past = show === "past";

  let query = supabase
    .from("jobs")
    .select("id, jc_number, title, job_type, status, scheduled_date, start_time, crew, notes, sites(name)")
    .limit(200);
  query = past
    ? query.lt("scheduled_date", today).order("scheduled_date", { ascending: false })
    : query.or(`scheduled_date.gte.${today},scheduled_date.is.null`).order("scheduled_date", { ascending: true, nullsFirst: false });
  const [{ data: jobs }, { data: sites }] = await Promise.all([
    query.order("start_time", { ascending: true }),
    supabase.from("sites").select("id, name").order("name"),
  ]);

  const rows = (jobs ?? []) as any[];
  const groups = new Map<string, any[]>();
  for (const j of rows) {
    const key = j.scheduled_date ?? "";
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  const siteName = (s: any) => (Array.isArray(s) ? s[0]?.name : s?.name) ?? "No site";
  const canCreate = can("jobs", "create");
  const canEdit = can("jobs", "edit");
  const hideCrew = hidden("jobs", "crew");
  const hideNotes = hidden("jobs", "notes");

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Schedule</p>
          <h1>{past ? "Past jobs" : "Upcoming jobs"}</h1>
        </div>
        <div className="row">
          <a className="btn ghost small" href={past ? "/app/schedule" : "/app/schedule?show=past"}>
            {past ? "Show upcoming" : "Show past jobs"}
          </a>
          <ViewTabs week={false} />
        </div>
      </div>
      {message && <p className="notice error">{message}</p>}

      {groups.size === 0 && <p className="card empty">No jobs yet. Add the first one below.</p>}
      {[...groups.entries()].map(([date, list]) => (
        <section key={date || "none"} className="stack" style={{ gap: 8 }}>
          <h3>{date ? (date === today ? "Today · " + formatDate(date) : formatDate(date)) : "Not scheduled yet"}</h3>
          <div className="tablewrap">
            <table className="list">
              <thead>
                <tr><th>Time</th><th>Job</th><th>Type</th><th>Site</th><th>Crew</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {list.map((j) => (
                  <tr key={j.id}>
                    <td className="num">{j.start_time ? String(j.start_time).slice(0, 5) : "—"}</td>
                    <td><strong>{j.jc_number ? `${j.jc_number} · ` : ""}{j.title}</strong>{j.notes && !hideNotes && <div className="small muted">{j.notes}</div>}</td>
                    <td>{JOB_TYPES[j.job_type]}</td>
                    <td>{siteName(j.sites)}</td>
                    <td>{hideCrew ? "Hidden" : j.crew ?? "—"}</td>
                    <td><Status value={j.status} /></td>
                    <td>
                      {canEdit && NEXT[j.status] && (
                        <form action={setJobStatus}>
                          <input type="hidden" name="id" value={j.id} />
                          <input type="hidden" name="status" value={NEXT[j.status].status} />
                          <SubmitButton className="btn small dark">{NEXT[j.status].label}</SubmitButton>
                        </form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {canCreate && (
        <section id="new" className="card stack">
          <h2>New job</h2>
          <form className="form grid cols-2" action={createJob}>
            <label className="field"><span>Job title</span><input name="title" required placeholder="e.g. Quarterly inverter service" /></label>
            {canManageUsers && (
              <label className="field"><span>Job card number (Admin, optional)</span><input name="jc_number" placeholder="Leave blank to issue the next number" /></label>
            )}
            <label className="field"><span>Type</span>
              <select name="job_type" defaultValue="om">
                {Object.entries(JOB_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            <label className="field"><span>Site</span>
              <select name="site_id" defaultValue="">
                <option value="">No site yet</option>
                {(sites ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Crew</span><input name="crew" placeholder="e.g. Team A: Sipho, Johan" /></label>
            <label className="field"><span>Date</span><input name="scheduled_date" type="date" defaultValue={today} /></label>
            <label className="field"><span>Start time</span><input name="start_time" type="time" /></label>
            <label className="field" style={{ gridColumn: "1 / -1" }}><span>Notes</span><textarea name="notes" rows={2} /></label>
            <div><SubmitButton className="btn primary">Add job</SubmitButton></div>
          </form>
        </section>
      )}
    </div>
  );
}
