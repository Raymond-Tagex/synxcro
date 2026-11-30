/** Status pill for warehouse documents (stock requests, picking slips). */
const TONE: Record<string, string> = {
  Requested: "pending", Draft: "pending", Submitted: "dispatched", "Part Picked": "partial", "Partially Picked": "partial",
  Checked: "dispatched", Picked: "delivered", Short: "partial", "Stock Check Only": "done",
  "Converted To Picking Slip": "done", "Converted To Delivery Note": "done", Cancelled: "cancelled",
};
export function DocStatus({ value }: { value: string }) {
  return <span className={`pill ${TONE[value] ?? ""}`}>{value}</span>;
}
