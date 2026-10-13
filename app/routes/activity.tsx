import { useCallback, useEffect, useState } from "react";
import { MasterKeyGate } from "@/components/master-key-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { apiJson } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { ApiLog } from "@/lib/types";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { Route } from "./+types/activity";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("nav.activity")} - biubiubiu` }];
}

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-green-500/10 text-green-700 border-green-500/30",
  failed: "bg-red-500/10 text-red-600 border-red-500/30",
  skipped: "bg-muted text-muted-foreground",
};

const STATUS_LABEL: Record<string, MessageKey> = {
  sent: "activity.status.sent",
  failed: "activity.status.failed",
  skipped: "activity.status.skipped",
};

function ActivityInner() {
  const [logs, setLogs] = useState<ApiLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { t } = useI18n();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiJson<{ logs: ApiLog[] }>("/api/logs?limit=100");
      setLogs(data.logs);
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("nav.activity")}</h1>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {t("common.refresh")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("activity.description")}</p>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : logs.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {t("activity.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {logs.map((log) => (
            <Card key={log.id} className={`${STATUS_STYLE[log.status] ?? ""}`}>
              <CardContent className="py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium truncate">
                    {log.message_title || t("common.untitled")}
                  </span>
                  <Badge variant="outline" className="text-xs shrink-0">
                    {STATUS_LABEL[log.status] ? t(STATUS_LABEL[log.status]) : log.status}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="truncate">
                    {log.device_name || t("common.unknownDevice")}
                    {log.message_group ? ` · ${log.message_group}` : ""}
                    {log.http_status ? ` · HTTP ${log.http_status}` : ""}
                  </span>
                  <span className="shrink-0">{formatDateTime(log.created_at)}</span>
                </div>
                {log.error && (
                  <p className="text-xs text-destructive break-all">{log.error}</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Activity() {
  return (
    <MasterKeyGate>
      <ActivityInner />
    </MasterKeyGate>
  );
}
