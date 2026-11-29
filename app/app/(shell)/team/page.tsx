import { headers } from "next/headers";
import { getContext } from "@/lib/company";
import { cancelInvite, changeRole, inviteMember, removeMember } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export const metadata = { title: "Team" };

const ROLES: Record<string, string> = {
  owner: "Owner",
  office: "Office",
  field: "Field",
  viewer: "Viewer",
};

const ROLE_HELP: Record<string, string> = {
  office: "plans and edits all work, and can invite people",
  field: "updates jobs and signs off deliveries",
  viewer: "can look but not change anything",
};

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ message?: string; invited?: string }> }) {
  const { message, invited } = await searchParams;
  const { supabase, companyName, userId, role, source, canManageUsers } = await getContext();
  const tagex = source !== "synxcro";
  const [{ data: members }, { data: invites }] = await Promise.all([
    supabase.from("memberships").select("*").order("created_at"),
    supabase.from("invites").select("id, email, full_name, role, created_at").is("accepted_at", null).order("created_at", { ascending: false }),
  ]);

  const h = await headers();
  const origin = process.env.NEXT_PUBLIC_SITE_URL || `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
  const signupLink = (email: string) => `${origin}/login?mode=signup&email=${encodeURIComponent(email)}`;
  const isOwner = role === "owner" && !tagex;
  const canInvite = canManageUsers && !tagex;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">{companyName}</p>
          <h1>Team</h1>
        </div>
      </div>

      {message && <p className="notice error">{message}</p>}
      {tagex && (
        <p className="notice small">
          {source === "directory"
            ? <>People, access levels and passwords for {companyName} are managed on the <a href="/app/admin">Admin</a> screen (Admins only).</>
            : <>{companyName} signs in with the Tagex accounts. People, roles and access are managed in the Tagex Admin screen
          (Identity &amp; Access). Changes reach SYNxCRO within 10 minutes, or at the person&apos;s next sign-in.</>}
        </p>
      )}
      {invited && (
        <div className="notice stack" style={{ gap: 6 }}>
          <strong>Invite saved for {invited}.</strong>
          <span className="small">
            Send them this link. When they sign up with that email address and confirm it, they join {companyName} automatically:
          </span>
          <code className="small" style={{ wordBreak: "break-all" }}>{signupLink(invited)}</code>
        </div>
      )}

      <section className="stack">
        <h2>Members</h2>
        <div className="tablewrap">
          <table className="list">
            <thead><tr><th>Name</th><th>Role</th><th>Joined</th>{isOwner && <th></th>}</tr></thead>
            <tbody>
              {(members ?? []).map((m: any) => {
                const self = m.user_id === userId;
                return (
                  <tr key={m.user_id}>
                    <td><strong>{m.full_name ?? "Unnamed"}</strong>{self && <span className="small muted"> (you)</span>}</td>
                    <td>
                      {isOwner && !self && m.role !== "owner" ? (
                        <form action={changeRole} className="row" style={{ flexWrap: "nowrap" }}>
                          <input type="hidden" name="user_id" value={m.user_id} />
                          <select name="role" defaultValue={m.role} aria-label={`Role for ${m.full_name ?? "member"}`} style={{ minWidth: 120 }}>
                            <option value="office">Office</option>
                            <option value="field">Field</option>
                            <option value="viewer">Viewer</option>
                          </select>
                          <SubmitButton className="btn ghost small">Save</SubmitButton>
                        </form>
                      ) : (
                        m.role_label ?? ROLES[m.role] ?? m.role
                      )}
                    </td>
                    <td>{new Date(m.created_at).toLocaleDateString("en-ZA")}</td>
                    {isOwner && (
                      <td>
                        {!self && m.role !== "owner" && (
                          <form action={removeMember}>
                            <input type="hidden" name="user_id" value={m.user_id} />
                            <SubmitButton className="btn ghost small">Remove</SubmitButton>
                          </form>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {(invites ?? []).length > 0 && (
        <section className="stack">
          <h2>Waiting to join</h2>
          <div className="tablewrap">
            <table className="list">
              <thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Sign-up link</th>{canInvite && <th></th>}</tr></thead>
              <tbody>
                {(invites ?? []).map((i: any) => (
                  <tr key={i.id}>
                    <td>{i.email}</td>
                    <td>{i.full_name ?? "—"}</td>
                    <td>{ROLES[i.role] ?? i.role}</td>
                    <td><code className="small" style={{ wordBreak: "break-all" }}>{signupLink(i.email)}</code></td>
                    {canInvite && (
                      <td>
                        <form action={cancelInvite}>
                          <input type="hidden" name="id" value={i.id} />
                          <SubmitButton className="btn ghost small">Cancel</SubmitButton>
                        </form>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {canInvite && (
        <section className="card stack" style={{ maxWidth: 720 }}>
          <h2>Invite someone</h2>
          <form className="form grid cols-2" action={inviteMember}>
            <label className="field"><span>Email</span><input name="email" type="email" required placeholder="name@tagexenergy.co.za" /></label>
            <label className="field"><span>Name</span><input name="full_name" placeholder="e.g. Sipho Mokoena" /></label>
            <label className="field"><span>Role</span>
              <select name="role" defaultValue="field">
                {Object.entries(ROLE_HELP).map(([k, v]) => <option key={k} value={k}>{ROLES[k]}: {v}</option>)}
              </select>
            </label>
            <div style={{ alignSelf: "end" }}><SubmitButton className="btn primary">Save invite</SubmitButton></div>
          </form>
          <p className="small muted">They sign up with this exact email address, confirm it, and land straight in {companyName}. No company set-up needed.</p>
        </section>
      )}
    </div>
  );
}
