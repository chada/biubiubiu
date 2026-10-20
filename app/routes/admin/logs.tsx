import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiJson } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { ApiDevice, ApiLog } from "@/lib/types";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { Route } from "./+types/logs";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.logs")} - biubiubiu` }];
}

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-green-500/10 text-green-700 border-green-500/30",
  failed: "bg-red-500/10 text-red-600 border-red-500/30",
  skipped: "bg-muted text-muted-foreground",
  realert: "bg-amber-500/10 text-amber-700 border-amber-500/30",
};

const STATUS_LABEL: Record<string, MessageKey> = {
  sent: "activity.status.sent",
  failed: "activity.status.failed",
  skipped: "activity.status.skipped",
  realert: "activity.status.realert",
};

/** Select value for "no filter"; never a status, device id or range. */
const ALL = "__all";

const RANGES: Record<string, { ms: number; label: MessageKey }> = {
  "24h": { ms: 24 * 3600_000, label: "activity.filter.last24h" },
  "7d": { ms: 7 * 24 * 3600_000, label: "activity.filter.last7d" },
  "30d": { ms: 30 * 24 * 3600_000, label: "activity.filter.last30d" },
};

const PAGE_SIZES = [25, 50, 100];
const DEFAULT_PAGE_SIZE = 50;

interface LogsPage {
  logs: ApiLog[];
  nextCursor: string | null;
}

