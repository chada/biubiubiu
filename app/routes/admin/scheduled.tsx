import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { ApiScheduled } from "@/lib/types";
import type { Route } from "./+types/scheduled";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.scheduled")} - biubiubiu` }];
}

const STATUS: Record<string, { label: MessageKey; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "admin.scheduled.status.pending", variant: "default" },
  sending: { label: "admin.scheduled.status.sending", variant: "secondary" },
  sent: { label: "admin.scheduled.status.sent", variant: "outline" },
  failed: { label: "admin.scheduled.status.failed", variant: "destructive" },
  canceled: { label: "admin.scheduled.status.canceled", variant: "secondary" },
};

const PAGE_SIZE = 50;
/** The list opens on what is still to come; `?status=all` shows everything. */
const DEFAULT_STATUS = "pending";
const ALL = "all";

interface ScheduledList {
  scheduled: ApiScheduled[];
  nextCursor: string | null;
}

export default function Scheduled() {
  const [params, setParams] = useSearchParams();
  const raw = params.get("status");
  const status = raw === ALL || (raw && STATUS[raw]) ? raw : DEFAULT_STATUS;
  const [rows, setRows] = useState<ApiScheduled[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const { t } = useI18n();

  const fetchPage = useCallback(
    (cursor: string | null) => {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (status !== ALL) query.set("status", status);
      if (cursor) query.set("cursor", cursor);
      return apiJson<ScheduledList>(`/api/scheduled?${query}`);
    },
    [status]
  );

  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const data = await fetchPage(null);
      if (request !== latest.current) return;
      setRows(data.scheduled);
      setNextCursor(data.nextCursor);
    } catch (err) {
      if (request === latest.current) setError(t.error(err, "common.loadFailed"));
    }
    if (request === latest.current) setLoading(false);
  }, [fetchPage, t]);

  const loadMore = async () => {
    if (!nextCursor) return;
    const request = latest.current;
    setLoadingMore(true);
    try {
      const data = await fetchPage(nextCursor);
      // A filter change meanwhile started a new list; this page belongs to the old one.
      if (request !== latest.current) return;
      setRows((prev) => [...prev, ...data.scheduled]);
      setNextCursor(data.nextCursor);
    } catch (err) {
      if (request === latest.current) setError(t.error(err, "common.loadFailed"));
    } finally {
      // Also on the early return above, or the new list's button would stay disabled.
      setLoadingMore(false);
    }
  };

  const setStatus = (value: string | null) => {
    if (!value) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === DEFAULT_STATUS) next.delete("status");
        else next.set("status", value);
        return next;
      },
      { replace: true }
    );
  };
  const statusLabel = (value: string) =>
    value === ALL ? t("admin.scheduled.filter.all") : STATUS[value] ? t(STATUS[value].label) : value;

  useEffect(() => {
    load();
  }, [load]);

  const cancel = useCallback(
    async (row: ApiScheduled) => {
      if (!confirm(t("admin.scheduled.confirmCancel"))) return;
      try {
        await apiJson(`/api/scheduled/${encodeURIComponent(row.id)}`, { method: "DELETE" });
        load();
      } catch (err) {
        setError(t.error(err, "common.actionFailed"));
      }
    },
    [load, t]
  );

  const describeTarget = (row: ApiScheduled): string => {
    const target = row.payload?.target ?? {};
    if (target.deviceKeys?.length) return t("admin.scheduled.toDevices", { count: target.deviceKeys.length });
    if (target.toGroup) return t("admin.scheduled.toGroup", { group: target.toGroup });
    if (target.userId) return t("admin.scheduled.toUser", { id: target.userId });
    return t("send.target.all");
  };

  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("admin.nav.scheduled")}</h1>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {t("common.refresh")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("admin.scheduled.description")}</p>

      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-full sm:w-48" aria-label={t("admin.scheduled.filter.status")}>
          <SelectValue>{(value: string) => statusLabel(value)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {[...Object.keys(STATUS), ALL].map((value) => (
            <SelectItem key={value} value={value}>
              {statusLabel(value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading && rows.length === 0 ? (
        <BiuLoader label={t("common.loading")} />
      ) : rows.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {status === ALL ? t("admin.scheduled.empty") : t("admin.scheduled.noMatch")}
          </CardContent>
        </Card>
      ) : (
        <div className={`space-y-2 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {rows.map((row) => {
            const status = STATUS[row.status];
            const input = row.payload?.input;
            return (
              <Card key={row.id}>
                <CardContent className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">
                      {input?.title || input?.body || t("common.untitled")}
                    </span>
                    <Badge variant={status?.variant ?? "outline"} className="shrink-0 text-xs">
                      {status ? t(status.label) : row.status}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">
                      {t("admin.scheduled.at", { time: formatDateTime(row.scheduledAt) })} · {describeTarget(row)}
                      {input?.group ? ` · ${input.group}` : ""}
                    </span>
                    {row.status === "pending" && (
                      <Button variant="outline" size="sm" className="shrink-0" onClick={() => cancel(row)}>
                        {t("admin.scheduled.cancel")}
                      </Button>
                    )}
                  </div>
                  {row.error && <p className="text-xs break-all text-destructive">{row.error}</p>}
                </CardContent>
              </Card>
            );
          })}
          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore || loading}>
                {loadingMore ? t("common.loading") : t("messages.loadMore")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
