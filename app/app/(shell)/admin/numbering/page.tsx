import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { DEFAULT_START, DOC_LABELS, type DocType } from "@/lib/numbers";
import { createAdminClient } from "@/lib/supabase/admin";
import { saveNumbering } from "../actions";

export const metadata = { title: "Numbering" };
const TYPES: DocType[] = ["SR", "PS", "DN", "JC", "SRN", "BOM", "TKT"];
const example = (t: DocType, n: number) => {
  const d = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
  if (t === "DN") return `DN-${d.replace(/-/g, "")}-${String(n).padStart(3, "0")}`;
  return `${t}-${d.slice(0, 4)}-${String(n).padStart(t === "TKT" ? 4 : 5, "0")}`;
};

export default async function NumberingPage({ searchParams }: { searchParams: Promise<{ message?: string }> }) {
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.canManageUsers) notFound();
  const admin = createAdminClient();
  const [{ data: settings }, { data: counters }] = await Promise.all([
    admin.from("doc_number_settings").select("doc_type, start_at").eq("company_id", ctx.companyId),
    admin.from("doc_counters").select("doc_type, period, last_value").eq("company_id", ctx.companyId).order("period", { ascending: false }),
  ]);
  const start = (t: DocType) => settings?.find((s: any) => s.doc_type === t)?.start_at ?? DEFAULT_START[t];
  const last = (t: DocType) => counters?.find((c: any) => c.doc_type === t);
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <p className="small"><Link href="/app/admin">← Admin</Link></p>
      <div className="pagehead"><div><p className="label">Admin</p><h1>Document numbering</h1></div></div>
      {message && <p className="notice">{message}</p>}
      <p className="muted">
        Numbers are issued automatically, in the same format as the Tagex apps. Each type starts at its own number so SYNxCRO paperwork
        never clashes with the Tagex apps. Delivery note numbers restart each day. A number is never reused, even if you lower the start.
      </p>
      <form className="card form" action={saveNumbering}>
        {TYPES.map((t) => {
          const c = last(t);
          return (
            <div key={t} className="grid cols-2" style={{ alignItems: "end" }}>
              <label className="field"><span>{DOC_LABELS[t]}: start at</span><input name={`start_${t}`} type="number" min={1} max={t === "DN" ? 999 : t === "TKT" ? 9999 : 99999} defaultValue={start(t)} /></label>
              <p className="small muted">First number: {example(t, start(t))}{c ? ` · last issued: ${t === "DN" ? `DN-${c.period}-${String(c.last_value).padStart(3, "0")}` : `${t}-${c.period}-${String(c.last_value).padStart(5, "0")}`}` : ""}</p>
            </div>
          );
        })}
        <div><SubmitButton>Save numbering</SubmitButton></div>
      </form>
    </div>
  );
}
