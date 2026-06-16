import { Hono } from "hono";
import { cors } from "hono/cors";
import { RouterContextProvider, createRequestHandler } from "react-router";
import webpush from "web-push";

type Env = {
  SUBSCRIPTIONS: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
};

const api = new Hono<{ Bindings: Env }>();

api.use("/api/*", cors());

api.get("/api/vapid-key", (c) => {
  return c.json({ publicKey: c.env.VAPID_PUBLIC_KEY });
});

api.post("/api/subscribe", async (c) => {
  const subscription = await c.req.json();
  const endpoint = subscription.endpoint;
  if (!endpoint) {
    return c.json({ error: "Missing endpoint" }, 400);
  }
  const id = btoa(endpoint).replace(/[+/=]/g, "").slice(0, 64);
  await c.env.SUBSCRIPTIONS.put(id, JSON.stringify(subscription));
  return c.json({ success: true, id });
});

api.post("/api/send", async (c) => {
  const body = await c.req.json<{ title?: string; body?: string }>();
  const title = body.title || "PWA Push Test";
  const pushBody = body.body || "Hello from Cloudflare Workers!";

  webpush.setVapidDetails(
    "mailto:test@example.com",
    c.env.VAPID_PUBLIC_KEY,
    c.env.VAPID_PRIVATE_KEY
  );

  const list = await c.env.SUBSCRIPTIONS.list();
  let sent = 0;
  let failed = 0;

  for (const key of list.keys) {
    const raw = await c.env.SUBSCRIPTIONS.get(key.name);
    if (!raw) continue;
    try {
      const subscription = JSON.parse(raw);
      await webpush.sendNotification(
        subscription,
        JSON.stringify({ title, body: pushBody })
      );
      sent++;
    } catch (err: unknown) {
      failed++;
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? (err as { statusCode: number }).statusCode
          : 0;
      if (statusCode === 410) {
        await c.env.SUBSCRIPTIONS.delete(key.name);
      }
      console.error("Push failed for", key.name, err);
    }
  }

  return c.json({ sent, failed, total: list.keys.length });
});

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE
);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return api.fetch(request, env as unknown as never, ctx);
    }

    const loadContext = new RouterContextProvider();
    (loadContext as Record<string, unknown>).cloudflare = { env, ctx };
    return requestHandler(request, loadContext);
  },
} satisfies ExportedHandler<Env>;
