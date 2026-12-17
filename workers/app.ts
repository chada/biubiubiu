import { DeliveryLimitError } from './delivery-budget';
import { RouterContextProvider, createRequestHandler } from 'react-router';
import { api } from './api';
import { barkEnvelope, handleBarkRequest } from './bark';
import { PayloadTooLargeError } from './deliver';
import { InvalidMetadataError } from './event-metadata';
import { withInstallCookie } from './install';
import { handleMcpRequest } from './mcp';
import { PasskeyNotEnrolledError } from './passkeys';
import { closeExpiredQuestions, runCleanup, runDueRealerts, runDueScheduled } from './scheduled';
import type { Env } from './types';
import { VapidKeyError } from './vapid';

// Durable Object classes must be exported from the entry module.
export { QuestionWaiter } from './waiter';

const requestHandler = createRequestHandler(
  () => import('virtual:react-router/server-build'),
  import.meta.env.MODE
);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return api.fetch(request, env as unknown as never, ctx);
    }
    if (url.pathname === '/mcp') {
      return handleMcpRequest(request, env as unknown as Env);
    }
    let barkResponse: Response | null;
    try {
      barkResponse = await handleBarkRequest(request, env as unknown as Env);
    } catch (err) {
      if (err instanceof DeliveryLimitError) return barkEnvelope(429, err.message, undefined, 429);
      if (err instanceof VapidKeyError) return barkEnvelope(500, err.message, undefined, 500);
      if (err instanceof PayloadTooLargeError) return barkEnvelope(413, err.message, undefined, 413);
      if (err instanceof InvalidMetadataError) return barkEnvelope(400, err.message, undefined, 400);
      if (err instanceof PasskeyNotEnrolledError) return barkEnvelope(409, err.message, undefined, 409);
      throw err;
    }
    if (barkResponse) return barkResponse;

    const loadContext = new RouterContextProvider();
    (loadContext as unknown as Record<string, unknown>).cloudflare = { env, ctx };
    return withInstallCookie(request, await requestHandler(request, loadContext));
  },

  async scheduled(event, env, ctx) {
    if (event.cron === '17 * * * *') {
      ctx.waitUntil(runCleanup(env as unknown as Env));
      return;
    }
    ctx.waitUntil(runDueScheduled(env as unknown as Env));
    ctx.waitUntil(closeExpiredQuestions(env as unknown as Env));
    ctx.waitUntil(runDueRealerts(env as unknown as Env));
  },
} satisfies ExportedHandler<Env>;
