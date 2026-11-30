import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { saveItem } from "../actions";
import { ItemFields } from "../ItemFields";

export const metadata = { title: "Stock item" };

export default async function StockItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ message?: string }> }) {
  const { id } = await params;
  const { message } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("stock", "view")) notFound();
  const { data: item } = await ctx.supabase.from("stock_items").select("*").eq("id", id).maybeSingle();
  if (!item) notFound();
  const src: Record<string, string> = { manual: "Added by hand", upload: "From a CSV upload", airtable: "Imported from Airtable" };
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <p className="small"><Link href="/app/stock">← Stock list</Link></p>
      <div className="pagehead">
        <div>
          <p className="label">Stock item</p>
          <h1>{item.code}</h1>
          <p className="muted">{item.name} · {src[item.source] ?? item.source}{item.synced_at ? ` · last imported ${new Date(item.synced_at).toLocaleDateString("en-ZA")}` : ""}</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}
      {ctx.can("stock", "edit") ? (
        <form className="card form" action={saveItem}>
          <input type="hidden" name="id" value={item.id} />
          <ItemFields item={item} />
          {item.source !== "manual" && <p className="small muted">This item came from an import. The next import of the same code will overwrite these values.</p>}
          <div><SubmitButton>Save</SubmitButton></div>
        </form>
      ) : (
        <div className="card stack small">
          {[["Unit", item.unit], ["Category", item.category], ["On hand", item.current_stock], ["Location", item.storage_location], ["Bin", item.bin_number], ["Status", item.status]].map(([k, v]) => (
            <div key={k as string}><span className="label">{k}</span> {v ?? "—"}</div>
          ))}
        </div>
      )}
    </div>
  );
}
