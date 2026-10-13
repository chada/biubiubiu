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
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/send";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("send.title")} - biubiubiu` }];
}

const GROUPS = ["default", "vip", "beta", "admin"] as const;
const LEVELS = [
  { value: "active", label: "send.level.active" },
  { value: "passive", label: "send.level.passive" },
  { value: "timeSensitive", label: "send.level.timeSensitive" },
  { value: "critical", label: "send.level.critical" },
] as const;
const URL_PRESETS = [
  { label: "nav.home", value: "/" },
  { label: "nav.messages", value: "/messages" },
  { label: "nav.activity", value: "/activity" },
  { label: "nav.settings", value: "/settings" },
] as const;

type TargetMode = "all" | "group" | "devices";

function SendConsole() {
  const { t } = useI18n();
  const [title, setTitle] = useState(() => t("send.defaultTitle"));
  const [subtitle, setSubtitle] = useState("");
  const [body, setBody] = useState(() => t("send.defaultBody"));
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
        setResult(t("send.scheduled", { time: scheduleAt, id: data.id ?? "" }));
      } else {
        setResult(
          t("send.result", {
            sent: data.sent ?? 0,
            failed: data.failed ?? 0,
            skipped: data.skipped ?? 0,
            total: data.total ?? 0,
          })
        );
      }
      loadDevices();
    } catch (err) {
      setError(t.error(err, "send.failed"));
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
    t,
  ]);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-6">
      <h1 className="text-2xl font-bold">{t("send.title")}</h1>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("send.content.title")}</CardTitle>
            <CardDescription>{t("send.content.description")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.field.title")}</label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.field.subtitle")}</label>
              <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.field.body")}</label>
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
              {t("send.field.markdown")}
            </label>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.field.url")}</label>
              <Select value={url} onValueChange={(value) => value && setUrl(value)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {URL_PRESETS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {t(p.label)} ({p.value})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t("send.field.customUrl")} className="text-xs" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("send.options.title")}</CardTitle>
            <CardDescription>{t("send.options.description")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1.5">
                <label className="text-sm font-medium">{t("send.field.group")}</label>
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
              <div className="col-span-2 space-y-1.5">
                <label className="text-sm font-medium">{t("send.field.level")}</label>
                <Select value={level} onValueChange={(value) => value && setLevel(value)}>
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {(value: string) => {
                        const match = LEVELS.find((lvl) => lvl.value === value);
                        return match ? t(match.label) : value;
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {LEVELS.map((lvl) => (
                      <SelectItem key={lvl.value} value={lvl.value}>
                        {t(lvl.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">{t("send.field.badge")}</label>
                <Input
                  inputMode="numeric"
                  value={badge}
                  onChange={(e) => setBadge(e.target.value)}
                  placeholder={t("send.field.badgePlaceholder")}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium">{t("send.field.ttl")}</label>
                <Input
                  inputMode="numeric"
                  value={ttl}
                  onChange={(e) => setTtl(e.target.value)}
                  placeholder={t("send.field.ttlPlaceholder")}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.field.notifId")}</label>
              <Input value={notifId} onChange={(e) => setNotifId(e.target.value)} placeholder={t("send.field.notifIdPlaceholder")} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.field.schedule")}</label>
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
          <CardTitle className="text-base">{t("send.target.title")}</CardTitle>
          <CardDescription>{t("send.target.description")}</CardDescription>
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
                {t(`send.target.${mode}`)}
              </Button>
            ))}
          </div>

          {targetMode === "group" && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("send.target.group.label")}</label>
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
                <p className="text-sm text-muted-foreground">{t("send.noDevices")}</p>
              ) : (
                devices.map((device) => (
                  <label key={device.id} className="flex items-center justify-between border rounded-md p-2 text-sm">
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedKeys.includes(device.deviceKey)}
                        onChange={() => toggleDevice(device.deviceKey)}
                      />
                      <span className="truncate">{device.name || device.platform || t("common.device")}</span>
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
            {sending ? t("send.sending") : scheduleAt ? t("send.schedule") : t("send.send")}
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
