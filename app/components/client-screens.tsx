// What the client shows instead of the inbox: first-run onboarding, waiting for approval,
// and a load error.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CheckIcon, ClockIcon, CloudOffIcon, ShareIcon } from "lucide-react";
import { BiuLoader, BrandGlyph } from "@/components/brand";
import { ClientCorner } from "@/components/client-corner";
import { SettingsGroup, SettingsRow } from "@/components/settings-list";
import { Button } from "@/components/ui/button";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { getPermissionState, isAndroid, isIos, isPushSupported, isStandalone } from "@/lib/push";
import { cn } from "@/lib/utils";

/** How often the pending screen asks whether an admin has approved this device. */
const APPROVAL_POLL_MS = 10_000;

type Platform = "ios" | "android" | "desktop";

interface Env {
  supported: boolean;
  /** iOS outside the Home Screen app: it must be installed before it can subscribe. */
  needsInstall: boolean;
  denied: boolean;
  platform: Platform;
}

function readEnv(): Env {
  return {
    supported: isPushSupported(),
    needsInstall: isIos() && !isStandalone(),
    denied: getPermissionState() === "denied",
    platform: isIos() ? "ios" : isAndroid() ? "android" : "desktop",
  };
}

const DENIED_HELP: Record<Platform, MessageKey> = {
  ios: "onboard.deniedIos",
  android: "onboard.deniedAndroid",
  desktop: "onboard.deniedDesktop",
};

type StepState = "done" | "active" | "todo";

function Step({ n, state, title, children }: { n: number; state: StepState; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden
        className={cn(
          "grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold",
          state === "done" && "bg-primary text-primary-foreground",
          state === "active" && "bg-primary/15 text-primary ring-2 ring-primary",
          state === "todo" && "bg-muted text-muted-foreground"
        )}
      >
        {state === "done" ? <CheckIcon className="size-4" /> : n}
      </span>
      <div className={cn("min-w-0 pt-0.5", state === "todo" && "text-muted-foreground")}>
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-sm text-muted-foreground">{children}</div>}
      </div>
    </li>
  );
}

