import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { iamConfigured } from "@/lib/tagex/iam";
import { addPerson, runImport } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Admin" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ message?: string; imported?: string; q?: string }> }) {
  const { message, imported, q } = await searchParams;
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  const admin = createAdminClient();
  const [{ data: people }, { data: levels }, { data: company }, { data: locks }] = await Promise.all([
    admin.from("people").select("id, email, full_name, job_title, status, mfa_enabled, last_login_at, person_levels(access_levels(name))").eq("company_id", ctx.companyId).order("full_name"),
    admin.from("access_levels").select("id, name, active").eq("company_id", ctx.companyId).order("name"),
    admin.from("companies").select("identity_provider").eq("id", ctx.companyId).single(),
    admin.from("login_failures").select("email, locked_until").gt("locked_until", new Date().toISOString()),
  ]);
  const locked = new Set((locks ?? []).map((l: any) => l.email));
  const filter = (q ?? "").toLowerCase();
  const rows = ((people ?? []) as any[]).filter((p) => !filter || `${p.full_name ?? ""} ${p.email}`.toLowerCase().includes(filter));
  const provider = (company as any)?.identity_provider;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Admin · {ctx.companyName}</p>
          <h1>People</h1>
        </div>
        <div className="row">
          <Link className="btn ghost small" href="/app/admin/levels">Access levels</Link>
          <Link className="btn ghost small" href="/app/admin/numbering">Numbering</Link>
        </div>
      </div>
      {message && <p className="notice error">{message}</p>}
      {imported && <p className="notice"><strong>Import finished.</strong> {imported}</p>}

      {(provider !== "directory" || (people ?? []).length === 0) && (
        <section className="card stack" style={{ maxWidth: 760 }}>
          <h2>Copy users from the Tagex apps</h2>
          <p className="small muted">
            Copies every user and Access Level from the Tagex Identity &amp; Access base into SYNxCRO, including current passwords
            and authenticator codes, so nobody needs a new password. Airtable is only read, never changed. After this, people
            sign in against SYNxCRO and you manage them here.
          </p>
          {iamConfigured() ? (
            <form action={runImport}>
              <input type="hidden" name="mode" value="all" />
              <SubmitButton className="btn primary" pendingText="Copying users…" slowAfter={5} slowText="Copying everyone from Tagex. This can take a minute or two.">Copy users from Tagex now</SubmitButton>
            </form>
          ) : (
            <p className="notice small">The Tagex read-only token (TAGEX_IAM_AIRTABLE_TOKEN) isn&apos;t set in Vercel.</p>
          )}
        </section>
      )}

      <form className="row" action="/app/admin">
        <input name="q" defaultValue={q ?? ""} placeholder="Search by name or email" aria-label="Search people" style={{ maxWidth: 320 }} />
        <SubmitButton className="btn ghost small" pendingText="Searching…">Search</SubmitButton>
        <span className="small muted">{rows.length} people</span>
      </form>

      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Name</th><th>Access levels</th><th>Status</th><th>Code</th><th>Last sign-in</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={5} className="muted">No people yet.</td></tr>}
            {rows.map((p) => {
              const names = (p.person_levels ?? []).map((pl: any) => (Array.isArray(pl.access_levels) ? pl.access_levels[0] : pl.access_levels)?.name).filter(Boolean);
              return (
                <tr key={p.id}>
                  <td>
                    <Link href={`/app/admin/people/${p.id}`}><strong>{p.full_name ?? p.email}</strong></Link>
                    <div className="small muted">{p.email}{p.job_title ? " · " + p.job_title : ""}</div>
                  </td>
                  <td>{names.length ? names.join(", ") : <span className="muted">None</span>}</td>
                  <td>
                    <span className={`pill ${p.status === "Active" ? "done" : p.status === "Disabled" ? "failed" : "pending"}`}>{p.status}</span>
                    {locked.has(p.email) && <span className="pill failed" style={{ marginLeft: 6 }}>Locked</span>}
                  </td>
                  <td>{p.mfa_enabled ? "On" : "Off"}</td>
                  <td className="small">{p.last_login_at ? new Date(p.last_login_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" }) : "Never"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="card stack" style={{ maxWidth: 760 }}>
        <h2>Add a person</h2>
        <form className="form" action={addPerson}>
          <div className="grid cols-2">
            <label className="field"><span>Email (their sign-in name)</span><input name="email" type="email" required /></label>
            <label className="field"><span>Full name</span><input name="full_name" required /></label>
            <label className="field"><span>Job title</span><input name="job_title" /></label>
          </div>
          <fieldset className="stack" style={{ border: "none", padding: 0, gap: 6 }}>
            <legend className="label">Access levels (one to five)</legend>
            {(levels ?? []).filter((l: any) => l.active).map((l: any) => (
              <label key={l.id} className="row" style={{ gap: 8 }}><input type="checkbox" name="levels" value={l.id} style={{ width: 20, minHeight: 20 }} /> {l.name}</label>
            ))}
          </fieldset>
          <p className="small muted">SYNxCRO makes a temporary password for you to hand over. They choose their own at first sign-in.</p>
          <div><SubmitButton className="btn primary">Add person</SubmitButton></div>
        </form>
      </section>
    </div>
  );
}
