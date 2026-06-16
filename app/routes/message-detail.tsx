import { Link } from "react-router";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Route } from "./+types/message-detail";

export function meta({ params }: Route.MetaArgs) {
  return [{ title: `Message ${params.id} - PWA Push Test` }];
}

const MESSAGE_DB: Record<string, { title: string; body: string; time: string }> = {
  "msg-001": { title: "Welcome!", body: "Thanks for joining our platform. We're excited to have you on board!", time: "2 min ago" },
  "msg-002": { title: "New feature released", body: "Check out our latest update with dark mode support, improved performance, and new notification controls.", time: "1 hour ago" },
  "msg-003": { title: "Your order shipped", body: "Order #12345 has been shipped and is on its way! Expected delivery: 3-5 business days.", time: "3 hours ago" },
  "msg-004": { title: "Weekly digest", body: "Here's what happened this week: 5 new messages, 2 friend requests, and 1 achievement unlocked.", time: "1 day ago" },
};

export default function MessageDetail({ params }: Route.ComponentProps) {
  const msg = MESSAGE_DB[params.id];

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Link to="/messages">
          <Button variant="ghost" size="sm">&larr; Back</Button>
        </Link>
        <Badge variant="outline">Dynamic Route</Badge>
      </div>

      {msg ? (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>{msg.title}</CardTitle>
              <span className="text-xs text-muted-foreground">{msg.time}</span>
            </div>
            <CardDescription>
              Message ID: <code className="text-xs">{params.id}</code>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm">{msg.body}</p>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="pt-6 text-center text-muted-foreground">
            Message <code>{params.id}</code> not found.
          </CardContent>
        </Card>
      )}

      <div className="rounded-lg border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
        <p className="font-medium text-foreground">Push notification URL example:</p>
        <code className="block break-all bg-background p-2 rounded">
          {"{"}"title":"New Message","body":"You have a message!","url":"/messages/{params.id}"{"}"}
        </code>
      </div>
    </div>
  );
}
