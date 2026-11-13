import { deviceApproval } from "@/lib/device-approval";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useTable, type RowSelectionState } from "@tanstack/react-table";
import { useAdminAuth } from "@/components/auth-gate";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiJson } from "@/lib/api";
import { deviceColumnHelper, devicePageIndex, deviceTableFeatures, selectedVisibleDeviceIds, sortDeviceGroups } from "@/lib/device-table";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { AccountUser, ApiDevice, ApiGroup } from "@/lib/types";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { Route } from "./+types/devices";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.devices")} - biubiubiu` }];
}

/** Select values for "no filter", "no owner" and "no platform"; ids and platforms never collide with these. */
const ALL = "__all";
const NO_OWNER = "__none";
const NO_PLATFORM = "__unknown";

const PAGE_SIZES = [25, 50, 100];
const DEFAULT_PAGE_SIZE = 50;

type DeviceStatus = "pending" | "disabled" | "active";

const STATUS_LABEL: Record<DeviceStatus, MessageKey> = {
  pending: "devices.status.pending",
  disabled: "devices.status.disabled",
  active: "devices.status.active",
};

const STATUS_STYLE: Record<DeviceStatus, string> = {
  pending: "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-400",
  disabled: "bg-red-500/10 text-red-600 border-red-500/30",
  active: "bg-green-500/10 text-green-700 border-green-500/30 dark:text-green-400",
};

