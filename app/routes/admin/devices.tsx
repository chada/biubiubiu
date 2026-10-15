import { useCallback, useEffect, useMemo, useState } from "react";
import { useAdminAuth } from "@/components/auth-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { AccountUser, ApiDevice, ApiGroup } from "@/lib/types";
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
  groups: string[];
  /** Whether the admin changed `groups`; untouched drafts follow the server after a reload. */
  groupsTouched?: boolean;
  muted: string;
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sameGroups(a: string[], b: string[]): boolean {
  const sortedB = [...b].sort(byName);
  return a.length === b.length && [...a].sort(byName).every((g, i) => g === sortedB[i]);
}

/** `default` first, then by name, like GET /api/groups. */
function sortGroups(groups: ApiGroup[]): ApiGroup[] {
  return [...groups].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || byName(a.name, b.name));
}

export default function Devices() {
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [groups, setGroups] = useState<ApiGroup[]>([]);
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
      const [data, groupData] = await Promise.all([
        apiJson<{ devices: ApiDevice[] }>("/api/devices"),
        apiJson<{ groups: ApiGroup[] }>("/api/groups"),
      ]);
      setDevices(data.devices);
      setGroups(groupData.groups);
      const names = new Set(groupData.groups.map((g) => g.name));
      setDrafts((prev) => {
        const next: Record<string, Draft> = {};
        for (const device of data.devices) {
          const draft = prev[device.id];
          // A group may have been renamed or deleted since: keep edits only to groups that still exist.
          next[device.id] = draft
            ? {
                ...draft,
                groups: draft.groupsTouched ? draft.groups.filter((g) => names.has(g)) : device.groups,
              }
            : {
            name: device.name,
            groups: device.groups,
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

  /** Creates a group from a device row and puts that device's draft in it. */
  const createGroupFor = useCallback(
    async (device: ApiDevice, name: string): Promise<boolean> => {
      setError("");
      setNotice("");
      try {
        const data = await apiJson<{ group: ApiGroup }>("/api/groups", {
          method: "POST",
          body: JSON.stringify({ name }),
        });
        setGroups((prev) => sortGroups([...prev, data.group]));
        setDrafts((prev) => {
          const draft = prev[device.id];
          if (!draft) return prev;
          const groups = [...draft.groups, data.group.name].sort(byName);
          return { ...prev, [device.id]: { ...draft, groups, groupsTouched: true } };
        });
        return true;
      } catch (err) {
        setError(t.error(err, "common.saveFailed"));
        return false;
      }
    },
    [t]
  );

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
            ...(sameGroups(draft.groups, device.groups) ? {} : { groups: draft.groups }),
            mutedGroups: draft.muted
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          }),
        });
        setDrafts((prev) => ({ ...prev, [device.id]: { ...draft, groupsTouched: false } }));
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

      <GroupsCard groups={groups} onChanged={load} onError={setError} onNotice={setNotice} />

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
          const draft = drafts[device.id] ?? { name: "", groups: [], muted: "" };
          return (
            <Card key={device.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base truncate">
                    {device.name || device.platform || t("devices.unnamed")}
                  </CardTitle>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {device.groups.map((g) => (
                      <Badge key={g} variant="outline">
                        {g}
                      </Badge>
                    ))}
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
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">{t("devices.name")}</label>
                    <Input
                      value={draft.name}
                      onChange={(e) => updateDraft(device.id, { name: e.target.value })}
                      placeholder={t("devices.namePlaceholder")}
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
                <GroupPicker
                  groups={groups}
                  value={draft.groups}
                  onChange={(next) => updateDraft(device.id, { groups: next, groupsTouched: true })}
                  onCreate={(name) => createGroupFor(device, name)}
                />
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

/** The device groups list at the top of the page: counts, create, rename, delete. */
function GroupsCard({
  groups,
  onChanged,
  onError,
  onNotice,
}: {
  groups: ApiGroup[];
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const { t } = useI18n();
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<string>) => {
    onError("");
    onNotice("");
    setBusy(true);
    try {
      const notice = await action();
      await onChanged();
      onNotice(notice);
    } catch (err) {
      onError(t.error(err, "common.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const create = () => {
    const name = newName.trim();
    if (!name) return;
    run(async () => {
      await apiJson("/api/groups", { method: "POST", body: JSON.stringify({ name }) });
      setNewName("");
      return t("groups.created", { name });
    });
  };

  const rename = () => {
    if (!editing) return;
    const name = editing.name.trim();
    const current = groups.find((g) => g.id === editing.id);
    if (!name || name === current?.name) {
      setEditing(null);
      return;
    }
    run(async () => {
      await apiJson(`/api/groups/${editing.id}`, { method: "PATCH", body: JSON.stringify({ name }) });
      setEditing(null);
      return t("groups.renamed", { name });
    });
  };

  const remove = (group: ApiGroup) => {
    if (!confirm(t("groups.confirmDelete", { name: group.name }))) return;
    run(async () => {
      await apiJson(`/api/groups/${group.id}`, { method: "DELETE" });
      return t("groups.deleted", { name: group.name });
    });
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{t("groups.title")}</CardTitle>
        <CardDescription>{t("groups.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y rounded-lg border">
          {groups.map((group) => (
            <li key={group.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
              {editing?.id === group.id ? (
                <form
                  className="flex min-w-0 flex-1 items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    rename();
                  }}
                >
                  <Input
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    value={editing.name}
                    maxLength={64}
                    aria-label={t("groups.rename")}
                    onChange={(e) => setEditing({ id: group.id, name: e.target.value })}
                    onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                  />
                  <Button type="submit" size="sm" disabled={busy || !editing.name.trim()}>
                    {t("common.save")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
                    {t("groups.cancel")}
                  </Button>
                </form>
              ) : (
                <>
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate text-sm font-medium" title={group.isDefault ? t("groups.defaultHint") : undefined}>
                      {group.name}
                    </span>
                    {group.isDefault && <Badge variant="secondary">{t("groups.default")}</Badge>}
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {group.deviceCount === 1 ? t("groups.countOne") : t("groups.count", { count: group.deviceCount })}
                    </span>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ id: group.id, name: group.name })}>
                    {t("groups.rename")}
                  </Button>
                  {!group.isDefault && (
                    <Button size="sm" variant="ghost" className="text-destructive" onClick={() => remove(group)}>
                      {t("groups.delete")}
                    </Button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <Input
            value={newName}
            maxLength={64}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t("groups.newPlaceholder")}
            aria-label={t("groups.newPlaceholder")}
          />
          <Button type="submit" size="sm" disabled={busy || !newName.trim()}>
            {t("groups.create")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

/** Multi-select of a device's groups, with an inline "new group" field. */
function GroupPicker({
  groups,
  value,
  onChange,
  onCreate,
}: {
  groups: ApiGroup[];
  value: string[];
  onChange: (groups: string[]) => void;
  onCreate: (name: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (await onCreate(trimmed)) {
      setName("");
      setCreating(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <span className="text-xs text-muted-foreground">{t("groups.label")}</span>
      <div className="flex items-center gap-2">
        <Select<string, true> multiple value={value} onValueChange={(next) => onChange([...next].sort(byName))}>
          <SelectTrigger className="min-w-0 flex-1" aria-label={t("groups.label")}>
            <SelectValue>
              {(selected: string[]) => (selected.length > 0 ? selected.join(", ") : t("groups.none"))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {groups.map((group) => (
              <SelectItem key={group.id} value={group.name}>
                {group.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!creating && (
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            + {t("groups.newInline")}
          </Button>
        )}
      </div>
      {creating && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            autoFocus
            value={name}
            maxLength={64}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setCreating(false)}
            placeholder={t("groups.newPlaceholder")}
            aria-label={t("groups.newPlaceholder")}
          />
          <Button type="submit" size="sm" disabled={!name.trim()}>
            {t("groups.create")}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setCreating(false)}>
            {t("groups.cancel")}
          </Button>
        </form>
      )}
      {value.length === 0 && <p className="text-xs text-muted-foreground">{t("groups.noneHint")}</p>}
    </div>
  );
}
