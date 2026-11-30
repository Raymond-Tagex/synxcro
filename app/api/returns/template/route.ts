import { NextResponse } from "next/server";
import { getContext } from "@/lib/company";
import { RETURN_TEMPLATE_HEADINGS, RETURN_TEMPLATE_INPUT_COLUMNS } from "@/lib/warehouse/returns";
import { loadReturnable } from "@/lib/warehouse/returns-data";
import { writeXlsx, type Cell } from "@/lib/xlsx-write";

/**
 * The stock return template as an Excel workbook.
 * ?dn=<delivery id> fills it with that note's lines and what is left to return on each, so the user only types
 * Qty Returning. Without ?dn it is the empty layout with one example row.
 */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx.can("returns", "create")) return new NextResponse("Not allowed", { status: 403 });
  const dn = new URL(req.url).searchParams.get("dn");

  const rows: Cell[][] = [[...RETURN_TEMPLATE_HEADINGS]];
  let fileName = "SYNxCRO_stock_return_template.xlsx";
  if (dn) {
    const found = await loadReturnable(ctx, dn);
    if (!found) return new NextResponse("Delivery note not found", { status: 404 });
    for (const l of found.lines) rows.push([l.code ?? "", l.description, l.unit ?? "", l.serial_number ?? "", l.delivered, l.left, null, null]);
    fileName = `SYNxCRO_return_${(found.note.dn_number ?? "DN").replace(/[^A-Za-z0-9-]/g, "")}.xlsx`;
  } else {
    rows.push(["EXAMPLE-001", "Example item, replace me", "Each", "", null, null, 2, "Unopened box"]);
  }

  const body = writeXlsx({ name: "Stock return", rows, widths: [18, 44, 9, 16, 11, 14, 14, 30], inputColumns: RETURN_TEMPLATE_INPUT_COLUMNS });
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
