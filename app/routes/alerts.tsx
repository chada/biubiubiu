import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { Route } from "./+types/alerts";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Alerts - PWA Push Test" }];
}

const ALERTS = [
  { id: 1, level: "critical", title: "Server Down", desc: "Production server is not responding.", time: "5 min ago" },
  { id: 2, level: "warning", title: "High CPU Usage", desc: "CPU usage exceeded 90% threshold.", time: "20 min ago" },
  { id: 3, level: "info", title: "Deployment Complete", desc: "v2.3.1 deployed successfully to production.", time: "1 hour ago" },
  { id: 4, level: "info", title: "SSL Certificate Renewed", desc: "Certificate for push.example.com renewed.", time: "2 hours ago" },
];

const LEVEL_COLORS: Record<string, string> = {
  critical: "bg-red-500/10 text-red-600 border-red-500/30",
  warning: "bg-yellow-500/10 text-yellow-600 border-yellow-500/30",
  info: "bg-blue-500/10 text-blue-600 border-blue-500/30",
};

export default function Alerts() {
  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Alerts</h1>
        <Badge variant="secondary">{ALERTS.length} active</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Static page — push notifications can link here with{" "}
        <code className="text-xs bg-muted px-1 rounded">url: "/alerts"</code>
      </p>
      <div className="space-y-3">
        {ALERTS.map((alert) => (
          <Card key={alert.id} className={LEVEL_COLORS[alert.level]}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base">{alert.title}</CardTitle>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-xs capitalize">{alert.level}</Badge>
                  <span className="text-xs text-muted-foreground">{alert.time}</span>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <CardDescription>{alert.desc}</CardDescription>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
