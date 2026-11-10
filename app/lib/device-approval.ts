export type DeviceApproval = "active" | "pending" | "disabled";

/** Old self/owner APIs only supplied pending; old admin APIs also supplied disabled. */
export function deviceApproval(device: { approval?: DeviceApproval; pending: boolean; disabled?: boolean }): DeviceApproval {
  return device.approval ?? (device.pending ? "pending" : device.disabled ? "disabled" : "active");
}
