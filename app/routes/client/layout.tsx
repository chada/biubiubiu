import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Outlet } from "react-router";
import { SplashScreen } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import type { ClientContext, ClientStatus } from "@/lib/client";
import { ClientRequests } from "@/lib/client-requests";
import { I18nError, useI18n } from "@/lib/i18n";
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
import { storageKey } from "@/lib/storage";

export default function ClientLayout() {
  const [status, setStatus] = useState<ClientStatus>("loading");
  const [device, setDevice] = useState<ApiMe | null>(null);
  const [error, setError] = useState("");
  const [unread, setUnread] = useState(0);
  const [requests] = useState(() => new ClientRequests(setUnread));
  const revision = useSyncExternalStore(requests.subscribe, requests.getSnapshot, requests.getSnapshot);
  const initialized = useRef(false);
  const { t } = useI18n();

  const refreshDevice = useCallback(async (inboxDenied = false): Promise<void> => {
    const request = requests.beginAccess();
    let checkingDevice = false;
    let secret = "";
    try {
      if (!initialized.current) {
        if (!isPushSupported() || !(await getExistingSubscription())) {
          if (request.current()) {
            request.confirm(null);
            setDevice(null);
            setUnread(0);
            setStatus("unsubscribed");
          }
          return;
        }
        if (!request.current()) return;
        const registration = await ensureRegistration(getUserId());
        if (!request.current()) return;
        if (registration === null) {
          // ensureRegistration returns null only when the browser subscription vanished.
          request.confirm(null);
          setDevice(null);
          setUnread(0);
          setStatus("unsubscribed");
          return;
        }
        if (!getDeviceSecret()) throw new I18nError("push.registerFailed");
        initialized.current = true;
      }
      secret = getDeviceSecret();
      if (!secret) {
        request.confirm(null);
        setDevice(null);
        setUnread(0);
        setStatus("unsubscribed");
        return;
      }
      checkingDevice = true;
      const data = await apiMe<{ device: ApiMe }>("");
      if (!request.current()) return;
      if (secret !== getDeviceSecret()) {
        void refreshDevice();
        return;
      }
      request.confirm(data.device);
      // Accounts mode: the inbox opens only for this device's signed-in owner.
      if (inboxDenied || (data.device.account && data.device.account.owner !== "you")) {
        setDevice(data.device);
        setStatus("locked");
        setUnread(0);
        setError("");
        return;
      }
      if (data.device.pending) setUnread(0);
      setDevice(data.device);
      setStatus(data.device.pending ? "pending" : "ready");
      setError("");
    } catch (err) {
      if (!request.current()) return;
      if (checkingDevice && secret !== getDeviceSecret()) {
        void refreshDevice();
        return;
      }
      if (checkingDevice && err instanceof ApiError && err.status === 401 && !err.reason) {
        request.confirm(null);
        // Only /api/me is device-only; an inbox 401 can instead mean an expired account session.
        setDevice(null);
        setUnread(0);
        setStatus("unsubscribed");
      } else {
        setError(t.error(err, "common.loadFailed"));
        setStatus((prev) => (prev === "loading" || prev === "unsubscribed" ? "error" : prev));
      }
    } finally {
      request.finish();
    }
  }, [requests, t]);

  const handleAccessError = useCallback((err: unknown) => {
    if (!(err instanceof ApiError)) return false;
    if (err.status === 401 && err.reason === "sign_in_required") {
      requests.invalidateAccess();
      setUnread(0);
      setDevice((prev) => prev && ({ ...prev, account: {
        signedIn: false,
        owner: prev.account?.owner === "none" ? "none" : "other",
      } }));
      setStatus("locked");
      setError("");
      return true;
    }
    if (err.status === 403 && err.reason === "claim_required") {
      requests.invalidateAccess();
      setUnread(0);
      setStatus("locked");
      setError("");
      // A gate error proves access was lost, not which account now owns the session.
      // Keep inbox access locked until rechecked; never synthesize a transfer identity.
      void refreshDevice(true);
      return true;
    }
    if (err.status === 401) {
      void refreshDevice();
      return true;
    }
    return false;
  }, [requests, refreshDevice]);

  // The unread query shares its invalidation barrier with every inbox/detail mutation.
  useEffect(() => {
    if (status !== "ready" || requests.blocked) return;
    const request = requests.read(true);
    let active = true;
    void apiMe<ApiMessageList>("/messages?limit=1").then((list) => {
      if (active) request.unread(list.unread);
    }).catch((err: unknown) => {
      if (active && request.current() && !handleAccessError(err)) setError(t.error(err, "common.loadFailed"));
    });
    return () => { active = false; };
  }, [status, revision, requests, handleAccessError, t]);

  useEffect(() => {
    void refreshDevice();
    return () => requests.invalidateAccess();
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
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey("device-secret")) void refreshDevice();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refreshDevice]);

  useEffect(() => {
    if (status === "ready") syncAppBadge(unread);
  }, [status, unread]);

  const subscribe = useCallback(async () => {
    requests.invalidateAccess();
    await subscribeToPush(getUserId(), getStoredGroup());
    initialized.current = true;
    await refreshDevice();
  }, [requests, refreshDevice]);

  const updateDevice = useCallback((_next: ApiMe) => {
    // A metadata PATCH response may be older than the current account snapshot.
    // Re-read it without treating a name/group update as an identity change.
    void refreshDevice();
  }, [refreshDevice]);

  const context = useMemo<ClientContext>(
    () => ({ status, device, error, unread, requests, revision, handleAccessError, setDevice: updateDevice, refreshDevice, subscribe }),
    [status, device, error, unread, requests, revision, handleAccessError, updateDevice, refreshDevice, subscribe]
  );

  return (
    <>
      {status === "loading" && <SplashScreen label={t("common.loading")} />}
      <main
        className="mx-auto w-full max-w-lg px-4"
        style={{
          paddingTop: "var(--top-edge)",
          paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
        }}
      >
        {error && (status === "ready" || status === "pending") && (
          <div role="alert" className="mb-4 space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button variant="outline" onClick={() => refreshDevice()}>{t("common.retry")}</Button>
          </div>
        )}
        <Outlet context={context} />
      </main>
    </>
  );
}
