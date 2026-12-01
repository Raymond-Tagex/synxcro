import { NextResponse } from "next/server";
import { getContext } from "@/lib/company";
import { loadBomView } from "@/lib/warehouse/bom-data";
import { writeXlsx, type Cell } from "@/lib/xlsx-write";

/** One supplier's purchase order as an Excel sheet: the same lines and figures as the printed order. */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx.can("boms", "view")) return new NextResponse("Not allowed", { status: 403 });
  const u = new URL(req.url).searchParams;
  const view = await loadBomView(ctx, u.get("bom") ?? "");
  if (!view) return new NextResponse("BOM not found", { status: 404 });
  const o = view.orders.find((x) => x.quote.id === u.get("quote"));
  if (!o) return new NextResponse("Purchase order not found", { status: 404 });
  const s = o.supplier ?? {};

  const rows: Cell[][] = [
    ["Purchase order", o.po],
    ["From", ctx.companyName],
    ["Supplier", s.name ?? o.quote.supplier_name],
    ["Contact", [s.contact_name, s.email, s.phone].filter(Boolean).join(" · ")],
    ["Their quote", [o.quote.quote_ref, o.quote.quote_date].filter(Boolean).join(" · ")],
    ["BOM", `${view.bom.number}${view.bom.site_name ? ` · ${view.bom.site_name}` : ""}`],
    ["Status", view.bom.status === "Approved" ? "Approved" : `DRAFT: ${view.bom.status}`],
    [],
    ["#", "Code", "Description", "Unit", "Qty", "Unit price ex VAT", "Total ex VAT"],
    ...o.lines.map((l: any, i: number) => {
      const q = l.ordered_at ? Number(l.qty_ordered) : l.toOrder;
      const price = l.chosen?.ql.unit_price ?? 0;
      return [i + 1, l.code ?? "", l.description, l.unit ?? "", q, price, Math.round(q * price * 100) / 100];
    }),
    [],
    ["", "", "", "", "", "Total ex VAT", o.exVat],
    ["", "", "", "", "", `VAT (${Math.round(view.vatRate * 10000) / 100}%)`, o.vat],
    ["", "", "", "", "", "Total incl VAT", o.inclVat],
  ];
  const body = writeXlsx({ name: o.po, rows, widths: [6, 16, 48, 8, 10, 18, 14] });
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${o.po}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
