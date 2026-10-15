import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiJson } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { ApiDevice } from "@/lib/types";
import type { Route } from "./+types/overview";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.overview")} - biubiubiu` }];
}

interface Stats {
  devices: { total: number; disabled: number };
  last24h: { sent: number; failed: number; skipped: number };
}

export default function Overview() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [waiting, setWaiting] = useState<ApiDevice[]>([]);
  const [error, setError] = useState("");
  const { t } = useI18n();

  const load = useCallback(async () => {
    setError("");
    try {
      const [statsData, devicesData] = await Promise.all([
        apiJson<Stats>("/api/admin/stats"),
        apiJson<{ devices: ApiDevice[] }>("/api/devices"),
      ]);
      setStats(statsData);
      setWaiting(devicesData.devices.filter((d) => d.disabled));
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const approve = useCallback(
    async (device: ApiDevice) => {
      try {
        await apiJson(`/api/devices/${device.id}`, {
          method: "PATCH",
          body: JSON.stringify({ disabled: false }),
        });
        load();
      } catch (err) {
        setError(t.error(err, "common.saveFailed"));
      }
    },
    [load, t]
  );

  const tiles: Array<{ label: MessageKey; value: number | undefined; to: string; tone?: string }> = [
    { label: "admin.overview.devices", value: stats?.devices.total, to: "/admin/devices" },
    { label: "admin.overview.disabled", value: stats?.devices.disabled, to: "/admin/devices" },
    { label: "admin.overview.sent", value: stats?.last24h.sent, to: "/admin/logs" },
    {
      label: "admin.overview.failed",
      value: stats?.last24h.failed,
      to: "/admin/logs",
      tone: stats?.last24h.failed ? "text-destructive" : undefined,
    },
    { label: "admin.overview.skipped", value: stats?.last24h.skipped, to: "/admin/logs" },
  ];

  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("admin.nav.overview")}</h1>
        <Button variant="outline" size="sm" onClick={load}>
          {t("common.refresh")}
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map(({ label, value, to, tone }) => (
          <Link key={label} to={to}>
            <Card size="sm" className="h-full transition-colors hover:bg-muted/50">
              <CardContent className="space-y-1">
                <p className="text-xs text-muted-foreground">{t(label)}</p>
                <p className={`text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{value ?? "–"}</p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("admin.overview.waiting")}</CardTitle>
          <CardDescription>{t("admin.overview.waitingHint")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {waiting.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("admin.overview.noneWaiting")}</p>
          ) : (
            waiting.map((device) => (
              <div key={device.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {device.name || device.platform || t("devices.unnamed")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {device.groups.join(", ") || t("groups.none")} · {t("devices.created", { date: formatDateTime(device.createdAt) })}
                  </p>
                </div>
                <Button size="sm" onClick={() => approve(device)}>
                  {t("devices.approve")}
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
