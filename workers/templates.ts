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
  custom,
};

export const TEMPLATE_NAMES = Object.keys(TEMPLATES);

export function isTemplateName(name: string): boolean {
  return Object.hasOwn(TEMPLATES, name);
}

/**
 * Reads the webhook body as JSON: a JSON body, or a form body's `payload` field (GitHub's
 * default content type). Null when there is no JSON object to read.
 */
export async function readWebhookPayload(request: Request): Promise<Json | null> {
  try {
    const contentType = request.headers.get('Content-Type') ?? '';
    const text = contentType.includes('application/x-www-form-urlencoded')
      ? String((await request.formData()).get('payload') ?? '')
      : await request.text();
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
      const branch = str(payload.ref).replace(/^refs\/(heads|tags)\//, '');
      const pusher = str(obj(payload.pusher).name) || sender;
      if (payload.deleted === true) return { ...base, body: `${pusher} deleted ${branch}` };
      const commits = Array.isArray(payload.commits) ? payload.commits.map(obj) : [];
      const lines = commits.slice(0, MAX_LINES).map((c) => `- ${firstLine(str(c.message))}`);
      if (commits.length > MAX_LINES) lines.push(`…and ${commits.length - MAX_LINES} more`);
      const count = commits.length === 1 ? '1 commit' : `${commits.length} commits`;
      return {
        ...base,
        subtitle: `${pusher} pushed ${count} to ${branch}`,
        body: lines.join('\n') || `${pusher} pushed to ${branch}`,
        url: str(payload.compare) || base.url,
      };
    }

    case 'pull_request':
    case 'issues': {
      const item = obj(event === 'pull_request' ? payload.pull_request : payload.issue);
      const kind = event === 'pull_request' ? 'PR' : 'Issue';
      const verb = action === 'closed' && item.merged === true ? 'merged' : action.replace(/_/g, ' ');
      return {
        ...base,
        subtitle: `${kind} #${str(item.number)} ${verb}${sender ? ` by ${sender}` : ''}`,
        body: str(item.title),
        url: str(item.html_url) || base.url,
        id: `gh-${repoName}-${str(item.number)}`,
      };
    }

    case 'issue_comment': {
      const issue = obj(payload.issue);
      const comment = obj(payload.comment);
      return {
        ...base,
        subtitle: `${sender} commented on #${str(issue.number)}: ${str(issue.title)}`,
        body: str(comment.body),
        markdown: true,
        url: str(comment.html_url) || base.url,
      };
    }

    case 'release': {
      const release = obj(payload.release);
      return {
        ...base,
        subtitle: `Release ${action}`,
        body: str(release.name) || str(release.tag_name),
        url: str(release.html_url) || base.url,
      };
    }

    case 'workflow_run': {
      const run = obj(payload.workflow_run);
      const outcome = str(run.conclusion) || str(run.status);
      return {
        ...base,
        subtitle: `${str(run.name)} ${outcome.replace(/_/g, ' ')}`,
        body: `${str(run.display_title)}\non ${str(run.head_branch)}`,
        url: str(run.html_url) || base.url,
        // Queued, in progress and completed replace one notification.
        id: `gh-run-${str(run.id)}`,
        level: outcome === 'failure' ? 'timeSensitive' : 'active',
      };
    }

    case 'star':
      return { ...base, body: `${sender} ${action === 'deleted' ? 'unstarred' : 'starred'} ${repoName}` };

    default:
      return { ...base, body: [event || 'event', action, sender && `by ${sender}`].filter(Boolean).join(' ') };
  }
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
    title: (source === 'grafana' && str(payload.title)) || `[${status.toUpperCase()}${count ? `:${count}` : ''}] ${name}`,
    body: lines.join('\n') || (source === 'grafana' && str(payload.message)) || status,
    group: 'alerts',
    url,
    level: status === 'resolved' ? 'active' : 'timeSensitive',
    id: groupKey ? `${source}-${shortHash(groupKey)}` : undefined,
  };
}
