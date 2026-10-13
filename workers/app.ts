import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { RouterContextProvider, createRequestHandler } from 'react-router';
import { enforceRateLimit, errorResponse, getCredential, requireMasterKey } from './auth';
import { barkEnvelope, handleBarkRequest } from './bark';
import { PayloadTooLargeError, assertPayloadFits, deliverMessage } from './deliver';
import { handleMcpRequest } from './mcp';
import { runCleanup, runDueScheduled } from './scheduled';
import {
  cancelScheduled,
  countUnread,
  deleteDevice,
  deleteMessage,
  countDevices,
  getDeviceByEndpoint,
  getDeviceById,
  getDeviceBySecretHash,
  getDeviceByUserId,
  getMessage,
  insertScheduled,
  listDevices,
  listMessages,
  listPushLogs,
  listScheduled,
  markAllMessagesRead,
  markMessageRead,
  updateDeviceFields,
  upsertDevice,
} from './store';
import type { DeviceRow, Env, MessageInput, SendTarget } from './types';
import {
  credentialsEqual,
  endpointHashId,
  isTrue,
  normalizeLevel,
  parseJsonArray,
  parseTime,
  randomDeviceKey,
  randomDeviceSecret,
  safeJson,
  sha256Hex,
  toInt,
} from './util';
import { VapidKeyError } from './vapid';

const api = new Hono<{ Bindings: Env }>();
api.use('/api/*', cors());
api.onError((err) => {
  // Misconfigured VAPID keys surface as a readable error instead of a bare 500.
  if (err instanceof VapidKeyError) return errorResponse(500, err.message);
  if (err instanceof PayloadTooLargeError) return errorResponse(413, err.message);
  if (err instanceof HTTPException) return err.getResponse();
  console.error(err);
  return errorResponse(500, 'Internal Server Error');
});

// ---------------------------------------------------------------- helpers

function publicDevice(device: DeviceRow) {
  return {
    id: device.id,
    name: device.name,
    deviceKey: device.device_key,
    group: device.group_name,
    tags: parseJsonArray(device.tags),
    mutedGroups: parseJsonArray(device.muted_groups),
    userId: device.user_id,
    platform: device.platform,
    disabled: Boolean(device.disabled),
    createdAt: device.created_at,
    updatedAt: device.updated_at,
    lastSeenAt: device.last_seen_at,
  };
}

interface ParsedSend {
  input: MessageInput;
  target: SendTarget;
  scheduledAt: number | null;
}

function parseSendBody(body: Record<string, unknown>): ParsedSend {
  const markdown = isTrue(body.markdown);
  const ttl = toInt(body.ttl);
  const input: MessageInput = {
    title: String(body.title ?? '').trim(),
    subtitle: String(body.subtitle ?? '').trim(),
    body: String(body.body ?? body.markdown ?? ''),
    markdown,
    url: body.url ? String(body.url) : undefined,
    group: String(body.group ?? 'default').trim() || 'default',
    icon: body.icon ? String(body.icon) : undefined,
    image: body.image ? String(body.image) : undefined,
    level: normalizeLevel(body.level),
    badge: toInt(body.badge),
    copy: body.copy ? String(body.copy) : undefined,
    action: body.action ? String(body.action) : undefined,
    notifId: body.id !== undefined && body.id !== null && String(body.id) !== '' ? String(body.id) : undefined,
    isArchive: body.isArchive === undefined ? true : isTrue(body.isArchive),
    ttl,
    ciphertext: body.ciphertext ? String(body.ciphertext) : undefined,
    iv: body.iv !== undefined && body.iv !== null ? String(body.iv) : undefined,
    delete: isTrue(body.delete),
  };

  const target: SendTarget = {};
  if (Array.isArray(body.deviceKeys) && body.deviceKeys.length > 0) {
    target.deviceKeys = body.deviceKeys.map((k) => String(k));
  } else if (body.toGroup) {
    target.toGroup = String(body.toGroup);
  } else if (body.userId) {
    target.userId = String(body.userId);
  }

  const scheduledAt = parseTime(body.scheduledAt);
  return { input, target, scheduledAt };
}

// ---------------------------------------------------------------- public API

api.get('/api/vapid-key', (c) => c.json({ publicKey: c.env.VAPID_PUBLIC_KEY }));

