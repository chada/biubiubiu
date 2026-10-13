import { buildPushHTTPRequest, type PushMessage } from '@pushforge/builder';
import type { DeliveryResult, DeviceRow, Env, MessageInput, PushPayload, SendTarget } from './types';
import {
  deleteDevice,
  deleteMessagesByNotifId,
  insertMessage,
  insertPushLog,
  listDevicesForTarget,
} from './store';
import { parseJsonArray, pushTtlSeconds, topicForId, truncate, urgencyForLevel } from './util';
import { parseVapidPrivateKey, type VapidPrivateJwk } from './vapid';

export interface DeliverOptions {
  fetchImpl?: typeof fetch;
}

const RETRY_DELAY_MS = 300;

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function buildPayload(input: MessageInput): PushPayload {
  if (input.ciphertext) {
    const payload: PushPayload = { title: '', body: '', ciphertext: input.ciphertext, iv: input.iv ?? '' };
    if (input.notifId) payload.id = input.notifId;
    return payload;
  }
  const payload: PushPayload = {
    title: input.title,
    body: input.body || ' ',
  };
  if (input.subtitle) payload.subtitle = input.subtitle;
  if (input.url) payload.url = input.url;
  if (input.group) payload.group = input.group;
  if (input.badge !== undefined) payload.badge = input.badge;
  if (input.notifId) payload.id = input.notifId;
  if (input.copy) payload.copy = input.copy;
  if (input.icon) payload.icon = input.icon;
  if (input.image) payload.image = input.image;
  if (input.level) payload.level = input.level;
  if (input.action) payload.action = input.action;
  return payload;
}

async function sendToDevice(
  env: Env,
  privateJWK: VapidPrivateJwk,
  device: DeviceRow,
  payload: PushPayload,
  input: MessageInput,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status: number | null; error?: string }> {
  const messageOptions: { ttl: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string } = {
    ttl: pushTtlSeconds(input.ttl),
    urgency: urgencyForLevel(input.level),
  };
  if (input.notifId) messageOptions.topic = await topicForId(input.notifId);

  const build = () =>
    buildPushHTTPRequest({
      privateJWK,
      subscription: { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      message: {
        payload: payload as unknown as PushMessage['payload'],
        adminContact: env.ADMIN_CONTACT || 'mailto:admin@example.com',
        options: messageOptions,
      },
    });

  let lastError: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const request = await build();
      const res = await fetchImpl(request.endpoint, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
      });
      if (res.status >= 200 && res.status < 300) {
        return { ok: true, status: res.status };
      }
      lastError = `HTTP ${res.status}: ${truncate(await res.text().catch(() => ''), 200)}`;
      if (res.status === 404 || res.status === 410) {
        return { ok: false, status: res.status, error: lastError };
      }
      if (res.status < 500) {
        return { ok: false, status: res.status, error: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt === 0) await sleep(RETRY_DELAY_MS);
  }
  return { ok: false, status: null, error: lastError ?? 'unknown error' };
}

/**
 * Deliver a message to the devices matched by `target`.
 * Archives to the message center first when `input.isArchive` is set.
 */
export async function deliverMessage(
  env: Env,
  input: MessageInput,
  target: SendTarget,
  options: DeliverOptions = {}
): Promise<DeliveryResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  // Parsed once per call; throws VapidKeyError with a readable message when misconfigured.
  const privateJWK = parseVapidPrivateKey(env.VAPID_PRIVATE_KEY, env.VAPID_PUBLIC_KEY);
  const devices = await listDevicesForTarget(env.DB, target);
  const result: DeliveryResult = { messageId: null, sent: 0, failed: 0, skipped: 0, total: devices.length };

  // Bark `delete=1`: remove history and ask devices to close the notification.
  if (input.delete && input.notifId) {
    await deleteMessagesByNotifId(env.DB, input.notifId);
    const deletePayload: PushPayload = { type: 'delete', id: input.notifId, title: '', body: '' };
    const deleteInput: MessageInput = { ...input, title: '', body: '', isArchive: false };
    for (const device of devices) {
      const outcome = await sendToDevice(env, privateJWK, device, deletePayload, deleteInput, fetchImpl);
      if (outcome.ok) result.sent++;
      else result.failed++;
      await insertPushLog(env.DB, {
        message_id: null,
        device_id: device.id,
        device_name: device.name,
        status: outcome.ok ? 'sent' : 'failed',
        http_status: outcome.status,
        error: outcome.error ?? null,
        created_at: Date.now(),
      });
      if (outcome.status === 404 || outcome.status === 410) await deleteDevice(env.DB, device.id);
    }
    return result;
  }

  const now = Date.now();
  if (input.isArchive) {
    if (input.notifId) await deleteMessagesByNotifId(env.DB, input.notifId);
    const messageId = crypto.randomUUID();
    result.messageId = messageId;
    // Encrypted messages must not leak plaintext into the server-side archive;
    // the client decrypts the ciphertext for display.
    const encrypted = Boolean(input.ciphertext);
    await insertMessage(env.DB, {
      id: messageId,
      notif_id: input.notifId ?? null,
      title: encrypted ? '' : input.title,
      subtitle: encrypted ? '' : input.subtitle,
      body: encrypted ? '' : input.body,
      body_type: input.markdown && !encrypted ? 'markdown' : 'text',
      url: encrypted ? null : input.url ?? null,
      group_name: input.group,
      icon: encrypted ? null : input.icon ?? null,
      image: encrypted ? null : input.image ?? null,
      level: input.level,
      badge: input.badge ?? null,
      copy_text: encrypted ? null : input.copy ?? null,
      action: encrypted ? null : input.action ?? null,
      is_archive: 1,
      encrypted: encrypted ? 1 : 0,
      ciphertext: input.ciphertext ?? null,
      iv: input.iv ?? null,
      ttl_seconds: input.ttl ?? null,
      created_at: now,
      expires_at: input.ttl ? now + input.ttl * 1000 : null,
      read: 0,
    });
  }

  const payload = buildPayload(input);

  for (const device of devices) {
    const muted = parseJsonArray(device.muted_groups);
    if (muted.includes(input.group)) {
      result.skipped++;
      await insertPushLog(env.DB, {
        message_id: result.messageId,
        device_id: device.id,
        device_name: device.name,
        status: 'skipped',
        http_status: null,
        error: `muted group "${input.group}"`,
        created_at: Date.now(),
      });
      continue;
    }

    const outcome = await sendToDevice(env, privateJWK, device, payload, input, fetchImpl);
    if (outcome.ok) result.sent++;
    else result.failed++;

    await insertPushLog(env.DB, {
      message_id: result.messageId,
      device_id: device.id,
      device_name: device.name,
      status: outcome.ok ? 'sent' : 'failed',
      http_status: outcome.status,
      error: outcome.error ?? null,
      created_at: Date.now(),
    });

    if (outcome.status === 404 || outcome.status === 410) {
      // Dead subscription: remove it so future sends skip it.
      await deleteDevice(env.DB, device.id);
    }
  }

  return result;
}
