import Link from "next/link";
import { notFound } from "next/navigation";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLevel } from "../actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Access levels" };

export default async function LevelsPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  const admin = createAdminClient();
  const { data: levels } = await admin
    .from("access_levels")
    .select("id, name, description, active, can_manage_users, permissions, person_levels(person_id)")
    .eq("company_id", ctx.companyId)
    .order("name");
  return (
    <div className="stack">
      <p className="small"><Link href="/app/admin">← People</Link></p>
      <div className="pagehead"><div><p className="label">Admin</p><h1>Access levels</h1></div></div>
      {message && <p className="notice error">{message}</p>}
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Level</th><th>Areas</th><th>People</th><th>Status</th></tr></thead>
          <tbody>
            {(levels ?? []).length === 0 && <tr><td colSpan={4} className="muted">No access levels yet. Copy users from Tagex on the People screen, or create one below.</td></tr>}
            {((levels ?? []) as any[]).map((l) => (
              <tr key={l.id}>
                <td><Link href={`/app/admin/levels/${l.id}`}><strong>{l.name}</strong></Link>{l.can_manage_users && <span className="pill done" style={{ marginLeft: 6 }}>Admin</span>}<div className="small muted">{l.description}</div></td>
                <td>{Object.keys(l.permissions ?? {}).length}</td>
                <td>{(l.person_levels ?? []).length}</td>
                <td>{l.active ? "Active" : "Inactive"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="card stack" style={{ maxWidth: 560 }}>
        <h2>New access level</h2>
        <form className="form" action={createLevel}>
          <label className="field"><span>Name</span><input name="name" required /></label>
          <label className="field"><span>Start from a copy of</span>
            <select name="copy_from" defaultValue="">
              <option value="">Nothing (no access)</option>
              {((levels ?? []) as any[]).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <div><SubmitButton className="btn primary">Create</SubmitButton></div>
        </form>
      </section>
    </div>
  );
}
