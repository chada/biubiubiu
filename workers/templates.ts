/**
 * Webhook templates: turn a third-party webhook body (GitHub, Grafana, Alertmanager, or any
 * JSON with `custom`) into message params, so a service that can't speak our JSON only needs
 * a URL. Templates are pure functions of the payload; nothing is stored.
 *
 * Message params in the query string win over the template, and any string param may use
 * `{{dot.path}}` placeholders that are filled in from the payload (`{{alerts.0.labels.job}}`).
 */

type Json = Record<string, unknown>;
type Params = Record<string, unknown>;
type Template = (payload: Json, headers: Headers) => Params;

/** Most alert lines listed in a body; the rest become "…and N more". */
const MAX_LINES = 5;

/** Query params that pick the template or a target rather than describe the message. */
const NON_MESSAGE_PARAMS = new Set(['template', 'deviceKeys', 'toGroup', 'userId', 'device_key', 'device_keys']);

const TEMPLATES: Record<string, Template> = {
  github,
  grafana: (payload) => alertGroup(payload, 'grafana'),
  alertmanager: (payload) => alertGroup(payload, 'alertmanager'),
  slack,
  discord,
  custom,
};

export const TEMPLATE_NAMES = Object.keys(TEMPLATES);

export function isTemplateName(name: string): boolean {
  return Object.hasOwn(TEMPLATES, name);
}

/**
 * Reads the webhook body as JSON: a JSON body, or a form body's `payload` / `payload_json`
 * field. Null when there is no JSON object to read.
 */
export async function readWebhookPayload(request: Request): Promise<Json | null> {
  try {
    const contentType = request.headers.get('Content-Type') ?? '';
    let text: string;
    if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
      // GitHub and Slack send `payload=`; Discord's multipart form sends `payload_json`.
      const form = await request.formData();
      text = String(form.get('payload') ?? form.get('payload_json') ?? '');
    } else {
      text = await request.text();
    }
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/**
 * Message params for a webhook: the template's output, then the query's message params
 * (placeholders filled in from the payload) on top.
 */
export function applyTemplate(name: string, payload: Json, headers: Headers, query: Record<string, string>): Params {
  const params = TEMPLATES[name](payload, headers);
  for (const [key, value] of Object.entries(query)) {
    if (!NON_MESSAGE_PARAMS.has(key)) params[key] = fillPlaceholders(value, payload);
  }
  return params;
}

/** Replaces each `{{dot.path}}` with that payload value: '' when missing, JSON for objects. */
export function fillPlaceholders(text: string, payload: unknown): string {
  return text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (_, path: string) => {
    const value = lookup(payload, path);
    if (value === undefined || value === null) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  });
}

function lookup(value: unknown, path: string): unknown {
  let current = value;
  for (const key of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, key)) return undefined;
    current = (current as Json)[key];
  }
  return current;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function arr(value: unknown): Json[] {
  return Array.isArray(value) ? value.map(obj) : [];
}

/** Runs of whitespace (newlines too) as single spaces. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function firstLine(text: string): string {
  return text.split('\n', 1)[0].trim();
}

/** A short stable hash for notification ids built from long keys (FNV-1a, 32-bit). */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** `custom` maps nothing itself: the query's placeholders do, and the raw JSON is the fallback body. */
function custom(payload: Json): Params {
  return { body: JSON.stringify(payload, null, 2), group: 'webhook' };
}

// ---------------------------------------------------------------- GitHub

/** PR and issue actions worth a buzz; the rest (labeled, assigned, edited…) arrive `passive`. */
const LOUD_ITEM_ACTIONS = new Set(['opened', 'closed', 'reopened', 'ready_for_review', 'review_requested']);
const ITEM_VERBS: Record<string, string> = { synchronize: 'updated' };

/** `refs/heads/main` → `branch main`, `refs/tags/v1` → `tag v1`. */
function refName(ref: string): string {
  const match = /^refs\/(heads|tags)\/(.+)$/.exec(ref);
  if (!match) return ref;
  return `${match[1] === 'tags' ? 'tag' : 'branch'} ${match[2]}`;
}

/** A run or job's outcome: failures are time-sensitive, other finishes normal, progress quiet. */
function outcomeLevel(status: string, conclusion: string): string {
  if (conclusion === 'failure' || conclusion === 'timed_out') return 'timeSensitive';
  return status === 'completed' ? 'active' : 'passive';
}

