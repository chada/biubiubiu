import { useCallback, useEffect, useState } from "react";
import { MasterKeyGate } from "@/components/master-key-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { ApiDevice } from "@/lib/types";
import type { Route } from "./+types/devices";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Devices - PWA Push" }];
}

interface Draft {
  name: string;
  group: string;
  muted: string;
}

function DevicesInner() {
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");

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
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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
        setNotice("已保存");
        load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "保存失败");
      }
    },
    [drafts, load]
  );

  const rotate = useCallback(
    async (device: ApiDevice) => {
      if (!confirm(`轮换「${device.name || device.platform || "设备"}」的 device key？旧 key 会立即失效。`)) return;
      try {
        const data = await apiJson<{ deviceKey: string }>(`/api/devices/${device.id}/rotate-key`, {
          method: "POST",
        });
        setNotice(`新 device key：${data.deviceKey}`);
        load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "轮换失败");
      }
    },
    [load]
  );

  const remove = useCallback(
    async (device: ApiDevice) => {
      if (!confirm(`删除设备「${device.name || device.platform || device.id}」？该设备将不再收到推送。`)) return;
      try {
        await apiJson(`/api/devices/${device.id}`, { method: "DELETE" });
        load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "删除失败");
      }
    },
    [load]
  );

  const copy = useCallback(async (key: string) => {
    await navigator.clipboard.writeText(key);
    setCopied(key);
    setTimeout(() => setCopied(""), 1500);
  }, []);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Devices</h1>
        <Button variant="outline" size="sm" onClick={load}>
          刷新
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

      {devices.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            暂无设备。在手机上打开首页并启用通知后，设备会出现在这里。
          </CardContent>
        </Card>
      ) : (
        devices.map((device) => {
          const draft = drafts[device.id] ?? { name: "", group: "", muted: "" };
          return (
            <Card key={device.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base truncate">
                    {device.name || device.platform || "未命名设备"}
                  </CardTitle>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">{device.group}</Badge>
                    {device.disabled && <Badge variant="destructive">已停用</Badge>}
                  </div>
                </div>
                <CardDescription>
                  {device.platform || "unknown"} · 创建于 {formatDateTime(device.createdAt)}
                  {device.lastSeenAt ? ` · 最近活跃 ${formatRelative(device.lastSeenAt)}` : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono truncate flex-1 bg-muted p-2 rounded">
                    {device.deviceKey}
                  </code>
                  <Button variant="outline" size="sm" onClick={() => copy(device.deviceKey)}>
                    {copied === device.deviceKey ? "已复制" : "复制"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => rotate(device)}>
                    轮换
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">名称</label>
                    <Input
                      value={draft.name}
                      onChange={(e) => updateDraft(device.id, { name: e.target.value })}
                      placeholder="如：我的 iPhone"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">分组</label>
                    <Input
                      value={draft.group}
                      onChange={(e) => updateDraft(device.id, { group: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs text-muted-foreground">静音分组（逗号分隔）</label>
                    <Input
                      value={draft.muted}
                      onChange={(e) => updateDraft(device.id, { muted: e.target.value })}
                      placeholder="如：beta, admin"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <Button size="sm" onClick={() => save(device)}>
                    保存
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => remove(device)}>
                    删除设备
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

export default function Devices() {
  return (
    <MasterKeyGate>
      <DevicesInner />
    </MasterKeyGate>
  );
}
