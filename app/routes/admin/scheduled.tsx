import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { AdminHeader, AlertBanner, EmptyCard, FilterSelect, RefreshButton } from "@/components/admin-shared";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { apiJson } from "@/lib/api";
import { usePagedRequests, useSubmitOnce } from "@/lib/admin-requests";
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
  const [error, setError] = useState("");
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

  const replacePage = useCallback((data: ScheduledList) => {
    setRows(data.scheduled);
    setNextCursor(data.nextCursor);
  }, []);
  const appendPage = useCallback((data: ScheduledList) => {
    setRows(prev => [...prev, ...data.scheduled]);
    setNextCursor(data.nextCursor);
  }, []);
  const loadError = useCallback((error: unknown) => setError(t.error(error, "common.loadFailed")), [t]);
  const clearError = useCallback(() => setError(""), []);
  const { load, loadMore, loading, loadingMore, invalidate, revalidate } = usePagedRequests(fetchPage, replacePage, appendPage, loadError, clearError);
  const submitOnce = useSubmitOnce(fetchPage, revalidate);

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

  const cancel = useCallback((row: ApiScheduled) => submitOnce(row.id, async () => {
    if (!confirm(t("admin.scheduled.confirmCancel"))) return false;
    invalidate();
    await apiJson(`/api/scheduled/${encodeURIComponent(row.id)}`, { method: "DELETE" });
    return true;
  }, undefined, err => setError(t.error(err, "common.actionFailed"))),
  [submitOnce, invalidate, t]);

  const describeTarget = (row: ApiScheduled): string => {
    const target = row.payload?.target ?? {};
    if (target.deviceKeys?.length) return t("admin.scheduled.toDevices", { count: target.deviceKeys.length });
    if (target.toGroup) return t("admin.scheduled.toGroup", { group: target.toGroup });
    if (target.userId) return t("admin.scheduled.toUser", { id: target.userId });
    return t("send.target.all");
  };

  return (
    <div className="space-y-4">
      <AdminHeader title={t("admin.nav.scheduled")} actions={<RefreshButton onClick={load} disabled={loading} label={t("common.refresh")} />} />
      <p className="text-sm text-muted-foreground">{t("admin.scheduled.description")}</p>

      <FilterSelect
        value={status}
        onChange={setStatus}
        label={t("admin.scheduled.filter.status")}
        triggerClassName="w-full sm:w-48"
        display={(value) => statusLabel(value)}
        options={[...Object.keys(STATUS), ALL].map((value) => ({ value, label: statusLabel(value) }))}
      />
      <AlertBanner error={error} />

      {loading && rows.length === 0 ? (
        <BiuLoader label={t("common.loading")} />
      ) : rows.length === 0 ? (
        <EmptyCard>{status === ALL ? t("admin.scheduled.empty") : t("admin.scheduled.noMatch")}</EmptyCard>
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
              <Button variant="outline" size="sm" onClick={() => loadMore(nextCursor)} disabled={loadingMore || loading}>
                {loadingMore ? t("common.loading") : t("messages.loadMore")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
