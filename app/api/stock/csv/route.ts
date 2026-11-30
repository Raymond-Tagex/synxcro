import { NextResponse } from "next/server";
import { getContext } from "@/lib/company";
import { LAYOUT, TEMPLATE_HEADINGS } from "@/lib/warehouse/stock-layout";

const cell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  const s = typeof v === "boolean" ? (v ? "checked" : "") : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** ?template=1 gives the empty default layout; otherwise the company's stock list in that layout. */
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx.can("stock", "view")) return new NextResponse("Not allowed", { status: 403 });
  const template = new URL(req.url).searchParams.get("template") === "1";
  const lines = [TEMPLATE_HEADINGS.map(cell).join(",")];
  if (template) {
    lines.push(["EXAMPLE-001", "", "", "", "Example item, replace me", "", "", "", "Cables & Wiring", "", "", "", "Stock Item", "", "Each", "10"].map(cell).join(","));
  } else {
    for (let from = 0; ; from += 1000) {
      const { data } = await ctx.supabase.from("stock_items").select("*").eq("company_id", ctx.companyId).order("code").range(from, from + 999);
      for (const item of data ?? []) lines.push(LAYOUT.map((c) => cell((item as any)[c.column])).join(","));
      if (!data || data.length < 1000) break;
    }
  }
  const name = template ? "SYNxCRO_stock_list_template.csv" : `SYNxCRO_stock_list_${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse("﻿" + lines.join("\r\n") + "\r\n", {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
  });
}
