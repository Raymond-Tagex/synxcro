import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type DocType = "SR" | "PS" | "DN" | "JC" | "SRN" | "BOM" | "TKT";
export const DOC_LABELS: Record<DocType, string> = {
  SR: "Stock requests", PS: "Picking slips", DN: "Delivery notes", JC: "Job cards", SRN: "Stock returns", BOM: "BOMs", TKT: "Service tickets",
};
export const DEFAULT_START: Record<DocType, number> = { SR: 50001, PS: 50001, DN: 501, JC: 50001, SRN: 50001, BOM: 50001, TKT: 1 };

/**
 * The next number for a document, issued by the database (atomic, never reused).
 * Formats match the Tagex apps: SR-2026-50001, PS-2026-50001, JC-2026-50001, SRN-2026-50001, DN-20261130-501, TKT-2026-0001.
 */
export async function nextNumber(companyId: string, type: DocType): Promise<string> {
  const { data, error } = await createAdminClient().rpc("next_doc_number", { cid: companyId, p_type: type });
  if (error || typeof data !== "string") throw new Error(`Could not issue a ${type} number: ${error?.message ?? "no number"}`);
  return data;
}
