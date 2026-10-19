/**
 * ntfy-style publishing, so tools with built-in ntfy support (the *arr apps, Watchtower,
 * changedetection.io, Apprise, Home Assistant…) can send here. The device key is the topic:
 *
 *   POST /<deviceKey>  with the message as a plain-text body and ntfy's headers or query
 *                      params (Title, Priority, Tags, Click, Icon, Attach, Markdown)
 *   POST /             with ntfy's JSON body: {"topic": "<deviceKey>", "message", …}
 *
 * Only publishing is supported; subscribing is what Web Push is for.
 */

import { EMOJI } from './templates';

type Params = Record<string, unknown>;

/** Bark-style query params that still apply to an ntfy-style publish. */
const BARK_OVERRIDES = ['group', 'level', 'id', 'ttl', 'isArchive', 'url', 'icon', 'image', 'copy', 'badge', 'retry', 'expire'];

/** Form keys that make a urlencoded body a Bark send rather than an ntfy message. */
const BARK_MESSAGE_KEYS = ['title', 'subtitle', 'body', 'markdown', 'ciphertext', 'delete', 'choices', 'allowText'];

/** ntfy's header and query names for each field, most specific first. */
const FIELDS = {
  title: { headers: ['X-Title', 'Title', 'ti', 't'], query: ['title', 'ti', 't'] },
  message: { headers: ['X-Message', 'Message', 'm'], query: ['message', 'm'] },
  priority: { headers: ['X-Priority', 'Priority', 'prio', 'p'], query: ['priority', 'prio', 'p'] },
  tags: { headers: ['X-Tags', 'Tags', 'Tag', 'ta'], query: ['tags', 'tag', 'ta'] },
  click: { headers: ['X-Click', 'Click'], query: ['click'] },
  icon: { headers: ['X-Icon', 'Icon'], query: [] as string[] },
  attach: { headers: ['X-Attach', 'Attach', 'a'], query: ['attach', 'a'] },
  markdown: { headers: ['X-Markdown', 'Markdown', 'md'], query: ['markdown', 'md'] },
};

/** Headers only ntfy clients send: their presence settles an ambiguous body. */
const NTFY_HEADERS = [...FIELDS.title.headers, ...FIELDS.priority.headers, ...FIELDS.tags.headers, ...FIELDS.click.headers]
  .filter((name) => name.length > 2);

/** Query params only ntfy clients send (Sonarr and the other *arr apps put everything there). */
const NTFY_QUERY = ['message', 'priority', 'prio', 'tags', 'tag', 'click', 'attach'];

/**
 * True when a POST to /:deviceKey is an ntfy-style publish: ntfy's own headers or query params,
 * or a plain body (not JSON, not a Bark form). `curl -d "Backup done"` sends a urlencoded body
 * with no Bark keys, so that counts as plain text too.
 */
export async function isNtfyPublish(request: Request, url: URL): Promise<boolean> {
  if (NTFY_HEADERS.some((name) => request.headers.has(name))) return true;
  if (NTFY_QUERY.some((name) => url.searchParams.has(name))) return true;
  const contentType = request.headers.get('Content-Type') ?? '';
  if (contentType.includes('application/json') || contentType.includes('multipart/form-data')) return false;
  const text = await request.clone().text();
  if (!text.trim()) return false;
  if (!contentType.includes('application/x-www-form-urlencoded')) return true;
  const form = new URLSearchParams(text);
  return !BARK_MESSAGE_KEYS.some((key) => form.has(key));
}

/** ntfy priority 1–5 (or min/low/default/high/max/urgent) as a message level. */
export function levelForPriority(value: unknown): string | undefined {
  switch (String(value ?? '').trim().toLowerCase()) {
    case '5':
    case 'max':
    case 'urgent':
      return 'critical';
    case '4':
    case 'high':
      return 'timeSensitive';
    case '2':
    case 'low':
    case '1':
    case 'min':
      return 'passive';
    case '3':
    case 'default':
      return 'active';
    default:
      return undefined;
  }
}

