import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson, getAdminSession, migrateLegacyMasterKey } from "@/lib/api";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { ApiDevice } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/send";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("nav.send")} - biubiubiu` }];
}

const LEVELS = [
  { value: "active", label: "send.level.active" },
  { value: "passive", label: "send.level.passive" },
  { value: "timeSensitive", label: "send.level.timeSensitive" },
  { value: "critical", label: "send.level.critical" },
] as const;

interface SendResult {
  sent?: number;
  failed?: number;
  skipped?: number;
  total?: number;
}

/** Target chip ids: "self", "all" or "group:<name>". */
const SELF = "self";
const ALL = "all";

export default function QuickSend() {
  const { status, device } = useClient();
  const [isAdmin, setIsAdmin] = useState(false);
  const [groups, setGroups] = useState<string[]>([]);
  const [body, setBody] = useState("");
  const [more, setMore] = useState(false);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [group, setGroup] = useState("");
  const [level, setLevel] = useState("active");
  const [target, setTarget] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const { t } = useI18n();

  const canSendSelf = status === "ready" && device !== null;

  // A browser signed in to the admin dashboard may also send to everyone or a group.
  useEffect(() => {
    let active = true;
    migrateLegacyMasterKey()
      .then(getAdminSession)
      .then(async (authenticated) => {
        if (!authenticated || !active) return;
        setIsAdmin(true);
        const data = await apiJson<{ devices: ApiDevice[] }>("/api/devices");
        if (active) setGroups([...new Set(data.devices.map((d) => d.group))].sort());
      })
      .catch(() => {
        /* admin targets are optional */
      });
    return () => {
      active = false;
    };
  }, []);

  // Default to this device; fall back to everyone when only the admin session is available.
  const selected = target || (canSendSelf ? SELF : isAdmin ? ALL : "");

  const send = useCallback(async () => {
    setSending(true);
    setResult("");
    setError("");
    try {
      const fields: Record<string, unknown> = { body };
      if (title.trim()) fields.title = title.trim();
      if (url.trim()) fields.url = url.trim();
      if (group.trim()) fields.group = group.trim();
      if (level !== "active") fields.level = level;

      let data: SendResult;
      if (selected === SELF && device) {
        // Without an admin session a device can still push to itself via its Bark key.
        const res = await fetch("/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...fields, device_key: device.deviceKey }),
        });
        const envelope = (await res.json().catch(() => ({}))) as { message?: string; data?: SendResult };
        if (!res.ok) throw new Error(envelope.message || t("send.failed"));
        data = envelope.data ?? {};
      } else {
        if (selected.startsWith("group:")) fields.toGroup = selected.slice("group:".length);
        data = await apiJson<SendResult>("/api/send", { method: "POST", body: JSON.stringify(fields) });
      }
      const summary = t("send.result", {
        sent: data.sent ?? 0,
        failed: data.failed ?? 0,
        skipped: data.skipped ?? 0,
        total: data.total ?? 0,
      });
      // Nothing delivered: show it as a failure and keep the text for a retry.
      if (!data.sent && data.failed) {
        setError(summary);
      } else {
        setResult(summary);
        setBody("");
      }
    } catch (err) {
      setError(t.error(err, "send.failed"));
    }
    setSending(false);
  }, [body, title, url, group, level, selected, device, t]);

  const targets = [
    ...(canSendSelf ? [{ id: SELF, label: t("quick.thisDevice") }] : []),
    ...(isAdmin
      ? [{ id: ALL, label: t("send.target.all") }, ...groups.map((g) => ({ id: `group:${g}`, label: g }))]
      : []),
  ];

  return (
    <div className="flex flex-col gap-4" style={FULL_HEIGHT}>
      <h1 className="text-2xl font-bold">{t("nav.send")}</h1>

      <textarea
        className="min-h-36 w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t("quick.placeholder")}
        aria-label={t("send.field.body")}
      />

      <Button
        variant="ghost"
        className="-ml-2 h-11 self-start"
        aria-expanded={more}
        onClick={() => setMore((prev) => !prev)}
      >
        <ChevronDownIcon className={cn("size-4 transition-transform", more && "rotate-180")} />
        {t("quick.more")}
      </Button>

      {more && (
        <div className="space-y-3">
          <Field label={t("send.field.title")}>
            <Input className="h-11" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field label={t("send.field.url")}>
            <Input
              className="h-11"
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
            />
          </Field>
          <Field label={t("send.field.group")}>
            <Input className="h-11" value={group} onChange={(e) => setGroup(e.target.value)} placeholder="default" />
          </Field>
          <div className="space-y-1.5">
            <span className="text-sm font-medium">{t("send.field.level")}</span>
            <Select value={level} onValueChange={(value) => value && setLevel(value)}>
              <SelectTrigger className="w-full data-[size=default]:h-11" aria-label={t("send.field.level")}>
                <SelectValue>
                  {(value: string) => {
                    const match = LEVELS.find((lvl) => lvl.value === value);
                    return match ? t(match.label) : value;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {LEVELS.map((lvl) => (
                  <SelectItem key={lvl.value} value={lvl.value} className="min-h-11">
                    {t(lvl.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium">{t("quick.target")}</p>
        {targets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("quick.noTarget")}</p>
        ) : (
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
            {targets.map(({ id, label }) => (
              <Button
                key={id}
                variant={selected === id ? "default" : "outline"}
                className="h-11 shrink-0 rounded-full px-4"
                onClick={() => setTarget(id)}
              >
                {label}
              </Button>
            ))}
          </div>
        )}
      </div>

      {result && <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm">{result}</div>}
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Sticks above the tab bar so the main action stays within thumb reach. */}
      <div
        className="sticky mt-auto bg-background/90 py-2 backdrop-blur"
        style={{ bottom: "calc(4rem + env(safe-area-inset-bottom))" }}
      >
        <Button
          size="lg"
          className="h-12 w-full text-base"
          disabled={sending || !body.trim() || !selected}
          onClick={send}
        >
          {sending ? t("send.sending") : t("send.send")}
        </Button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}
