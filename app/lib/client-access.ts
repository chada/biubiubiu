import { deviceApproval } from "./device-approval";
import type { ApiMe } from "./types";

export type ClientStatus = "loading" | "unsubscribed" | "pending" | "disabled" | "locked" | "ready" | "error";

/** Registration facts are independent of refresh progress and account gates. */
export type ClientAccess = (
  | { kind: "unknown" | "absent" | "signin"; device: null }
  | { kind: "registered"; device: ApiMe }
) & { checking: boolean; denied: boolean; error: string };

export type AccessEvent =
  | { type: "checking" }
  | { type: "missing" }
  | { type: "signin" }
  | { type: "confirmed"; device: ApiMe; denied?: boolean }
  | { type: "denied"; signedOut?: boolean }
  | { type: "failed"; error: string };

export const initialAccess: ClientAccess = { kind: "unknown", device: null, checking: true, denied: false, error: "" };

export function accessReducer(state: ClientAccess, event: AccessEvent): ClientAccess {
  switch (event.type) {
    case "checking": return { ...state, checking: true };
    case "signin": return { device: null, error: "", kind: "signin", checking: false, denied: true };
    case "missing": return { kind: "absent", device: null, checking: false, denied: false, error: "" };
    case "confirmed": return { kind: "registered", device: event.device, checking: false, denied: Boolean(event.denied), error: "" };
    case "failed": return { ...state, checking: false, error: event.error };
    case "denied": {
      if (state.kind !== "registered") return { ...state, denied: true };
      const device = event.signedOut ? { ...state.device, account: {
        signedIn: false, owner: state.device.account?.owner === "none" ? "none" as const : "other" as const,
      } } : state.device;
      return { ...state, device, denied: true, error: "" };
    }
  }
}

/** No caller can independently set ready while retaining a missing/denied device. */
export function accessStatus(state: ClientAccess): ClientStatus {
  if (state.kind !== "registered") {
    if (state.kind === "signin") return "locked";
    if (state.error) return "error";
    return state.kind === "absent" ? "unsubscribed" : "loading";
  }
  const account = state.device.account;
  if (state.denied || (account && (!account.signedIn || account.owner !== "you"))) return "locked";
  const approval = deviceApproval(state.device);
  return approval === "active" ? "ready" : approval;
}
