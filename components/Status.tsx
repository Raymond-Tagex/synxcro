const LABELS: Record<string, string> = {
  planned: "Planned",
  in_progress: "In progress",
  done: "Done",
  cancelled: "Cancelled",
  pending: "Pending",
  dispatched: "Dispatched",
  delivered: "Signed off",
  partial: "Partly delivered",
  failed: "Failed",
};

export function Status({ value }: { value: string }) {
  return <span className={`pill ${value}`}>{LABELS[value] ?? value}</span>;
}

export const JOB_TYPES: Record<string, string> = {
  om: "O&M",
  ci: "C&I",
  residential: "Residential",
  general: "General",
};
