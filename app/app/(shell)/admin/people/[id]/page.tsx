import Link from "next/link";
import { notFound } from "next/navigation";
import { TempPassword } from "@/components/TempPassword";
import { getContext } from "@/lib/company";
import { createAdminClient } from "@/lib/supabase/admin";
import { resetPassword, savePerson, turnOffMfa, unlockPerson } from "../../actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Person" };

export default async function PersonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  const admin = createAdminClient();
  const { data: p } = await admin.from("people").select("*").eq("id", id).eq("company_id", ctx.companyId).maybeSingle();
  if (!p) notFound();
  const [{ data: levels }, { data: links }, { data: lock }] = await Promise.all([
    admin.from("access_levels").select("id, name, active, can_manage_users").eq("company_id", ctx.companyId).order("name"),
    admin.from("person_levels").select("level_id").eq("person_id", id),
    admin.from("login_failures").select("attempts, locked_until").eq("email", p.email).maybeSingle(),
  ]);
  const held = new Set((links ?? []).map((l: any) => l.level_id));
  const isLocked = lock?.locked_until && new Date(lock.locked_until).getTime() > Date.now();

  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <p className="small"><Link href="/app/admin">← All people</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Admin · Person</p>
          <h1>{p.full_name ?? p.email}</h1>
          <p className="muted">{p.email} · last sign-in {p.last_login_at ? new Date(p.last_login_at).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" }) : "never"}</p>
        </div>
      </div>
      <TempPassword personId={p.id} />
      {message && <p className="notice">{message}</p>}

      <form className="card form" action={savePerson}>
        <input type="hidden" name="id" value={p.id} />
        <div className="grid cols-2">
          <label className="field"><span>Full name</span><input name="full_name" defaultValue={p.full_name ?? ""} /></label>
          <label className="field"><span>Job title</span><input name="job_title" defaultValue={p.job_title ?? ""} /></label>
          <label className="field"><span>Status</span>
            <select name="status" defaultValue={p.status}>
              <option value="Active">Active: can sign in</option>
              <option value="Disabled">Disabled: can&apos;t sign in</option>
              <option value="Invited">Invited: not set up yet</option>
            </select>
          </label>
        </div>
        <fieldset className="stack" style={{ border: "none", padding: 0, gap: 6 }}>
          <legend className="label">Access levels (one to five)</legend>
          {(levels ?? []).map((l: any) => (
            <label key={l.id} className="row" style={{ gap: 8 }}>
              <input type="checkbox" name="levels" value={l.id} defaultChecked={held.has(l.id)} style={{ width: 20, minHeight: 20 }} />
              {l.name}{l.can_manage_users ? " (Admin)" : ""}{!l.active ? " (inactive)" : ""}
            </label>
          ))}
        </fieldset>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" name="can_view_restricted" defaultChecked={p.can_view_restricted} style={{ width: 20, minHeight: 20 }} /> May view restricted documents (their level must allow it too)</label>
        <label className="row" style={{ gap: 8 }}><input type="checkbox" name="must_change_password" defaultChecked={p.must_change_password} style={{ width: 20, minHeight: 20 }} /> Must choose a new password at next sign-in</label>
        <div><SubmitButton className="btn primary">Save changes</SubmitButton></div>
      </form>

      <section className="card stack">
        <h2>Sign-in</h2>
        <p className="small">Authenticator code: <strong>{p.mfa_enabled ? "On" : "Off"}</strong> · Failed attempts: <strong>{lock?.attempts ?? 0}</strong>{isLocked ? " · Locked" : ""}</p>
        <div className="row">
          <form action={resetPassword}><input type="hidden" name="id" value={p.id} /><SubmitButton className="btn dark small">Reset password</SubmitButton></form>
          {isLocked && <form action={unlockPerson}><input type="hidden" name="id" value={p.id} /><SubmitButton className="btn ghost small">Unlock now</SubmitButton></form>}
          {p.mfa_enabled && <form action={turnOffMfa}><input type="hidden" name="id" value={p.id} /><SubmitButton className="btn ghost small">Turn off authenticator code</SubmitButton></form>}
        </div>
        <p className="small muted">Resetting makes a temporary password for you to hand over, and they must choose their own at next sign-in.</p>
      </section>
    </div>
  );
}