function github(payload: Json, headers: Headers): Params {
  const event = headers.get('X-GitHub-Event') ?? '';
  const repo = obj(payload.repository);
  const repoName = str(repo.full_name) || 'GitHub';
  const sender = str(obj(payload.sender).login);
  const action = str(payload.action);
  const base: Params = { title: repoName, group: 'github', url: str(repo.html_url) || undefined };

  switch (event) {
    case 'ping':
      return { ...base, body: `Webhook connected. ${str(payload.zen)}`.trim() };

    case 'push': {
      const ref = refName(str(payload.ref));
      const pusher = str(obj(payload.pusher).name) || sender;
      if (payload.deleted === true) return { ...base, body: `${pusher} deleted ${ref}`, level: 'passive' };
      const commits = Array.isArray(payload.commits) ? payload.commits.map(obj) : [];
      if (commits.length === 0) return { ...base, body: `${pusher} pushed ${ref}`, url: str(payload.compare) || base.url };
      const lines = commits.slice(0, MAX_LINES).map((c) => `- ${firstLine(str(c.message))}`);
      if (commits.length > MAX_LINES) lines.push(`…and ${commits.length - MAX_LINES} more`);
      const count = commits.length === 1 ? '1 commit' : `${commits.length} commits`;
      return {
        ...base,
        subtitle: `${pusher} pushed ${count} to ${str(payload.ref).replace(/^refs\/heads\//, '')}`,
        body: lines.join('\n'),
        url: str(payload.compare) || base.url,
      };
    }

    case 'create':
    case 'delete':
      return {
        ...base,
        body: `${sender} ${event}d ${str(payload.ref_type)} ${str(payload.ref)}`,
        level: event === 'delete' ? 'passive' : 'active',
      };

    case 'pull_request':
    case 'issues': {
      const item = obj(event === 'pull_request' ? payload.pull_request : payload.issue);
      const kind = event === 'pull_request' ? 'PR' : 'Issue';
      const verb =
        action === 'closed' && item.merged === true ? 'merged' : (ITEM_VERBS[action] ?? action.replace(/_/g, ' '));
      return {
        ...base,
        subtitle: `${kind} #${str(item.number)} ${verb}${sender ? ` by ${sender}` : ''}`,
        body: str(item.title),
        url: str(item.html_url) || base.url,
        // Every change to one PR or issue replaces the same notification.
        id: `gh-${repoName}-${str(item.number)}`,
        level: LOUD_ITEM_ACTIONS.has(action) ? 'active' : 'passive',
      };
    }

    case 'issue_comment': {
      const issue = obj(payload.issue);
      const comment = obj(payload.comment);
      const verb = action === 'created' ? 'commented on' : `${action} a comment on`;
      return {
        ...base,
        subtitle: `${sender} ${verb} #${str(issue.number)}: ${str(issue.title)}`,
        body: str(comment.body),
        markdown: true,
        url: str(comment.html_url) || base.url,
        level: action === 'created' ? 'active' : 'passive',
      };
    }

    case 'release': {
      const release = obj(payload.release);
      const kind = release.prerelease === true ? 'Pre-release' : 'Release';
      return {
        ...base,
        // A published pre-release also sends `prereleased`, a full release `released`.
        subtitle: `${kind} ${action === 'prereleased' || action === 'released' ? 'published' : action}`,
        body: str(release.name) || str(release.tag_name),
        url: str(release.html_url) || base.url,
        // One release sends created, published and released: they replace one notification.
        id: `gh-release-${str(release.id)}`,
        level: action === 'published' ? 'active' : 'passive',
      };
    }

    case 'workflow_run': {
      const run = obj(payload.workflow_run);
      const name = str(run.name) || str(obj(payload.workflow).name) || 'Workflow';
      const outcome = str(run.conclusion) || str(run.status);
      return {
        ...base,
        subtitle: `${name} ${outcome.replace(/_/g, ' ')}`,
        body: `${str(run.display_title)}\non ${str(run.head_branch)}`,
        url: str(run.html_url) || base.url,
        // Queued, in progress and completed replace one notification.
        id: `gh-run-${str(run.id)}`,
        level: outcomeLevel(str(run.status), str(run.conclusion)),
      };
    }

    case 'workflow_job': {
      const job = obj(payload.workflow_job);
      const name = [str(job.workflow_name), str(job.name)].filter(Boolean).join(' / ') || 'Job';
      const outcome = str(job.conclusion) || str(job.status);
      const status = str(job.status);
      return {
        ...base,
        subtitle: `${name} ${outcome.replace(/_/g, ' ')}`,
        body: `on ${str(job.head_branch)}`,
        url: str(job.html_url) || base.url,
        id: `gh-job-${str(job.id)}`,
        // A job is one of many in a run: only its failure is worth a buzz.
        level: outcomeLevel(status, str(job.conclusion)) === 'timeSensitive' ? 'timeSensitive' : 'passive',
      };
    }

    case 'star':
      if (action === 'deleted') return { ...base, body: `${sender} unstarred ${repoName}`, level: 'passive' };
      return { ...base, body: `${sender} starred ${repoName}` };

    default: {
      const what = [event.replace(/_/g, ' ') || 'event', action.replace(/_/g, ' ')].filter(Boolean).join(' ');
      return { ...base, body: sender ? `${what} by ${sender}` : what };
    }
  }
}

