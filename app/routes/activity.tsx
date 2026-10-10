import { useCallback, useEffect, useState } from "react";
import { MasterKeyGate } from "@/components/master-key-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { apiJson } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import type { ApiLog } from "@/lib/types";
import type { Route } from "./+types/activity";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Activity - PWA Push" }];
}

const STATUS_STYLE: Record<string, string> = {
  sent: "bg-green-500/10 text-green-700 border-green-500/30",
  failed: "bg-red-500/10 text-red-600 border-red-500/30",
  skipped: "bg-muted text-muted-foreground",
};

function ActivityInner() {
  const [logs, setLogs] = useState<ApiLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiJson<{ logs: ApiLog[] }>("/api/logs?limit=100");
      setLogs(data.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Activity</h1>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          刷新
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">最近 100 条投递记录（每条消息 × 每台设备）。</p>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">加载中...</p>
      ) : logs.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            暂无投递记录。
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {logs.map((log) => (
            <Card key={log.id} className={`${STATUS_STYLE[log.status] ?? ""}`}>
              <CardContent className="py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium truncate">
                    {log.message_title || "(无标题)"}
                  </span>
                  <Badge variant="outline" className="text-xs shrink-0">
                    {log.status}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="truncate">
                    {log.device_name || "未知设备"}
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
