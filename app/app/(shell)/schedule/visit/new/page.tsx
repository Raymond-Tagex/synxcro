import Link from "next/link";
import { notFound } from "next/navigation";
import { VisitForm } from "@/components/VisitForm";
import { getContext, todayISO } from "@/lib/company";
import { companyPeople } from "@/lib/om/people";
import { isDate } from "@/lib/om/visits";

export const metadata = { title: "Book a visit" };

export default async function NewVisitPage({ searchParams }: { searchParams: Promise<{ date?: string; job?: string; ticket?: string }> }) {
  const sp = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("jobs", "create")) notFound();
  const [{ data: jobRows }, { data: siteRows }, people] = await Promise.all([
    ctx.supabase.from("jobs").select("id, jc_number, title, status, sites(name)").eq("company_id", ctx.companyId).not("status", "in", "(done,cancelled)").order("created_at", { ascending: false }).limit(500),
    ctx.supabase.from("sites").select("id, name").eq("company_id", ctx.companyId).order("name"),
    companyPeople(ctx),
  ]);
  const { data: ticket } = sp.ticket
    ? await ctx.supabase.from("tickets").select("id, ticket_ref, subject, status, priority").eq("id", sp.ticket).eq("company_id", ctx.companyId).not("status", "in", "(Closed,Cancelled)").maybeSingle()
    : { data: null };
  const one = (x: any) => (Array.isArray(x) ? x[0] : x);
  const jobs = ((jobRows ?? []) as any[]).map((j) => ({ id: j.id, label: `${j.jc_number ?? "No JC"} · ${j.title}${one(j.sites)?.name ? ` · ${one(j.sites).name}` : ""}` }));
  const jobId = sp.job && jobs.some((j) => j.id === sp.job) ? sp.job : undefined;

  return (
    <div className="stack" style={{ maxWidth: 900 }}>
      <p className="small">{ticket ? <Link href={`/app/tickets/${ticket.id}`}>← Ticket {ticket.ticket_ref}</Link> : <Link href="/app/schedule">← Schedule</Link>}</p>
      <div className="pagehead"><div><p className="label">Schedule</p><h1>Book a site visit</h1></div></div>
      <VisitForm
        defaults={{ jobId, ticketId: ticket?.id, ticketLabel: ticket ? `${ticket.ticket_ref} · ${ticket.subject}` : undefined, ...(ticket ? { visitType: "Reactive", priority: ticket.priority } : {}), date: isDate(sp.date) ? (sp.date as string) : todayISO(), start: "08:00", end: "10:00" }}
        jobs={jobs}
        sites={((siteRows ?? []) as any[]).map((s) => ({ id: s.id, label: s.name }))}
        people={people}
        canTypeJcNumber={ctx.canManageUsers}
      />
    </div>
  );
}
