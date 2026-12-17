import type { MessageInput, MessageLevel, SendTarget } from './types';
import { InvalidMetadataError, normalizeEventMetadata } from './event-metadata';
import { isTrue, normalizeLevel, toInt } from './util';

export const MAX_CHOICES = 4;
export const MAX_CHOICE_LENGTH = 40;
/** Longest typed answer, in characters. */
export const MAX_TEXT_ANSWER_LENGTH = 1000;
/** How long a question stays answerable unless the sender says otherwise. */
export const DEFAULT_ANSWER_WITHIN_SECONDS = 24 * 3600;
export const MAX_ANSWER_WITHIN_SECONDS = 7 * 24 * 3600;

/** `answerWithin` seconds clamped to 1 minute .. 7 days; the default when missing or invalid. */
export function normalizeAnswerWithin(value: unknown): number {
  const seconds = toInt(value);
  if (seconds === undefined || seconds <= 0) return DEFAULT_ANSWER_WITHIN_SECONDS;
  return Math.min(Math.max(seconds, 60), MAX_ANSWER_WITHIN_SECONDS);
}

/** Re-alert bounds: the cron runs every minute; re-alerting stops after 3 hours at most. */
export const MIN_RETRY_SECONDS = 60;
export const DEFAULT_EXPIRE_SECONDS = 3600;
export const MAX_EXPIRE_SECONDS = 3 * 3600;

/**
 * `retry` / `expire` for a critical message: retry clamped to 1 minute .. 3 hours, expire
 * (default 1 hour) to `retry` .. 3 hours. Empty for other levels or without a positive retry.
 */
export function normalizeRealert(level: MessageLevel, retry: unknown, expire: unknown): Pick<MessageInput, 'retry' | 'expire'> {
  const seconds = toInt(retry);
  if (level !== 'critical' || seconds === undefined || seconds <= 0) return {};
  const every = Math.min(Math.max(seconds, MIN_RETRY_SECONDS), MAX_EXPIRE_SECONDS);
  const until = toInt(expire);
  const stop = until === undefined || until <= 0 ? DEFAULT_EXPIRE_SECONDS : until;
  return { retry: every, expire: Math.min(Math.max(stop, every), MAX_EXPIRE_SECONDS) };
}

/**
 * Answer buttons from a JSON array or a comma-separated string: trimmed, de-duplicated,
 * at most MAX_CHOICES of at most MAX_CHOICE_LENGTH characters. Undefined when none remain.
 */
export function normalizeChoices(value: unknown): string[] | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : String(value).split(',');
  const choices = [
    ...new Set(raw.map((c) => Array.from(String(c).trim()).slice(0, MAX_CHOICE_LENGTH).join('')).filter(Boolean)),
  ].slice(0, MAX_CHOICES);
  return choices.length > 0 ? choices : undefined;
}

/** A typed answer, trimmed and capped at MAX_TEXT_ANSWER_LENGTH characters; '' when blank. */
export function normalizeTextAnswer(value: unknown): string {
  if (typeof value !== 'string') return '';
  return Array.from(value.trim()).slice(0, MAX_TEXT_ANSWER_LENGTH).join('').trim();
}

/** True for `requirePasskey: true` (or "true"/"1"): every answer needs a passkey. */
function requiresAll(value: unknown): boolean {
  return value === true || value === 1 || (typeof value === 'string' && /^(true|1)$/i.test(value.trim()));
}

function isUnset(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === false ||
    value === 0 ||
    (typeof value === 'string' && /^(false|0|)$/i.test(value.trim()))
  );
}

/** Names from a JSON array or a comma-separated string, trimmed, blanks dropped. */
function nameList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return raw.map((v) => String(v).trim()).filter(Boolean);
}

/**
 * Which answers need a passkey. `true` means every answer; a list names the choices that do,
 * and a typed reply always does. Names that aren't choices are dropped here and rejected by
 * `passkeyRequirementError`, so a send never goes out less protected than it asked for.
 */
function normalizePasskey(
  value: unknown,
  choices: string[] | undefined,
  allowText: boolean
): Pick<MessageInput, 'passkeyChoices' | 'passkeyText'> {
  if (isUnset(value) || !choices) return {};
  const passkeyChoices = requiresAll(value) ? [...choices] : choices.filter((c) => nameList(value).includes(c));
  return { passkeyChoices, passkeyText: allowText || undefined };
}

