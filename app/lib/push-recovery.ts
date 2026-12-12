import { ApiError, apiMe } from "./api";
import { deviceApproval } from "./device-approval";
import { createBrowserSubscription, getDeviceKey, getExistingSubscription, getPermissionState } from "./push";
import { recordPushEvent } from "./push-diagnostics";
import { subscriptionHash } from "./subscription";
import type { ApiMe } from "./types";

async function repairSubscription(subscription: PushSubscription, previousHash: string, current: () => boolean) {
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Incomplete subscription");
  const hash = await subscriptionHash(endpoint, keys.p256dh, keys.auth);
  if (hash === previousHash || !current()) return;
  await apiMe("/subscription", {
    method: "PUT",
    body: JSON.stringify({ endpoint, keys, previousHash }),
  });
}

export function mayRecover() {
  const permission = getPermissionState();
  if (permission !== "granted") recordPushEvent(`permission-${permission}`);
  return permission === "granted" && Boolean(getDeviceKey());
}

// Read after /me so a worker rotation during the GET cannot replay an old subscription.
// An existing subscription can sync in the background. A missing one must be
// restored before leaving onboarding, without using public enrollment.
export async function reconcileSubscription(
  device: ApiMe, hash: string | undefined, absentAtStartup: boolean, current: () => boolean,
): Promise<boolean> {
  if (!hash || !current()) return !absentAtStartup;
  const existing = await getExistingSubscription().catch(() => undefined);
  if (existing === undefined || !current()) return !absentAtStartup;
  if (existing && !absentAtStartup) {
    void repairSubscription(existing, hash, current).catch(() => {
      if (current()) recordPushEvent("sync-failed");
    });
    return true;
  }

  if (!absentAtStartup) recordPushEvent("subscription-missing");
  const eligible = () => current() && mayRecover() && device.deviceKey === getDeviceKey();
  if (deviceApproval(device) !== "active" || !eligible()) return false;
  let subscription = existing;
  try {
    // The worker may already have replaced the subscription during the device check.
    subscription ??= await createBrowserSubscription(eligible);
    if (!eligible()) return false;
    await repairSubscription(subscription, hash, eligible);
    if (!eligible()) return false;
    recordPushEvent("recovered");
    return true;
  } catch (err) {
    if (eligible()) {
      const rejected = err instanceof ApiError && err.status === 401;
      recordPushEvent(rejected ? "device-rejected" : subscription ? "sync-failed" : "subscribe-failed");
    }
    return false;
  }
}
