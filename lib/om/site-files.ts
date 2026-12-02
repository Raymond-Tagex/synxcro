/** Documents and photos on a site: the vocabulary (Tagex mod-siteinfo.js PHOTO_CATEGORIES) and limits. */

export const SITE_FILES_BUCKET = "site-files";
export const PHOTO_CATEGORIES = ["Site", "Roof", "PV Panels", "Inverter", "Battery", "DB", "Electrical", "Meter", "Equipment", "Defect", "Before", "After", "Other"] as const;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES_PER_UPLOAD = 30;
export const ALLOWED_TYPES = [
  "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/msword", "application/vnd.ms-excel",
  "text/csv", "text/plain", "application/zip",
];
/** What the browser may not name: HEIC from some phones arrives with no type. */
export function typeOf(name: string, type: string) {
  if (type) return type;
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ({ heic: "image/heic", heif: "image/heif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", pdf: "application/pdf" } as Record<string, string>)[ext] ?? "";
}
export const isImage = (mime?: string | null) => !!mime && /^image\/(jpeg|png|webp)$/.test(mime);
export const fileSize = (n?: number | null) => (n == null ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
