import type { MessageInput, SendTarget } from './types';
import { isTrue, normalizeLevel, toInt } from './util';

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
  const md = params.markdown;
  const hasBody = params.body !== undefined && params.body !== null && String(params.body) !== '';
  const mdIsContent =
    typeof md === 'string' && !(hasBody && /^(true|false|1|0)$/i.test(md.trim()));
  const markdown = mdIsContent ? true : isTrue(typeof md === 'string' ? md.trim().toLowerCase() : md);
  const body = mdIsContent ? (md as string) : String(params.body ?? md ?? '');
  const id = params.id;
  return {
    title: String(params.title ?? '').trim(),
    subtitle: String(params.subtitle ?? '').trim(),
    body,
    markdown,
    url: params.url ? String(params.url) : undefined,
    group: String(params.group ?? 'default').trim() || 'default',
    icon: params.icon ? String(params.icon) : undefined,
    image: params.image ? String(params.image) : undefined,
    level: normalizeLevel(params.level),
    badge: toInt(params.badge),
    copy: params.copy ? String(params.copy) : undefined,
    action: params.action ? String(params.action) : undefined,
    notifId: id !== undefined && id !== null && String(id) !== '' ? String(id) : undefined,
    isArchive: params.isArchive === undefined ? true : isTrue(params.isArchive),
    ttl: toInt(params.ttl),
    ciphertext: params.ciphertext ? String(params.ciphertext) : undefined,
    iv: params.iv !== undefined && params.iv !== null ? String(params.iv) : undefined,
    delete: isTrue(params.delete),
  };
}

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