// ---------------------------------------------------------------- Slack and Discord

/**
 * Slack's and Discord's incoming-webhook bodies, which many tools can already send. Senders
 * mark alerts red (`danger`, or a red hex or decimal color): those arrive time-sensitive.
 */
function isRed(color: unknown): boolean {
  if (color === 'danger') return true;
  const hex = typeof color === 'number' ? color : /^#?[0-9a-f]{6}$/i.test(str(color)) ? parseInt(str(color).replace('#', ''), 16) : NaN;
  if (!Number.isFinite(hex)) return false;
  const [r, g, b] = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  return r >= 0xb0 && g < 0x70 && b < 0x70;
}

/** The shortcodes alerting tools use most (Slack `:name:`, ntfy tags); any other is left as is. */
export const EMOJI: Record<string, string> = {
  rocket: '🚀',
  white_check_mark: '✅',
  heavy_check_mark: '✔️',
  x: '❌',
  warning: '⚠️',
  rotating_light: '🚨',
  fire: '🔥',
  red_circle: '🔴',
  large_green_circle: '🟢',
  large_yellow_circle: '🟡',
  tada: '🎉',
  bell: '🔔',
  skull: '💀',
  '+1': '👍',
  '-1': '👎',
  no_entry: '⛔',
  loudspeaker: '📢',
  partying_face: '🥳',
  floppy_disk: '💾',
};

