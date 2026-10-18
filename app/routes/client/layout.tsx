import { useCallback, useEffect, useMemo, useState } from "react";
import { Outlet } from "react-router";
import { SplashScreen } from "@/components/brand";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import type { ClientContext, ClientStatus } from "@/lib/client";
import { useI18n } from "@/lib/i18n";
import {
  ensureRegistration,
  getExistingSubscription,
  getStoredGroup,
  getUserId,
  isPushSupported,
  subscribeToPush,
  syncAppBadge,
} from "@/lib/push";
import type { ApiMe, ApiMessageList } from "@/lib/types";

export default function ClientLayout() {
  const [status, setStatus] = useState<ClientStatus>("loading");
  const [device, setDevice] = useState<ApiMe | null>(null);
  const [error, setError] = useState("");
  const [unread, setUnread] = useState(0);
  const { t } = useI18n();

  const refreshDevice = useCallback(async () => {
    if (!getDeviceSecret()) {
      setDevice(null);
      setStatus("unsubscribed");
      return;
    }
    try {
      const data = await apiMe<{ device: ApiMe }>("");
      // Accounts mode: the inbox opens only for this device's signed-in owner.
      if (data.device.account && data.device.account.owner !== "you") {
        setDevice(data.device);
        setStatus("locked");
        setError("");
        return;
      }
      // Load the unread count before reporting "ready", so a page that marks a
      // message read right after cannot be overwritten by this older count.
      if (!data.device.pending) {
        const list = await apiMe<ApiMessageList>("/messages?limit=1");
        setUnread(list.unread);
      }
      setDevice(data.device);
      setStatus(data.device.pending ? "pending" : "ready");
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        // Unknown secret: the device was deleted. Enabling notifications again re-registers it.
        setDevice(null);
        setStatus("unsubscribed");
      } else {
        setError(t.error(err, "common.loadFailed"));
        setStatus((prev) => (prev === "loading" ? "error" : prev));
      }
    }
  }, [t]);

  useEffect(() => {
    (async () => {
      if (!isPushSupported() || !(await getExistingSubscription())) {
        setStatus("unsubscribed");
        return;
      }
      // Issues a device secret to devices registered before secrets existed.
      await ensureRegistration(getUserId());
      await refreshDevice();
    })();
    // Runs once per app load; a language switch must not re-register.
  }, []);

  // Pick up approval and new messages when the app returns to the foreground.
  useEffect(() => {
    if (status === "loading" || status === "unsubscribed") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshDevice();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [status, refreshDevice]);

  useEffect(() => {
    if (status === "ready") syncAppBadge(unread);
  }, [status, unread]);

  const subscribe = useCallback(async () => {
    await subscribeToPush(getUserId(), getStoredGroup());
    await refreshDevice();
  }, [refreshDevice]);

  const context = useMemo<ClientContext>(
    () => ({ status, device, error, unread, setUnread, setDevice, refreshDevice, subscribe }),
    [status, device, error, unread, refreshDevice, subscribe]
  );

  return (
    <>
      {status === "loading" && <SplashScreen label={t("common.loading")} />}
      {/* Covers the status bar, so content scrolls under an opaque strip rather than iOS's blur. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-x-0 top-0 z-30 bg-background"
        style={{ height: "env(safe-area-inset-top)" }}
      />
      <main
        className="mx-auto w-full max-w-lg px-4"
        style={{
          paddingTop: "max(1rem, env(safe-area-inset-top))",
          paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
        }}
      >
        <Outlet context={context} />
      </main>
    </>
  );
}
