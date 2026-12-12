import { useCallback, useEffect, useMemo, useRef, useReducer, useState, useSyncExternalStore } from "react";
import { Outlet } from "react-router";
import { SplashScreen } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import type { ClientContext } from "@/lib/client";
import { accessReducer, accessStatus, initialAccess } from "@/lib/client-access";
import { ClientRequests } from "@/lib/client-requests";
import { I18nError, useI18n } from "@/lib/i18n";
import {
  ensureRegistration,
  getExistingSubscription,
  getUserId,
  isPushSupported,
  subscribeToPush,
  syncAppBadge,
} from "@/lib/push";
import type { ApiMe } from "@/lib/types";
import { mayRecover, reconcileSubscription } from "@/lib/push-recovery";
import { recordPushEvent } from "@/lib/push-diagnostics";
import { storageKey } from "@/lib/storage";

export default function ClientLayout() {
  const [access, dispatch] = useReducer(accessReducer, initialAccess);
  const { device, error } = access;
  const status = accessStatus(access);
  const [unread, setUnread] = useState(0);
  const [requests] = useState(() => new ClientRequests(setUnread));
  const revision = useSyncExternalStore(requests.subscribe, requests.getSnapshot, requests.getSnapshot);
  const initialized = useRef(false);
  const { t } = useI18n();

  const refreshDevice = useCallback(async (inboxDenied = false): Promise<void> => {
    const request = requests.beginAccess();
    dispatch({ type: "checking" });
    let checkingDevice = false;
    let secret = "";
    const missing = () => {
      initialized.current = false;
      request.confirm(null);
      dispatch({ type: "missing" });
      setUnread(0);
    };
    try {
      let absentAtStartup = false;
      if (!initialized.current) {
        if (!isPushSupported()) return missing();
        const existing = await getExistingSubscription();
        if (!request.current()) return;
        if (existing) {
          await ensureRegistration(getUserId(), existing);
          if (!request.current()) return;
          if (!getDeviceSecret()) throw new I18nError("push.registerFailed");
        } else {
          if (!getDeviceSecret()) return missing();
          recordPushEvent("subscription-missing");
          if (!mayRecover()) return missing();
          absentAtStartup = true;
        }
      }
      secret = getDeviceSecret();
      if (!secret) return missing();
      const current = () => request.current() && secret === getDeviceSecret();
      checkingDevice = true;
      const data = await apiMe<{ device: ApiMe; subscriptionHash?: string }>("");
      const usable = await reconcileSubscription(data.device, data.subscriptionHash, absentAtStartup, current);
      if (!request.current()) return;
      if (secret !== getDeviceSecret()) {
        void refreshDevice();
        return;
      }
      if (!usable) return missing();
      initialized.current = true;
      request.confirm(data.device);
      const next = accessReducer(initialAccess, { type: "confirmed", device: data.device, denied: inboxDenied });
      if (accessStatus(next) !== "ready") setUnread(0);
      dispatch({ type: "confirmed", device: data.device, denied: inboxDenied });
    } catch (err) {
      if (!request.current()) return;
      if (checkingDevice && secret !== getDeviceSecret()) {
        void refreshDevice();
        return;
      }
      if (checkingDevice && err instanceof ApiError && err.status === 401 && !err.reason) {
        recordPushEvent("device-rejected");
        missing();
      } else {
        dispatch({ type: "failed", error: t.error(err, "common.loadFailed") });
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
      dispatch({ type: "denied", signedOut: true });
      return true;
    }
    if (err.status === 403 && err.reason === "claim_required") {
      requests.invalidateAccess();
      setUnread(0);
      dispatch({ type: "denied" });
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
    void apiMe<{ unread: number }>("/summary").then((summary) => {
      if (active) request.unread(summary.unread);
    }).catch((err: unknown) => {
      if (active && request.current() && !handleAccessError(err)) dispatch({ type: "failed", error: t.error(err, "common.loadFailed") });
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
    await subscribeToPush(getUserId());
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
        {error && (status === "ready" || status === "pending" || status === "disabled") && (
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
