import { isAccountsMode } from './accounts';
import { DeliveryLimitError, reserveDelivery } from './delivery-budget';
import { buildPushHTTPRequest, type PushMessage } from '@pushforge/builder';
import { trustedEndpoint } from './subscription-security';
import { InvalidMetadataError } from './event-metadata';
import { normalizeAnswerWithin } from './message';
import { matchingSilence } from './silences';
import type { DeliveryResult, DeviceRow, Env, MessageInput, PushPayload, SendTarget } from './types';
import {
  deleteDeviceStatement,
  ackRealert,
  deleteMessagesByNotifId,
  deleteMessagesByNotifIdStatement,
  devicesWithMessage,
  insertMessageStatement,
  insertRealertStatement,
  listDevicesForTarget, LIVE_SESSION_SQL,
  pushLogStatement,
  type QuestionState,
} from './store';
import {
  mapLimit,
  parseJsonArray,
  parseRetryAfter,
  pushTtlSeconds,
  sha256Hex,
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
  /** Pre-resolved active devices matching `target`, skipping a duplicate `listDevicesForTarget` query. */
  resolvedDevices?: DeviceRow[];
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
  buildPayload(input.notifId ? { ...input, wireId: '0'.repeat(input.choices ? 36 : 32) } : input, input.isArchive ? '00000000-0000-0000-0000-000000000000' : undefined);
}

// An OS notification can outlive a session. Never include the prompt, actions or
// answer on a shared lock screen. The detail page authenticates both device and user.
export function notificationPayload(env: Env, input: MessageInput, messageId?: string): PushPayload {
  if (isAccountsMode(env) && input.choices && messageId) {
    return { title: 'Review requested', body: 'Open the app to review.', messageId,
      id: 'q-' + messageId, url: '/messages/' + messageId, level: input.level };
  }
  return buildPayload(input, messageId);
}

function addPasskeyFields(payload: PushPayload, input: MessageInput): void {
  if (!input.passkeyChoices) return;
  payload.passkeyChoices = input.passkeyChoices;
  if (input.passkeyText) payload.passkeyText = true;
}

export function buildPayload(input: MessageInput, messageId?: string): PushPayload {
  const shared = (base: PushPayload): PushPayload => {
    if (input.notifId) base.id = input.wireId ?? input.notifId;
    if (messageId) base.messageId = messageId;
    if (input.choices) base.choices = input.choices;
    if (input.allowText) base.allowText = true;
    if (input.retry) base.ack = true;
    addPasskeyFields(base, input);
    return base;
  };
  if (input.ciphertext) {
    const payload = shared({ title: '', body: '', ciphertext: input.ciphertext, iv: input.iv ?? '' });
    const bytes = payloadBytes(payload);
    if (bytes > PAYLOAD_BUDGET_BYTES) {
      throw new PayloadTooLargeError(`Encrypted payload too large (${bytes} bytes, limit ${PAYLOAD_BUDGET_BYTES}); shorten the message before encrypting`);
    }
    return payload;
  }
  const payload = shared({ title: input.title, body: input.body || ' ' });
  for (const k of ['subtitle', 'url', 'group', 'copy', 'icon', 'image', 'level', 'action'] as const) {
    if (input[k]) payload[k] = input[k] as never;
  }
  if (input.badge !== undefined) payload.badge = input.badge;

  if (payloadBytes(payload) <= PAYLOAD_BUDGET_BYTES) return payload;
  delete payload.copy;
  for (const field of ['body', 'subtitle', 'title'] as const) {
    if (payloadBytes(payload) <= PAYLOAD_BUDGET_BYTES) return payload;
    shrinkField(payload, field);
  }
  const bytes = payloadBytes(payload);
  if (bytes > PAYLOAD_BUDGET_BYTES) {
    throw new PayloadTooLargeError(`Payload too large (${bytes} bytes after truncation, limit ${PAYLOAD_BUDGET_BYTES}); shorten url, icon, image or id`);
  }
  return payload;
}

export interface SendOutcome {
  ok: boolean; status: number | null; error?: string;
  permanent: boolean; gone: boolean; retryAfterMs?: number; canceled?: boolean;
}

