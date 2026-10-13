import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { InboxIcon, SendIcon, UserRoundIcon } from "lucide-react";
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
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/", label: "nav.inbox", icon: InboxIcon },
  { to: "/send", label: "nav.send", icon: SendIcon },
  { to: "/me", label: "nav.me", icon: UserRoundIcon },
] as const;

export default function ClientLayout() {
  const [status, setStatus] = useState<ClientStatus>("loading");
  const [device, setDevice] = useState<ApiMe | null>(null);
  const [error, setError] = useState("");
  const [unread, setUnread] = useState(0);
  const location = useLocation();
  const { t } = useI18n();

  const refreshDevice = useCallback(async () => {
    if (!getDeviceSecret()) {
      setDevice(null);
      setStatus("unsubscribed");
      return;
    }
    try {
      const data = await apiMe<{ device: ApiMe }>("");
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
      <main
        className="mx-auto w-full max-w-lg px-4"
        style={{
          paddingTop: "max(1rem, env(safe-area-inset-top))",
          paddingBottom: "calc(5rem + env(safe-area-inset-bottom))",
        }}
      >
        <Outlet context={context} />
      </main>
      <nav
        className="fixed inset-x-0 bottom-0 z-50 border-t bg-background/90 backdrop-blur"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div className="mx-auto flex max-w-lg">
          {TABS.map(({ to, label, icon: Icon }) => {
            // Message details belong to the Inbox tab.
            const active =
              to === "/"
                ? location.pathname === "/" || location.pathname.startsWith("/messages/")
                : location.pathname.startsWith(to);
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors",
                  active ? "text-foreground" : "text-muted-foreground"
                )}
              >
                <span className="relative">
                  <Icon className="size-6" />
                  {to === "/" && status === "ready" && unread > 0 && (
                    <span className="absolute -top-1.5 -right-3 min-w-5 rounded-full bg-destructive px-1 text-center text-[0.65rem] leading-5 text-white">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </span>
                {t(label)}
              </Link>
            );
          })}
        </div>
      </nav>
    </>
  );
}
