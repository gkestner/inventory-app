export type WorkOrderCompletionRecovery = {
  err?: string;
  resumeWorkOrder?: string;
  endingMileage?: string;
};

function isMileage(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 32 &&
    value.trim().length > 0 && Number.isFinite(Number(value));
}

// Error redirects must carry the mileage back to the same work order. Notes
// already have a separate recovery draft and never belong in a query string.
export function workOrderCompletionErrorPath(message: string, formData: FormData): string {
  const params = new URLSearchParams({ err: message });
  const id = String(formData.get("id") ?? "").trim();
  const mileage = formData.get("endingMileage");
  if (id && id.length <= 200 && isMileage(mileage)) {
    params.set("resumeWorkOrder", id);
    params.set("endingMileage", mileage);
  }
  return `/work-orders?${params.toString()}`;
}

export function workOrderCompletionMileage(
  order: { id: string; endingMileage: number | null },
  recovery: WorkOrderCompletionRecovery,
): string | number {
  return recovery.err && recovery.resumeWorkOrder === order.id && isMileage(recovery.endingMileage)
    ? recovery.endingMileage : order.endingMileage ?? "";
}
