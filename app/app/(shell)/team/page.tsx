import { getContext } from "@/lib/company";

export const metadata = { title: "Team" };

const ROLES: Record<string, string> = {
  owner: "Owner: everything, including billing and modules",
  office: "Office: plans and edits all work",
  field: "Field: updates jobs and signs off deliveries",
  viewer: "Viewer: read only",
};

export default async function TeamPage() {
  const { supabase, companyName, userId } = await getContext();
  const { data: members } = await supabase.from("memberships").select("user_id, role, full_name, created_at").order("created_at");

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">{companyName}</p>
          <h1>Team</h1>
        </div>
      </div>
      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Name</th><th>Role</th><th>Joined</th></tr></thead>
          <tbody>
            {(members ?? []).map((m: any) => (
              <tr key={m.user_id}>
                <td><strong>{m.full_name ?? "Unnamed"}</strong>{m.user_id === userId && <span className="small muted"> (you)</span>}</td>
                <td>{ROLES[m.role] ?? m.role}</td>
                <td>{new Date(m.created_at).toLocaleDateString("en-ZA")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="notice small">Inviting colleagues by email is the next feature on the list. Until then, each person signs up and you add them to the company in Supabase.</p>
    </div>
  );
}
