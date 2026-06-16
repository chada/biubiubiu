import { Link } from "react-router";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { Route } from "./+types/messages";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Messages - PWA Push Test" }];
}

const MESSAGES = [
  { id: "msg-001", title: "Welcome!", preview: "Thanks for joining our platform.", time: "2 min ago" },
  { id: "msg-002", title: "New feature released", preview: "Check out our latest update with dark mode support.", time: "1 hour ago" },
  { id: "msg-003", title: "Your order shipped", preview: "Order #12345 is on its way!", time: "3 hours ago" },
  { id: "msg-004", title: "Weekly digest", preview: "Here's what happened this week...", time: "1 day ago" },
];

export default function Messages() {
  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Messages</h1>
        <Badge variant="secondary">{MESSAGES.length} items</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Static page — push notifications can link here with{" "}
        <code className="text-xs bg-muted px-1 rounded">url: "/messages"</code>
      </p>
      <div className="space-y-3">
        {MESSAGES.map((msg) => (
          <Link key={msg.id} to={`/messages/${msg.id}`} className="block">
            <Card className="transition-colors hover:bg-muted/50">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">{msg.title}</CardTitle>
                  <span className="text-xs text-muted-foreground">{msg.time}</span>
                </div>
              </CardHeader>
              <CardContent>
                <CardDescription>{msg.preview}</CardDescription>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
