import { useCallback, useEffect, useMemo, useRef, useReducer, useState, useSyncExternalStore } from "react";
import { Outlet } from "react-router";
import { SplashScreen } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { ApiError, apiMe, claimThisDevice, getDeviceSecret } from "@/lib/api";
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
  syncRegistration,
} from "@/lib/push";
import type { ApiMe } from "@/lib/types";
import { mayRecover, reconcileSubscription, transientFailure, type DeviceSnapshot } from "@/lib/push-recovery";
import { recordPushEvent } from "@/lib/push-diagnostics";
import { storageKey } from "@/lib/storage";

const RETRY_DELAYS = [5_000, 30_000, 120_000];

export default function ClientLayout() {
  const [access, dispatch] = useReducer(accessReducer, initialAccess);
  const { device, error } = access;
  const status = accessStatus(access);
  const [unread, setUnread] = useState(0);
  const [requests] = useState(() => new ClientRequests(setUnread));
  const revision = useSyncExternalStore(requests.subscribe, requests.getSnapshot, requests.getSnapshot);
  const initialized = useRef(false);
  const [retry, setRetry] = useState<{ attempt: number; current: () => boolean; due: number } | null>(null);
  const { t } = useI18n();

  const refreshDevice = useCallback(async (inboxDenied = false, attempt = 0): Promise<void> => {
    setRetry(null);
    const request = requests.beginAccess();
    dispatch({ type: "checking" });
    let checkingDevice = false;
    let secret = "";
    let recovering = attempt > 0;
    const missing = (temporary = false) => {
      if (temporary && attempt < RETRY_DELAYS.length) {
        setRetry({ attempt: attempt + 1, current: () => request.current() && secret === getDeviceSecret(), due: Date.now() + RETRY_DELAYS[attempt] });
      }
      initialized.current = false;
      request.confirm(null);
      dispatch({ type: "missing" });
      setUnread(0);
    };
    try {
      if (!initialized.current && !recovering) {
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
          recovering = true;
        }
      }
      secret = getDeviceSecret();
      if (!secret) return missing();
      const current = () => request.current() && secret === getDeviceSecret();
      checkingDevice = true;
      const data = await apiMe<DeviceSnapshot & { needsActivation?: boolean }>("");
      if (current() && data.needsActivation && data.device.account?.owner === "you")
        await claimThisDevice(false, data.device);
      const verified = await reconcileSubscription(data, recovering, current);
      if (!request.current()) return;
      if (secret !== getDeviceSecret()) {
        void refreshDevice();
        return;
      }
      if (!verified || verified === "retry") return missing(verified === "retry");
      // Cache repair must not block a verified inbox if storage is full.
      void syncRegistration(verified, current).catch(() => {});
      initialized.current = true;
      request.confirm(verified);
      const next = accessReducer(initialAccess, { type: "confirmed", device: verified, denied: inboxDenied });
      if (accessStatus(next) !== "ready") setUnread(0);
      dispatch({ type: "confirmed", device: verified, denied: inboxDenied });
    } catch (err) {
      if (!request.current()) return;
      if (checkingDevice && secret !== getDeviceSecret()) {
        void refreshDevice();
        return;
      }
      if (!checkingDevice && err instanceof ApiError && err.reason === "claim_required") {
        request.confirm(null);
        dispatch({ type: "signin" });
        setUnread(0);
        return;
      }
      if (checkingDevice && recovering && transientFailure(err)) return missing(true);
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

  // Only transient failures get bounded retries. Keep manual enrollment available
  // and never call public registration from a retry, even if a PUT lost its response.
  useEffect(() => {
    if (!retry) return;
    let started = false;
    const resume = () => {
      if (started || document.visibilityState !== "visible" || navigator.onLine === false || Date.now() < retry.due) return;
      if (!retry.current() || !mayRecover()) return setRetry(null);
      started = true;
      void refreshDevice(false, retry.attempt);
    };
    const timer = window.setTimeout(resume, Math.max(0, retry.due - Date.now()));
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [retry, refreshDevice]);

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
    setRetry(null);
    requests.invalidateAccess();
    try {
      await subscribeToPush(getUserId());
    } catch (err) {
      if (!(err instanceof ApiError && err.reason === "claim_required")) throw err;
      initialized.current = false;
      dispatch({ type: "signin" });
      return;
    }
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
