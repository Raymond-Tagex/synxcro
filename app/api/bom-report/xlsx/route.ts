import { NextResponse } from "next/server";
import { REPORT_KINDS, type ReportKind } from "@/components/BomReportView";
import { getContext } from "@/lib/company";
import { loadBomReport } from "@/lib/finance/bom-report";
import { COSTING_STATUS } from "@/lib/finance/costing-math";
import { writeWorkbook, type Cell, type SheetSpec } from "@/lib/xlsx-write";

/** The BOM finance reports as an Excel workbook: one sheet per report asked for. */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx.can("costing", "view") || !ctx.can("boms", "view")) return new NextResponse("Not allowed", { status: 403 });
  const u = new URL(req.url).searchParams;
  const kindRaw = u.get("kind") ?? "ceo";
  const kind: ReportKind = kindRaw in REPORT_KINDS ? (kindRaw as ReportKind) : "ceo";
  const bom = u.get("bom") || undefined;
  const r = await loadBomReport(ctx, bom);
  const show = (k: ReportKind) => kind === "all" || kind === k;
  const scope = bom && r.boms[0] ? r.boms[0].number : `Every BOM not cancelled (${r.boms.length})`;
  const s = r.summary;
  const sheets: SheetSpec[] = [];

  if (show("ceo")) {
    const rows: Cell[][] = [
      ["CEO summary", scope],
      ["Company", ctx.companyName],
      ["Generated", new Date().toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })],
      [],
      ["BOMs", s.boms], ["Approved", s.approved],
      ["From the shelf (stock at its cost)", s.stock], ["To buy, ex VAT", s.purchases], ["Total materials, ex VAT", s.total],
      ["Paid to suppliers, incl VAT", s.purchasesIncl], ["On approved BOMs", s.approvedTotal], ["Still open", s.openTotal],
      ["Ordered", s.ordered], ["Ordered %", s.orderedPct], ["Received", s.received], ["Received %", s.receivedPct],
      ["Ordered, not yet received", s.outstanding], ["Bought but not yet ordered", s.notOrdered],
      ["Lines to buy with no chosen price", s.noSupplier], ["Lines from stock with no cost", s.noCost], ["Lines with no needed-by date", s.noDate],
    ];
    if (r.jobs.length) {
      rows.push([], ["Job card", "Title", "Quote", "Budget", "Actual", "Margin", "Margin %", "Status"]);
      for (const j of r.jobs) rows.push([j.ref, j.title, j.quoted, j.budget, j.actual, j.margin, j.marginPct, COSTING_STATUS[j.status]]);
    }
    if (r.perBom.length > 1) {
      rows.push([], ["BOM", "Status", "Site", "Stock", "To buy ex VAT", "Total", "Ordered", "Received"]);
      for (const b of r.perBom) rows.push([b.number, b.status, b.site ?? "", b.stock, b.purchases, b.total, b.ordered, b.received]);
    }
    sheets.push({ name: "CEO summary", rows, widths: [34, 30, 14, 14, 14, 14, 14, 18] });
  }
  if (show("cash")) {
    sheets.push({
      name: "Cash flow",
      rows: [
        ["Fortnight from", "Fortnight to", "Lines", "Stock", "To buy ex VAT", "To pay incl VAT", "Ordered", "Received", "Not yet ordered"],
        ...r.fortnights.map((f) => [f.start ?? "No needed-by date", f.end ?? "", f.lines, f.stock, f.purchases, f.purchasesIncl, f.ordered, f.received, f.notOrdered]),
      ],
      widths: [18, 14, 8, 14, 14, 16, 14, 14, 16],
    });
  }
  if (show("suppliers")) {
    sheets.push({
      name: "Suppliers",
      rows: [
        ["Supplier", "Purchase orders", "BOMs", "Lines", "Committed ex VAT", "Committed incl VAT", "Ordered", "Received", "Outstanding", "Not yet ordered"],
        ...r.suppliers.map((x) => [x.supplier, x.pos.join(", "), x.boms.join(", "), x.lines, x.committed, x.committedIncl, x.ordered, x.received, x.outstanding, x.notOrdered]),
      ],
      widths: [30, 26, 20, 8, 16, 16, 14, 14, 14, 16],
    });
  }
  if (show("categories")) {
    sheets.push({
      name: "Categories",
      rows: [["Category", "Lines", "Stock", "To buy ex VAT", "Total", "Share %"], ...r.categories.map((c) => [c.category, c.lines, c.stock, c.purchases, c.total, c.pct])],
      widths: [28, 8, 14, 14, 14, 10],
    });
  }
  const stamp = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
  return new NextResponse(new Uint8Array(writeWorkbook(sheets)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="SYNxCRO_BOM_report_${kind}_${stamp}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
