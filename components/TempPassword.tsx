import { cookies } from "next/headers";

/** Shows a temporary password the Admin just created, for up to 5 minutes. */
export async function TempPassword({ personId }: { personId: string }) {
  const raw = (await cookies()).get("synx_temp")?.value;
  if (!raw) return null;
  let data: { personId?: string; password?: string } = {};
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (data.personId !== personId || !data.password) return null;
  return (
    <div className="notice stack" style={{ gap: 6, borderColor: "var(--ink)" }}>
      <strong>Temporary password</strong>
      <code style={{ fontSize: 22 }}>{data.password}</code>
      <span className="small">
        Give it to them in person or by phone, not on a group chat. They must choose their own password when they first sign in.
        This won&apos;t be shown again after 5 minutes.
      </span>
    </div>
  );
}
