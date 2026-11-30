/**
 * Delivery notes, as the Tagex delivery app runs them (C:\Projects\dl-deploy, mod-delivery.js and dn-copies.js).
 * One definition used by the pages, the actions and the printed note.
 */

export const DN_STATUSES = [
  "Draft",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
  "Partially Delivered",
  "Rejected",
  "Cancelled",
  "Closed",
] as const;
export type DnStatus = (typeof DN_STATUSES)[number];

/** Still moving: not yet signed for on site. Proof of delivery is outstanding. */
export const POD_OUTSTANDING: DnStatus[] = ["Draft", "Ready for Delivery", "Out for Delivery"];
/** Signed for on site, waiting for the office to close it. */
export const AWAITING_CLOSE: DnStatus[] = ["Delivered", "Partially Delivered"];
/** A note that may still be cancelled: nothing has been signed for on site. */
export const CANCELLABLE: DnStatus[] = ["Draft", "Ready for Delivery", "Out for Delivery"];

/** In signing order. Warehouse issues, the driver takes it out, the site installer receives it. */
export const ROLES = ["Warehouse", "Driver", "Site Installer"] as const;
export type SignRole = (typeof ROLES)[number];

export const DECLARATIONS: Record<SignRole, string> = {
  Warehouse: "I confirm that the materials listed above were issued from the warehouse for this delivery.",
  Driver: "I confirm that I received the materials listed above for delivery to the specified site.",
  "Site Installer": "I confirm that the above materials were received at site.",
};

export const VARIANCE_REASONS = ["Short", "Damaged", "Incorrect Item", "Not Required", "Other"] as const;

/**
 * The printed copies. Named by role, never by person; colour AND words, because they are often printed in mono.
 * Same labels and colours as the Tagex delivery note.
 */
export const COPIES = [
  { key: "warehouse", label: "WAREHOUSE COPY", hex: "#2e7d54", tint: "#e6f2ec" },
  { key: "procurement", label: "PROCUREMENT COPY", hex: "#6a2196", tint: "#f0e8f4" },
  { key: "installer", label: "INSTALLER COPY", hex: "#e65100", tint: "#fdeee2" },
] as const;

/** The live (not replaced) signature for each role. */
export function signaturesByRole(signoffs: any[] | null | undefined) {
  const out: Partial<Record<SignRole, any>> = {};
  for (const s of signoffs ?? []) if (!s.replaced_at && ROLES.includes(s.role)) out[s.role as SignRole] = s;
  return out;
}
