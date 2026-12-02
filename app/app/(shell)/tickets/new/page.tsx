import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { TicketFields } from "@/components/TicketFields";
import { getContext } from "@/lib/company";
import { companyPeople } from "@/lib/om/people";
import { createTicket } from "../actions";

export const metadata = { title: "Log a ticket" };

export default async function NewTicketPage({ searchParams }: { searchParams: Promise<{ job?: string; message?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("tickets", "create")) notFound();
  const [{ data: jobRows }, people] = await Promise.all([
    ctx.supabase.from("jobs").select("id, jc_number, title, sites(name)").eq("company_id", ctx.companyId).neq("status", "cancelled").order("created_at", { ascending: false }).limit(500),
    companyPeople(ctx),
  ]);
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const jobs = ((jobRows ?? []) as any[]).map((j) => ({ id: j.id, label: `${j.jc_number ?? "No JC"} · ${one(j.sites)?.name ?? j.title}` }));
  const now = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 16);

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <p className="small"><Link href="/app/tickets">← Tickets</Link></p>
      <div className="pagehead"><div><p className="label">Service tickets</p><h1>Log a ticket</h1></div></div>
      {sp.message && <p className="notice">{sp.message}</p>}
      <form action={createTicket} className="card stack">
        <TicketFields t={{ job_id: jobs.some((j) => j.id === sp.job) ? sp.job : "" }} jobs={jobs} />
        <div className="grid cols-2">
          <label className="field"><span>Reported at</span><input name="reported_at" type="datetime-local" defaultValue={now} /></label>
          <label className="field">
            <span>Assign to (optional)</span>
            <select name="assigned_to" defaultValue="">
              <option value="">Nobody yet</option>
              {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
            </select>
          </label>
        </div>
        <div><SubmitButton pendingText="Logging…">Log ticket</SubmitButton></div>
      </form>
    </div>
  );
}
