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
  subscribeToPush,
  getExistingSubscription,
  getPermissionState,
} from "@/lib/push";
import type { Route } from "./+types/home";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "PWA Push Test" },
    { name: "description", content: "Test push notifications on iOS PWA" },
  ];
}

type Status = "idle" | "subscribing" | "subscribed" | "error";

export default function Home() {
  const [status, setStatus] = useState<Status>("idle");
  const [permission, setPermission] = useState<string>("default");
  const [error, setError] = useState<string>("");
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    setPermission(getPermissionState());
    setIsStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone ===
          true
    );
    getExistingSubscription().then((sub) => {
      if (sub) setStatus("subscribed");
    });
  }, []);

  const handleSubscribe = useCallback(async () => {
    setStatus("subscribing");
    setError("");
    try {
      await subscribeToPush();
      setStatus("subscribed");
      setPermission("granted");
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Subscription failed");
    }
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-b from-background to-muted/30">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">PWA Push Test</CardTitle>
          <CardDescription>
            Push notification proof of concept
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">
                Permission
              </span>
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
              <span className="text-sm text-muted-foreground">
                Subscription
              </span>
              <Badge
                variant={
                  status === "subscribed" ? "default" : "secondary"
                }
              >
                {status === "subscribed" ? "Active" : "None"}
              </Badge>
            </div>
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
          )}

          {status === "subscribed" && (
            <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-center text-sm text-green-700 dark:text-green-400">
              Subscribed! Send a notification via curl:
              <code className="mt-2 block text-xs break-all">
                curl -X POST {typeof window !== "undefined" ? window.location.origin : ""}/api/send -H "Content-Type: application/json" -d {"'{\"title\":\"Test\",\"body\":\"Hello!\"}'"}
              </code>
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
