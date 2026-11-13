import { buildPushHTTPRequest, type PushMessage } from '@pushforge/builder';
import { normalizeAnswerWithin } from './message';
import { matchingSilence } from './silences';
import type { DeliveryResult, DeviceRow, Env, MessageInput, PushPayload, SendTarget } from './types';
import {
  deleteDeviceStatement,
  ackRealert,
  deleteMessagesByNotifId,
  devicesWithMessage,
  insertMessage,
  insertRealert,
  listDevicesForTarget,
  pushLogStatement,
  type QuestionState,
} from './store';
import {
  mapLimit,
  parseJsonArray,
  parseRetryAfter,
  pushTtlSeconds,
  topicForId,
  truncate,
  urgencyForLevel,
  utf8Length,
} from './util';
import { PasskeyNotEnrolledError, anyOwnerEnrolled, deviceOwner } from './passkeys';
import { getVapidKeys, type VapidPrivateJwk } from './vapid';

export interface DeliverOptions {
  fetchImpl?: typeof fetch;
  /** Injectable for tests; defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

const RETRY_DELAY_MS = 300;
/** Longest 429 Retry-After we wait out inline before giving up on a device. */
const MAX_RETRY_AFTER_MS = 2000;
const SEND_CONCURRENCY = 6;
/** Characters of the answer shown in a closed question's notification. */
const CLOSED_ANSWER_PREVIEW = 120;
/**
 * Max UTF-8 bytes of the JSON payload. Web Push allows ~4 KB after encryption
 * (pushforge rejects plaintext over 4076 bytes); this leaves headroom.
 */
export const PAYLOAD_BUDGET_BYTES = 3000;

/** The payload cannot fit the Web Push size limit (encrypted, or unshrinkable fields too long). */
export class PayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function payloadBytes(payload: PushPayload): number {
  return utf8Length(JSON.stringify(payload));
}

/** Cuts `payload[field]` to the longest code-point prefix + '…' that fits the budget. */
function shrinkField(payload: PushPayload, field: 'body' | 'subtitle' | 'title'): void {
  const value = payload[field];
  if (!value) return;
  const chars = Array.from(value);
  let best = -1;
  let lo = 0;
  let hi = chars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    payload[field] = `${chars.slice(0, mid).join('')}…`;
    if (payloadBytes(payload) <= PAYLOAD_BUDGET_BYTES) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best >= 0) payload[field] = `${chars.slice(0, best).join('')}…`;
  else if (field === 'subtitle') delete payload.subtitle;
  else payload[field] = '…';
}

/**
 * Throws PayloadTooLargeError when `input` will not fit at send time. Archived messages
 * get a `messageId` (a UUID) at delivery, so the check reserves room for one.
 */
export function assertPayloadFits(input: MessageInput): void {
  if (input.delete) return;
  buildPayload(input, input.isArchive ? '00000000-0000-0000-0000-000000000000' : undefined);
}

function addPasskeyFields(payload: PushPayload, input: MessageInput): void {
  if (!input.passkeyChoices) return;
  payload.passkeyChoices = input.passkeyChoices;
  if (input.passkeyText) payload.passkeyText = true;
}

/**
 * Builds the push payload and fits it into PAYLOAD_BUDGET_BYTES: drops `copy`, then
 * truncates body, subtitle and title. Throws PayloadTooLargeError when it still does not fit.
 */
