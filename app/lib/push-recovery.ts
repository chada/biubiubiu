import { ApiError, apiMe } from "./api";
import { I18nError } from "./i18n";
import { deviceApproval } from "./device-approval";
import { createBrowserSubscription, getDeviceKey, getExistingSubscription, getPermissionState, matchesRegistration } from "./push";
import { recordPushEvent } from "./push-diagnostics";
import { subscriptionHash } from "./subscription";
import type { ApiMe } from "./types";

export interface DeviceSnapshot { device: ApiMe; subscriptionHash?: string }

function httpStatus(error: unknown) {
  if (error instanceof ApiError) return error.status;
  // A gateway may send HTML or an empty body instead of an API error.
  if (error instanceof I18nError && error.key === "common.requestFailed") return Number(error.params?.status);
}

export function transientFailure(error: unknown) {
  const status = httpStatus(error);
  if (status) return status === 408 || status === 429 || status >= 500;
  return error instanceof TypeError || (error instanceof DOMException && error.name === "NetworkError");
}

async function deliveryInfo(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Incomplete subscription");
  return { endpoint, keys, hash: await subscriptionHash(endpoint, keys.p256dh, keys.auth) };
}

async function repairSubscription(
  subscription: PushSubscription, previousHash: string, current: () => boolean, recovery = false,
) {
  const { endpoint, keys, hash } = await deliveryInfo(subscription);
  if (hash === previousHash || !current()) return;
  await apiMe("/subscription", {
    method: "PUT",
    body: JSON.stringify({ endpoint, keys, previousHash, recovery: recovery || undefined }),
  });
}

export function mayRecover() {
  const permission = getPermissionState();
  if (permission !== "granted") recordPushEvent(`permission-${permission}`);
  return permission === "granted" && Boolean(getDeviceKey());
}

// A competing worker may have committed the same subscription first. Confirm
// against fresh browser and server state, including approval and account gates.
async function verifyRecovery(device: ApiMe, current: () => boolean) {
  const snapshot = await apiMe<DeviceSnapshot>("");
  if (!current() || snapshot.device.id !== device.id || deviceApproval(snapshot.device) !== "active") return null;
  const browser = await getExistingSubscription();
  if (!browser || (await deliveryInfo(browser)).hash !== snapshot.subscriptionHash) return null;
  return snapshot.device;
}

export async function reconcileSubscription(
  { device, subscriptionHash: hash }: DeviceSnapshot, recovering: boolean, current: () => boolean,
): Promise<ApiMe | "retry" | null> {
  if (!hash || !current()) return recovering ? null : device;
  const existing = await getExistingSubscription().catch(() => undefined);
  if (existing === undefined || !current()) return recovering ? "retry" : device;
  if (existing && !recovering) {
    // Keep ordinary rotation independent of inbox availability.
    void repairSubscription(existing, hash, current).catch(async err => {
      if (!current()) return;
      if (httpStatus(err) === 409 && await verifyRecovery(device, current).catch(() => null)) return;
      if (current()) recordPushEvent("sync-failed");
    });
    return device;
  }

  if (!recovering) recordPushEvent("subscription-missing");
  const eligible = () => current() && mayRecover() && matchesRegistration(device);
  if (deviceApproval(device) !== "active" || !eligible()) return null;
  let subscription = existing;
  try {
    subscription ??= await createBrowserSubscription(eligible);
    if (!eligible()) return null;
    try {
      await repairSubscription(subscription, hash, eligible, true);
    } catch (error) {
      if (httpStatus(error) !== 409) throw error;
    }
    if (!eligible()) return null;
    const confirmed = await verifyRecovery(device, eligible);
    if (!eligible()) return null;
    recordPushEvent(confirmed ? "recovered" : "sync-failed");
    return confirmed;
  } catch (err) {
    if (!eligible()) return null;
    const rejected = subscription && httpStatus(err) === 401;
    recordPushEvent(rejected ? "device-rejected" : subscription ? "sync-failed" : "subscribe-failed");
    const interrupted = !subscription && err instanceof DOMException && err.name === "AbortError";
    return interrupted || transientFailure(err) ? "retry" : null;
  }
}
