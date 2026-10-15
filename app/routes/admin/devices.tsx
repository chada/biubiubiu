import { useCallback, useEffect, useMemo, useState } from "react";
import { useAdminAuth } from "@/components/auth-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { AccountUser, ApiDevice } from "@/lib/types";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/devices";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.devices")} - biubiubiu` }];
}

/** Select values for the owner filter and picker; user ids never collide with these. */
const ALL = "__all";
const NO_OWNER = "__none";

interface Draft {
  name: string;
  group: string;
  muted: string;
}

export default function Devices() {
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");
  const [users, setUsers] = useState<AccountUser[]>([]);
  const [ownerFilter, setOwnerFilter] = useState(ALL);
  const { mode } = useAdminAuth();
  const accounts = mode === "accounts";
  const { t, locale } = useI18n();

  const load = useCallback(async () => {
    setError("");
    try {
      const data = await apiJson<{ devices: ApiDevice[] }>("/api/devices");
      setDevices(data.devices);
      setDrafts((prev) => {
        const next: Record<string, Draft> = {};
        for (const device of data.devices) {
          next[device.id] = prev[device.id] ?? {
            name: device.name,
            group: device.group,
            muted: device.mutedGroups.join(", "),
          };
        }
        return next;
      });
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  // Accounts mode: owners to filter by and to reassign devices to.
  useEffect(() => {
    if (!accounts) return;
    apiJson<{ users: AccountUser[] }>("/api/admin/users")
      .then((data) => setUsers(data.users))
      .catch(() => {});
  }, [accounts]);

  const shown = useMemo(
    () =>
      ownerFilter === ALL
        ? devices
        : devices.filter((d) => (ownerFilter === NO_OWNER ? !d.owner : d.owner?.id === ownerFilter)),
    [devices, ownerFilter]
  );

  const ownerLabel = useCallback(
    (value: string) => {
      if (value === ALL) return t("devices.ownerAll");
      if (value === NO_OWNER) return t("devices.noOwner");
      const user = users.find((u) => u.id === value);
      return user ? `${user.name} (${user.email})` : value;
    },
    [users, t]
  );

  const reassign = useCallback(
    async (device: ApiDevice, value: string) => {
      setError("");
      setNotice("");
      try {
        await apiJson(`/api/devices/${device.id}`, {
          method: "PATCH",
          body: JSON.stringify({ ownerId: value === NO_OWNER ? null : value }),
        });
        setNotice(t("devices.ownerSaved"));
        load();
      } catch (err) {
        setError(t.error(err, "common.saveFailed"));
      }
    },
    [load, t]
  );

  const updateDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const save = useCallback(
    async (device: ApiDevice) => {
      const draft = drafts[device.id];
      if (!draft) return;
      setError("");
      setNotice("");
      try {
        await apiJson(`/api/devices/${device.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: draft.name,
            group: draft.group,
            mutedGroups: draft.muted
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          }),
        });
        setNotice(t("devices.saved"));
        load();
      } catch (err) {
        setError(t.error(err, "common.saveFailed"));
      }
    },
    [drafts, load, t]
  );

  const setDisabled = useCallback(
    async (device: ApiDevice, disabled: boolean) => {
      setError("");
      setNotice("");
      try {
        await apiJson(`/api/devices/${device.id}`, {
          method: "PATCH",
          body: JSON.stringify({ disabled }),
        });
        setNotice(t(disabled ? "devices.disabledNotice" : "devices.approvedNotice"));
        load();
      } catch (err) {
        setError(t.error(err, "common.saveFailed"));
      }
    },
    [load, t]
  );

  const rotate = useCallback(
    async (device: ApiDevice) => {
      if (!confirm(t("devices.confirmRotate", { name: device.name || device.platform || t("common.device") }))) return;
      try {
        const data = await apiJson<{ deviceKey: string }>(`/api/devices/${device.id}/rotate-key`, {
          method: "POST",
        });
        setNotice(t("devices.newKey", { key: data.deviceKey }));
        load();
      } catch (err) {
        setError(t.error(err, "devices.rotateFailed"));
      }
    },
    [load, t]
  );

  const remove = useCallback(
    async (device: ApiDevice) => {
      if (!confirm(t("devices.confirmDelete", { name: device.name || device.platform || device.id }))) return;
      try {
        await apiJson(`/api/devices/${device.id}`, { method: "DELETE" });
        load();
      } catch (err) {
        setError(t.error(err, "common.deleteFailed"));
      }
    },
    [load, t]
  );

  const copy = useCallback(async (key: string) => {
    await navigator.clipboard.writeText(key);
    setCopied(key);
    setTimeout(() => setCopied(""), 1500);
  }, []);

  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("admin.nav.devices")}</h1>
        <Button variant="outline" size="sm" onClick={load}>
          {t("common.refresh")}
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm break-all">
          {notice}
        </div>
      )}

      {accounts && (
        <Select value={ownerFilter} onValueChange={(value) => value && setOwnerFilter(value)}>
          <SelectTrigger className="w-full sm:w-72" aria-label={t("devices.owner")}>
            <SelectValue>{(value: string) => ownerLabel(value)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("devices.ownerAll")}</SelectItem>
            <SelectItem value={NO_OWNER}>{t("devices.noOwner")}</SelectItem>
            {users.map((u) => (
              <SelectItem key={u.id} value={u.id}>
                {ownerLabel(u.id)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {shown.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {devices.length > 0 ? t("devices.noneForOwner") : t("devices.empty")}
          </CardContent>
        </Card>
      ) : (
        shown.map((device) => {
          const draft = drafts[device.id] ?? { name: "", group: "", muted: "" };
          return (
            <Card key={device.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base truncate">
                    {device.name || device.platform || t("devices.unnamed")}
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{device.group}</Badge>
                    {device.disabled && <Badge variant="destructive">{t("devices.disabled")}</Badge>}
                    <Button
                      size="sm"
                      variant={device.disabled ? "default" : "outline"}
                      onClick={() => setDisabled(device, !device.disabled)}
                    >
                      {device.disabled ? t("devices.approve") : t("devices.disable")}
                    </Button>
                  </div>
                </div>
                <CardDescription>
                  {device.platform || t("devices.unknownPlatform")} ·{" "}
                  {t("devices.created", { date: formatDateTime(device.createdAt) })}
                  {device.lastSeenAt
                    ? ` · ${t("devices.lastSeen", { time: formatRelative(device.lastSeenAt, locale) })}`
                    : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono truncate flex-1 bg-muted p-2 rounded">
                    {device.deviceKey}
                  </code>
                  <Button variant="outline" size="sm" onClick={() => copy(device.deviceKey)}>
                    {copied === device.deviceKey ? t("common.copied") : t("common.copy")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => rotate(device)}>
                    {t("devices.rotate")}
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">{t("devices.name")}</label>
                    <Input
                      value={draft.name}
                      onChange={(e) => updateDraft(device.id, { name: e.target.value })}
                      placeholder={t("devices.namePlaceholder")}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">{t("devices.group")}</label>
                    <Input
                      value={draft.group}
                      onChange={(e) => updateDraft(device.id, { group: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">{t("devices.muted")}</label>
                    <Input
                      value={draft.muted}
                      onChange={(e) => updateDraft(device.id, { muted: e.target.value })}
                      placeholder={t("devices.mutedPlaceholder")}
                    />
                  </div>
                </div>
                {accounts && (
                  <div className="space-y-1.5">
                    <span className="text-xs text-muted-foreground">{t("devices.owner")}</span>
                    <Select
                      value={device.owner?.id ?? NO_OWNER}
                      onValueChange={(value) => value && value !== (device.owner?.id ?? NO_OWNER) && reassign(device, value)}
                    >
                      <SelectTrigger className="w-full" aria-label={t("devices.owner")}>
                        <SelectValue>
                          {(value: string) =>
                            value === device.owner?.id ? `${device.owner.name} (${device.owner.email})` : ownerLabel(value)
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_OWNER}>{t("devices.noOwner")}</SelectItem>
                        {users.map((u) => (
                          <SelectItem key={u.id} value={u.id}>
                            {ownerLabel(u.id)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <Button size="sm" onClick={() => save(device)}>
                    {t("common.save")}
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => remove(device)}>
                    {t("devices.delete")}
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
