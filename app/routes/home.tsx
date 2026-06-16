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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  subscribeToPush,
  getExistingSubscription,
  getPermissionState,
  getUserId,
} from "@/lib/push";
import type { Route } from "./+types/home";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "PWA Push Test" },
    { name: "description", content: "Test push notifications on iOS PWA" },
  ];
}

const GROUPS = ["default", "vip", "beta", "admin"] as const;

type Status = "idle" | "subscribing" | "subscribed" | "error";

export default function Home() {
  const [status, setStatus] = useState<Status>("idle");
  const [permission, setPermission] = useState<string>("default");
  const [error, setError] = useState<string>("");
  const [isStandalone, setIsStandalone] = useState(false);
  const [userId, setUserId] = useState("");
  const [group, setGroup] = useState("default");
  const [subscribedGroup, setSubscribedGroup] = useState("");

  useEffect(() => {
    setUserId(getUserId());
    setPermission(getPermissionState());
    setIsStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone ===
          true
    );
    getExistingSubscription().then((sub) => {
      if (sub) {
        setStatus("subscribed");
        const stored = localStorage.getItem("pwa-push-group");
        if (stored) setSubscribedGroup(stored);
      }
    });
  }, []);

  const handleSubscribe = useCallback(async () => {
    setStatus("subscribing");
    setError("");
    try {
      await subscribeToPush(userId, group);
      setStatus("subscribed");
      setPermission("granted");
      setSubscribedGroup(group);
      localStorage.setItem("pwa-push-group", group);
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Subscription failed");
    }
  }, [userId, group]);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "";

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-b from-background to-muted/30">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">PWA Push Test</CardTitle>
          <CardDescription>Push notification proof of concept</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">User ID</span>
              <code className="text-xs font-mono truncate max-w-[180px]">
                {userId || "..."}
              </code>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Permission</span>
              <Badge
                variant={
                  permission === "granted"
                    ? "default"
                    : permission === "denied"
                      ? "destructive"
                      : "secondary"
                }
              >
                {permission}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">
                Standalone PWA
              </span>
              <Badge variant={isStandalone ? "default" : "secondary"}>
                {isStandalone ? "Yes" : "No"}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Subscription</span>
              <Badge variant={status === "subscribed" ? "default" : "secondary"}>
                {status === "subscribed" ? "Active" : "None"}
              </Badge>
            </div>
            {subscribedGroup && (
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Group</span>
                <Badge variant="outline">{subscribedGroup}</Badge>
              </div>
            )}
          </div>

          {!isStandalone && (
            <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
              <strong>iOS requires this app to be added to Home Screen
              first.</strong>
              <br />
              Tap Share &rarr; &ldquo;Add to Home Screen&rdquo;, then open
              from there.
            </div>
          )}

          {status !== "subscribed" && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-sm text-muted-foreground">
                  Select Group
                </label>
                <Select value={group} onValueChange={setGroup}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GROUPS.map((g) => (
                      <SelectItem key={g} value={g}>
                        {g}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                onClick={handleSubscribe}
                disabled={status === "subscribing" || permission === "denied"}
                className="w-full"
                size="lg"
              >
                {status === "subscribing"
                  ? "Subscribing..."
                  : permission === "denied"
                    ? "Permission Denied"
                    : "Enable Notifications"}
              </Button>
            </div>
          )}

          {status === "subscribed" && (
            <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm text-green-700 dark:text-green-400 space-y-3">
              <p className="font-medium">Subscribed! Send via curl:</p>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Push to this user:</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl -X POST {origin}/api/send {"\\"}<br />
                  {"  "}-H "Content-Type: application/json" {"\\"}<br />
                  {"  "}-d {`'{"title":"Hi","body":"Hello!","userId":"${userId.slice(0, 8)}..."}'`}
                </code>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Push to group:</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl -X POST {origin}/api/send {"\\"}<br />
                  {"  "}-H "Content-Type: application/json" {"\\"}<br />
                  {"  "}-d {'\'{"title":"VIP","body":"Hi!","group":"vip"}\''}
                </code>
              </div>

              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">List all subscriptions:</p>
                <code className="block text-xs break-all bg-black/5 dark:bg-white/5 p-2 rounded">
                  curl {origin}/api/subscriptions
                </code>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
