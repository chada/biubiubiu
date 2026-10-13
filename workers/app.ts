import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { RouterContextProvider, createRequestHandler } from 'react-router';
import { enforceRateLimit, errorResponse, getCredential, requireDevice, requireMasterKey } from './auth';
import { barkEnvelope, handleBarkRequest } from './bark';
import { PayloadTooLargeError, assertPayloadFits, deliverMessage } from './deliver';
import { handleMcpRequest } from './mcp';
import { runCleanup, runDueScheduled } from './scheduled';
import {
  cancelScheduled,
  countDeviceUnread,
  countUnread,
  deleteDevice,
  deleteMessage,
  countDevices,
  deviceStats,
  getDeviceByEndpoint,
  getDeviceById,
  getDeviceBySecretHash,
  getDeviceMessage,
  getMessage,
  hideDeviceMessage,
  insertScheduled,
  listDeviceMessages,
  listDevices,
  listMessages,
  listPushLogs,
  listScheduled,
  markAllDeviceMessagesRead,
  markAllMessagesRead,
  markDeviceMessageRead,
  markMessageRead,
  pushLogStats,
  rotateDeviceKey,
  updateDeviceFields,
  upsertDevice,
} from './store';
import { normalizeMessage, normalizeTarget } from './message';
import type { DeviceRow, Env } from './types';
import {
  credentialsEqual,
  endpointHashId,
  parseJsonArray,
  parseTime,
  randomDeviceKey,
  randomDeviceSecret,
  safeJson,
  sha256Hex,
  toInt,
} from './util';
import { VapidKeyError } from './vapid';

type AppEnv = { Bindings: Env; Variables: { device: DeviceRow } };

const api = new Hono<AppEnv>();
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

/** Shared by /api/send and /api/schedule: rate limit, parse, then queue or deliver now. */
async function handleSendRequest(c: Context<AppEnv>, requireSchedule: boolean): Promise<Response> {
  const credential = getCredential(c.req.raw) || 'master';
  const limited = await enforceRateLimit(c.env, credential);
  if (limited) return limited;

  const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}));
  const input = normalizeMessage(body);
  const target = normalizeTarget(body);
  const scheduledAt = parseTime(body.scheduledAt);

  if (requireSchedule && !scheduledAt) return errorResponse(400, 'scheduledAt is required');

  // /api/send queues only future times; /api/schedule queues any time (a past one runs on the next cron).
  if (scheduledAt && (requireSchedule || scheduledAt > Date.now() + 1000)) {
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

// ---------------------------------------------------------------- authentication

/** /api/me and /api/me/* use the device secret; note that /api/messages is not one of them. */
function isDevicePath(path: string): boolean {
  return path === '/api/me' || path.startsWith('/api/me/');
}

// Device API: Authorization: Device <secret>. The master key does not work here.
api.use('/api/*', async (c, next) => {
  if (!isDevicePath(c.req.path)) return next();
  const device = await requireDevice(c.req.raw, c.env);
  if (device instanceof Response) return device;
  c.set('device', device);
  return next();
});

// Admin API: everything else except the public endpoints needs the master key.
api.use('/api/*', async (c, next) => {
  if (c.req.path === '/api/vapid-key' || c.req.path === '/api/subscribe') return next();
  if (isDevicePath(c.req.path)) return next();
  const authError = await requireMasterKey(c.req.raw, c.env);
  if (authError) return authError;
  return next();
});

// ---------------------------------------------------------------- device API

/** What a device may see about itself: no endpoint, keys, tags or secret hash. */
function selfDevice(device: DeviceRow) {
  return {
    id: device.id,
    name: device.name,
    deviceKey: device.device_key,
    group: device.group_name,
    mutedGroups: parseJsonArray(device.muted_groups),
    pending: Boolean(device.disabled),
    platform: device.platform,
    createdAt: device.created_at,
    lastSeenAt: device.last_seen_at,
  };
}

api.get('/api/me', (c) => c.json({ success: true, device: selfDevice(c.get('device')) }));

api.patch('/api/me', async (c) => {
  const device = c.get('device');
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  if (!body || typeof body !== 'object') return errorResponse(400, 'Invalid JSON body');
  // Group, tags and approval are the admin's call.
  const forbidden = Object.keys(body).filter((key) => key !== 'name' && key !== 'mutedGroups');
  if (forbidden.length > 0) return errorResponse(400, `Cannot change ${forbidden.join(', ')}`);

  const fields: Parameters<typeof updateDeviceFields>[2] = {};
  if (body.name !== undefined) fields.name = String(body.name).slice(0, 100);
  if (body.mutedGroups !== undefined) {
    if (!Array.isArray(body.mutedGroups)) return errorResponse(400, 'mutedGroups must be an array');
    const groups = body.mutedGroups.map((g) => String(g).trim()).filter(Boolean);
    fields.muted_groups = JSON.stringify([...new Set(groups)]);
  }
  await updateDeviceFields(c.env.DB, device.id, fields);

  const updated = await getDeviceById(c.env.DB, device.id);
  return c.json({ success: true, device: selfDevice(updated ?? device) });
});

// A pending (disabled) device receives nothing, so its inbox is empty.
api.get('/api/me/messages', async (c) => {
  const device = c.get('device');
  if (device.disabled) return c.json({ success: true, messages: [], groups: [], unread: 0 });
  const result = await listDeviceMessages(c.env.DB, device.id, {
    group: c.req.query('group') || undefined,
    limit: toInt(c.req.query('limit')),
    before: toInt(c.req.query('before')),
  });
  return c.json({ success: true, ...result });
});

api.post('/api/me/messages/read-all', async (c) => {
  const device = c.get('device');
  if (!device.disabled) await markAllDeviceMessagesRead(c.env.DB, device.id);
  return c.json({ success: true, unread: 0 });
});

api.get('/api/me/messages/:id', async (c) => {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  return c.json({ success: true, message });
});

api.post('/api/me/messages/:id/read', async (c) => {
  const device = c.get('device');
  const message = device.disabled ? null : await getDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (!message) return errorResponse(404, 'Message not found');
  await markDeviceMessageRead(c.env.DB, device.id, message.id);
  return c.json({ success: true, unread: await countDeviceUnread(c.env.DB, device.id) });
});

// Hides the message for this device only; the archive and other devices keep it.
api.delete('/api/me/messages/:id', async (c) => {
  const device = c.get('device');
  const changed = device.disabled ? 0 : await hideDeviceMessage(c.env.DB, device.id, c.req.param('id'));
  if (changed === 0) return errorResponse(404, 'Message not found');
  return c.json({ success: true, unread: await countDeviceUnread(c.env.DB, device.id) });
});

// ---------------------------------------------------------------- admin API

api.get('/api/admin/stats', async (c) => {
  const since = Date.now() - 24 * 3600_000;
  const [devices, logs] = await Promise.all([deviceStats(c.env.DB), pushLogStats(c.env.DB, since)]);
  return c.json({
    success: true,
    devices,
    last24h: { sent: logs.sent ?? 0, failed: logs.failed ?? 0, skipped: logs.skipped ?? 0 },
  });
});

api.post('/api/send', (c) => handleSendRequest(c, false));

api.post('/api/schedule', (c) => handleSendRequest(c, true));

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
  await rotateDeviceKey(c.env.DB, device.id, deviceKey);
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
