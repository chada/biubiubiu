import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { enforceRateLimit, getCredential, requireMasterKey } from './auth';
import { PayloadTooLargeError, assertPayloadFits, deliverMessage } from './deliver';
import { insertScheduled, listDevices, listMessages, listScheduled } from './store';
import type { Env, MessageInput, SendTarget } from './types';
import { normalizeLevel, parseTime } from './util';

const levelSchema = z.enum(['active', 'timeSensitive', 'passive', 'critical']);

function textResult(value: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
    isError,
  };
}

function buildInput(args: {
  title?: string;
  subtitle?: string;
  body: string;
  markdown?: boolean;
  url?: string;
  group?: string;
  badge?: number;
  id?: string;
  level?: 'active' | 'timeSensitive' | 'passive' | 'critical';
  ttl?: number;
}): MessageInput {
  return {
    title: args.title ?? '',
    subtitle: args.subtitle ?? '',
    body: args.body,
    markdown: args.markdown ?? false,
    url: args.url,
    group: args.group ?? 'default',
    level: normalizeLevel(args.level),
    badge: args.badge,
    notifId: args.id,
    isArchive: true,
    ttl: args.ttl,
  };
}

function buildTarget(args: { device_keys?: string[]; to_group?: string }): SendTarget {
  const target: SendTarget = {};
  if (args.device_keys && args.device_keys.length > 0) target.deviceKeys = args.device_keys;
  else if (args.to_group) target.toGroup = args.to_group;
  return target;
}

const RATE_LIMITED = { error: 'rate limit exceeded' };

function createServer(env: Env, credential: string): McpServer {
  const server = new McpServer({ name: 'biubiubiu', version: '1.0.0' });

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
        to_group: z.string().optional().describe('Send to devices in this subscription group'),
      },
    },
    async (args) => {
      if (await enforceRateLimit(env, credential)) return textResult(RATE_LIMITED, true);
      try {
        const result = await deliverMessage(env, buildInput(args), buildTarget(args));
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
        to_group: z.string().optional(),
      },
    },
    async (args) => {
      if (await enforceRateLimit(env, credential)) return textResult(RATE_LIMITED, true);
      const scheduledAt = parseTime(args.at);
      if (scheduledAt === null) return textResult({ error: 'invalid "at" time' }, true);
      const id = crypto.randomUUID();
      const input = buildInput({ ...args, body: args.body });
      try {
        assertPayloadFits(input);
      } catch (err) {
        if (err instanceof PayloadTooLargeError) return textResult({ error: err.message }, true);
        throw err;
      }
      await insertScheduled(env.DB, {
        id,
        payload: JSON.stringify({ input, target: buildTarget(args) }),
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
      const rows = await listScheduled(env.DB, 50);
      return textResult(rows);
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
      const devices = await listDevices(env.DB);
      return textResult(
        devices.map((d) => ({
          id: d.id,
          name: d.name,
          device_key: d.device_key,
          group: d.group_name,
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
      const result = await listMessages(env.DB, { group: args.group, limit: args.limit ?? 20 });
      return textResult({ unread: result.unread, messages: result.messages });
    }
  );

  return server;
}

export async function handleMcpRequest(request: Request, env: Env): Promise<Response> {
  const authError = await requireMasterKey(request, env);
  if (authError) return authError;

  const server = createServer(env, getCredential(request) || 'master');
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}
