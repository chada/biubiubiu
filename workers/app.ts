import { Hono } from "hono";
import { cors } from "hono/cors";
import { RouterContextProvider, createRequestHandler } from "react-router";
import { buildPushHTTPRequest } from "@pushforge/builder";

type Env = {
  SUBSCRIPTIONS: KVNamespace;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
};

interface StoredSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userId: string;
  group: string;
  tags: string[];
}

const api = new Hono<{ Bindings: Env }>();

api.use("/api/*", cors());

api.get("/api/vapid-key", (c) => {
  return c.json({ publicKey: c.env.VAPID_PUBLIC_KEY });
});

api.post("/api/subscribe", async (c) => {
  const body = await c.req.json<{
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userId?: string;
    group?: string;
    tags?: string[];
  }>();
  if (!body.endpoint) {
    return c.json({ error: "Missing endpoint" }, 400);
  }
  const id = btoa(body.endpoint).replace(/[+/=]/g, "").slice(0, 64);
  const group = body.group || "default";
  const record: StoredSubscription = {
    endpoint: body.endpoint,
    keys: body.keys,
    userId: body.userId || id,
    group,
    tags: body.tags || [group],
  };
  await c.env.SUBSCRIPTIONS.put(id, JSON.stringify(record));
  return c.json({ success: true, id, userId: record.userId, group: record.group });
});

api.post("/api/send", async (c) => {
  const body = await c.req.json<{
    title?: string;
    body?: string;
    url?: string;
    tags?: string[];
    group?: string;
    userId?: string;
  }>();
  const title = body.title || "PWA Push Test";
  const pushBody = body.body || "Hello from Cloudflare Workers!";
  const url = body.url;
  const filterTags = body.tags || (body.group ? [body.group] : undefined);
  const filterUserId = body.userId;

  const privateJWK = JSON.parse(c.env.VAPID_PRIVATE_KEY);
  const list = await c.env.SUBSCRIPTIONS.list();
  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const key of list.keys) {
    const raw = await c.env.SUBSCRIPTIONS.get(key.name);
    if (!raw) continue;

    const sub: StoredSubscription = JSON.parse(raw);
    sub.tags = sub.tags || [sub.group || "default"];
    sub.group = sub.group || "default";
    sub.userId = sub.userId || key.name;

    if (filterUserId && sub.userId !== filterUserId) {
      skipped++;
      continue;
    }

    if (filterTags && filterTags.length > 0) {
      const hasTag = filterTags.some((t) => sub.tags.includes(t));
      if (!hasTag) {
        skipped++;
        continue;
      }
    }

    const payload: Record<string, string> = { title, body: pushBody };
    if (url) payload.url = url;

    try {
      const { endpoint, headers, body: reqBody } = await buildPushHTTPRequest({
        privateJWK,
        subscription: { endpoint: sub.endpoint, keys: sub.keys },
        message: {
          payload,
          adminContact: "mailto:test@example.com",
        },
      });
      const res = await fetch(endpoint, { method: "POST", headers, body: reqBody });
      if (res.status === 201) {
        sent++;
      } else {
        failed++;
        console.error("Push failed", key.name, res.status, await res.text());
        if (res.status === 410) await c.env.SUBSCRIPTIONS.delete(key.name);
      }
    } catch (err) {
      failed++;
      console.error("Push error", key.name, err);
    }
  }

  return c.json({ sent, failed, skipped, total: list.keys.length });
});

api.get("/api/subscriptions", async (c) => {
  const list = await c.env.SUBSCRIPTIONS.list();
  const subs: { id: string; userId: string; group: string; tags: string[] }[] = [];
  for (const key of list.keys) {
    const raw = await c.env.SUBSCRIPTIONS.get(key.name);
    if (!raw) continue;
    const sub: StoredSubscription = JSON.parse(raw);
    subs.push({ id: key.name, userId: sub.userId, group: sub.group, tags: sub.tags });
  }
  return c.json({ count: subs.length, subscriptions: subs });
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
