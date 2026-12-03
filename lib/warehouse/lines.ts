import "server-only";
import type { Context } from "@/lib/company";

export type InLine = { stock_item_id: string | null; code: string; description: string; unit: string; qty: string };

/** Checks and matches lines from the editor: stock list items by id; typed or pasted ones by code, then by name. */
/** `db` defaults to the person's own client; ticket spares pass the service client (filtered by company here) so a
 * technician who cannot open the catalogue can still pick from it. */
export async function cleanLines(ctx: Context, raw: string, db: any = ctx.supabase) {
  let input: InLine[] = [];
  try {
    input = JSON.parse(raw || "[]");
  } catch {
    return { error: "The lines could not be read. Please try again." };
  }
  const out: { stock_item_id: string | null; code: string | null; description: string; unit: string | null; qty_required: number }[] = [];
  for (const [i, l] of input.entries()) {
    const qty = Number(String(l.qty ?? "").replace(",", "."));
    if (!Number.isFinite(qty) || qty <= 0) return { error: `Line ${i + 1}: enter a quantity above 0.` };
    let item: any = null;
    if (l.stock_item_id) {
      item = (await db.from("stock_items").select("id, code, name, unit").eq("company_id", ctx.companyId).eq("id", l.stock_item_id).maybeSingle()).data;
    } else {
      const text = (l.code || l.description || "").trim();
      if (text) {
        item = (await db.from("stock_items").select("id, code, name, unit").eq("company_id", ctx.companyId).ilike("code", text.replace(/[%_]/g, "")).limit(1).maybeSingle()).data
          ?? (await db.from("stock_items").select("id, code, name, unit").eq("company_id", ctx.companyId).ilike("name", text.replace(/[%_]/g, "")).limit(1).maybeSingle()).data;
      }
    }
    const description = (item?.name ?? l.description ?? "").trim() || (l.code ?? "").trim();
    if (!description) return { error: `Line ${i + 1}: describe the item or pick it from the stock list.` };
    out.push({
      stock_item_id: item?.id ?? null,
      code: item?.code ?? ((l.code ?? "").trim() || null),
      description,
      unit: (l.unit ?? "").trim() || item?.unit || null,
      qty_required: qty,
    });
  }
  return { lines: out };
}