/** First run: install (iOS only), allow notifications, then the inbox offers a test push. */
export function Onboarding() {
  const { subscribe } = useClient();
  const [env, setEnv] = useState<Env | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();

  useEffect(() => setEnv(readEnv()), []);

  const enable = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      await subscribe();
    } catch (err) {
      setError(t.error(err, "home.subscribeFailed"));
      if (getPermissionState() === "denied") setEnv((prev) => prev && { ...prev, denied: true });
    }
    setBusy(false);
  }, [subscribe, t]);

  // After the user changes the setting: subscribe if it is no longer blocked.
  const tryAgain = useCallback(() => {
    if (getPermissionState() === "denied") {
      setError(t("onboard.stillBlocked"));
      return;
    }
    setEnv((prev) => prev && { ...prev, denied: false });
    enable();
  }, [enable, t]);

  if (!env) return null;

  const allowState: StepState = env.needsInstall ? "todo" : "active";
  let n = 0;

  return (
    <div className="flex flex-col gap-8" style={FULL_HEIGHT}>
      <div>
        <ClientCorner />
        <div className="space-y-2 pt-4 text-center">
          <BrandGlyph className="mx-auto h-14 w-auto" />
          <h1 className="pt-2 text-3xl font-bold tracking-tight">biubiubiu</h1>
          <p className="text-muted-foreground">{t("home.tagline")}</p>
        </div>
      </div>

      {env.supported || env.needsInstall ? (
        <ol className="space-y-5 rounded-3xl border bg-card p-5">
          {env.needsInstall && (
            <Step n={++n} state="active" title={t("onboard.stepInstall")}>
              <span className="flex items-start gap-1.5">
                <ShareIcon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {t("home.iosHint")}
              </span>
            </Step>
          )}
          <Step n={++n} state={allowState} title={t("onboard.stepAllow")}>
            {t("onboard.stepAllowBody")}
          </Step>
          <Step n={++n} state="todo" title={t("onboard.stepTest")}>
            {t("onboard.stepTestBody")}
          </Step>
        </ol>
      ) : (
        <div className="rounded-3xl border bg-card p-5 text-center">
          <p className="font-semibold">{t("home.unsupported")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("onboard.unsupportedHelp")}</p>
        </div>
      )}

      <div className="mt-auto space-y-3">
        {env.denied && !env.needsInstall && (
          <div className="rounded-2xl bg-amber-500/12 p-4 text-sm">
            <p className="font-semibold text-amber-800 dark:text-amber-300">{t("onboard.deniedTitle")}</p>
            <p className="mt-1 text-muted-foreground">{t(DENIED_HELP[env.platform])}</p>
          </div>
        )}
        {error && <p className="rounded-2xl bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}

        {env.needsInstall ? (
          <p className="text-center text-sm text-muted-foreground">{t("onboard.installFirst")}</p>
        ) : !env.supported ? null : env.denied ? (
          <Button variant="outline" className="h-14 w-full rounded-2xl text-base" onClick={tryAgain}>
            {t("onboard.tryAgain")}
          </Button>
        ) : (
          <Button className="h-14 w-full rounded-2xl text-base" disabled={busy} onClick={enable}>
            {busy ? t("home.subscribing") : t("home.enable")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Registered but not approved: shows how the admin will see this device, and keeps checking. */
export function PendingScreen() {
  const { device, refreshDevice, status } = useClient();
  const disabled = status === "disabled";
  const [checking, setChecking] = useState(false);
  const { t } = useI18n();

  const check = useCallback(async () => {
    setChecking(true);
    await refreshDevice();
    setChecking(false);
  }, [refreshDevice]);

  // The layout also re-checks when the app returns to the foreground.
  useEffect(() => {
    if (disabled) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refreshDevice();
    }, APPROVAL_POLL_MS);
    return () => clearInterval(timer);
  }, [refreshDevice, disabled]);

  const key = device?.deviceKey ?? "";

  return (
    <div className="flex flex-col gap-8" style={FULL_HEIGHT}>
      <div>
        <ClientCorner />
        <div className="space-y-2 pt-4 text-center">
          <span className="mx-auto grid size-16 place-items-center rounded-full bg-primary/10 text-primary">
            <ClockIcon className="size-8" aria-hidden />
          </span>
          <h1 className="pt-3 text-2xl font-bold tracking-tight">{t(disabled ? "devices.status.disabled" : "home.pendingTitle")}</h1>
          <p className="mx-auto max-w-sm text-muted-foreground">{t(disabled ? "home.disabledHint" : "home.pendingHint")}</p>
        </div>
      </div>

      {device && (
        <SettingsGroup header={t("pending.identify")}>
          <SettingsRow label={t("devices.name")} value={device.name || t("common.unknownDevice")} />
          {device.platform && <SettingsRow label={t("pending.platform")} value={device.platform} />}
          <SettingsRow
            label={t("me.deviceKey")}
            value={<code className="font-mono text-[13px]">{key.length > 10 ? `${key.slice(0, 4)}…${key.slice(-4)}` : key}</code>}
          />
        </SettingsGroup>
      )}

      <div className="mt-auto space-y-3">
        {!disabled && <BiuLoader label={t("pending.checking")} className="justify-center" />}
        <Button variant="outline" className="h-12 w-full rounded-2xl text-base" disabled={checking} onClick={check}>
          {t("home.checkAgain")}
        </Button>
      </div>
    </div>
  );
}

/** The device couldn't be loaded, e.g. offline. */
export function ErrorScreen() {
  const { error, refreshDevice } = useClient();
  const [retrying, setRetrying] = useState(false);
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-8" style={FULL_HEIGHT}>
      <div>
        <ClientCorner />
        <div className="space-y-2 pt-10 text-center">
          <span className="mx-auto grid size-16 place-items-center rounded-full bg-muted text-muted-foreground">
            <CloudOffIcon className="size-8" aria-hidden />
          </span>
          <h1 className="pt-3 text-2xl font-bold tracking-tight">{t("error.screenTitle")}</h1>
          <p className="mx-auto max-w-sm text-muted-foreground">{error}</p>
        </div>
      </div>
      <Button
        className="mt-auto h-14 w-full rounded-2xl text-base"
        disabled={retrying}
        onClick={async () => {
          setRetrying(true);
          await refreshDevice();
          setRetrying(false);
        }}
      >
        {retrying ? t("common.loading") : t("common.retry")}
      </Button>
    </div>
  );
}
