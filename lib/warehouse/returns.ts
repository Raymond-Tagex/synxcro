/**
 * Stock returns, as the Tagex delivery app runs them (C:\Projects\dl-deploy, api/_lib/stockreturn.js).
 * One definition for the pages and the actions.
 */

/** A delivery note that reached site. Anything earlier has nothing to return yet. */
export const RETURNABLE_DN = ["Delivered", "Partially Delivered", "Closed"] as const;
export const RETURN_STATUSES = ["Submitted", "Received", "Closed", "Cancelled"] as const;
export const RETURN_REASONS = ["Not Used / Excess", "Wrong Item", "Damaged", "Faulty / Warranty", "Job Cancelled", "Other"] as const;
export const CONDITIONS = ["Good", "Damaged", "Faulty"] as const;
export const DISPOSITIONS = ["Back to Stock", "Quarantine", "Supplier / RMA", "Scrap"] as const;

/** Quantities to three places, money to two, so 0.1 + 0.2 is 0.3. */
export const q = (n: number) => Math.round(n * 1000) / 1000;
export const r2 = (n: number) => Math.round(n * 100) / 100;

export type ReturnableLine = {
  id: string;
  line_no: number | null;
  stock_item_id: string | null;
  code: string | null;
  description: string;
  unit: string | null;
  serial_number: string | null;
  unit_cost: number | null;
  delivered: number;
  returned: number;
  left: number;
};

/**
 * What each line of a delivery note may still return: what was delivered (the site's count where there is one,
 * else what was sent) less what other returns take back. A cancelled return takes nothing; a received or closed one
 * takes what was counted in; a submitted one what it said would come.
 *
 * @param items        the note's delivery_items
 * @param returnLines  every stock_return_lines row on those items, with `status` of the return it is on
 */
export function returnable(items: any[], returnLines: { delivery_item_id: string; qty_returned: number; qty_received: number | null; status: string }[]): ReturnableLine[] {
  const taken = new Map<string, number>();
  for (const rl of returnLines) {
    if (rl.status === "Cancelled") continue;
    const qty = rl.status === "Received" || rl.status === "Closed" ? Number(rl.qty_received ?? 0) : Number(rl.qty_returned ?? 0);
    taken.set(rl.delivery_item_id, q((taken.get(rl.delivery_item_id) ?? 0) + qty));
  }
  return [...items]
    .sort((a, b) => (a.line_no ?? 0) - (b.line_no ?? 0))
    .map((it) => {
      const delivered = it.delivered_quantity !== null && it.delivered_quantity !== undefined ? Number(it.delivered_quantity) : Number(it.quantity ?? 0);
      const returned = taken.get(it.id) ?? 0;
      return {
        id: it.id,
        line_no: it.line_no ?? null,
        stock_item_id: it.stock_item_id ?? null,
        code: it.code ?? null,
        description: it.description,
        unit: it.unit ?? null,
        serial_number: it.serial_number ?? null,
        unit_cost: it.unit_cost !== null && it.unit_cost !== undefined ? Number(it.unit_cost) : null,
        delivered,
        returned,
        left: Math.max(0, q(delivered - returned)),
      };
    });
}

/**
 * The stock return template (Excel). The user fills in Qty Returning (and a note if they like); the rest is there
 * so they can see what each line is. Uploading matches each row to the delivery note by Stock Code, then Description.
 */
export const RETURN_TEMPLATE_HEADINGS = ["Stock Code", "Description", "Unit", "Serial Number", "Delivered", "Left to return", "Qty Returning", "Note"] as const;
export const RETURN_TEMPLATE_INPUT_COLUMNS = [6, 7];

/** Headings accepted on upload, so a sheet made by hand or from the stock export also works. */
export const RETURN_UPLOAD_HEADINGS = {
  code: ["stock code", "code", "item code", "palladium stock code", "product code", "sku"],
  description: ["description", "item description", "product name", "name", "item"],
  qty: ["qty returning", "qty", "quantity", "qty returned", "return qty", "returning", "qty to return"],
  note: ["note", "notes", "line note", "comment"],
} as const;

/** Rand, as on the paperwork. */
export const rand = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : "R " + Number(n).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
