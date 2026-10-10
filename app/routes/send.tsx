import { useCallback, useEffect, useState } from "react";
import { MasterKeyGate } from "@/components/master-key-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import type { ApiDevice } from "@/lib/types";
import type { Route } from "./+types/send";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Send Push - PWA Push" }];
}

const GROUPS = ["default", "vip", "beta", "admin"] as const;
const URL_PRESETS = [
  { label: "Home", value: "/" },
  { label: "Messages", value: "/messages" },
  { label: "Activity", value: "/activity" },
  { label: "Settings", value: "/settings" },
];

type TargetMode = "all" | "group" | "devices";

function SendConsole() {
  const [title, setTitle] = useState("Test Notification");
  const [subtitle, setSubtitle] = useState("");
  const [body, setBody] = useState("Hello from PWA Push!");
  const [markdown, setMarkdown] = useState(false);
  const [url, setUrl] = useState("/");
  const [group, setGroup] = useState("default");
  const [badge, setBadge] = useState("");
  const [notifId, setNotifId] = useState("");
  const [ttl, setTtl] = useState("");
  const [level, setLevel] = useState("active");
  const [scheduleAt, setScheduleAt] = useState("");
  const [targetMode, setTargetMode] = useState<TargetMode>("all");
  const [toGroup, setToGroup] = useState("default");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");

  const loadDevices = useCallback(async () => {
    try {
      const data = await apiJson<{ devices: ApiDevice[] }>("/api/devices");
      setDevices(data.devices);
    } catch {
      /* the devices list is only needed for device targeting */
    }
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  const toggleDevice = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSend = useCallback(async () => {
    setSending(true);
    setResult("");
    setError("");
    try {
      const payload: Record<string, unknown> = { title, body };
      if (subtitle) payload.subtitle = subtitle;
      if (markdown) payload.markdown = true;
      if (url) payload.url = url;
      if (group) payload.group = group;
      if (badge !== "") payload.badge = Number(badge);
      if (notifId) payload.id = notifId;
      if (ttl !== "") payload.ttl = Number(ttl);
      if (level !== "active") payload.level = level;
      if (scheduleAt) payload.scheduledAt = new Date(scheduleAt).toISOString();
      if (targetMode === "group") payload.toGroup = toGroup;
      if (targetMode === "devices") payload.deviceKeys = selectedKeys;

      const data = await apiJson<{
        scheduled?: boolean;
        id?: string;
        sent?: number;
        failed?: number;
        skipped?: number;
        total?: number;
      }>("/api/send", { method: "POST", body: JSON.stringify(payload) });

      if (data.scheduled) {
        setResult(`已排定：${scheduleAt}（任务 ${data.id}）`);
      } else {
        setResult(
          `sent: ${data.sent ?? 0}, failed: ${data.failed ?? 0}, skipped: ${data.skipped ?? 0}, total: ${data.total ?? 0}`
        );
      }
      loadDevices();
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败");
    }
    setSending(false);
  }, [
    title,
    subtitle,
    body,
    markdown,
    url,
    group,
    badge,
    notifId,
    ttl,
    level,
    scheduleAt,
    targetMode,
    toGroup,
    selectedKeys,
    loadDevices,
  ]);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-6">
      <h1 className="text-2xl font-bold">Send Push</h1>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">消息内容</CardTitle>
            <CardDescription>通知与消息中心显示的内容</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">标题</label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">副标题</label>
              <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">内容</label>
              <textarea
                className="w-full min-h-20 rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={markdown}
                onChange={(e) => setMarkdown(e.target.checked)}
              />
              内容为 Markdown（消息中心渲染）
            </label>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">点击跳转</label>
              <Select value={url} onValueChange={(value) => value && setUrl(value)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {URL_PRESETS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label} ({p.value})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="自定义 URL" className="text-xs" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">发送选项</CardTitle>
            <CardDescription>分组、角标、替换与定时</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-sm font-medium">消息分组</label>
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
              <div className="space-y-1.5">
                <label className="text-sm font-medium">级别（尽力而为）</label>
                <Select value={level} onValueChange={(value) => value && setLevel(value)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">active</SelectItem>
                    <SelectItem value="passive">passive</SelectItem>
                    <SelectItem value="timeSensitive">timeSensitive</SelectItem>
                    <SelectItem value="critical">critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">角标（可选）</label>
                <Input
                  inputMode="numeric"
                  value={badge}
                  onChange={(e) => setBadge(e.target.value)}
                  placeholder="0 清除"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">TTL 秒（可选）</label>
                <Input
                  inputMode="numeric"
                  value={ttl}
                  onChange={(e) => setTtl(e.target.value)}
                  placeholder="如 3600"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">通知 id（可选，相同 id 会替换）</label>
              <Input value={notifId} onChange={(e) => setNotifId(e.target.value)} placeholder="如 deploy-status" />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">定时发送（可选）</label>
              <Input
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">发送对象</CardTitle>
          <CardDescription>群组或指定设备（多设备同时接收）</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {(["all", "group", "devices"] as const).map((mode) => (
              <Button
                key={mode}
                variant={targetMode === mode ? "default" : "outline"}
                size="sm"
                onClick={() => setTargetMode(mode)}
              >
                {mode === "all" ? "全部设备" : mode === "group" ? "按分组" : "指定设备"}
              </Button>
            ))}
          </div>

          {targetMode === "group" && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium">目标分组</label>
              <Select value={toGroup} onValueChange={(value) => value && setToGroup(value)}>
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
          )}

          {targetMode === "devices" && (
            <div className="space-y-2">
              {devices.length === 0 ? (
                <p className="text-sm text-muted-foreground">暂无设备。</p>
              ) : (
                devices.map((device) => (
                  <label key={device.id} className="flex items-center justify-between border rounded-md p-2 text-sm">
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedKeys.includes(device.deviceKey)}
                        onChange={() => toggleDevice(device.deviceKey)}
                      />
                      <span className="truncate">{device.name || device.platform || "设备"}</span>
                    </span>
                    <Badge variant="outline">{device.group}</Badge>
                  </label>
                ))
              )}
            </div>
          )}

          <Button
            onClick={handleSend}
            disabled={sending || (targetMode === "devices" && selectedKeys.length === 0)}
            className="w-full"
            size="lg"
          >
            {sending ? "发送中..." : scheduleAt ? "排定发送" : "发送通知"}
          </Button>

          {result && (
            <div className="rounded-lg border bg-muted/50 p-3 text-sm font-mono">{result}</div>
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

export default function SendPage() {
  return (
    <MasterKeyGate>
      <SendConsole />
    </MasterKeyGate>
  );
}