api.post('/api/subscribe', async (c) => {
  const body = await c.req.json<{
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
    userId?: string;
    group?: string;
    tags?: string[];
    name?: string;
    platform?: string;
    deviceSecret?: string;
  }>();
  if (!body.endpoint || !body.keys?.p256dh || !body.keys?.auth) {
    return errorResponse(400, 'Missing endpoint or keys');
  }

  // Match an existing device by exact endpoint, or by the device secret when the
  // endpoint rotated. Never by deviceKey or userId: those are not proof of ownership.
  let existing = await getDeviceByEndpoint(c.env.DB, body.endpoint);
  if (!existing && body.deviceSecret) {
    existing = await getDeviceBySecretHash(c.env.DB, await sha256Hex(body.deviceSecret));
  }

  // New devices wait for approval unless the request carries the master key,
  // this is the first device, or the server runs with open registration.
  let disabled = existing?.disabled ?? 0;
  if (!existing) {
    const credential = getCredential(c.req.raw);
    const approved =
      c.env.OPEN_REGISTRATION === 'true' ||
      (credential !== '' && (await credentialsEqual(credential, c.env.MASTER_KEY))) ||
      (await countDevices(c.env.DB)) === 0;
    disabled = approved ? 0 : 1;
  }

  let deviceSecret: string | undefined;
  let secretHash = existing?.secret_hash ?? null;
  if (!secretHash) {
    deviceSecret = randomDeviceSecret();
    secretHash = await sha256Hex(deviceSecret);
  }

  const now = Date.now();
  const group = (body.group || existing?.group_name || 'default').trim() || 'default';
  const tags =
    body.tags && body.tags.length > 0
      ? body.tags
      : existing && parseJsonArray(existing.tags).length > 0
        ? parseJsonArray(existing.tags)
        : [group];

  const row: DeviceRow = {
    id: existing?.id ?? (await endpointHashId(body.endpoint)),
    device_key: existing?.device_key ?? randomDeviceKey(),
    name: body.name ?? existing?.name ?? '',
    endpoint: body.endpoint,
    p256dh: body.keys.p256dh,
    auth: body.keys.auth,
    group_name: group,
    tags: JSON.stringify(tags),
    muted_groups: existing?.muted_groups ?? '[]',
    user_id: body.userId ?? existing?.user_id ?? null,
    platform: body.platform ?? existing?.platform ?? '',
    disabled,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    last_seen_at: now,
    secret_hash: secretHash,
  };
  await upsertDevice(c.env.DB, row);

  return c.json({
    success: true,
    id: row.id,
    deviceKey: row.device_key,
    group: row.group_name,
    userId: row.user_id,
    pending: Boolean(row.disabled),
    ...(deviceSecret ? { deviceSecret } : {}),
  });
});

// ---------------------------------------------------------------- authenticated API

api.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/vapid-key' || c.req.path === '/api/subscribe') return next();
  const authError = await requireMasterKey(c.req.raw, c.env);
  if (authError) return authError;
  return next();
});

api.post('/api/send', async (c) => {
  const credential = getCredential(c.req.raw) || 'master';
  const limited = await enforceRateLimit(c.env, credential);
  if (limited) return limited;

  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const { input, target, scheduledAt } = parseSendBody(body);

  if (scheduledAt && scheduledAt > Date.now() + 1000) {
    // Reject an oversize encrypted payload now instead of failing at send time.
    assertPayloadFits(input);
    const id = crypto.randomUUID();
    await insertScheduled(c.env.DB, {
      id,
      payload: JSON.stringify({ input, target }),
      scheduled_at: scheduledAt,
      created_at: Date.now(),
    });
    return c.json({ success: true, scheduled: true, id, scheduledAt });
  }

  const result = await deliverMessage(c.env, input, target);
  return c.json({ success: true, ...result });
});

api.post('/api/schedule', async (c) => {
  const credential = getCredential(c.req.raw) || 'master';
  const limited = await enforceRateLimit(c.env, credential);
  if (limited) return limited;

  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}));
  const { input, target, scheduledAt } = parseSendBody(body);
  if (!scheduledAt) return errorResponse(400, 'scheduledAt is required');
  assertPayloadFits(input);
  const id = crypto.randomUUID();
  await insertScheduled(c.env.DB, {
    id,
    payload: JSON.stringify({ input, target }),
    scheduled_at: scheduledAt,
    created_at: Date.now(),
  });
  return c.json({ success: true, scheduled: true, id, scheduledAt });
});

api.get('/api/scheduled', async (c) => {
  const rows = await listScheduled(c.env.DB, toInt(c.req.query('limit')) ?? 100);
  return c.json({
    success: true,
    scheduled: rows.map((r) => ({
      id: r.id,
      scheduledAt: r.scheduled_at,
      status: r.status,
      createdAt: r.created_at,
      sentAt: r.sent_at,
      error: r.error,
      payload: safeJson<unknown>(r.payload, null),
    })),
  });
});

