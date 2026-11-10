import { describe, expect, it } from "vitest";
import { accessReducer, accessStatus, initialAccess, type AccessEvent, type ClientAccess } from "../../app/lib/client-access";
import { deviceApproval } from "../../app/lib/device-approval";
import type { ApiMe } from "../../app/lib/types";

const device: ApiMe = { id: "phone", name: "Phone", deviceKey: "key", pending: false, approval: "active", group: "default", groups: [], mutedGroups: [], platform: "test", createdAt: 1, lastSeenAt: null };
const ready = accessReducer(initialAccess, { type: "confirmed", device });
const locked = accessReducer(ready, { type: "denied", signedOut: true });

const transitions: Array<[string, ClientAccess, AccessEvent, string]> = [
  ["initial failure", initialAccess, { type: "failed", error: "offline" }, "error"],
  ["no subscription", initialAccess, { type: "missing" }, "unsubscribed"],
  ["registration retry", { ...initialAccess, error: "offline" }, { type: "confirmed", device }, "ready"],
  ["same identity refresh", ready, { type: "checking" }, "ready"],
  ["refresh failure", ready, { type: "failed", error: "offline" }, "ready"],
  ["device rejected", ready, { type: "missing" }, "unsubscribed"],
  ["account rejected", ready, { type: "denied", signedOut: true }, "locked"],
  ["ownership rejected", ready, { type: "denied" }, "locked"],
  ["failed signout verification", locked, { type: "failed", error: "offline" }, "locked"],
  ["owner restored", locked, { type: "confirmed", device }, "ready"],
  ["pending", ready, { type: "confirmed", device: { ...device, approval: "pending" } }, "pending"],
  ["admin disabled", ready, { type: "confirmed", device: { ...device, approval: "disabled" } }, "disabled"],
  ["signed out despite malformed owner", ready, { type: "confirmed", device: { ...device, account: { signedIn: false, owner: "you" } } }, "locked"],
  ["other owner", ready, { type: "confirmed", device: { ...device, account: { signedIn: true, owner: "other", userId: "b" } } }, "locked"],
];

describe("client access transition contract", () => {
  it.each(transitions)("%s", (_name, before, event, status) => {
    const after = accessReducer(before, event);
    expect(accessStatus(after)).toBe(status);
    if (status === "ready") {
      expect(after.device).not.toBeNull();
      expect(deviceApproval(after.device!)).toBe("active");
      expect(after.denied).toBe(false);
      if (after.device?.account) expect(after.device.account).toMatchObject({ signedIn: true, owner: "you" });
    }
    if (["loading", "unsubscribed", "error"].includes(status)) expect(after.device).toBeNull();
  });

  it("clears identity and old failure on signout/device loss or authoritative replacement", () => {
    const account = { signedIn: true, owner: "you" as const, email: "a@test", userId: "a" };
    let state = accessReducer(initialAccess, { type: "confirmed", device: { ...device, account } });
    state = accessReducer(state, { type: "denied", signedOut: true });
    expect(state.device?.account).toEqual({ signedIn: false, owner: "other" });
    state = accessReducer(state, { type: "failed", error: "offline" });
    state = accessReducer(state, { type: "confirmed", device: { ...device, account: { ...account, userId: "b", email: "b@test" } } });
    expect(state.error).toBe("");
    expect(state.device?.account?.userId).toBe("b");
    expect(accessReducer(state, { type: "missing" }).device).toBeNull();
  });

  it.each([
    [{ pending: false }, "active"], [{ pending: true }, "pending"],
    [{ pending: false, disabled: true }, "disabled"],
    [{ pending: true, approval: "disabled" as const }, "disabled"],
    [{ pending: true, approval: "active" as const }, "active"],
  ])("reads explicit approval first and legacy fields when absent: %j", (input, expected) => {
    expect(deviceApproval(input)).toBe(expected);
  });
});