export default function Logs() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") && STATUS_LABEL[params.get("status")!] ? params.get("status")! : ALL;
  const device = params.get("device") || ALL;
  const range = params.get("range") && RANGES[params.get("range")!] ? params.get("range")! : ALL;
  const sizeParam = Number(params.get("size"));
  const size = PAGE_SIZES.includes(sizeParam) ? sizeParam : DEFAULT_PAGE_SIZE;
  const filtered = status !== ALL || device !== ALL || range !== ALL;

  // Cursors of the pages visited under the current filters; the last one is the page shown.
  // Keyed by the filters so a change (including back/forward) starts again at page 1.
  const filterKey = `${status}|${device}|${range}|${size}`;
  const [paging, setPaging] = useState<{ key: string; stack: (string | null)[] }>({ key: filterKey, stack: [null] });
  const stack = paging.key === filterKey ? paging.stack : [null];
  const cursor = stack[stack.length - 1];

  const [page, setPage] = useState<LogsPage | null>(null);
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError("");
    const query = new URLSearchParams({ limit: String(size) });
    if (status !== ALL) query.set("status", status);
    if (device !== ALL) query.set("device", device);
    if (range !== ALL) query.set("since", String(Date.now() - RANGES[range]!.ms));
    if (cursor) query.set("cursor", cursor);
    try {
      const data = await apiJson<LogsPage>(`/api/logs?${query}`);
      if (request === latest.current) setPage(data);
    } catch (err) {
      if (request === latest.current) setError(t.error(err, "common.loadFailed"));
    }
    if (request === latest.current) setLoading(false);
  }, [status, device, range, size, cursor, t]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    apiJson<{ devices: ApiDevice[] }>("/api/devices")
      .then((data) => setDevices(data.devices))
      .catch(() => {});
  }, []);

  const setFilter = (name: string, value: string | null) => {
    if (!value) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === ALL) next.delete(name);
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
        for (const name of ["status", "device", "range"]) next.delete(name);
        return next;
      },
      { replace: true }
    );

  const statusLabel = (value: string) => (STATUS_LABEL[value] ? t(STATUS_LABEL[value]) : value);
  const deviceLabel = (value: string) => {
    if (value === ALL) return t("activity.filter.allDevices");
    const found = devices.find((d) => d.id === value);
    if (found) return found.name || found.platform || t("devices.unnamed");
    // A deleted device: fall back to the name its logs recorded.
    return page?.logs.find((l) => l.device_id === value)?.device_name || t("common.unknownDevice");
  };
  const logs = page?.logs ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("admin.nav.logs")}</h1>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {t("common.refresh")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("activity.description")}</p>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(value) => setFilter("status", value)}>
          <SelectTrigger className="w-full sm:w-40" aria-label={t("activity.filter.status")}>
            <SelectValue>
              {(value: string) => (value === ALL ? t("activity.filter.allStatuses") : statusLabel(value))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("activity.filter.allStatuses")}</SelectItem>
            {Object.keys(STATUS_LABEL).map((s) => (
              <SelectItem key={s} value={s}>
                {statusLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={device} onValueChange={(value) => setFilter("device", value)}>
          <SelectTrigger className="w-full sm:w-56" aria-label={t("activity.filter.device")}>
            <SelectValue>{(value: string) => deviceLabel(value)}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("activity.filter.allDevices")}</SelectItem>
            {devices.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {deviceLabel(d.id)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={range} onValueChange={(value) => setFilter("range", value)}>
          <SelectTrigger className="w-full sm:w-44" aria-label={t("activity.filter.time")}>
            <SelectValue>
              {(value: string) => (RANGES[value] ? t(RANGES[value].label) : t("activity.filter.anyTime"))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("activity.filter.anyTime")}</SelectItem>
            {Object.entries(RANGES).map(([value, r]) => (
              <SelectItem key={value} value={value}>
                {t(r.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            {t("activity.filter.clear")}
          </Button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {!page && loading ? (
        <BiuLoader label={t("common.loading")} />
      ) : logs.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {filtered ? t("activity.noMatch") : t("activity.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
          {/* Wide screens: a table to scan; phones: the same rows as compact cards. */}
          <div className="hidden md:block rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">{t("activity.column.time")}</TableHead>
                  <TableHead>{t("activity.column.status")}</TableHead>
                  <TableHead>{t("activity.column.message")}</TableHead>
                  <TableHead>{t("activity.column.device")}</TableHead>
                  <TableHead className="pr-4">{t("activity.column.result")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="pl-4 text-muted-foreground tabular-nums">
                      {formatDateTime(log.created_at)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className={STATUS_STYLE[log.status]}>
                        {statusLabel(log.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-64">
                      <MessageCell log={log} />
                    </TableCell>
                    <TableCell className="max-w-48 truncate">{log.device_name || t("common.unknownDevice")}</TableCell>
                    <TableCell className="pr-4 max-w-72 whitespace-normal text-xs" title={log.error ?? undefined}>
                      <div className="line-clamp-2">
                        <ResultCell log={log} />
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="md:hidden space-y-2">
            {logs.map((log) => (
              <Card key={log.id} className={STATUS_STYLE[log.status]}>
                <CardContent className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-sm font-medium">
                    <MessageCell log={log} />
                    <Badge variant="outline" className="text-xs shrink-0">
                      {statusLabel(log.status)}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">{log.device_name || t("common.unknownDevice")}</span>
                    <span className="shrink-0 tabular-nums">{formatDateTime(log.created_at)}</span>
                  </div>
                  {(log.http_status || log.error) && (
                    <div className="text-xs">
                      <ResultCell log={log} />
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {(stack.length > 1 || page?.nextCursor || logs.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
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
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">{t("activity.page.current", { page: stack.length })}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || stack.length <= 1}
              onClick={() => setPaging({ key: filterKey, stack: stack.slice(0, -1) })}
            >
              {t("activity.page.previous")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || !page?.nextCursor}
              onClick={() => page?.nextCursor && setPaging({ key: filterKey, stack: [...stack, page.nextCursor] })}
            >
              {t("activity.page.next")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The message title, linked to its detail page while the message still exists. Once it is
 * replaced, deleted or expired, the title saved on the log is shown with a "deleted" badge.
 */
function MessageCell({ log }: { log: ApiLog }) {
  const { t } = useI18n();
  // The LEFT JOIN leaves message_group null once the message is deleted or expired.
  const exists = log.message_id && log.message_group !== null;
  const title = log.message_title || log.title || t("common.untitled");
  if (!exists) {
    if (!log.message_id) return <span className="block truncate text-muted-foreground">{title}</span>;
    // Logs written before titles were saved on them have nothing to show but the badge.
    if (!log.title) return <span className="block truncate text-muted-foreground">{t("activity.deletedMessage")}</span>;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <span className="truncate">{log.title}</span>
        <Badge variant="outline" className="shrink-0 text-muted-foreground">
          {t("activity.deletedBadge")}
        </Badge>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Link to={`/admin/messages/${log.message_id}`} className="truncate hover:underline">
        {title}
      </Link>
      {log.message_group && log.message_group !== "default" && (
        <Badge variant="secondary" className="shrink-0">
          {log.message_group}
        </Badge>
      )}
    </span>
  );
}

function ResultCell({ log }: { log: ApiLog }) {
  return (
    <span className="wrap-anywhere">
      {log.http_status ? <span className="tabular-nums text-muted-foreground">HTTP {log.http_status}</span> : null}
      {log.http_status && log.error ? " · " : null}
      {log.error && <span className="text-destructive">{log.error}</span>}
    </span>
  );
}
