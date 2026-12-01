/** Status pill for warehouse documents (stock requests, picking slips, delivery notes). Always the word, never colour alone. */
const TONE: Record<string, string> = {
  Requested: "pending", Draft: "pending", Submitted: "dispatched", "Part Picked": "partial", "Partially Picked": "partial",
  Checked: "dispatched", Picked: "delivered", Short: "partial", "Stock Check Only": "done",
  "Converted To Picking Slip": "done", "Converted To Delivery Note": "done", Cancelled: "cancelled",
  "Ready for Delivery": "pending", "Out for Delivery": "dispatched", Delivered: "delivered", "Partially Delivered": "partial",
  Rejected: "failed", Closed: "done", Received: "delivered",
  Quoting: "dispatched", "Awaiting Approval": "partial", Approved: "done", Withdrawn: "cancelled",
};
export function DocStatus({ value }: { value: string }) {
  return <span className={`pill ${TONE[value] ?? ""}`}>{value}</span>;
}
