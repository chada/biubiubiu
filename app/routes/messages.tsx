import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { MasterKeyGate } from "@/components/master-key-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiJson } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { syncAppBadge } from "@/lib/push";
import type { ApiMessage } from "@/lib/types";
import type { Route } from "./+types/messages";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Messages - PWA Push" }];
}

function MessageList() {
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = filter ? `?group=${encodeURIComponent(filter)}` : "";
      const data = await apiJson<{ messages: ApiMessage[]; groups: string[]; unread: number }>(
        `/api/messages${query}`
      );
      setMessages(data.messages);
      setGroups(data.groups);
      setUnread(data.unread);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
    setLoading(false);
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    syncAppBadge(unread);
  }, [unread]);

  const markAllRead = useCallback(async () => {
    try {
      await apiJson("/api/messages/read-all", { method: "POST" });
      setMessages((prev) => prev.map((m) => ({ ...m, read: 1 })));
      setUnread(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    }
  }, []);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">
          Messages
          {unread > 0 && (
            <Badge className="ml-2" variant="destructive">
              {unread} 未读
            </Badge>
          )}
        </h1>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            刷新
          </Button>
          <Button variant="outline" size="sm" onClick={markAllRead} disabled={unread === 0}>
            全部已读
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {["", ...groups].map((g) => (
          <Button
            key={g || "all"}
            variant={filter === g ? "default" : "outline"}
            size="sm"
            className="shrink-0"
            onClick={() => setFilter(g)}
          >
            {g || "全部"}
          </Button>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-muted-foreground">加载中...</p>
      ) : messages.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            暂无消息。发送一条推送后会自动出现在这里。
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {messages.map((msg) => (
            <Link key={msg.id} to={`/messages/${msg.id}`} className="block">
              <Card className={`transition-colors hover:bg-muted/50 ${msg.read ? "" : "border-primary/40"}`}>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base truncate">
                      {msg.encrypted ? "🔒 " : ""}
                      {msg.title || (msg.encrypted ? "加密消息" : "(无标题)")}
                    </CardTitle>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {formatRelative(msg.created_at)}
                    </span>
                  </div>
                  {msg.subtitle && (
                    <CardDescription className="text-xs">{msg.subtitle}</CardDescription>
                  )}
                </CardHeader>
                <CardContent className="space-y-2">
                  <CardDescription className="line-clamp-2 break-all">
                    {msg.encrypted ? "加密内容（在详情页解密）" : msg.body}
                  </CardDescription>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-xs">
                      {msg.group_name}
                    </Badge>
                    {msg.level !== "active" && (
                      <Badge variant="secondary" className="text-xs">
                        {msg.level}
                      </Badge>
                    )}
                    {!msg.read && <span className="size-2 rounded-full bg-primary" />}
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Messages() {
  return (
    <MasterKeyGate>
      <MessageList />
    </MasterKeyGate>
  );
}
