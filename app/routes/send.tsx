import { useState, useEffect, useCallback } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Route } from "./+types/send";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Send Push - PWA Push Test" }];
}

const GROUPS = ["default", "vip", "beta", "admin"] as const;
const URL_PRESETS = [
  { label: "Home", value: "/" },
  { label: "Messages", value: "/messages" },
  { label: "Message #001", value: "/messages/msg-001" },
  { label: "Message #002", value: "/messages/msg-002" },
  { label: "Alerts", value: "/alerts" },
];

interface SubInfo {
  id: string;
  userId: string;
  group: string;
  tags: string[];
}

export default function SendPage() {
  const [title, setTitle] = useState("Test Notification");
  const [body, setBody] = useState("Hello from PWA Push Test!");
  const [url, setUrl] = useState("/");
  const [target, setTarget] = useState<"all" | "group" | "user">("all");
  const [group, setGroup] = useState("default");
  const [userId, setUserId] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<string>("");
  const [subs, setSubs] = useState<SubInfo[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(true);

  const fetchSubs = useCallback(async () => {
    setLoadingSubs(true);
    try {
      const res = await fetch("/api/subscriptions");
      const data = await res.json<{ subscriptions: SubInfo[] }>();
      setSubs(data.subscriptions);
      if (data.subscriptions.length > 0 && !userId) {
        setUserId(data.subscriptions[0].userId);
      }
    } catch {
      /* ignore */
    }
    setLoadingSubs(false);
  }, [userId]);

  useEffect(() => {
    fetchSubs();
  }, [fetchSubs]);

  const handleSend = useCallback(async () => {
    setSending(true);
    setResult("");
    try {
      const payload: Record<string, unknown> = { title, body, url };
      if (target === "group") payload.group = group;
      if (target === "user") payload.userId = userId;
      const res = await fetch("/api/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json<{
        sent: number;
        failed: number;
        skipped: number;
        total: number;
      }>();
      setResult(
        `sent: ${data.sent}, failed: ${data.failed}, skipped: ${data.skipped}, total: ${data.total}`
      );
    } catch (err) {
      setResult(`Error: ${err instanceof Error ? err.message : "Unknown"}`);
    }
    setSending(false);
  }, [title, body, url, target, group, userId]);

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Send Push Notification</h1>
        <Button variant="outline" size="sm" onClick={fetchSubs}>
          Refresh
        </Button>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Message</CardTitle>
            <CardDescription>Configure the notification content</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Title</label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Body</label>
              <Input value={body} onChange={(e) => setBody(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Click URL</label>
              <Select value={url} onValueChange={setUrl}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {URL_PRESETS.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label} <span className="text-muted-foreground ml-1">({p.value})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Custom URL"
                className="text-xs"
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Target</CardTitle>
            <CardDescription>Who should receive this</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {(["all", "group", "user"] as const).map((t) => (
                <Button
                  key={t}
                  variant={target === t ? "default" : "outline"}
                  size="sm"
                  onClick={() => setTarget(t)}
                >
                  {t === "all" ? "All" : t === "group" ? "Group" : "User"}
                </Button>
              ))}
            </div>

            {target === "group" && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium">Group</label>
                <Select value={group} onValueChange={setGroup}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GROUPS.map((g) => (
                      <SelectItem key={g} value={g}>{g}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {target === "user" && (
              <div className="space-y-1.5">
                <label className="text-sm font-medium">User ID</label>
                {subs.length > 0 ? (
                  <Select value={userId} onValueChange={setUserId}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {subs.map((s) => (
                        <SelectItem key={s.userId} value={s.userId}>
                          <span className="font-mono text-xs">{s.userId.slice(0, 12)}...</span>
                          <Badge variant="outline" className="ml-2 text-xs">{s.group}</Badge>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                    placeholder="Enter user ID"
                  />
                )}
              </div>
            )}

            <Button
              onClick={handleSend}
              disabled={sending}
              className="w-full"
              size="lg"
            >
              {sending ? "Sending..." : "Send Push Notification"}
            </Button>

            {result && (
              <div className="rounded-lg border bg-muted/50 p-3 text-sm font-mono">
                {result}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Subscriptions
            <Badge variant="secondary" className="ml-2">{subs.length}</Badge>
          </CardTitle>
          <CardDescription>Currently registered push subscriptions</CardDescription>
        </CardHeader>
        <CardContent>
          {loadingSubs ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : subs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No subscriptions yet.</p>
          ) : (
            <div className="space-y-2">
              {subs.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between text-sm border rounded-md p-2"
                >
                  <code className="text-xs truncate max-w-[200px]">{s.userId}</code>
                  <Badge variant="outline">{s.group}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