api.delete('/api/scheduled/:id', async (c) => {
  const changed = await cancelScheduled(c.env.DB, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Scheduled push not found or already processed');
  return c.json({ success: true });
});

api.get('/api/devices', async (c) => {
  const devices = await listDevices(c.env.DB);
  return c.json({ success: true, count: devices.length, devices: devices.map(publicDevice) });
});

// Legacy alias used by the old send page.
api.get('/api/subscriptions', async (c) => {
  const devices = await listDevices(c.env.DB);
  return c.json({ success: true, count: devices.length, subscriptions: devices.map(publicDevice) });
});

api.patch('/api/devices/:id', async (c) => {
  const body = await c.req.json<{
    name?: string;
    group?: string;
    mutedGroups?: string[];
    tags?: string[];
    disabled?: boolean;
  }>();
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');

  const fields: Parameters<typeof updateDeviceFields>[2] = {};
  if (body.name !== undefined) fields.name = String(body.name).slice(0, 100);
  if (body.group !== undefined) fields.group_name = String(body.group).trim() || 'default';
  if (body.mutedGroups !== undefined) fields.muted_groups = JSON.stringify(body.mutedGroups.map(String));
  if (body.tags !== undefined) fields.tags = JSON.stringify(body.tags.map(String));
  if (body.disabled !== undefined) fields.disabled = body.disabled ? 1 : 0;
  await updateDeviceFields(c.env.DB, device.id, fields);

  const updated = await getDeviceById(c.env.DB, device.id);
  return c.json({ success: true, device: updated ? publicDevice(updated) : null });
});

api.delete('/api/devices/:id', async (c) => {
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');
  await deleteDevice(c.env.DB, device.id);
  return c.json({ success: true });
});

api.post('/api/devices/:id/rotate-key', async (c) => {
  const device = await getDeviceById(c.env.DB, c.req.param('id'));
  if (!device) return errorResponse(404, 'Device not found');
  const deviceKey = randomDeviceKey();
  await c.env.DB.prepare('UPDATE devices SET device_key = ?, updated_at = ? WHERE id = ?')
    .bind(deviceKey, Date.now(), device.id)
    .run();
  return c.json({ success: true, deviceKey });
});

api.get('/api/messages', async (c) => {
  const result = await listMessages(c.env.DB, {
    group: c.req.query('group') || undefined,
    limit: toInt(c.req.query('limit')),
    before: toInt(c.req.query('before')),
  });
  return c.json({ success: true, ...result });
});

api.post('/api/messages/read-all', async (c) => {
  await markAllMessagesRead(c.env.DB);
  return c.json({ success: true, unread: 0 });
});

api.get('/api/messages/:id', async (c) => {
  const message = await getMessage(c.env.DB, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  return c.json({ success: true, message });
});

api.post('/api/messages/:id/read', async (c) => {
  const message = await getMessage(c.env.DB, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  await markMessageRead(c.env.DB, message.id);
  return c.json({ success: true, unread: await countUnread(c.env.DB) });
});

api.delete('/api/messages/:id', async (c) => {
  const changed = await deleteMessage(c.env.DB, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Message not found');
  return c.json({ success: true, unread: await countUnread(c.env.DB) });
});

api.get('/api/logs', async (c) => {
  const logs = await listPushLogs(c.env.DB, toInt(c.req.query('limit')) ?? 100);
  return c.json({ success: true, logs });
});

// One-time import of pre-D1 subscriptions from KV (legacy).
api.post('/api/admin/import-legacy', async (c) => {
  if (!c.env.SUBSCRIPTIONS) return errorResponse(400, 'KV binding not configured');
  const list = await c.env.SUBSCRIPTIONS.list();
  let imported = 0;
  let skipped = 0;
  for (const key of list.keys) {
    const raw = await c.env.SUBSCRIPTIONS.get(key.name);
    if (!raw) continue;
    const sub = safeJson<{
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      userId?: string;
      group?: string;
      tags?: string[];
    }>(raw, {});
    if (!sub.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) {
      skipped++;
      continue;
    }
    let existing = await getDeviceByEndpoint(c.env.DB, sub.endpoint);
    if (!existing && sub.userId) existing = await getDeviceByUserId(c.env.DB, sub.userId);
    if (existing) {
      skipped++;
      continue;
    }
    const now = Date.now();
    const group = sub.group || 'default';
    await upsertDevice(c.env.DB, {
      id: await endpointHashId(sub.endpoint),
      device_key: randomDeviceKey(),
      name: '',
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      group_name: group,
      tags: JSON.stringify(sub.tags && sub.tags.length > 0 ? sub.tags : [group]),
      muted_groups: '[]',
      user_id: sub.userId ?? null,
      platform: '',
      disabled: 0,
      created_at: now,
      updated_at: now,
      last_seen_at: null,
      secret_hash: null,
    });
    imported++;
  }
  return c.json({ success: true, imported, skipped, total: list.keys.length });
});

// ---------------------------------------------------------------- react router

const requestHandler = createRequestHandler(
  () => import('virtual:react-router/server-build'),
  import.meta.env.MODE
);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return api.fetch(request, env as unknown as never, ctx);
    }
    if (url.pathname === '/mcp') {
      return handleMcpRequest(request, env as unknown as Env);
    }
    let barkResponse: Response | null;
    try {
      barkResponse = await handleBarkRequest(request, env as unknown as Env);
    } catch (err) {
      if (err instanceof VapidKeyError) return barkEnvelope(500, err.message, undefined, 500);
      if (err instanceof PayloadTooLargeError) return barkEnvelope(413, err.message, undefined, 413);
      throw err;
    }
    if (barkResponse) return barkResponse;

    const loadContext = new RouterContextProvider();
    (loadContext as unknown as Record<string, unknown>).cloudflare = { env, ctx };
    return requestHandler(request, loadContext);
  },

  async scheduled(event, env, ctx) {
    if (event.cron === '17 * * * *') {
      ctx.waitUntil(runCleanup(env as unknown as Env));
      return;
    }
    ctx.waitUntil(runDueScheduled(env as unknown as Env));
  },
} satisfies ExportedHandler<Env>;