function deviceStatus(device: ApiDevice): DeviceStatus {
  return deviceApproval(device);
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sameGroups(a: string[], b: string[]): boolean {
  const sortedB = [...b].sort(byName);
  return a.length === b.length && [...a].sort(byName).every((g, i) => g === sortedB[i]);
}

type BulkAction = "approve" | "disable" | "delete" | "addToGroup" | "setOwner";

export default function Devices() {
  const [devices, setDevices] = useState<ApiDevice[] | null>(null);
  const [groups, setGroups] = useState<ApiGroup[]>([]);
  const [users, setUsers] = useState<AccountUser[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const { mode } = useAdminAuth();
  const accounts = mode === "accounts";
  const { t } = useI18n();

  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const group = params.get("group") || ALL;
  const owner = accounts ? params.get("owner") || ALL : ALL;
  const status = params.get("status") && params.get("status")! in STATUS_LABEL ? params.get("status")! : ALL;
  const platform = params.get("platform") || ALL;
  const sizeParam = Number(params.get("size"));
  const size = PAGE_SIZES.includes(sizeParam) ? sizeParam : DEFAULT_PAGE_SIZE;
  const filtered = query !== "" || group !== ALL || owner !== ALL || status !== ALL || platform !== ALL;

  // Page index under the current filters; a filter change (including back/forward) starts at page 1.
  const filterKey = `${query}|${group}|${owner}|${status}|${platform}|${size}`;
  const [paging, setPaging] = useState({ key: filterKey, index: 0 });
  const storedPage = paging.key === filterKey ? paging.index : 0;

  const load = useCallback(async () => {
    setError("");
    try {
      const [data, groupData] = await Promise.all([
        apiJson<{ devices: ApiDevice[] }>("/api/devices"),
        apiJson<{ groups: ApiGroup[] }>("/api/groups"),
      ]);
      setDevices(data.devices);
      setGroups(groupData.groups);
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

  const setFilter = (name: string, value: string | null) => {
    if (value === null) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === ALL || value === "") next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: true }
    );
  };

  const clearFilters = () =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const name of ["q", "group", "owner", "status", "platform"]) next.delete(name);
        return next;
      },
      { replace: true }
    );

  const platforms = useMemo(
    () => [...new Set((devices ?? []).map((d) => d.platform))].sort(byName),
    [devices]
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (devices ?? []).filter(
      (d) =>
        (!needle || (d.name || d.platform).toLowerCase().includes(needle)) &&
        (group === ALL || d.groups.includes(group)) &&
        (owner === ALL || (owner === NO_OWNER ? !d.owner : d.owner?.id === owner)) &&
        (status === ALL || deviceStatus(d) === status) &&
        (platform === ALL || d.platform === (platform === NO_PLATFORM ? "" : platform))
    );
  }, [devices, query, group, owner, status, platform]);
  // A reload can shrink the list (say, a bulk delete of the whole last page): stay on a page that exists.
  const pageIndex = devicePageIndex(storedPage, shown.length, size);

  // Only rows the filters show count as selected, so a bulk action never reaches a hidden device.
  const selectedIds = useMemo(() => selectedVisibleDeviceIds(shown, rowSelection), [shown, rowSelection]);

  const ownerLabel = useCallback(
    (value: string) => {
      if (value === ALL) return t("devices.ownerAll");
      if (value === NO_OWNER) return t("devices.noOwner");
      const user = users.find((u) => u.id === value);
      return user ? `${user.name} (${user.email})` : value;
    },
    [users, t]
  );
  const platformLabel = (value: string) =>
    value === ALL ? t("devices.filter.allPlatforms") : value === NO_PLATFORM || !value ? t("devices.unknownPlatform") : value;
  const deviceName = (device: ApiDevice) => device.name || device.platform || t("devices.unnamed");

  const columns = useMemo(
    () => deviceColumnHelper.columns([
      deviceColumnHelper.display({
        id: "select",
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected()}
            onCheckedChange={(checked) => table.toggleAllPageRowsSelected(checked)}
            aria-label={t("devices.selectPage")}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(checked) => row.toggleSelected(checked)}
            aria-label={t("devices.selectRow", { name: deviceName(row.original) })}
          />
        ),
      }),
      deviceColumnHelper.display({
        id: "name",
        header: () => t("devices.column.name"),
        // The row opens on click too; this button is the keyboard way in.
        cell: ({ row }) => (
          <button
            type="button"
            className="block max-w-56 truncate rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={(e) => {
              e.stopPropagation();
              setOpenId(row.id);
            }}
          >
            {deviceName(row.original)}
          </button>
        ),
      }),
      deviceColumnHelper.display({
        id: "platform",
        header: () => t("devices.column.platform"),
        cell: ({ row }) => <span className="text-muted-foreground">{platformLabel(row.original.platform)}</span>,
      }),
      deviceColumnHelper.display({
        id: "groups",
        header: () => t("devices.column.groups"),
        cell: ({ row }) => <GroupBadges groups={row.original.groups} />,
      }),
      ...(accounts
        ? [
            deviceColumnHelper.display({
              id: "owner",
              header: () => t("devices.owner"),
              cell: ({ row }) => (
                <span className="block max-w-44 truncate" title={row.original.owner?.email}>
                  {row.original.owner?.name ?? <span className="text-muted-foreground">{t("devices.noOwner")}</span>}
                </span>
              ),
            }),
          ]
        : []),
      deviceColumnHelper.display({
        id: "lastSeen",
        header: () => t("devices.column.lastSeen"),
        cell: ({ row }) => <LastSeen device={row.original} />,
      }),
      deviceColumnHelper.display({
        id: "status",
        header: () => t("devices.column.status"),
        cell: ({ row }) => <StatusBadge device={row.original} />,
      }),
    ]),
    [accounts, t]
  );

  const table = useTable({
    features: deviceTableFeatures,
    data: shown,
    columns,
    getRowId: (d) => d.id,
    state: { rowSelection, pagination: { pageIndex, pageSize: size } },
    onRowSelectionChange: setRowSelection,
    onPaginationChange: (updater) => {
      const next = typeof updater === "function" ? updater({ pageIndex, pageSize: size }) : updater;
      setPaging({ key: filterKey, index: next.pageIndex });
    },
    autoResetPageIndex: false,
  });
  const rows = table.getRowModel().rows;
  const pageCount = table.getPageCount();

  const runBulk = async (action: BulkAction, extra: Record<string, unknown> = {}) => {
    if (selectedIds.length === 0) return;
    if (action === "delete" && !confirm(t("devices.bulk.confirmDelete", { count: selectedIds.length }))) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const result = await apiJson<{ changed: number; missing: string[] }>("/api/devices/bulk", {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds, action, ...extra }),
      });
      const done = t(action === "delete" ? "devices.bulk.deleted" : "devices.bulk.updated", { count: result.changed });
      setNotice(result.missing.length > 0 ? `${done} ${t("devices.bulk.missing", { count: result.missing.length })}` : done);
      setRowSelection({});
      await load();
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    } finally {
      setBusy(false);
    }
  };

  const openDevice = devices?.find((d) => d.id === openId) ?? null;

  return (
    <div className="space-y-4">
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
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm break-all">{notice}</div>
      )}

      <GroupsCard groups={groups} onChanged={load} onError={setError} onNotice={setNotice} />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setFilter("q", e.target.value)}
          placeholder={t("devices.search")}
          aria-label={t("devices.search")}
          className="w-full sm:w-56"
        />
        <Select value={status} onValueChange={(value) => setFilter("status", value)}>
          <SelectTrigger className="w-full sm:w-36" aria-label={t("devices.column.status")}>
            <SelectValue>
              {(value: string) =>
                value === ALL ? t("devices.filter.allStatuses") : t(STATUS_LABEL[value as DeviceStatus])
              }
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("devices.filter.allStatuses")}</SelectItem>
            {(Object.keys(STATUS_LABEL) as DeviceStatus[]).map((s) => (
              <SelectItem key={s} value={s}>
                {t(STATUS_LABEL[s])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={group} onValueChange={(value) => setFilter("group", value)}>
          <SelectTrigger className="w-full sm:w-40" aria-label={t("devices.column.groups")}>
            <SelectValue>{(value: string) => (value === ALL ? t("devices.filter.allGroups") : value)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("devices.filter.allGroups")}</SelectItem>
            {groups.map((g) => (
              <SelectItem key={g.id} value={g.name}>
                {g.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={platform} onValueChange={(value) => setFilter("platform", value)}>
          <SelectTrigger className="w-full sm:w-40" aria-label={t("devices.column.platform")}>
            <SelectValue>{(value: string) => platformLabel(value)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("devices.filter.allPlatforms")}</SelectItem>
            {platforms.map((p) => (
              <SelectItem key={p || NO_PLATFORM} value={p || NO_PLATFORM}>
                {platformLabel(p)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {accounts && (
          <Select value={owner} onValueChange={(value) => setFilter("owner", value)}>
            <SelectTrigger className="w-full sm:w-56" aria-label={t("devices.owner")}>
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
        {filtered && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            {t("activity.filter.clear")}
          </Button>
        )}
      </div>

      {selectedIds.length > 0 && (
        <BulkBar
          count={selectedIds.length}
          busy={busy}
          groups={groups}
          users={accounts ? users : null}
          ownerLabel={ownerLabel}
          onRun={runBulk}
          onClear={() => setRowSelection({})}
        />
      )}

      {!devices ? (
        <BiuLoader label={t("common.loading")} />
      ) : shown.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {devices.length > 0 ? t("devices.noMatch") : t("devices.empty")}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Wide screens: a table to scan and select; phones: the same rows as compact cards. */}
          <div className="hidden md:block rounded-xl border bg-card">
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header, i) => (
                      <TableHead key={header.id} className={i === 0 ? "w-10 pl-4" : undefined}>
                        <table.FlexRender header={header} />
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() ? "selected" : undefined}
                    className="cursor-pointer"
                    onClick={() => setOpenId(row.id)}
                  >
                    {row.getVisibleCells().map((cell, i) => (
                      // The checkbox cell selects instead of opening the sheet.
                      <TableCell
                        key={cell.id}
                        className={i === 0 ? "pl-4" : undefined}
                        onClick={i === 0 ? (e) => e.stopPropagation() : undefined}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="md:hidden space-y-2">
            {rows.map((row) => {
              const device = row.original;
              return (
                <Card
                  key={row.id}
                  className={row.getIsSelected() ? "cursor-pointer ring-2 ring-primary/40" : "cursor-pointer"}
                  onClick={() => setOpenId(row.id)}
                >
                  <CardContent className="flex items-start gap-3 py-3">
                    {/* Base UI's hidden input sits beside the checkbox, so stop clicks on a wrapper. */}
                    <div className="-m-2 p-2" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        className="mt-0.5"
                        checked={row.getIsSelected()}
                        onCheckedChange={(checked) => row.toggleSelected(checked)}
                        aria-label={t("devices.selectRow", { name: deviceName(device) })}
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          className="truncate text-sm rounded-sm text-left font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenId(row.id);
                          }}
                        >
                          {deviceName(device)}
                        </button>
                        <StatusBadge device={device} />
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="truncate">
                          {platformLabel(device.platform)}
                          {accounts && device.owner ? ` · ${device.owner.name}` : ""}
                        </span>
                        <LastSeen device={device} />
                      </div>
                      {device.groups.length > 0 && <GroupBadges groups={device.groups} />}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Select
                value={String(size)}
                onValueChange={(value) => value && setFilter("size", value === String(DEFAULT_PAGE_SIZE) ? ALL : value)}
              >
                <SelectTrigger size="sm" className="w-32" aria-label={t("activity.page.size", { count: size })}>
                  <SelectValue>{(value: string) => t("activity.page.size", { count: value })}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t("activity.page.size", { count: n })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-sm text-muted-foreground">{t("devices.total", { count: shown.length })}</span>
            </div>
            {pageCount > 1 && (
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  {t("devices.page", { page: pageIndex + 1, pages: pageCount })}
                </span>
                <Button variant="outline" size="sm" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>
                  {t("activity.page.previous")}
                </Button>
                <Button variant="outline" size="sm" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
                  {t("activity.page.next")}
                </Button>
              </div>
            )}
          </div>
        </>
      )}

      <Sheet open={openDevice !== null} onOpenChange={(open) => !open && setOpenId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-md" closeLabel={t("devices.close")}>
          {openDevice && (
            <DeviceSheet
              key={openDevice.id}
              device={openDevice}
              groups={groups}
              users={accounts ? users : null}
              ownerLabel={ownerLabel}
              onGroupCreated={(created) => setGroups((prev) => sortDeviceGroups([...prev, created]))}
              onChanged={load}
              onDeleted={() => {
                setOpenId(null);
                load();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function StatusBadge({ device }: { device: ApiDevice }) {
  const { t } = useI18n();
  const status = deviceStatus(device);
  return (
    <Badge variant="outline" className={`shrink-0 ${STATUS_STYLE[status]}`}>
      {t(STATUS_LABEL[status])}
    </Badge>
  );
}

function LastSeen({ device }: { device: ApiDevice }) {
  const { t, locale } = useI18n();
  if (!device.lastSeenAt) return <span className="shrink-0 text-muted-foreground">{t("devices.never")}</span>;
  return (
    <span className="shrink-0 text-muted-foreground tabular-nums" title={formatDateTime(device.lastSeenAt)}>
      {formatRelative(device.lastSeenAt, locale)}
    </span>
  );
}

function GroupBadges({ groups }: { groups: string[] }) {
  const { t } = useI18n();
  if (groups.length === 0) return <span className="text-xs text-muted-foreground">{t("groups.none")}</span>;
  return (
    <div className="flex max-w-64 flex-wrap gap-1">
      {groups.map((g) => (
        <Badge key={g} variant="outline">
          {g}
        </Badge>
      ))}
    </div>
  );
}

/** Actions for the selected rows: approve, disable, add to a group, reassign (accounts mode), delete. */
function BulkBar({
  count,
  busy,
  groups,
  users,
  ownerLabel,
  onRun,
  onClear,
}: {
  count: number;
  busy: boolean;
  groups: ApiGroup[];
  /** Null outside accounts mode, which hides "Reassign owner". */
  users: AccountUser[] | null;
  ownerLabel: (value: string) => string;
  onRun: (action: BulkAction, extra?: Record<string, unknown>) => void;
  onClear: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-card p-2 shadow-sm">
      <span className="px-2 text-sm font-medium">{t("devices.selected", { count })}</span>
      <Button size="sm" disabled={busy} onClick={() => onRun("approve")}>
        {t("devices.approve")}
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => onRun("disable")}>
        {t("devices.disable")}
      </Button>
      <Select value={null} onValueChange={(value) => value && onRun("addToGroup", { group: value })} disabled={busy}>
        <SelectTrigger size="sm" className="w-auto" aria-label={t("devices.bulk.addToGroup")}>
          <SelectValue>{() => t("devices.bulk.addToGroup")}</SelectValue>
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {groups.map((g) => (
            <SelectItem key={g.id} value={g.name}>
              {g.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {users && (
        <Select
          value={null}
          onValueChange={(value) => value && onRun("setOwner", { ownerId: value === NO_OWNER ? null : value })}
          disabled={busy}
        >
          <SelectTrigger size="sm" className="w-auto" aria-label={t("devices.bulk.reassign")}>
            <SelectValue>{() => t("devices.bulk.reassign")}</SelectValue>
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectItem value={NO_OWNER}>{t("devices.noOwner")}</SelectItem>
            {users.map((u) => (
              <SelectItem key={u.id} value={u.id}>
                {ownerLabel(u.id)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => onRun("delete")}>
        {t("common.delete")}
      </Button>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={onClear}>
        {t("devices.clearSelection")}
      </Button>
    </div>
  );
}

/** The side sheet for one device: key, name, muted categories, groups, owner, approve, rotate, delete. */
function DeviceSheet({
  device,
  groups,
  users,
  ownerLabel,
  onGroupCreated,
  onChanged,
  onDeleted,
}: {
  device: ApiDevice;
  groups: ApiGroup[];
  /** Null outside accounts mode, which hides the owner picker. */
  users: AccountUser[] | null;
  ownerLabel: (value: string) => string;
  onGroupCreated: (group: ApiGroup) => void;
  onChanged: () => Promise<void>;
  onDeleted: () => void;
}) {
  const { t, locale } = useI18n();
  const [name, setName] = useState(device.name);
  const [muted, setMuted] = useState(device.mutedGroups.join(", "));
  const [draftGroups, setDraftGroups] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const label = device.name || device.platform || t("devices.unnamed");

  // Untouched, the picker follows the server; once edited, it keeps only groups that still exist.
  const names = new Set(groups.map((g) => g.name));
  const pickedGroups = draftGroups ? draftGroups.filter((g) => names.has(g)) : device.groups;

  const run = async (action: () => Promise<string | void>, fallback: MessageKey = "common.saveFailed") => {
    setError("");
    setNotice("");
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (err) {
      setError(t.error(err, fallback));
    }
  };

  const patch = (body: Record<string, unknown>) =>
    apiJson(`/api/devices/${encodeURIComponent(device.id)}`, { method: "PATCH", body: JSON.stringify(body) });

  const save = () =>
    run(async () => {
      await patch({
        name,
        ...(sameGroups(pickedGroups, device.groups) ? {} : { groups: pickedGroups }),
        mutedGroups: muted
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setDraftGroups(null);
      await onChanged();
      return t("devices.saved");
    });

  const setDisabled = (disabled: boolean) =>
    run(async () => {
      await patch({ disabled });
      await onChanged();
      return t(disabled ? "devices.disabledNotice" : "devices.approvedNotice");
    });

  const reassign = (value: string) =>
    run(async () => {
      await patch({ ownerId: value === NO_OWNER ? null : value });
      await onChanged();
      return t("devices.ownerSaved");
    });

  const rotate = () => {
    if (!confirm(t("devices.confirmRotate", { name: label }))) return;
    run(async () => {
      const data = await apiJson<{ deviceKey: string }>(`/api/devices/${encodeURIComponent(device.id)}/rotate-key`, { method: "POST" });
      await onChanged();
      return t("devices.newKey", { key: data.deviceKey });
    }, "devices.rotateFailed");
  };

  const remove = () => {
    if (!confirm(t("devices.confirmDelete", { name: label }))) return;
    run(async () => {
      await apiJson(`/api/devices/${encodeURIComponent(device.id)}`, { method: "DELETE" });
      onDeleted();
    }, "common.deleteFailed");
  };

  const createGroup = async (groupName: string): Promise<boolean> => {
    setError("");
    try {
      const data = await apiJson<{ group: ApiGroup }>("/api/groups", {
        method: "POST",
        body: JSON.stringify({ name: groupName }),
      });
      onGroupCreated(data.group);
      setDraftGroups([...pickedGroups, data.group.name].sort(byName));
      return true;
    } catch (err) {
      setError(t.error(err, "common.saveFailed"));
      return false;
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(device.deviceKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    }
  };

  return (
    <>
      <SheetHeader className="pr-12">
        <div className="flex items-center gap-2">
          <SheetTitle className="truncate">{label}</SheetTitle>
          <StatusBadge device={device} />
        </div>
        <SheetDescription>
          {device.platform || t("devices.unknownPlatform")} ·{" "}
          {t("devices.created", { date: formatDateTime(device.createdAt) })}
          {device.lastSeenAt ? ` · ${t("devices.lastSeen", { time: formatRelative(device.lastSeenAt, locale) })}` : ""}
        </SheetDescription>
      </SheetHeader>

      <div className="space-y-4 px-4 pb-4">
        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm break-all">{notice}</div>
        )}

        <Button
          className="w-full"
          variant={device.disabled ? "default" : "outline"}
          onClick={() => setDisabled(!device.disabled)}
        >
          {device.disabled ? t("devices.approve") : t("devices.disable")}
        </Button>

        <div className="space-y-1.5">
          <span className="text-xs text-muted-foreground">{t("devices.key")}</span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-muted p-2 font-mono text-xs">{device.deviceKey}</code>
            <Button variant="outline" size="sm" onClick={copy}>
              {copied ? t("common.copied") : t("common.copy")}
            </Button>
            <Button variant="outline" size="sm" onClick={rotate}>
              {t("devices.rotate")}
            </Button>
          </div>
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="space-y-1.5">
            <label className="text-xs text-muted-foreground" htmlFor="device-name">
              {t("devices.name")}
            </label>
            <Input
              id="device-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("devices.namePlaceholder")}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-muted-foreground" htmlFor="device-muted">
              {t("devices.muted")}
            </label>
            <Input
              id="device-muted"
              value={muted}
              onChange={(e) => setMuted(e.target.value)}
              placeholder={t("devices.mutedPlaceholder")}
            />
          </div>
          <GroupPicker groups={groups} value={pickedGroups} onChange={setDraftGroups} onCreate={createGroup} />
          <Button type="submit" size="sm">
            {t("common.save")}
          </Button>
        </form>

        {users && (
          <div className="space-y-1.5 border-t pt-4">
            <span className="text-xs text-muted-foreground">{t("devices.owner")}</span>
            <Select
              value={device.owner?.id ?? NO_OWNER}
              onValueChange={(value) => value && value !== (device.owner?.id ?? NO_OWNER) && reassign(value)}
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

        <div className="border-t pt-4">
          <Button size="sm" variant="destructive" onClick={remove}>
            {t("devices.delete")}
          </Button>
        </div>
      </div>
    </>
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