/** Slack mrkdwn → Markdown: links, mentions, *bold*, ~strike~, common emoji and HTML entities. */
export function slackMarkdown(text: string): string {
  return text
    .replace(/:([a-z0-9_+-]+):/g, (code, name: string) => EMOJI[name] ?? code)
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, '[$2]($1)')
    .replace(/<(https?:\/\/[^>]+)>/g, '$1')
    .replace(/<mailto:[^|>]+\|([^>]+)>/g, '$1')
    .replace(/<!(here|channel|everyone)(\|[^>]*)?>/g, '@$1')
    .replace(/<[@#!][^|>]*\|([^>]+)>/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/gm, '$1**$2**')
    .replace(/(^|[\s(])~([^~\n]+)~(?=[\s).,!?:;]|$)/gm, '$1~~$2~~')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Text from a Block Kit text object or rich_text element tree. */
function blockText(value: unknown): string {
  if (typeof value === 'string') return value;
  const node = obj(value);
  if (typeof node.text === 'string') return node.text;
  if (node.text) return blockText(node.text);
  if (node.type === 'link') return str(node.url);
  if (node.type === 'user' || node.type === 'channel') return '';
  return arr(node.elements).map(blockText).join('');
}

interface Rendered {
  header: string;
  lines: string[];
  image?: string;
}

/** Block Kit blocks as Markdown lines; the first header block is kept apart as a title. */
function renderBlocks(blocks: Json[], out: Rendered): void {
  for (const block of blocks) {
    switch (block.type) {
      case 'header':
        if (!out.header) out.header = blockText(block.text);
        else out.lines.push(`**${blockText(block.text)}**`);
        break;
      case 'section':
        if (block.text) out.lines.push(blockText(block.text));
        for (const field of arr(block.fields)) out.lines.push(blockText(field));
        if (obj(block.accessory).type === 'image') out.image ??= str(obj(block.accessory).image_url) || undefined;
        break;
      case 'context':
        out.lines.push(arr(block.elements).map(blockText).filter(Boolean).join(' · '));
        break;
      case 'rich_text':
        out.lines.push(blockText(block));
        break;
      case 'image':
        out.image ??= str(block.image_url) || undefined;
        break;
    }
  }
}

function slack(payload: Json): Params {
  const out: Rendered = { header: '', lines: [] };
  const blocks = arr(payload.blocks);
  renderBlocks(blocks, out);
  // With blocks, `text` is only the notification fallback.
  if (out.lines.length === 0 && str(payload.text)) out.lines.push(str(payload.text));

  let title = out.header;
  let url: string | undefined;
  let red = false;
  for (const attachment of arr(payload.attachments)) {
    red ||= isRed(attachment.color);
    url ??= str(attachment.title_link) || undefined;
    out.image ??= str(attachment.image_url) || undefined;
    if (str(attachment.pretext)) out.lines.push(str(attachment.pretext));
    const attachmentTitle = str(attachment.title);
    if (attachmentTitle && !title) title = attachmentTitle;
    else if (attachmentTitle) out.lines.push(`**${attachmentTitle}**`);
    if (str(attachment.text)) out.lines.push(str(attachment.text));
    for (const field of arr(attachment.fields)) {
      out.lines.push(`**${str(field.title)}**: ${str(field.value)}`);
    }
    renderBlocks(arr(attachment.blocks), out);
    // Alertmanager's default fallback is just "<title> | <link>": nothing the title doesn't say.
    const fallback = str(attachment.fallback);
    if (out.lines.length === 0 && fallback && !(attachmentTitle && fallback.startsWith(attachmentTitle))) {
      out.lines.push(fallback);
    }
  }

  return {
    title: oneLine(slackMarkdown(title || str(payload.username))),
    body: slackMarkdown(out.lines.filter(Boolean).join('\n\n')),
    markdown: true,
    group: 'slack',
    url,
    image: out.image,
    icon: str(payload.icon_url) || undefined,
    level: red ? 'timeSensitive' : undefined,
  };
}

function discord(payload: Json): Params {
  // `<https://…>` only stops Discord's link preview.
  const lines = [str(payload.content).replace(/<(https?:\/\/[^>\s]+)>/g, '$1')];
  const embeds = arr(payload.embeds);
  let title = '';
  let url: string | undefined;
  let image: string | undefined;
  for (const embed of embeds) {
    const embedTitle = str(embed.title) || str(obj(embed.author).name);
    if (embedTitle && !title) title = embedTitle;
    else if (embedTitle) lines.push(`**${embedTitle}**`);
    url ??= str(embed.url) || undefined;
    image ??= str(obj(embed.image).url) || str(obj(embed.thumbnail).url) || undefined;
    lines.push(str(embed.description));
    for (const field of arr(embed.fields)) lines.push(`**${str(field.name)}**: ${str(field.value)}`);
  }
  return {
    title: oneLine(title || str(payload.username)),
    body: lines.filter(Boolean).join('\n\n'),
    markdown: true,
    group: 'discord',
    url,
    image,
    icon: str(payload.avatar_url) || undefined,
    level: embeds.some((e) => isRed(e.color)) ? 'timeSensitive' : undefined,
  };
}

// ---------------------------------------------------------------- Alertmanager and Grafana

/**
 * Alertmanager's webhook body, which Grafana's extends with `title` and `message`.
 * Firing is time-sensitive; resolved replaces the firing notification (same `id`).
 */
function alertGroup(payload: Json, source: 'grafana' | 'alertmanager'): Params {
  const status = str(payload.status) || 'firing';
  const alerts = Array.isArray(payload.alerts) ? payload.alerts.map(obj) : [];
  const commonLabels = obj(payload.commonLabels);
  const groupLabels = obj(payload.groupLabels);
  const name = str(groupLabels.alertname) || str(commonLabels.alertname) || 'Alert';
  const count = alerts.filter((a) => (str(a.status) || status) === status).length;

  const lines = alerts.slice(0, MAX_LINES).map((alert) => {
    const annotations = obj(alert.annotations);
    const labels = obj(alert.labels);
    const text = str(annotations.summary) || str(annotations.description) || str(labels.alertname) || name;
    const mark = str(alert.status) === 'resolved' ? '✓' : '•';
    return `${mark} ${firstLine(text)}`;
  });
  if (alerts.length > MAX_LINES) lines.push(`…and ${alerts.length - MAX_LINES} more`);

  const first = obj(alerts[0]);
  const url =
    str(first.panelURL) || str(first.dashboardURL) || str(first.generatorURL) || str(payload.externalURL) || undefined;
  const groupKey = str(payload.groupKey);

  return {
    title: (source === 'grafana' && oneLine(str(payload.title))) || `[${status.toUpperCase()}${count ? `:${count}` : ''}] ${name}`,
    body: lines.join('\n') || (source === 'grafana' && str(payload.message)) || status,
    group: 'alerts',
    url,
    level: status === 'resolved' ? 'active' : 'timeSensitive',
    id: groupKey ? `${source}-${shortHash(groupKey)}` : undefined,
  };
}