/** Why a `requirePasskey` value can't be honoured; null when it is fine (or absent). */
export function passkeyRequirementError(value: unknown, input: MessageInput): string | null {
  if (isUnset(value)) return null;
  if (!input.choices) return 'requirePasskey needs a question: set choices or allowText';
  if (requiresAll(value)) return null;
  const names = nameList(value);
  if (names.length === 0) return 'requirePasskey must be true or a list of choices';
  const unknown = names.filter((n) => !input.choices!.includes(n));
  if (unknown.length) return `requirePasskey names choices that don't exist: ${unknown.join(', ')}`;
  return null;
}

/**
 * Normalizes message params from any transport (JSON API, Bark params, MCP arguments).
 * Values may be JSON booleans/numbers or Bark-style strings.
 *
 * `markdown` has two meanings: a string carries the Markdown content itself and
 * replaces `body` (Bark); a boolean or number is a flag that marks `body` as Markdown
 * (JSON API, MCP). A boolean-like string ("true", "1", "false", "0") next to a
 * non-empty `body` is also read as a flag, so `-d markdown=true` keeps working.
 */
export function normalizeMessage(params: Record<string, unknown>): MessageInput {
  if (Object.keys(params).some(key => key !== 'requirePasskey' && /pass[_-]?key/i.test(key)))
    throw new InvalidMetadataError('Use requirePasskey to protect answers');
  const md = params.markdown;
  const hasBody = params.body !== undefined && params.body !== null && String(params.body) !== '';
  const mdIsContent =
    typeof md === 'string' && !(hasBody && /^(true|false|1|0)$/i.test(md.trim()));
  const markdown = mdIsContent ? true : isTrue(typeof md === 'string' ? md.trim().toLowerCase() : md);
  const body = mdIsContent ? (md as string) : String(params.body ?? md ?? '');
  const id = params.id;
  const allowText = isTrue(params.allowText);
  // A question that takes a typed answer may have no buttons at all.
  const choices = normalizeChoices(params.choices) ?? (allowText ? [] : undefined);
  const level = normalizeLevel(params.level);
  const realert = normalizeRealert(level, params.retry, params.expire);
  return {
    title: String(params.title ?? '').trim(),
    subtitle: String(params.subtitle ?? '').trim(),
    body,
    markdown,
    url: params.url ? String(params.url) : undefined,
    group: String(params.group ?? 'default').trim() || 'default',
    icon: params.icon ? String(params.icon) : undefined,
    image: params.image ? String(params.image) : undefined,
    level,
    badge: toInt(params.badge),
    copy: params.copy ? String(params.copy) : undefined,
    action: params.action ? String(params.action) : undefined,
    notifId: id !== undefined && id !== null && String(id) !== '' ? String(id) : undefined,
    // A question needs an archived message to hold its answer, a re-alert one to acknowledge.
    isArchive: choices || realert.retry || params.isArchive === undefined ? true : isTrue(params.isArchive),
    ttl: toInt(params.ttl),
    ciphertext: params.ciphertext ? String(params.ciphertext) : undefined,
    iv: params.iv !== undefined && params.iv !== null ? String(params.iv) : undefined,
    delete: isTrue(params.delete),
    choices,
    answerWithin: choices ? normalizeAnswerWithin(params.answerWithin) : undefined,
    allowText: allowText || undefined,
    ...normalizePasskey(params.requirePasskey, choices, allowText),
    ...realert,
    // Ciphertext is opaque to the server: never queue plaintext event metadata with it.
    ...(params.ciphertext ? {} : normalizeEventMetadata(params)),
  };
}

/**
 * True when a send has nothing to show: no title, subtitle, body/markdown or ciphertext.
 * A delete (`delete` plus `id`) removes a notification instead of showing one, so it is never empty.
 */
export function isEmptyMessage(input: MessageInput): boolean {
  if (input.delete && input.notifId) return false;
  return !input.title && !input.subtitle && !input.body.trim() && !input.ciphertext;
}

/** Error for a send rejected by isEmptyMessage. */
export const EMPTY_MESSAGE_ERROR = 'title or body is required';

/** Picks one target from JSON API params: deviceKeys, then toGroup, then userId; empty means all devices. */
export function normalizeTarget(params: Record<string, unknown>): SendTarget {
  const target: SendTarget = {};
  if (Array.isArray(params.deviceKeys) && params.deviceKeys.length > 0) {
    target.deviceKeys = params.deviceKeys.map((k) => String(k));
  } else if (params.toGroup) {
    target.toGroup = String(params.toGroup);
  } else if (params.userId) {
    target.userId = String(params.userId);
  }
  return target;
}