/** Decodes RFC 2047 encoded words (`=?UTF-8?B?…?=`), which ntfy clients use for non-ASCII headers. */
export function decodeHeader(value: string): string {
  return value.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (word, encoding: string, text: string) => {
    try {
      const bytes =
        encoding.toLowerCase() === 'b'
          ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
          : Uint8Array.from(
              text.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
              (c) => c.charCodeAt(0)
            );
      return new TextDecoder().decode(bytes);
    } catch {
      return word;
    }
  });
}

/**
 * Tags that name an emoji become a prefix on the title, as in ntfy (`warning` → ⚠️); other
 * tags are dropped.
 */
function emojiPrefix(tags: unknown): string {
  const list = Array.isArray(tags) ? tags.map(String) : String(tags ?? '').split(',');
  return list
    .map((tag) => EMOJI[tag.trim().toLowerCase()])
    .filter(Boolean)
    .join('');
}

interface NtfyFields {
  title?: unknown;
  message?: unknown;
  priority?: unknown;
  tags?: unknown;
  click?: unknown;
  icon?: unknown;
  attach?: unknown;
  markdown?: unknown;
  actions?: unknown;
}

/** The first `view` action's URL (Uptime Kuma links the monitor there rather than in `click`). */
function viewActionUrl(actions: unknown): string | undefined {
  if (!Array.isArray(actions)) return undefined;
  const view = actions.find((a) => a && typeof a === 'object' && (a as Record<string, unknown>).action === 'view');
  const url = view ? (view as Record<string, unknown>).url : undefined;
  return typeof url === 'string' && url ? url : undefined;
}

/** Message params from ntfy's fields; an empty publish is "triggered", as in ntfy. */
function toParams(fields: NtfyFields): Params {
  const emoji = emojiPrefix(fields.tags);
  const title = String(fields.title ?? '').trim();
  const markdown = fields.markdown === true || /^(1|true|yes)$/i.test(String(fields.markdown ?? ''));
  return {
    title: [emoji, title].filter(Boolean).join(' '),
    body: String(fields.message ?? '') || 'triggered',
    markdown,
    level: levelForPriority(fields.priority),
    url: fields.click ? String(fields.click) : viewActionUrl(fields.actions),
    icon: fields.icon ? String(fields.icon) : undefined,
    image: fields.attach ? String(fields.attach) : undefined,
  };
}

function pickOverrides(query: URLSearchParams): Params {
  const params: Params = {};
  for (const key of BARK_OVERRIDES) if (query.has(key)) params[key] = query.get(key);
  return params;
}

/** Params for POST /:deviceKey with a plain body and ntfy's headers or query params. */
export async function ntfyTextParams(request: Request, url: URL): Promise<Params> {
  const read = (field: keyof typeof FIELDS): string | undefined => {
    for (const name of FIELDS[field].headers) {
      const value = request.headers.get(name);
      if (value !== null) return decodeHeader(value);
    }
    for (const name of FIELDS[field].query) {
      const value = url.searchParams.get(name);
      if (value !== null) return value;
    }
    return undefined;
  };
  const body = await request.text();
  const params = toParams({
    title: read('title'),
    message: body.trim() ? body : read('message'),
    priority: read('priority'),
    tags: read('tags'),
    click: read('click'),
    icon: read('icon'),
    attach: read('attach'),
    markdown: read('markdown') ?? (request.headers.get('Content-Type')?.includes('text/markdown') ? 'yes' : undefined),
  });
  return { ...params, ...pickOverrides(url.searchParams) };
}

/** The device key and params for ntfy's JSON publish to `/`; null when the body isn't one. */
export async function ntfyJsonParams(request: Request): Promise<{ topic: string; params: Params } | null> {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || typeof body.topic !== 'string' || !body.topic) return null;
  return { topic: body.topic, params: toParams(body) };
}
