import { NextResponse } from "next/server";
import { getContext } from "@/lib/company";
import { QUOTE_TEMPLATE_HEADINGS, QUOTE_TEMPLATE_INPUT_COLUMNS } from "@/lib/warehouse/bom";
import { loadBomView } from "@/lib/warehouse/bom-data";
import { writeXlsx, type Cell } from "@/lib/xlsx-write";

/**
 * A quote template for a BOM: its lines to buy, for a supplier to price. ?quote=<id> fills in that quote's prices so
 * far, to correct and upload again. The upload matches rows on Line, then Stock Code, then Description.
 */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx.can("boms", "view")) return new NextResponse("Not allowed", { status: 403 });
  const u = new URL(req.url).searchParams;
  const view = await loadBomView(ctx, u.get("bom") ?? "");
  if (!view) return new NextResponse("BOM not found", { status: 404 });
  const quoteId = u.get("quote");
  const quote = quoteId ? view.quotes.find((q) => q.id === quoteId) : null;
  const priced = new Map(view.quoteLines.filter((ql) => quote && ql.quote_id === quote.id).map((ql) => [ql.bom_line_id, ql]));

  const rows: Cell[][] = [[...QUOTE_TEMPLATE_HEADINGS]];
  for (const l of [...view.lines].filter((x) => x.toOrder > 0).sort((a, b) => a.line_no - b.line_no)) {
    const ql = priced.get(l.id);
    rows.push([l.line_no, l.code ?? "", l.description, l.unit ?? "", l.toOrder, ql ? ql.unit_price : null, ql?.lead_time_days ?? null, ql?.note ?? null]);
  }
  const who = quote ? `_${quote.supplier_name.replace(/[^A-Za-z0-9]+/g, "_")}` : "";
  const body = writeXlsx({ name: "Quote", rows, widths: [6, 18, 48, 8, 9, 20, 16, 28], inputColumns: QUOTE_TEMPLATE_INPUT_COLUMNS });
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${view.bom.number}_quote${who}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