async function sendToDevice(
  env: Env, privateJWK: VapidPrivateJwk, device: DeviceRow, payload: PushPayload, input: MessageInput,
  fetchImpl: typeof fetch, sleep: (ms: number) => Promise<void>, singleAttempt = false,
  beforeSend?: () => Promise<boolean>, topic?: string,
): Promise<SendOutcome> {
  const messageOptions: { ttl: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string } = {
    ttl: pushTtlSeconds(input.ttl), urgency: urgencyForLevel(input.level),
  };
  if (topic) messageOptions.topic = topic;
  else if (input.notifId) messageOptions.topic = await topicForId(input.notifId);

  const fail = (status: number | null, error: string, permanent: boolean, gone = false): SendOutcome =>
    ({ ok: false, status, error, permanent, gone });

  if (!trustedEndpoint(env, device.endpoint)) return fail(null, 'Untrusted push provider', true);
  let status: number | null = null;
  let lastError = 'unknown error';
  for (let attempt = 0; attempt < 2; attempt++) {
    let delay = RETRY_DELAY_MS;
    try {
      const request = await buildPushHTTPRequest({
        privateJWK,
        subscription: { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        message: { payload: payload as unknown as PushMessage['payload'], adminContact: env.ADMIN_CONTACT || 'mailto:admin@example.com', options: messageOptions },
      });
      if (!singleAttempt && !await env.DB.prepare(`SELECT 1 FROM devices d WHERE d.id = ? AND d.notification_version = ? AND d.disabled = 0
        ${isAccountsMode(env) ? 'AND ' + LIVE_SESSION_SQL : ''}`)
        .bind(device.id, device.notification_version).first()) return { ok: false, status: null, permanent: false, gone: false, canceled: true };
      if (beforeSend && !(await beforeSend())) return { ok: false, status: null, permanent: false, gone: false, canceled: true };
      const res = await fetchImpl(request.endpoint, {
        method: 'POST', redirect: 'error', headers: request.headers, body: request.body,
        ...(singleAttempt ? { signal: AbortSignal.timeout(20_000) } : {}),
      });
      status = res.status;
      if (status >= 200 && status < 300) return { ok: true, status, permanent: false, gone: false };
      if (singleAttempt) {
        const retryAfterMs = status === 429 ? parseRetryAfter(res.headers.get('Retry-After')) : null;
        await res.body?.cancel();
        return { ...fail(status, `HTTP ${status}`, status !== 429 && status < 500, status === 404 || status === 410), ...(retryAfterMs !== null ? { retryAfterMs } : {}) };
      }
      lastError = `HTTP ${status}: ${truncate(await res.text().catch(() => ''), 200)}`;
      if (status === 404 || status === 410) return fail(status, lastError, true, true);
      if (status === 403) return fail(status, `VAPID rejected (check VAPID keys): ${lastError}`, true);
      if (status === 429) {
        const wait = parseRetryAfter(res.headers.get('Retry-After'));
        if (wait !== null && (wait > MAX_RETRY_AFTER_MS || attempt > 0)) return fail(status, `rate limited by push service, retry after ${Math.ceil(wait / 1000)}s`, false);
        if (wait !== null) delay = wait;
      } else if (status < 500) return fail(status, lastError, true);
    } catch (err) {
      status = null;
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (singleAttempt) return fail(status, 'transport', false);
    if (attempt === 0) await sleep(delay);
  }
  return fail(status, lastError, false);
}

function recordOutcome(
  env: Env, result: DeliveryResult, statements: D1PreparedStatement[], device: DeviceRow,
  outcome: SendOutcome, title: string | null, now: number, sentStatus: 'sent' | 'realert' = 'sent',
): void {
  if (outcome.canceled) { result.skipped++; return; }
  if (outcome.ok) result.sent++; else result.failed++;
  statements.push(pushLogStatement(env.DB, {
    message_id: result.messageId, device_id: device.id, device_version: device.notification_version,
    device_identity: device.notification_identity, recipient_owner: device.owner_id, device_name: device.name, title,
    status: outcome.ok ? sentStatus : 'failed', http_status: outcome.status, error: outcome.error ?? null, created_at: now,
  }));
  // Never update last_seen_at on 201 (web.push.apple.com returns 201 for removed Home Screen apps).
  if (outcome.gone) statements.push(deleteDeviceStatement(env.DB, device.id, device.notification_version));
}

const runBatch = async (env: Env, statements: D1PreparedStatement[]) => { if (statements.length) await env.DB.batch(statements); };

export function checkRecipients(input: MessageInput, target: SendTarget) {
  if (!input.choices) return;
  if (input.delete) throw new InvalidMetadataError('Cannot combine deletion and a question');
  if (target.userId || (!target.ownerScope && !target.deviceKeys?.length && !target.toGroup))
    throw new InvalidMetadataError('Questions need a device key, explicit group or personal token. userId is not an identity.');
  if ((target.toGroup || (target.deviceKeys?.length ?? 0) > 1) && !target.allowMultiple)
    throw new InvalidMetadataError('Multiple recipients require explicit permission');
}

export async function freezeTarget(env: Env, input: MessageInput, target: SendTarget) {
  checkRecipients(input, target);
  const devices = await listDevicesForTarget(env.DB, target, isAccountsMode(env));
  return { ...target, identities: devices.map(d => d.notification_identity) };
}

function replacementScope(target: SendTarget, devices: DeviceRow[]) {
  return sha256Hex(JSON.stringify([target.sender ?? 'device', target.ownerScope,
    target.deviceKeys?.slice().sort(), target.toGroup, target.userId, devices.map(d => d.notification_identity).sort()]));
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
  checkRecipients(input, target);
  // Bark `delete=1`: remove history and ask devices to close the notification.
  if (input.delete && input.notifId) {
    const [{ privateJWK }, devices] = await Promise.all([
      getVapidKeys(env),
      options.resolvedDevices && !isAccountsMode(env) ? Promise.resolve(options.resolvedDevices) : listDevicesForTarget(env.DB, target, isAccountsMode(env)),
    ]);
    const scope = await replacementScope(target, devices);
    const wireId = await topicForId(scope + ':' + input.notifId);
    const topic = await topicForId(wireId);
    const result: DeliveryResult = { messageId: null, sent: 0, failed: 0, skipped: 0, total: devices.length };
    await reserveDelivery(env.DB, target, devices);
    await deleteMessagesByNotifId(env.DB, input.notifId, scope);
    const deletePayload: PushPayload = { type: 'delete', id: wireId, title: '', body: '' };
    const deleteInput: MessageInput = { ...input, title: '', body: '', isArchive: false };
    const outcomes = await mapLimit(devices, SEND_CONCURRENCY, (device) =>
      sendToDevice(env, privateJWK, device, deletePayload, deleteInput, fetchImpl, sleep, false, undefined, topic)
    );
    const statements: D1PreparedStatement[] = [];
    const now = Date.now();
    devices.forEach((device, i) => recordOutcome(env, result, statements, device, outcomes[i], null, now));
    await runBatch(env, statements);
    return result;
  }

  const [silenceId, devices] = await Promise.all([
    matchingSilence(env.DB, input),
    options.resolvedDevices && !isAccountsMode(env) ? Promise.resolve(options.resolvedDevices) : listDevicesForTarget(env.DB, target, isAccountsMode(env)),
  ]);
  // Silence forces an archive even for otherwise ephemeral messages.
  const messageId = input.isArchive || silenceId ? crypto.randomUUID() : null;
  // A re-alert replaces its notification, which needs an id; the message's own will do.
  const scope = input.notifId && !input.choices ? await replacementScope(target, devices) : null;
  const sendInput = { ...input, notifId: input.notifId ?? (input.retry ? messageId ?? undefined : undefined),
    wireId: scope ? await topicForId(scope + ':' + input.notifId) : input.choices ? messageId ?? undefined : undefined };
  const payload = notificationPayload(env, sendInput, messageId ?? undefined);
  // A silenced event never needs VAPID or a push request.
  const [vapid, topic] = await Promise.all([
    silenceId ? Promise.resolve(null) : getVapidKeys(env),
    !silenceId && sendInput.notifId ? topicForId(sendInput.wireId ?? sendInput.notifId) : Promise.resolve(undefined),
  ]);
  const privateJWK = vapid?.privateJWK ?? null;

  const result: DeliveryResult = { messageId, sent: 0, failed: 0, skipped: 0, total: devices.length };
  // A high-risk question nobody could confirm would sit unanswerable until its deadline.
  if (input.passkeyChoices && devices.length > 0) {
    const owners = devices.filter(d => !parseJsonArray(d.muted_groups).includes(input.group)).map((d) => deviceOwner(env, d)).filter((o): o is string => o !== null);
    if (!(await anyOwnerEnrolled(env.DB, owners))) throw new PasskeyNotEnrolledError();
  }

  await reserveDelivery(env.DB, target, devices);
  const now = Date.now();
  if (messageId) {
    const writeStmts: D1PreparedStatement[] = [];
    if (input.notifId && scope) writeStmts.push(deleteMessagesByNotifIdStatement(env.DB, input.notifId, scope));
    const encrypted = Boolean(input.ciphertext);
    writeStmts.push(insertMessageStatement(env.DB, {
      id: messageId, replacement_scope: scope, notif_id: input.notifId ?? null,
      source: encrypted ? null : input.source ?? null, severity: encrypted ? null : input.severity ?? null,
      fingerprint: encrypted ? null : input.fingerprint ?? null, data: encrypted ? null : input.data ?? null,
      event_owner: target.ownerScope ?? '', silenced: silenceId ? 1 : 0,
      title: encrypted ? '' : input.title, subtitle: encrypted ? '' : input.subtitle, body: encrypted ? '' : input.body,
      body_type: input.markdown && !encrypted ? 'markdown' : 'text',
      url: encrypted ? null : input.url ?? null, group_name: input.group,
      icon: encrypted ? null : input.icon ?? null, image: encrypted ? null : input.image ?? null,
      level: input.level, badge: input.badge ?? null, copy_text: encrypted ? null : input.copy ?? null, action: encrypted ? null : input.action ?? null,
      is_archive: 1, encrypted: encrypted ? 1 : 0, ciphertext: input.ciphertext ?? null, iv: input.iv ?? null,
      ttl_seconds: input.ttl ?? null, created_at: now, expires_at: input.ttl ? now + input.ttl * 1000 : null, read: 0,
      choices: input.choices ? JSON.stringify(input.choices) : null, answer: null, answered_at: null, answered_by: null,
      deadline_at: input.choices ? now + normalizeAnswerWithin(input.answerWithin) * 1000 : null,
      closed_at: null, asked_by: input.choices ? input.askedBy ?? null : null,
      allow_text: input.choices && input.allowText ? 1 : 0,
      passkey_choices: input.choices && input.passkeyChoices ? JSON.stringify(input.passkeyChoices) : null,
      passkey_text: input.choices && input.passkeyText ? 1 : 0, answer_verified: 0,
    }));
    if (!silenceId && input.retry && input.expire && devices.length > 0) {
      const expireAt = now + input.expire * 1000;
      writeStmts.push(insertRealertStatement(env.DB, {
        message_id: messageId, payload: JSON.stringify({ input: sendInput, target: { ...target, identities: devices.map(d => d.notification_identity) } }),
        retry_seconds: input.retry, next_alert_at: now + input.retry * 1000,
        expire_at: input.ttl ? Math.min(expireAt, now + input.ttl * 1000) : expireAt,
      }));
    }
    try { await runBatch(env, writeStmts); }
    catch (err) {
      if (err instanceof Error && err.message.includes('open_question_limit')) throw new DeliveryLimitError();
      throw err;
    }
  }

  if (silenceId) {
    await runBatch(env, devices.map((device) => pushLogStatement(env.DB, {
      message_id: messageId, device_id: device.id, device_version: device.notification_version,
      device_identity: device.notification_identity, recipient_owner: device.owner_id, device_name: device.name,
      title: input.title || null, status: 'skipped', http_status: null,
      error: parseJsonArray(device.muted_groups).includes(input.group) ? `muted group "${input.group}"` : `silence:${silenceId}`,
      created_at: now,
    })));
    result.skipped = devices.length;
    return result;
  }

  const outcomes = await mapLimit(devices, SEND_CONCURRENCY, async (device) =>
    parseJsonArray(device.muted_groups).includes(input.group)
      ? null : sendToDevice(env, privateJWK!, device, payload, sendInput, fetchImpl, sleep, false, undefined, topic));

  const statements: D1PreparedStatement[] = [];
  const doneAt = Date.now();
  const logTitle = input.ciphertext ? null : input.title || null;
  devices.forEach((device, i) => {
    const outcome = outcomes[i];
    if (outcome) { recordOutcome(env, result, statements, device, outcome, logTitle, doneAt); return; }
    result.skipped++;
    statements.push(pushLogStatement(env.DB, {
      message_id: messageId, device_id: device.id, device_version: device.notification_version,
      device_identity: device.notification_identity, recipient_owner: device.owner_id, device_name: device.name, title: logTitle,
      status: 'skipped', http_status: null, error: `muted group "${input.group}"`, created_at: doneAt,
    }));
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
  const devices = (await listDevicesForTarget(env.DB, target, isAccountsMode(env))).filter(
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
  const [{ privateJWK }, inbox, topic] = await Promise.all([
    getVapidKeys(env),
    devicesWithMessage(env.DB, messageId),
    input.notifId ? topicForId(input.wireId ?? input.notifId) : Promise.resolve(undefined),
  ]);
  await reserveDelivery(env.DB, target, devices);
  const payload = notificationPayload(env, input, messageId);
  const result: DeliveryResult = { messageId, sent: 0, failed: 0, skipped: 0, total: devices.length };
  const outcomes = await mapLimit(devices, SEND_CONCURRENCY, (device) =>
    sendToDevice(env, privateJWK, device, payload, input, fetchImpl, sleep, false, stillOpen, topic)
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
  if (isAccountsMode(env)) {
    payload.title = 'Request closed';
    payload.group = 'questions';
    payload.answer = undefined;
    payload.type = undefined;
    payload.id = 'q-' + question.id;
    payload.url = '/messages/' + question.id;
    payload.body = 'Open the app for details.';
  } else if (question.answer !== null) payload.answer = truncate(question.answer, CLOSED_ANSWER_PREVIEW);
  if (!isAccountsMode(env) && question.answeredBy) payload.answeredBy = question.answeredBy;
  const input: MessageInput = {
    title: question.title, subtitle: '', body: '', markdown: false,
    group: question.group, level: 'passive', isArchive: false,
    // Stable transport topic as well as the browser's q-<messageId> notification tag.
    notifId: `q-${question.id}`,
  };
  return sendToDevice(env, privateJWK, device, payload, input, options.fetchImpl ?? fetch, defaultSleep, true, beforeSend);
}
