import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import {
  authFailure,
  authenticateBearer,
  errorResponse,
  getCredential,
  hasScope,
  overSendLimit,
  scopedTarget,
  type Principal,
} from './auth';
import { PayloadTooLargeError, assertPayloadFits, deliverMessage } from './deliver';
import { normalizeMessage, normalizeTarget } from './message';
import { deviceGroupNames, insertScheduled, listDevices, listMessages, listScheduled } from './store';
import type { Env, MessageInput, Scope, SendTarget } from './types';
import { groupFields, parseTime } from './util';

const levelSchema = z.enum(['active', 'timeSensitive', 'passive', 'critical']);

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

function createServer(env: Env, principal: Principal): McpServer {
  const server = new McpServer({ name: 'biubiubiu', version: '1.0.0' });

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
        ttl: z.number().optional().describe('History retention in seconds'),
        device_keys: z.array(z.string()).optional().describe('Specific device keys to target'),
        to_group: z.string().optional().describe('Send to devices in this device group'),
      },
    },
    async (args) => {
      const blocked = await checkSend();
      if (blocked) return blocked;
      try {
        const result = await deliverMessage(env, buildInput(args), scopedTarget(buildTarget(args), principal));
        return textResult(result);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return textResult({ error: err.message }, true);
        throw err;
      }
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
      const input = buildInput(args);
      try {
        assertPayloadFits(input);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return textResult({ error: err.message }, true);
        throw err;
      }
      await insertScheduled(env.DB, {
        id,
        payload: JSON.stringify({ input, target: scopedTarget(buildTarget(args), principal) }),
        scheduled_at: scheduledAt,
        created_at: Date.now(),
      });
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
        group: z.string().optional(),
        limit: z.number().optional(),
      },
    },
    async (args) => {
      const blocked = denied('read');
      if (blocked) return blocked;
      const result = await listMessages(env.DB, { group: args.group, limit: args.limit ?? 20 });
      return textResult({ unread: result.unread, messages: result.messages });
    }
  );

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
