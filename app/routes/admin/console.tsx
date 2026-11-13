import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2Icon, ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import { BrandGlyph } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { ApiDevice, ApiGroup } from "@/lib/types";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/console";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.console")} - biubiubiu` }];
}

const LEVELS = [
  { value: "active", label: "send.level.active" },
  { value: "passive", label: "send.level.passive" },
  { value: "timeSensitive", label: "send.level.timeSensitive" },
  { value: "critical", label: "send.level.critical" },
] as const;
const URL_PRESETS = [
  { label: "nav.inbox", value: "/" },
  { label: "nav.me", value: "/me" },
  { label: "admin.nav.logs", value: "/admin/logs" },
] as const;

type TargetMode = "all" | "group" | "devices";
type Outcome =
  | { kind: "sent"; sent: number; failed: number; skipped: number; total: number }
  | { kind: "scheduled"; time: string };

/** A `datetime-local` value for a moment, in the browser's time zone. */
function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A segmented control: one choice from a few, all visible at once. */
function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full rounded-lg bg-muted p-0.5 sm:w-auto">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors sm:flex-none",
            value === option.value
              ? "bg-background text-foreground shadow-sm ring-1 ring-border"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{children}</h2>;
}

export default function Console() {
  const { t, locale } = useI18n();
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [body, setBody] = useState("");
  const [markdown, setMarkdown] = useState(false);
  const [url, setUrl] = useState("/");
  const [group, setGroup] = useState("");
  const [badge, setBadge] = useState("");
  const [notifId, setNotifId] = useState("");
  const [ttl, setTtl] = useState("");
  const [level, setLevel] = useState("active");
  const [later, setLater] = useState(false);
  const [scheduleAt, setScheduleAt] = useState("");
  const [targetMode, setTargetMode] = useState<TargetMode>("all");
  const [toGroup, setToGroup] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [devices, setDevices] = useState<ApiDevice[] | null>(null);
  const [groupList, setGroupList] = useState<ApiGroup[]>([]);
  // A failed load shows as empty lists, so these say whether the counts can be trusted.
  const [loadFailed, setLoadFailed] = useState({ devices: false, groups: false });
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState("");

  const loadDevices = useCallback(async () => {
    // Both lists land together, so the group picker starts on `default` rather than on
    // whichever group the first device happens to be in.
    const [deviceData, groupData] = await Promise.allSettled([
      apiJson<{ devices: ApiDevice[] }>("/api/devices"),
      apiJson<{ groups: ApiGroup[] }>("/api/groups"),
    ]);
    // Without the device list the page still sends; only the counts and pickers go. Without
    // the group list the picker lists only groups that have devices.
    setGroupList(groupData.status === "fulfilled" ? groupData.value.groups : []);
    setDevices(deviceData.status === "fulfilled" ? deviceData.value.devices : []);
    setLoadFailed({ devices: deviceData.status === "rejected", groups: groupData.status === "rejected" });
  }, []);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  // Disabled devices never receive pushes, so they are not offered as recipients.
  const active = useMemo(() => (devices ?? []).filter((d) => !d.disabled), [devices]);
  // A reload can drop devices the admin had ticked: only keys of devices still offered count.
  const effectiveKeys = useMemo(() => {
    const keys = new Set(active.map((d) => d.deviceKey));
    return selectedKeys.filter((k) => keys.has(k));
  }, [selectedKeys, active]);
  // Every device group the admin made, empty ones too (default first, as the endpoint sorts
  // them), with the number of active devices in it.
  const groups = useMemo(() => {
    const counts = new Map<string, number>(groupList.map((g) => [g.name, 0]));
    for (const d of active) for (const g of d.groups) counts.set(g, (counts.get(g) ?? 0) + 1);
    return [...counts];
  }, [groupList, active]);

  // The default group can be renamed or another group deleted: fall back to the first one.
  useEffect(() => {
    if (groups.length > 0 && !groups.some(([g]) => g === toGroup)) setToGroup(groups[0][0]);
  }, [groups, toGroup]);

  const recipientCount =
    targetMode === "all"
      ? active.length
      : targetMode === "group"
        ? (groups.find(([g]) => g === toGroup)?.[1] ?? 0)
        : effectiveKeys.length;

  const toggleDevice = (key: string) => {
    setSelectedKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  // Only a count from lists that actually loaded can block a send: while loading, or after a
  // failed load, the server decides who receives it.
  const countKnown =
    devices !== null && !loadFailed.devices && (targetMode !== "group" || !loadFailed.groups);

  const scheduleTime = later && scheduleAt ? new Date(scheduleAt) : null;
  const blocker: MessageKey | null = !title.trim() && !body.trim()
    ? "send.needContent"
    : targetMode === "devices" && effectiveKeys.length === 0
      ? "send.target.noneSelected"
      : targetMode === "group" && !toGroup
        ? "send.noDevices"
        : countKnown && recipientCount === 0
          ? "send.noRecipients"
          : later && !scheduleTime
            ? "send.when.pick"
            : scheduleTime && scheduleTime.getTime() <= Date.now()
              ? "send.when.past"
              : null;

  const handleSend = useCallback(async () => {
    setSending(true);
    setOutcome(null);
    setError("");
    try {
      const payload: Record<string, unknown> = { title, body };
      if (subtitle) payload.subtitle = subtitle;
      if (markdown) payload.markdown = true;
      if (url) payload.url = url;
      if (group.trim()) payload.group = group.trim();
      if (badge !== "") payload.badge = Number(badge);
      if (notifId) payload.id = notifId;
      if (ttl !== "") payload.ttl = Number(ttl);
      if (level !== "active") payload.level = level;
      if (later && scheduleAt) payload.scheduledAt = new Date(scheduleAt).toISOString();
      if (targetMode === "group") payload.toGroup = toGroup;
      if (targetMode === "devices") payload.deviceKeys = effectiveKeys;

      const data = await apiJson<{
        scheduled?: boolean;
        scheduledAt?: number;
        sent?: number;
        failed?: number;
        skipped?: number;
        total?: number;
      }>("/api/send", { method: "POST", body: JSON.stringify(payload) });

      setOutcome(
        data.scheduled
          ? { kind: "scheduled", time: formatDateTime(data.scheduledAt ?? new Date(scheduleAt).getTime()) }
          : {
              kind: "sent",
              sent: data.sent ?? 0,
              failed: data.failed ?? 0,
              skipped: data.skipped ?? 0,
              total: data.total ?? 0,
            }
      );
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
    later,
    scheduleAt,
    targetMode,
    toGroup,
    effectiveKeys,
    loadDevices,
    t,
  ]);

  const countLabel = (n: number) => (n === 1 ? t("send.countOne") : t("send.count", { count: n }));
  const buttonLabel = sending
    ? t("send.sending")
    : devices === null
      ? t("admin.nav.console")
      : t(later ? "send.scheduleTo" : "send.sendTo", { recipients: countLabel(recipientCount) });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">{t("admin.nav.console")}</h1>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardContent className="space-y-8">
            {/* Who */}
            <section className="space-y-3">
              <SectionTitle>{t("send.recipients")}</SectionTitle>
              <Segmented
                label={t("send.recipients")}
                value={targetMode}
                onChange={setTargetMode}
                options={(["all", "group", "devices"] as const).map((mode) => ({
                  value: mode,
                  label: t(`send.target.${mode}`),
                }))}
              />

              {devices !== null && active.length === 0 ? (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                  {t("send.noDevices")}{" "}
                  <Link to="/admin/devices" className="font-medium text-foreground underline underline-offset-4">
                    {t("admin.nav.devices")}
                  </Link>
                </p>
              ) : targetMode === "all" ? (
                <p className="text-sm text-muted-foreground">
                  {devices === null ? t("common.loading") : t("send.target.allHint", { recipients: countLabel(active.length) })}
                </p>
              ) : targetMode === "group" ? (
                <Select value={toGroup} onValueChange={(value) => value && setToGroup(value)}>
                  <SelectTrigger className="w-full sm:w-72" aria-label={t("send.target.group")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {groups.map(([g, n]) => (
                      <SelectItem key={g} value={g}>
                        {g} · {countLabel(n)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm text-muted-foreground">
                    <span>{t("send.target.selected", { count: effectiveKeys.length, total: active.length })}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setSelectedKeys(effectiveKeys.length === active.length ? [] : active.map((d) => d.deviceKey))
                      }
                    >
                      {effectiveKeys.length === active.length ? t("common.clear") : t("send.target.selectAll")}
                    </Button>
                  </div>
                  <div className="max-h-72 divide-y overflow-y-auto rounded-lg border">
                    {active.map((device) => (
                      <label
                        key={device.id}
                        className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50"
                      >
                        <input
                          type="checkbox"
                          className="size-4 accent-primary"
                          checked={effectiveKeys.includes(device.deviceKey)}
                          onChange={() => toggleDevice(device.deviceKey)}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">
                            {device.name || device.platform || t("common.device")}
                          </span>
                          {device.lastSeenAt && (
                            <span className="block text-xs text-muted-foreground">
                              {t("devices.lastSeen", { time: formatRelative(device.lastSeenAt, locale) })}
                            </span>
                          )}
                        </span>
                        {device.groups.map((g) => (
                          <Badge key={g} variant="outline">
                            {g}
                          </Badge>
                        ))}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* What */}
            <section className="space-y-3">
              <SectionTitle>{t("send.message")}</SectionTitle>
              <Field label={t("send.field.title")} htmlFor="send-title">
                <Input
                  id="send-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("send.defaultTitle")}
                />
              </Field>
              <Field label={t("send.field.subtitle")} htmlFor="send-subtitle">
                <Input id="send-subtitle" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
              </Field>
              <Field label={t("send.field.body")} htmlFor="send-body">
                <textarea
                  id="send-body"
                  className="min-h-24 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={t("send.defaultBody")}
                />
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={markdown}
                    onChange={(e) => setMarkdown(e.target.checked)}
                  />
                  {t("send.field.markdown")}
                </label>
              </Field>
              <Field label={t("send.field.url")} htmlFor="send-url">
                <Input id="send-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
                <div className="flex flex-wrap gap-1.5">
                  {URL_PRESETS.map((p) => (
                    <Button
                      key={p.value}
                      variant={url === p.value ? "secondary" : "ghost"}
                      size="xs"
                      onClick={() => setUrl(p.value)}
                    >
                      {t(p.label)}
                    </Button>
                  ))}
                </div>
              </Field>

              <details className="group rounded-lg border">
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium select-none [&::-webkit-details-marker]:hidden">
                  <ChevronRightIcon className="size-4 transition-transform group-open:rotate-90" />
                  {t("send.more")}
                  <span className="hidden truncate text-xs font-normal text-muted-foreground sm:inline">{t("send.moreHint")}</span>
                </summary>
                <div className="grid gap-4 border-t p-3 sm:grid-cols-2">
                  <Field label={t("send.field.group")} hint={t("send.field.groupHint")} htmlFor="send-group">
                    <Input id="send-group" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="default" />
                  </Field>
                  <Field label={t("send.field.level")}>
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
                  </Field>
                  <Field label={t("send.field.badge")} hint={t("send.field.badgePlaceholder")} htmlFor="send-badge">
                    <Input
                      id="send-badge"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={badge}
                      onChange={(e) => setBadge(e.target.value)}
                    />
                  </Field>
                  <Field label={t("send.field.ttl")} hint={t("send.field.ttlHint")} htmlFor="send-ttl">
                    <Input
                      id="send-ttl"
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={ttl}
                      onChange={(e) => setTtl(e.target.value)}
                      placeholder={t("send.field.ttlPlaceholder")}
                    />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field label={t("send.field.notifId")} hint={t("send.field.notifIdHint")} htmlFor="send-id">
                      <Input
                        id="send-id"
                        value={notifId}
                        onChange={(e) => setNotifId(e.target.value)}
                        placeholder={t("send.field.notifIdPlaceholder")}
                      />
                    </Field>
                  </div>
                </div>
              </details>
            </section>

            {/* When */}
            <section className="space-y-3">
              <SectionTitle>{t("send.when")}</SectionTitle>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Segmented
                  label={t("send.when")}
                  value={later ? "later" : "now"}
                  onChange={(value) => {
                    setLater(value === "later");
                    // Start an empty schedule an hour out instead of at a blank picker.
                    if (value === "later" && !scheduleAt) setScheduleAt(toLocalInput(new Date(Date.now() + 3600_000)));
                  }}
                  options={[
                    { value: "now", label: t("send.when.now") },
                    { value: "later", label: t("send.when.later") },
                  ]}
                />
                {later && (
                  <Input
                    type="datetime-local"
                    aria-label={t("send.when.later")}
                    className="sm:w-60"
                    min={toLocalInput(new Date())}
                    value={scheduleAt}
                    onChange={(e) => setScheduleAt(e.target.value)}
                  />
                )}
              </div>
            </section>

            <div className="space-y-3 border-t pt-6">
              <Button onClick={handleSend} disabled={sending || !!blocker} className="w-full" size="lg">
                {buttonLabel}
              </Button>
              {blocker && !sending && <p className="text-center text-xs text-muted-foreground">{t(blocker)}</p>}

              {outcome && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium">
                      {outcome.kind === "scheduled"
                        ? t("send.scheduled", { time: outcome.time })
                        : t("send.result", {
                            sent: outcome.sent,
                            total: outcome.total,
                          })}
                    </p>
                    {outcome.kind === "sent" && (outcome.failed > 0 || outcome.skipped > 0) && (
                      <p className="text-xs opacity-80">
                        {t("send.resultDetail", { failed: outcome.failed, skipped: outcome.skipped })}
                      </p>
                    )}
                    <Link
                      to={outcome.kind === "scheduled" ? "/admin/scheduled" : "/admin/logs"}
                      className="inline-flex items-center gap-1 text-xs font-medium underline underline-offset-4"
                    >
                      {t(outcome.kind === "scheduled" ? "admin.nav.scheduled" : "admin.nav.logs")}
                      <ExternalLinkIcon className="size-3" />
                    </Link>
                  </div>
                </div>
              )}
              {error && (
                <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                  {error}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <aside className="space-y-2 lg:sticky lg:top-8 lg:self-start">
          <SectionTitle>{t("send.preview")}</SectionTitle>
          <div className="rounded-2xl border bg-muted/40 p-3 shadow-sm backdrop-blur">
            <div className="flex gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <BrandGlyph className="h-4 w-auto" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className={cn("truncate text-sm font-semibold", !title && "text-muted-foreground/60")}>
                    {title || t("send.defaultTitle")}
                  </p>
                  <span className="shrink-0 text-xs text-muted-foreground">{t("send.preview.now")}</span>
                </div>
                {subtitle && <p className="truncate text-sm">{subtitle}</p>}
                <p
                  className={cn(
                    "line-clamp-4 text-sm break-words whitespace-pre-line",
                    body ? "text-muted-foreground" : "text-muted-foreground/60"
                  )}
                >
                  {body || t("send.defaultBody")}
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {level !== "active" && (
              <Badge variant="secondary">{t(LEVELS.find((l) => l.value === level)!.label)}</Badge>
            )}
            {group.trim() && <Badge variant="outline">{group.trim()}</Badge>}
            {badge !== "" && <Badge variant="outline">{t("send.field.badge")}: {badge}</Badge>}
          </div>
          {url && <p className="truncate text-xs text-muted-foreground">{t("send.preview.opens", { url })}</p>}
        </aside>
      </div>
    </div>
  );
}
