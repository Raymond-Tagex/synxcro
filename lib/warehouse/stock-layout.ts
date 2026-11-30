// The default stock list layout: the columns of the Tagex stock export (PALLADIUM_STOCK grid view),
// with the stock-system name taken out of the headings so any company can use it.
// The first heading of each entry is what the template and the export write; the others are also
// recognised on import (case, spaces, underscores and dashes ignored).

export type Kind = "text" | "number" | "money" | "date" | "bool" | "percent";
export type LayoutColumn = { column: string; kind: Kind; headings: string[] };

export const LAYOUT: LayoutColumn[] = [
  { column: "code", kind: "text", headings: ["Stock Code", "Palladium Stock Code", "Item Code", "Code", "SKU", "Product Code"] },
  { column: "manufacturer_part", kind: "text", headings: ["Manufacturer Part Number", "MPN", "Manufacturer Part"] },
  { column: "manufacturer", kind: "text", headings: ["Manufacturer"] },
  { column: "brand", kind: "text", headings: ["Brand"] },
  { column: "name", kind: "text", headings: ["Product Name", "Name", "Item Name", "Item Description", "Description", "Item"] },
  { column: "description", kind: "text", headings: ["Short Description"] },
  { column: "long_description", kind: "text", headings: ["Long Description"] },
  { column: "barcode", kind: "text", headings: ["Barcode"] },
  { column: "category", kind: "text", headings: ["Main Category", "Category"] },
  { column: "sub_category", kind: "text", headings: ["Sub Category", "Subcategory"] },
  { column: "product_group", kind: "text", headings: ["Product Group", "Group"] },
  { column: "department", kind: "text", headings: ["Department"] },
  { column: "stock_type", kind: "text", headings: ["Stock Type"] },
  { column: "electrical_classification", kind: "text", headings: ["Electrical Classification"] },
  { column: "unit", kind: "text", headings: ["Unit of Measure", "Unit", "UOM", "Units"] },
  { column: "current_stock", kind: "number", headings: ["Current Stock", "On Hand", "Qty On Hand", "Quantity On Hand"] },
  { column: "minimum_stock", kind: "number", headings: ["Minimum Stock"] },
  { column: "maximum_stock", kind: "number", headings: ["Maximum Stock"] },
  { column: "reorder_level", kind: "number", headings: ["Re-order Level", "Reorder Level"] },
  { column: "safety_stock", kind: "number", headings: ["Safety Stock"] },
  { column: "lead_time_days", kind: "number", headings: ["Lead Time (Days)", "Lead Time"] },
  { column: "storage_location", kind: "text", headings: ["Storage Location", "Location"] },
  { column: "bin_number", kind: "text", headings: ["Bin Number", "Bin"] },
  { column: "warehouse", kind: "text", headings: ["Warehouse", "Store"] },
  { column: "preferred_supplier", kind: "text", headings: ["Preferred Supplier"] },
  { column: "last_purchased_from", kind: "text", headings: ["Last Purchased From"] },
  { column: "last_purchase_date", kind: "date", headings: ["Last Purchase Date"] },
  { column: "last_po_number", kind: "text", headings: ["Last PO Number"] },
  { column: "last_purchase_price", kind: "money", headings: ["Last Purchase Price", "Purchase Price"] },
  { column: "selling_price", kind: "money", headings: ["Selling Price", "Sell Price", "Price"] },
  { column: "price_last_updated", kind: "date", headings: ["Price Last Updated"] },
  { column: "certifications", kind: "text", headings: ["Certifications"] },
  { column: "sabs_approved", kind: "bool", headings: ["SABS Approved"] },
  { column: "warranty", kind: "text", headings: ["Warranty"] },
  { column: "country_of_origin", kind: "text", headings: ["Country of Origin"] },
  { column: "vat_applicable", kind: "bool", headings: ["VAT Applicable"] },
  { column: "vat_rate", kind: "percent", headings: ["VAT Rate %", "VAT Rate"] },
  { column: "import_item", kind: "bool", headings: ["Import Item"] },
  { column: "currency", kind: "text", headings: ["Currency"] },
  { column: "exchange_rate", kind: "number", headings: ["Exchange Rate"] },
  { column: "status", kind: "text", headings: ["Status"] },
  { column: "replaced_by", kind: "text", headings: ["Replaced By"] },
  { column: "legacy_code", kind: "text", headings: ["Legacy Stock Code", "Legacy Code", "Old Code"] },
  { column: "master_status", kind: "text", headings: ["Master Status", "Palladium Master Status"] },
  { column: "master_match_note", kind: "text", headings: ["Master Match Note"] },
  { column: "unit_cost", kind: "money", headings: ["Inventory Unit Cost", "Unit Cost", "Cost", "Cost Price", "Average Cost"] },
  { column: "cost_updated", kind: "date", headings: ["Inventory Cost Updated", "Cost Updated"] },
];

/** Columns in the export that are worked out by the source system, or are files: never imported. */
export const IGNORED = ["Datasheet", "Product Images", "Price History", "Import History", "Mark-up %", "Margin %"];

export const norm = (h: string) => h.toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();

/** Turns one cell into the column's type. Returns undefined for an empty cell (leave the stored value alone). */
export function convert(kind: Kind, raw: unknown): unknown {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw === "boolean") return kind === "bool" ? raw : String(raw);
  if (typeof raw === "number") return kind === "percent" && raw <= 1 ? raw * 100 : raw;
  if (typeof raw === "object") {
    const v = (raw as any).name ?? (Array.isArray(raw) ? (raw as any[]).join(", ") : null);
    return v ? String(v) : undefined;
  }
  const s = String(raw).trim();
  if (!s) return undefined;
  switch (kind) {
    case "number":
    case "money":
    case "percent": {
      const cleaned = s.replace(/[R$€£%\s]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".");
      return cleaned === "" || isNaN(Number(cleaned)) ? undefined : Number(cleaned);
    }
    case "bool":
      return ["checked", "true", "yes", "y", "1", "x"].includes(s.toLowerCase());
    case "date": {
      const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
      const dmy = s.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})/);
      return dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : undefined;
    }
    default:
      return s;
  }
}

/** The template heading row (also the export's). */
export const TEMPLATE_HEADINGS = LAYOUT.map((c) => c.headings[0]);
