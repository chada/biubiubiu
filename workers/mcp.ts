import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import {
  askerKey,
  authFailure,
  authenticateBearer,
  errorResponse,
  getCredential,
  hasScope,
  mayReadAnswer,
  overSendLimit,
  scopedTarget,
  type Principal,
} from './auth';
import { PayloadTooLargeError, assertPayloadFits, deliverMessage } from './deliver';
import { InvalidMetadataError, SEVERITIES } from './event-metadata';
import { listEventMessages, type EventListOptions, type EventMessage } from './event-store';
import { decodeCursor } from './pagination';
import {
  EMPTY_MESSAGE_ERROR,
  MAX_ANSWER_WITHIN_SECONDS,
  MAX_CHOICES,
  MAX_CHOICE_LENGTH,
  isEmptyMessage,
  normalizeMessage,
  normalizeTarget,
  passkeyRequirementError,
} from './message';
import { PasskeyNotEnrolledError } from './passkeys';
import {
  deviceApproval,
  deviceGroupNames,
  getMessage,
  insertScheduled,
  listDevices,
  listScheduled,
  questionAsker,
  waitForAnswer,
  type QuestionState,
} from './store';
import type { Env, MessageInput, Scope, SendTarget } from './types';
import { groupFields, parseTime } from './util';
import { answerPause } from './waiter';
import { VERSION } from '../app/lib/version';

const levelSchema = z.enum(['active', 'timeSensitive', 'passive', 'critical']);
const severitySchema = z.enum(SEVERITIES);
const eventFilters = {
  group: z.string().optional(),
  source: z.string().optional(),
  severity: severitySchema.optional(),
  fingerprint: z.string().optional(),
  silenced: z.boolean().optional(),
  grouped: z.boolean().optional(),
  since: z.number().int().optional(),
  until: z.number().int().optional(),
  before: z.number().int().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  cursor: z.string().optional(),
};
const metadataInputs = {
  source: z.string().optional(),
  severity: severitySchema.optional(),
  fingerprint: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
};

function optionsOf(args: Omit<EventListOptions, 'cursor'> & { cursor?: string }): EventListOptions | null {
  const cursor = decodeCursor(args.cursor);
  if (args.cursor && !cursor) return null;
  return { ...args, cursor };
}

function summary(message: EventMessage) {
  const clipped = (value: string, max: number) => Array.from(value).slice(0, max).join('');
  return {
    id: message.id,
    title: message.encrypted ? null : clipped(message.title, 200),
    subtitle: message.encrypted ? null : clipped(message.subtitle, 200),
    body: message.encrypted ? null : clipped(message.body, 500),
    group_name: clipped(message.group_name, 200),
    source: message.encrypted ? null : message.source,
    severity: message.encrypted ? null : message.severity,
    fingerprint: message.encrypted ? null : message.fingerprint,
    silenced: message.silenced,
    read: message.read,
    created_at: message.created_at,
    ...(message.aggregation ? { aggregation: message.aggregation } : {}),
  };
}

function textResult(value: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
    isError,
  };
}

/** MCP arguments map onto the shared normalizer; MCP messages are always archived. */
function buildInput(args: Record<string, unknown>): MessageInput {
  return normalizeMessage({ ...args, isArchive: true });
}

/** MCP uses snake_case target names (device_keys, to_group). */
function buildTarget(args: { device_keys?: string[]; to_group?: string }): SendTarget {
  return normalizeTarget({ deviceKeys: args.device_keys, toGroup: args.to_group });
}

const RATE_LIMITED = { error: 'rate limit exceeded' };

const DEFAULT_CHOICES = ['Approve', 'Deny'];
const DEFAULT_WAIT_SECONDS = 120;
/** An agent's question goes stale sooner than a script's (24 h). */
const DEFAULT_DEADLINE_SECONDS = 3600;
/** A tool call holds the HTTP request open while it waits; keep it well inside client timeouts. */
const MAX_WAIT_SECONDS = 300;

function waitMs(seconds: number | undefined): number {
  return Math.min(Math.max(seconds ?? DEFAULT_WAIT_SECONDS, 0), MAX_WAIT_SECONDS) * 1000;
}

const iso = (ms: number | null) => (ms ? new Date(ms).toISOString() : null);

