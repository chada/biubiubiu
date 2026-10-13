import { useCallback, useEffect, useState } from "react";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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

export default function Scheduled() {
  const [rows, setRows] = useState<ApiScheduled[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { t } = useI18n();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiJson<{ scheduled: ApiScheduled[] }>("/api/scheduled?limit=100");
      setRows(data.scheduled);
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
    setLoading(false);
  }, [t]);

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

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <BiuLoader label={t("common.loading")} />
      ) : rows.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {t("admin.scheduled.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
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
        </div>
      )}
    </div>
  );
}
