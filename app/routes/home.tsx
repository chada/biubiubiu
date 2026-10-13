import { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  subscribeToPush,
  getExistingSubscription,
  getPermissionState,
  getUserId,
  getStoredGroup,
  ensureRegistration,
} from "@/lib/push";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/home";

export function meta({ matches }: Route.MetaArgs) {
  const t = metaTranslator(matches);
  return [{ title: "biubiubiu" }, { name: "description", content: t("meta.description") }];
}

const GROUPS = ["default", "vip", "beta", "admin"] as const;

type Status = "idle" | "subscribing" | "subscribed" | "error";

export default function Home() {
  const [status, setStatus] = useState<Status>("idle");
  const [permission, setPermission] = useState<string>("default");
  const [error, setError] = useState<string>("");
  const [isStandalone, setIsStandalone] = useState(false);
  const [userId, setUserId] = useState("");
  const [group, setGroup] = useState("default");
  const [subscribedGroup, setSubscribedGroup] = useState("");
  const [deviceKey, setDeviceKey] = useState("");
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    const uid = getUserId();
    setUserId(uid);
    setPermission(getPermissionState());
    setGroup(getStoredGroup());
    setIsStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
    (async () => {
      const sub = await getExistingSubscription();
      if (sub) {
        setStatus("subscribed");
        setSubscribedGroup(getStoredGroup());
        const result = await ensureRegistration(uid);
        if (result) {
          setDeviceKey(result.deviceKey);
          setPending(result.pending);
        }
      }
    })();
  }, []);

  const handleSubscribe = useCallback(async () => {
    setStatus("subscribing");
    setError("");
    try {
      const result = await subscribeToPush(userId, group);
      setDeviceKey(result.deviceKey);
      setPending(result.pending);
      setStatus("subscribed");
      setPermission("granted");
      setSubscribedGroup(group);
    } catch (err) {
      setStatus("error");
      setError(t.error(err, "home.subscribeFailed"));
    }
  }, [userId, group, t]);

  const copyDeviceKey = useCallback(async () => {
    if (!deviceKey) return;
    await navigator.clipboard.writeText(deviceKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [deviceKey]);

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-b from-background to-muted/30">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">biubiubiu</CardTitle>
          <CardDescription>{t("home.tagline")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("home.userId")}</span>
              <code className="text-xs font-mono truncate max-w-[200px]">{userId || "..."}</code>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("home.permission")}</span>
              <Badge
                variant={
                  permission === "granted"
                    ? "default"
                    : permission === "denied"
                      ? "destructive"
                      : "secondary"
                }
              >
                {permission === "granted" || permission === "denied"
                  ? t(`home.permission.${permission}`)
                  : t("home.permission.default")}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("home.standalone")}</span>
              <Badge variant={isStandalone ? "default" : "secondary"}>
                {isStandalone ? t("common.yes") : t("common.no")}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("home.subscription")}</span>
              <Badge variant={status === "subscribed" ? "default" : "secondary"}>
                {status === "subscribed" ? t("home.subscription.active") : t("home.subscription.none")}
              </Badge>
            </div>
            {subscribedGroup && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">{t("home.group")}</span>
                <Badge variant="outline">{subscribedGroup}</Badge>
              </div>
            )}
            {deviceKey && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground shrink-0">{t("home.deviceKey")}</span>
                <div className="flex items-center gap-2 min-w-0">
                  <code className="text-xs font-mono truncate">{deviceKey}</code>
                  <Button variant="outline" size="sm" onClick={copyDeviceKey}>
                    {copied ? t("common.copied") : t("common.copy")}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {!isStandalone && (
            <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
              <strong>{t("home.iosTitle")}</strong>
              <br />
              {t("home.iosHint")}
            </div>
          )}

          {status !== "subscribed" && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-sm text-muted-foreground">{t("home.receiveGroup")}</label>
                <Select value={group} onValueChange={(value) => value && setGroup(value)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GROUPS.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                onClick={handleSubscribe}
                disabled={status === "subscribing" || permission === "denied"}
                className="w-full"
                size="lg"
              >
                {status === "subscribing"
                  ? t("home.subscribing")
                  : permission === "denied"
                    ? t("home.permissionDenied")
                    : t("home.enable")}
              </Button>
            </div>
          )}

          {status === "subscribed" && deviceKey && pending && (
            <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400 space-y-1">
              <p className="font-medium">{t("home.pendingTitle")}</p>
              <p>{t("home.pendingHint")}</p>
            </div>
          )}

          {status === "subscribed" && deviceKey && !pending && (
            <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm text-green-700 dark:text-green-400 space-y-3">
              <p className="font-medium">{t("home.subscribed")}</p>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">{t("home.howGet")}</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl {origin}/{deviceKey}/{t("home.exampleTitle")}/{t("home.exampleBody")}
                </code>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">{t("home.howJson")}</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl -X POST {origin}/api/send {"\\"}<br />
                  {"  "}-H "Authorization: Bearer &lt;MASTER_KEY&gt;" {"\\"}<br />
                  {"  "}-H "Content-Type: application/json" {"\\"}<br />
                  {"  "}-d {'\'{"title":"Hi","body":"Hello!"}\''}
                </code>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">{t("home.howDevices")}</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl -H "Authorization: Bearer &lt;MASTER_KEY&gt;" {origin}/api/devices
                </code>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