export function buildPayload(input: MessageInput, messageId?: string): PushPayload {
  if (input.ciphertext) {
    const payload: PushPayload = { title: '', body: '', ciphertext: input.ciphertext, iv: input.iv ?? '' };
    if (input.notifId) payload.id = input.notifId;
    if (messageId) payload.messageId = messageId;
    if (input.choices) payload.choices = input.choices;
    if (input.allowText) payload.allowText = true;
    if (input.retry) payload.ack = true;
    addPasskeyFields(payload, input);
    const bytes = payloadBytes(payload);
    if (bytes > PAYLOAD_BUDGET_BYTES) {
      throw new PayloadTooLargeError(
        `Encrypted payload too large (${bytes} bytes, limit ${PAYLOAD_BUDGET_BYTES}); shorten the message before encrypting`
      );
    }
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
  if (messageId) payload.messageId = messageId;
  if (input.choices) payload.choices = input.choices;
  if (input.allowText) payload.allowText = true;
  if (input.retry) payload.ack = true;
  addPasskeyFields(payload, input);

  if (payloadBytes(payload) <= PAYLOAD_BUDGET_BYTES) return payload;
  delete payload.copy;
  for (const field of ['body', 'subtitle', 'title'] as const) {
    if (payloadBytes(payload) <= PAYLOAD_BUDGET_BYTES) return payload;
    shrinkField(payload, field);
  }
  const bytes = payloadBytes(payload);
  if (bytes > PAYLOAD_BUDGET_BYTES) {
    throw new PayloadTooLargeError(
      `Payload too large (${bytes} bytes after truncation, limit ${PAYLOAD_BUDGET_BYTES}); shorten url, icon, image or id`
    );
  }
  return payload;
}

export interface SendOutcome {
  ok: boolean;
  status: number | null;
  error?: string;
  /** Sending the same push again will not succeed (bad request, VAPID mismatch, too large, gone). */
  permanent: boolean;
  /** Subscription no longer exists (404/410); the device should be removed. */
  gone: boolean;
  retryAfterMs?: number;
  canceled?: boolean;
}

async function sendToDevice(
  env: Env,
  privateJWK: VapidPrivateJwk,
  device: DeviceRow,
  payload: PushPayload,
  input: MessageInput,
  fetchImpl: typeof fetch,
  sleep: (ms: number) => Promise<void>,
  singleAttempt = false,
  beforeSend?: () => Promise<boolean>
): Promise<SendOutcome> {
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

  const fail = (status: number | null, error: string, permanent: boolean, gone = false): SendOutcome => ({
    ok: false,
    status,
    error,
    permanent,
    gone,
  });

  let status: number | null = null;
  let lastError = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt++) {
    let delay = RETRY_DELAY_MS;
    try {
      const request = await build();
      if (beforeSend && !(await beforeSend())) {
        return { ok: false, status: null, permanent: false, gone: false, canceled: true };
      }
      const res = await fetchImpl(request.endpoint, {
        method: 'POST',
        headers: request.headers,
        body: request.body,
        ...(singleAttempt ? { signal: AbortSignal.timeout(20_000) } : {}),
      });
      status = res.status;
      if (status >= 200 && status < 300) {
        return { ok: true, status, permanent: false, gone: false };
      }
      // Outbox owns cross-run retries. Never retain a push provider's response body.
      if (singleAttempt) {
        const retryAfterMs = status === 429 ? parseRetryAfter(res.headers.get('Retry-After')) : null;
        await res.body?.cancel();
        return {
          ...fail(status, `HTTP ${status}`, status !== 429 && status < 500, status === 404 || status === 410),
          ...(retryAfterMs !== null ? { retryAfterMs } : {}),
        };
      }
      lastError = `HTTP ${status}: ${truncate(await res.text().catch(() => ''), 200)}`;
      if (status === 404 || status === 410) return fail(status, lastError, true, true);
      if (status === 403) return fail(status, `VAPID rejected (check VAPID keys): ${lastError}`, true);
      if (status === 429) {
        const wait = parseRetryAfter(res.headers.get('Retry-After'));
        if (wait !== null && (wait > MAX_RETRY_AFTER_MS || attempt > 0)) {
          return fail(status, `rate limited by push service, retry after ${Math.ceil(wait / 1000)}s`, false);
        }
        if (wait !== null) delay = wait;
      } else if (status < 500) {
        // 400 bad request, 413 payload too large and other 4xx: retrying will not help.
        return fail(status, lastError, true);
      }
    } catch (err) {
      status = null;
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (singleAttempt) return fail(status, 'transport', false);
    if (attempt === 0) await sleep(delay);
  }
  return fail(status, lastError, false);
}

/** Tallies an outcome and queues its log row plus device delete / last-seen update. */
function recordOutcome(
  env: Env,
  result: DeliveryResult,
  statements: D1PreparedStatement[],
  device: DeviceRow,
  outcome: SendOutcome,
  title: string | null,
  now: number,
  sentStatus: 'sent' | 'realert' = 'sent'
): void {
  if (outcome.ok) result.sent++;
  else result.failed++;
  statements.push(
    pushLogStatement(env.DB, {
      message_id: result.messageId,
      device_id: device.id,
      device_version: device.notification_version,
      device_identity: device.notification_identity,
      device_name: device.name,
      title,
      status: outcome.ok ? sentStatus : 'failed',
      http_status: outcome.status,
      error: outcome.error ?? null,
      created_at: now,
    })
  );
  // An accepted push does not touch last_seen_at: web.push.apple.com answers 201 for
  // Home Screen apps that were deleted long ago, so it says nothing about the device.
  // Dead subscription: remove it so future sends skip it.
  if (outcome.gone) statements.push(deleteDeviceStatement(env.DB, device.id, device.notification_version));
}

async function runBatch(env: Env, statements: D1PreparedStatement[]): Promise<void> {
  if (statements.length > 0) await env.DB.batch(statements);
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
  const sleep = options.sleep ?? defaultSleep;
  // Bark `delete=1`: remove history and ask devices to close the notification.
  if (input.delete && input.notifId) {
    const { privateJWK } = await getVapidKeys(env);
    const devices = await listDevicesForTarget(env.DB, target);
    const result: DeliveryResult = { messageId: null, sent: 0, failed: 0, skipped: 0, total: devices.length };
    await deleteMessagesByNotifId(env.DB, input.notifId, target.ownerScope);
    const deletePayload: PushPayload = { type: 'delete', id: input.notifId, title: '', body: '' };
    const deleteInput: MessageInput = { ...input, title: '', body: '', isArchive: false };
    const outcomes = await mapLimit(devices, SEND_CONCURRENCY, (device) =>
      sendToDevice(env, privateJWK, device, deletePayload, deleteInput, fetchImpl, sleep)
    );
    const statements: D1PreparedStatement[] = [];
    const now = Date.now();
    devices.forEach((device, i) => recordOutcome(env, result, statements, device, outcomes[i], null, now));
    await runBatch(env, statements);
    return result;
  }

  const silenceId = await matchingSilence(env.DB, input);
  // Silence forces an archive even for otherwise ephemeral messages.
  const messageId = input.isArchive || silenceId ? crypto.randomUUID() : null;
  // A re-alert replaces its notification, which needs an id; the message's own will do.
  const sendInput = input.retry && messageId && !input.notifId ? { ...input, notifId: messageId } : input;
  const payload = buildPayload(sendInput, messageId ?? undefined);
  // A silenced event never needs VAPID or a push request.
  const privateJWK = silenceId ? null : (await getVapidKeys(env)).privateJWK;

  const devices = await listDevicesForTarget(env.DB, target);
  const result: DeliveryResult = { messageId, sent: 0, failed: 0, skipped: 0, total: devices.length };
  // A high-risk question nobody could confirm would sit unanswerable until its deadline.
  if (input.passkeyChoices && devices.length > 0) {
    const owners = devices.map((d) => deviceOwner(env, d)).filter((o): o is string => o !== null);
    if (!(await anyOwnerEnrolled(env.DB, owners))) throw new PasskeyNotEnrolledError();
  }

  const now = Date.now();
  if (messageId) {
    if (input.notifId) await deleteMessagesByNotifId(env.DB, input.notifId, target.ownerScope);
    // Encrypted messages must not leak plaintext into the server-side archive;
    // the client decrypts the ciphertext for display.
    const encrypted = Boolean(input.ciphertext);
    await insertMessage(env.DB, {
      id: messageId,
      notif_id: input.notifId ?? null,
      source: encrypted ? null : input.source ?? null,
      severity: encrypted ? null : input.severity ?? null,
      fingerprint: encrypted ? null : input.fingerprint ?? null,
      data: encrypted ? null : input.data ?? null,
      event_owner: target.ownerScope ?? '',
      silenced: silenceId ? 1 : 0,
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
      choices: input.choices ? JSON.stringify(input.choices) : null,
      answer: null,
      answered_at: null,
      answered_by: null,
      // Counted from delivery, so a scheduled question gets its full window.
      deadline_at: input.choices ? now + normalizeAnswerWithin(input.answerWithin) * 1000 : null,
      closed_at: null,
      asked_by: input.choices ? input.askedBy ?? null : null,
      allow_text: input.choices && input.allowText ? 1 : 0,
      passkey_choices: input.choices && input.passkeyChoices ? JSON.stringify(input.passkeyChoices) : null,
      passkey_text: input.choices && input.passkeyText ? 1 : 0,
      answer_verified: 0,
    });
    // Counted from delivery, so a scheduled message re-alerts for its full window.
    if (!silenceId && input.retry && input.expire && devices.length > 0) {
      const expireAt = now + input.expire * 1000;
      await insertRealert(env.DB, {
        message_id: messageId,
        payload: JSON.stringify({ input: sendInput, target }),
        retry_seconds: input.retry,
        next_alert_at: now + input.retry * 1000,
        expire_at: input.ttl ? Math.min(expireAt, now + input.ttl * 1000) : expireAt,
      });
    }
  }

  if (silenceId) {
    const statements = devices.map((device) => pushLogStatement(env.DB, {
      message_id: messageId,
      device_id: device.id,
      device_version: device.notification_version,
      device_identity: device.notification_identity,
      device_name: device.name,
      title: input.title || null,
      status: 'skipped',
      http_status: null,
      // A device group mute still wins: that device's event stays out of its inbox.
      error: parseJsonArray(device.muted_groups).includes(input.group)
        ? `muted group "${input.group}"`
        : `silence:${silenceId}`,
      created_at: now,
    }));
    await runBatch(env, statements);
    result.skipped = devices.length;
    return result;
  }

  // Muted devices resolve to null without a request.
  const outcomes = await mapLimit(devices, SEND_CONCURRENCY, async (device) =>
    parseJsonArray(device.muted_groups).includes(input.group)
      ? null
      : sendToDevice(env, privateJWK!, device, payload, sendInput, fetchImpl, sleep)
  );

  const statements: D1PreparedStatement[] = [];
  const doneAt = Date.now();
  // Encrypted titles stay off the server, as in the archive.
  const logTitle = input.ciphertext ? null : input.title || null;
  devices.forEach((device, i) => {
    const outcome = outcomes[i];
    if (outcome) {
      recordOutcome(env, result, statements, device, outcome, logTitle, doneAt);
      return;
    }
    result.skipped++;
    statements.push(
      pushLogStatement(env.DB, {
        message_id: messageId,
        device_id: device.id,
        device_version: device.notification_version,
        device_identity: device.notification_identity,
        device_name: device.name,
        title: logTitle,
        status: 'skipped',
        http_status: null,
        error: `muted group "${input.group}"`,
        created_at: doneAt,
      })
    );
  });
  await runBatch(env, statements);

  return result;
}

/**
 * Pushes an unacknowledged critical message again, replacing its notification. Devices that
 * already have it log `realert`; one that missed the first push gets it in its inbox (`sent`).
 * Muted devices are skipped without a log row, so a muted group stays quiet.
 */
export async function realertMessage(
  env: Env,
  messageId: string,
  input: MessageInput,
  target: SendTarget,
  options: DeliverOptions = {}
): Promise<DeliveryResult & { silenced?: boolean; closed?: boolean }> {
  const stillOpen = async () => Boolean(await env.DB.prepare(`SELECT 1 FROM realerts r JOIN messages m ON m.id = r.message_id
    WHERE m.id = ? AND m.closed_at IS NULL AND (m.deadline_at IS NULL OR m.deadline_at > ?)
      AND (m.expires_at IS NULL OR m.expires_at > ?)`)
    .bind(messageId, Date.now(), Date.now()).first());
  const devices = (await listDevicesForTarget(env.DB, target)).filter(
    (d) => !parseJsonArray(d.muted_groups).includes(input.group)
  );
  const silenceId = await matchingSilence(env.DB, input);
  if (silenceId) {
    // Rules added after the original push stop future re-alerts, without rewriting history.
    await ackRealert(env.DB, messageId);
    return { messageId, sent: 0, failed: 0, skipped: devices.length, total: devices.length, silenced: true };
  }
  if (!(await stillOpen())) return { messageId, sent: 0, failed: 0, skipped: devices.length, total: devices.length, closed: true };
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const { privateJWK } = await getVapidKeys(env);
  const payload = buildPayload(input, messageId);
  const result: DeliveryResult = { messageId, sent: 0, failed: 0, skipped: 0, total: devices.length };
  const inbox = await devicesWithMessage(env.DB, messageId);
  const outcomes = await mapLimit(devices, SEND_CONCURRENCY, (device) =>
    sendToDevice(env, privateJWK, device, payload, input, fetchImpl, sleep, false, stillOpen)
  );
  const statements: D1PreparedStatement[] = [];
  const now = Date.now();
  const logTitle = input.ciphertext ? null : input.title || null;
  devices.forEach((device, i) => {
    if (outcomes[i].canceled) result.skipped++;
    else recordOutcome(env, result, statements, device, outcomes[i], logTitle, now, inbox.has(device.id) ? 'realert' : 'sent');
  });
  await runBatch(env, statements);
  return result;
}

/** One outbox attempt; caller owns eligibility, leases, retries and snapshot-guarded cleanup. */
export async function sendQuestionClosure(
  env: Env,
  question: QuestionState,
  device: DeviceRow,
  options: DeliverOptions,
  beforeSend: () => Promise<boolean>
): Promise<SendOutcome> {
  const { privateJWK } = await getVapidKeys(env);
  const payload: PushPayload = {
    type: 'question-closed', title: question.title, body: ' ',
    group: question.group, messageId: question.id,
  };
  if (question.answer !== null) payload.answer = truncate(question.answer, CLOSED_ANSWER_PREVIEW);
  if (question.answeredBy) payload.answeredBy = question.answeredBy;
  const input: MessageInput = {
    title: question.title, subtitle: '', body: '', markdown: false,
    group: question.group, level: 'passive', isArchive: false,
    // Stable transport topic as well as the browser's q-<messageId> notification tag.
    notifId: `q-${question.id}`,
  };
  return sendToDevice(env, privateJWK, device, payload, input, options.fetchImpl ?? fetch, defaultSleep, true, beforeSend);
}
