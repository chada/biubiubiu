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
import type { Route } from "./+types/home";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "PWA Push" },
    { name: "description", content: "Self-hosted push notifications for scripts and alerts" },
  ];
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
  const [copied, setCopied] = useState(false);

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
        const key = await ensureRegistration(uid);
        if (key) setDeviceKey(key);
      }
    })();
  }, []);

  const handleSubscribe = useCallback(async () => {
    setStatus("subscribing");
    setError("");
    try {
      const { deviceKey: key } = await subscribeToPush(userId, group);
      setDeviceKey(key);
      setStatus("subscribed");
      setPermission("granted");
      setSubscribedGroup(group);
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "订阅失败");
    }
  }, [userId, group]);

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
          <CardTitle className="text-2xl">PWA Push</CardTitle>
          <CardDescription>自建推送服务 · 脚本告警直达手机</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">User ID</span>
              <code className="text-xs font-mono truncate max-w-[200px]">{userId || "..."}</code>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Permission</span>
              <Badge
                variant={
                  permission === "granted"
                    ? "default"
                    : permission === "denied"
                      ? "destructive"
                      : "secondary"
                }
              >
                {permission}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Standalone PWA</span>
              <Badge variant={isStandalone ? "default" : "secondary"}>
                {isStandalone ? "Yes" : "No"}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Subscription</span>
              <Badge variant={status === "subscribed" ? "default" : "secondary"}>
                {status === "subscribed" ? "Active" : "None"}
              </Badge>
            </div>
            {subscribedGroup && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Group</span>
                <Badge variant="outline">{subscribedGroup}</Badge>
              </div>
            )}
            {deviceKey && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground shrink-0">Device Key</span>
                <div className="flex items-center gap-2 min-w-0">
                  <code className="text-xs font-mono truncate">{deviceKey}</code>
                  <Button variant="outline" size="sm" onClick={copyDeviceKey}>
                    {copied ? "已复制" : "复制"}
                  </Button>
                </div>
              </div>
            )}
          </div>

          {!isStandalone && (
            <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
              <strong>iOS 需要先添加到主屏幕。</strong>
              <br />
              点分享 → 添加到主屏幕，然后从主屏幕打开本应用。
            </div>
          )}

          {status !== "subscribed" && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-sm text-muted-foreground">接收分组</label>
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
                  ? "订阅中..."
                  : permission === "denied"
                    ? "权限被拒绝"
                    : "启用通知"}
              </Button>
            </div>
          )}

          {status === "subscribed" && deviceKey && (
            <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm text-green-700 dark:text-green-400 space-y-3">
              <p className="font-medium">已订阅！用以下方式发送通知：</p>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">极简 GET（Bark 风格）：</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl {origin}/{deviceKey}/标题/内容
                </code>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">JSON 接口（需主密钥，可群发）：</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl -X POST {origin}/api/send {"\\"}<br />
                  {"  "}-H "Authorization: Bearer &lt;MASTER_KEY&gt;" {"\\"}<br />
                  {"  "}-H "Content-Type: application/json" {"\\"}<br />
                  {"  "}-d {'\'{"title":"Hi","body":"Hello!"}\''}
                </code>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">查看设备列表：</p>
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