/** What the agent sees: the answer, that it expired, or how to keep waiting. */
function questionResult(question: QuestionState) {
  if (question.expired) {
    return textResult({
      question_id: question.id,
      answered: false,
      expired: true,
      deadline: iso(question.deadlineAt),
      note: 'The question expired without an answer. Treat it as not approved and take the safe path.',
    });
  }
  if (question.answered) {
    return textResult({
      question_id: question.id,
      answered: true,
      answer: question.answer,
      // Typed answers are free text; buttons give exactly one of `choices`.
      typed: !question.choices.includes(question.answer ?? ''),
      // Confirmed with the owner's passkey (only answers the asker marked high-risk need it).
      verified: question.verified,
      verified_at: question.verified ? iso(question.answeredAt) : null,
      answered_by: question.answeredBy,
      answered_at: iso(question.answeredAt),
    });
  }
  return textResult({
    question_id: question.id,
    answered: false,
    expired: false,
    deadline: iso(question.deadlineAt),
    note: 'No answer yet. Call get_answer with this question_id to keep waiting; do not proceed as if approved.',
  });
}

function createServer(env: Env, principal: Principal): McpServer {
  const server = new McpServer({ name: 'biubiubiu', version: VERSION });

  /** An MCP error result when the credential lacks `scope`, else null. */
  const denied = (scope: Scope) =>
    hasScope(principal, scope) ? null : textResult({ error: `missing scope: ${scope}` }, true);
  /** Scope check plus SEND_LIMITER for the send tools. */
  const checkSend = async () =>
    denied('send') ?? ((await overSendLimit(env, principal.rateKey)) ? textResult(RATE_LIMITED, true) : null);

  server.registerTool(
    'send_notification',
    {
      title: 'Send push notification',
      description:
        'Send a push notification to this biubiubiu server. Targets all devices unless device_keys or to_group is given.',
      inputSchema: {
        title: z.string().optional().describe('Notification title'),
        subtitle: z.string().optional(),
        body: z.string().describe('Notification body'),
        markdown: z.boolean().optional().describe('Treat body as Markdown (rendered in the message center)'),
        url: z.string().optional().describe('URL opened when the notification is tapped'),
        group: z.string().optional().describe('Display group (default "default")'),
        badge: z.number().optional().describe('App badge number; 0 clears it'),
        id: z.string().optional().describe('Notification id; a later message with the same id replaces this one'),
        level: levelSchema.optional().describe('Notification level (best effort on Web Push)'),
        ...metadataInputs,
        ttl: z.number().optional().describe('History retention in seconds'),
        retry: z
          .number()
          .optional()
          .describe(
            'Critical level only: push it again every this many seconds (min 60) until it is opened or ' +
              'marked read. Use for alerts that must not be missed.'
          ),
        expire: z.number().optional().describe('With retry: stop re-alerting after this many seconds (default 3600, max 10800)'),
        device_keys: z.array(z.string()).optional().describe('Specific device keys to target'),
        to_group: z.string().optional().describe('Send to devices in this device group'),
      },
    },
    async (args) => {
      const blocked = await checkSend();
      if (blocked) return blocked;
      try {
        const input = buildInput(args);
        if (isEmptyMessage(input)) return textResult({ error: EMPTY_MESSAGE_ERROR }, true);
        if (input.retry) input.rateKey = principal.rateKey;
        const result = await deliverMessage(env, input, scopedTarget(buildTarget(args), principal));
        return textResult(result);
      } catch (err) {
        if (err instanceof PayloadTooLargeError || err instanceof InvalidMetadataError) return textResult({ error: err.message }, true);
        throw err;
      }
    }
  );

  server.registerTool(
    'ask_human',
    {
      title: 'Ask the human a question',
      description:
        "Push a question to the user's phone or desktop with answer buttons, then wait for their tap. " +
        'Use it for approvals and decisions that should not wait for the user to return to the terminal: ' +
        'before a destructive or irreversible step, when results look surprising, or to pick between options. ' +
        'Returns the chosen answer, or answered=false after wait_seconds; then call get_answer to keep waiting. ' +
        'After deadline_seconds the question expires (expired=true) and can no longer be answered. ' +
        'With allow_text the user can also type a reply (up to 1000 characters), so answer may be free text ' +
        'rather than one of the choices; treat anything that is not clearly approval as not approved. ' +
        'With require_passkey, the listed answers count only after the user confirms them with a passkey ' +
        '(Face ID, Touch ID): use it for destructive or irreversible approvals. The result says verified=true for those.',
      inputSchema: {
        question: z.string().describe('The question, with enough context to decide from a lock screen'),
        title: z.string().optional().describe('Short headline, e.g. "Approve deploy?"'),
        choices: z
          .array(z.string().max(MAX_CHOICE_LENGTH))
          .min(2)
          .max(MAX_CHOICES)
          .optional()
          .describe(`2-${MAX_CHOICES} short answer buttons (default ${DEFAULT_CHOICES.join(' / ')}). ` +
            'Put the safe or expected answer first: notifications may show only the first two.'),
        allow_text: z
          .boolean()
          .optional()
          .describe('Also let the user type a reply in the app. With no choices, the question takes only typed text.'),
        markdown: z.boolean().optional().describe('Render the question as Markdown in the message center'),
        url: z.string().optional().describe('Link with more detail (a PR, dashboard or report)'),
        group: z.string().optional().describe('Display group (default "questions")'),
        level: levelSchema.optional().describe('Notification level (default timeSensitive)'),
        wait_seconds: z
          .number()
          .optional()
          .describe(`How long to wait for the answer (default ${DEFAULT_WAIT_SECONDS}, max ${MAX_WAIT_SECONDS})`),
        deadline_seconds: z
          .number()
          .optional()
          .describe(
            `How long the question stays answerable (default ${DEFAULT_DEADLINE_SECONDS}, min 60, max ${MAX_ANSWER_WITHIN_SECONDS}). ` +
              'Set it to how long the answer stays valid: a tap after this is rejected.'
          ),
        require_passkey: z
          .union([z.literal(true), z.array(z.string()).min(1)])
          .optional()
          .describe(
            'High-risk: these choices (or true for every answer) count only after a passkey confirmation; ' +
              'a typed reply always needs one. List only the risky choices so the safe one stays one tap, ' +
              'e.g. ["Drop tables"]. Fails if nobody the question reaches has a passkey.'
          ),
        device_keys: z.array(z.string()).optional().describe('Specific device keys to ask'),
        to_group: z.string().optional().describe('Ask the devices in this device group'),
      },
    },
    async (args) => {
      const blocked = await checkSend();
      if (blocked) return blocked;
      const input = buildInput({
        title: args.title ?? 'Question',
        body: args.question,
        markdown: args.markdown,
        url: args.url,
        group: args.group ?? 'questions',
        level: args.level ?? 'timeSensitive',
        choices: args.choices ?? (args.allow_text ? undefined : DEFAULT_CHOICES),
        allowText: args.allow_text,
        answerWithin: args.deadline_seconds ?? DEFAULT_DEADLINE_SECONDS,
        requirePasskey: args.require_passkey,
      });
      const passkeyError = passkeyRequirementError(args.require_passkey, input);
      if (passkeyError) return textResult({ error: passkeyError }, true);
      input.askedBy = askerKey(principal);
      let messageId: string | null;
      try {
        const result = await deliverMessage(env, input, scopedTarget(buildTarget(args), principal));
        if (result.sent === 0) {
          return textResult({ error: 'The question reached no device', delivery: result }, true);
        }
        messageId = result.messageId;
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return textResult({ error: err.message }, true);
        if (err instanceof PasskeyNotEnrolledError) {
          return textResult({ error: err.message, hint: 'Ask without require_passkey, or have the user add a passkey.' }, true);
        }
        throw err;
      }
      const question = messageId
        ? await waitForAnswer(env.DB, messageId, waitMs(args.wait_seconds), answerPause(env, messageId))
        : null;
      if (!question) return textResult({ error: 'question was not archived' }, true);
      return questionResult(question);
    }
  );

  server.registerTool(
    'get_answer',
    {
      title: 'Get the answer to a question',
      description: 'Wait for, or check, the answer to a question sent with ask_human.',
      inputSchema: {
        question_id: z.string().describe('question_id returned by ask_human'),
        wait_seconds: z
          .number()
          .optional()
          .describe(`How long to wait (default ${DEFAULT_WAIT_SECONDS}, max ${MAX_WAIT_SECONDS}); 0 just checks`),
      },
    },
    async (args) => {
      const blocked = denied('send');
      if (blocked) return blocked;
      const askedBy = await questionAsker(env.DB, args.question_id);
      if (askedBy === undefined || !mayReadAnswer(principal, askedBy)) {
        return textResult({ error: 'question not found' }, true);
      }
      const question = await waitForAnswer(
        env.DB,
        args.question_id,
        waitMs(args.wait_seconds),
        answerPause(env, args.question_id)
      );
      if (!question) return textResult({ error: 'question not found' }, true);
      return questionResult(question);
    }
  );

  server.registerTool(
    'schedule_notification',
    {
      title: 'Schedule push notification',
      description: 'Schedule a push notification; it is delivered by the every-minute cron once due.',
      inputSchema: {
        body: z.string().describe('Notification body'),
        title: z.string().optional(),
        url: z.string().optional(),
        group: z.string().optional(),
        ...metadataInputs,
        at: z.string().describe('When to send: ISO 8601 time or unix seconds/milliseconds'),
        device_keys: z.array(z.string()).optional(),
        to_group: z.string().optional().describe('Send to devices in this device group'),
      },
    },
    async (args) => {
      const blocked = await checkSend();
      if (blocked) return blocked;
      const scheduledAt = parseTime(args.at);
      if (scheduledAt === null) return textResult({ error: 'invalid "at" time' }, true);
      const id = crypto.randomUUID();
      try {
        const input = buildInput(args);
        if (isEmptyMessage(input)) return textResult({ error: EMPTY_MESSAGE_ERROR }, true);
        assertPayloadFits(input);
        await insertScheduled(env.DB, {
          id,
          payload: JSON.stringify({ input, target: scopedTarget(buildTarget(args), principal) }),
          scheduled_at: scheduledAt,
          created_at: Date.now(),
        });
      } catch (err) {
        if (err instanceof PayloadTooLargeError || err instanceof InvalidMetadataError) return textResult({ error: err.message }, true);
        throw err;
      }
      return textResult({ scheduled: true, id, scheduledAt });
    }
  );

  server.registerTool(
    'list_scheduled',
    {
      title: 'List scheduled notifications',
      description: 'List recent scheduled notifications with their status.',
      inputSchema: {},
    },
    async () => {
      const blocked = denied('read');
      if (blocked) return blocked;
      const { items } = await listScheduled(env.DB, { limit: 50 });
      return textResult(items);
    }
  );

  server.registerTool(
    'list_devices',
    {
      title: 'List devices',
      description: 'List the push subscriptions (devices) registered on this server.',
      inputSchema: {},
    },
    async () => {
      const blocked = denied('read');
      if (blocked) return blocked;
      const [devices, groups] = await Promise.all([listDevices(env.DB), deviceGroupNames(env.DB)]);
      return textResult(
        devices.map((d) => ({
          id: d.id,
          name: d.name,
          device_key: d.device_key,
          ...groupFields(groups.get(d.id) ?? []),
          platform: d.platform,
          approval: deviceApproval(d.disabled),
          disabled: Boolean(d.disabled),
          created_at: d.created_at,
          last_seen_at: d.last_seen_at,
        }))
      );
    }
  );

  server.registerTool(
    'list_messages',
    {
      title: 'List messages',
      description: 'List recent archived messages from the message center.',
      inputSchema: {
        ...eventFilters,
        q: z.string().optional(),
      },
    },
    async (args) => {
      const blocked = denied('read');
      if (blocked) return blocked;
      const options = optionsOf(args);
      if (!options) return textResult({ error: 'Invalid cursor' }, true);
      const result = await listEventMessages(env.DB, { ...options, limit: args.limit ?? 20 });
      return textResult({ unread: result.unread, messages: result.messages, nextCursor: result.nextCursor });
    }
  );

  server.registerTool('search_messages', {
    title: 'Search messages',
    description: 'Search archived messages and return bounded summaries without data or ciphertext.',
    inputSchema: { query: z.string(), ...eventFilters },
  }, async (args) => {
    const blocked = denied('read');
    if (blocked) return blocked;
    const options = optionsOf(args);
    if (!options) return textResult({ error: 'Invalid cursor' }, true);
    const result = await listEventMessages(env.DB, { ...options, q: args.query, limit: Math.min(args.limit ?? 20, 100) });
    return textResult({ messages: result.messages.map(summary), nextCursor: result.nextCursor });
  });

  server.registerTool('get_message', {
    title: 'Get message',
    description: 'Get full archived message detail by id.',
    inputSchema: { id: z.string() },
  }, async ({ id }) => {
    const blocked = denied('read');
    if (blocked) return blocked;
    const message = await getMessage(env.DB, id);
    if (!message || !message.is_archive || (message.expires_at !== null && message.expires_at <= Date.now())) {
      return textResult({ error: 'message not found' }, true);
    }
    return textResult({ message });
  });

  server.registerTool('get_message_group', {
    title: 'Get message group',
    description: 'Get occurrences in the same owner/source/fingerprint group as a visible message.',
    inputSchema: { message_id: z.string(), limit: z.number().int().min(1).max(100).optional(), cursor: z.string().optional() },
  }, async (args) => {
    const blocked = denied('read');
    if (blocked) return blocked;
    const options = optionsOf(args);
    if (!options) return textResult({ error: 'Invalid cursor' }, true);
    const result = await listEventMessages(env.DB, {
      occurrencesOf: args.message_id, limit: args.limit ?? 20, cursor: options.cursor,
    });
    return textResult({ messages: result.messages.map(summary), nextCursor: result.nextCursor });
  });

  return server;
}

export async function handleMcpRequest(request: Request, env: Env): Promise<Response> {
  // MCP clients authenticate with an API token (or MASTER_KEY); each tool checks its scope.
  const credential = getCredential(request);
  if (!credential) return errorResponse(401, 'Missing credentials. Pass Authorization: Bearer <API token>.');
  const principal = await authenticateBearer(credential, env);
  if (!principal) return authFailure(env, request, 'Invalid credentials.');

  const server = createServer(env, principal);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
