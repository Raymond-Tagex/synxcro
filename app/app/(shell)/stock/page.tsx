import Link from "next/link";
import { notFound } from "next/navigation";
import { SubmitButton } from "@/components/SubmitButton";
import { getContext } from "@/lib/company";
import { airtableStockConfigured } from "@/lib/warehouse/stock-sources";
import { addItem, runAirtableImport, uploadStockCsv } from "./actions";
import { ItemFields } from "./ItemFields";

export const metadata = { title: "Stock list" };
const PAGE = 50;

export default async function StockPage({ searchParams }: { searchParams: Promise<{ q?: string; message?: string; page?: string; status?: string }> }) {
  const { q, message, page, status } = await searchParams;
  const ctx = await getContext();
  if (!ctx.can("stock", "view")) notFound();
  const p = Math.max(1, Number(page) || 1);
  let query = ctx.supabase
    .from("stock_items")
    .select("id, code, name, unit, category, current_stock, storage_location, bin_number, status, source", { count: "exact" })
    .eq("company_id", ctx.companyId);
  for (const w of (q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5)) query = query.ilike("search", `%${w.replace(/[%_]/g, "")}%`);
  if (status) query = query.eq("status", status);
  else query = query.neq("status", "Obsolete");
  const { data: items, count } = await query.order("code").range((p - 1) * PAGE, p * PAGE - 1);
  const total = count ?? 0;
  const canAdd = ctx.can("stock", "create");
  const canUpload = ctx.canManageUsers || (canAdd && ctx.can("stock", "edit"));
  const link = (n: number) => `/app/stock?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}), page: String(n) })}`;

  return (
    <div className="stack">
      <div className="pagehead">
        <div>
          <p className="label">Warehouse</p>
          <h1>Stock list</h1>
          <p className="muted">{total.toLocaleString("en-ZA")} items. Used to look up stock on requests, picking slips and delivery notes.</p>
        </div>
      </div>
      {message && <p className="notice">{message}</p>}

      <form className="row" action="/app/stock">
        <input name="q" defaultValue={q ?? ""} placeholder="Search code, name or part number" aria-label="Search the stock list" style={{ maxWidth: 360 }} />
        <select name="status" defaultValue={status ?? ""} aria-label="Status" style={{ maxWidth: 200 }}>
          <option value="">All but obsolete</option>
          {["Active", "Under Review", "Discontinued", "Obsolete", "Not in source list"].map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="btn ghost small" type="submit">Search</button>
      </form>

      <div className="tablewrap">
        <table className="list">
          <thead><tr><th>Code</th><th>Name</th><th>Unit</th><th>Category</th><th className="num">On hand</th><th>Where</th><th>Status</th></tr></thead>
          <tbody>
            {(items ?? []).length === 0 && <tr><td colSpan={7} className="muted">{q ? "Nothing matches that search." : "The stock list is empty. Upload a CSV file or add items below."}</td></tr>}
            {(items ?? []).map((i: any) => (
              <tr key={i.id}>
                <td><Link href={`/app/stock/${i.id}`}><strong>{i.code}</strong></Link></td>
                <td>{i.name}</td>
                <td>{i.unit ?? ""}</td>
                <td className="small">{i.category ?? ""}</td>
                <td className="num">{i.current_stock ?? ""}</td>
                <td className="small">{[i.storage_location, i.bin_number].filter(Boolean).join(" · ")}</td>
                <td className="small">{i.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > PAGE && (
        <div className="row small">
          {p > 1 && <Link href={link(p - 1)}>← Previous</Link>}
          <span className="muted">Page {p} of {Math.ceil(total / PAGE)}</span>
          {p * PAGE < total && <Link href={link(p + 1)}>Next →</Link>}
        </div>
      )}

      {canUpload && (
        <section className="card stack" style={{ maxWidth: 760 }}>
          <h2>Upload a stock list</h2>
          <p className="small muted">
            The default layout is the Tagex stock export (Stock Code, Product Name, Unit of Measure, Current Stock, Inventory Unit Cost and the rest).
            Download the template, fill it in or paste your export into it, then save as CSV (in Excel: File → Save As → CSV) and upload.
            Only Stock Code and Product Name are required. Items are matched on stock code: new codes are added, existing ones updated,
            blank cells leave what&apos;s stored, and nothing is deleted.
          </p>
          <div className="row">
            <a className="btn ghost small" href="/api/stock/csv?template=1">Download template</a>
            <a className="btn ghost small" href="/api/stock/csv">Download current list</a>
          </div>
          <form className="row" action={uploadStockCsv}>
            <input type="file" name="file" accept=".csv,text/csv" required aria-label="CSV file" />
            <SubmitButton pendingText="Uploading…" slowAfter={6} slowText="Reading the file and saving every item.">Upload</SubmitButton>
          </form>
          {ctx.canManageUsers && airtableStockConfigured() && (
            <form action={runAirtableImport} className="stack" style={{ gap: 6 }}>
              <p className="small muted">Or copy the list from the Tagex Airtable stock base (read-only; Airtable is never changed).</p>
              <div><SubmitButton className="btn dark small" pendingText="Importing…" slowAfter={5} slowText="Reading several thousand items from Airtable. This can take a minute.">Import from Airtable stock base</SubmitButton></div>
            </form>
          )}
        </section>
      )}

      {canAdd && (
        <section className="card stack" style={{ maxWidth: 760 }}>
          <h2>Add an item by hand</h2>
          <form className="form" action={addItem}>
            <label className="field"><span>Stock code</span><input name="code" required /></label>
            <ItemFields />
            <div><SubmitButton>Add item</SubmitButton></div>
          </form>
        </section>
      )}
    </div>
  );
}
