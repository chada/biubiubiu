import { wizard } from './wizard/handler.js';

// Outside the deployment wizard, Workers static assets answer a Range
// request with the whole file (200), and Safari will not play a <video> without 206 replies.
// This answers those ranges from the asset itself. Everything else never reaches this code
// (runWorkerFirst in site/cloudflare.config.ts).
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/deploy' || pathname.startsWith('/deploy/')) return wizard(request, env);
    const asset = await env.ASSETS.fetch(request);
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '');
    if (asset.status !== 200 || !range || (!range[1] && !range[2])) return withRanges(asset);

    const body = await asset.arrayBuffer();
    const size = body.byteLength;
    // "bytes=a-b", "bytes=a-" or the last n bytes, "bytes=-n".
    let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    const headers = new Headers(asset.headers);
    headers.set('Accept-Ranges', 'bytes');
    if (start > end || start >= size) {
      headers.set('Content-Range', `bytes */${size}`);
      headers.delete('Content-Length');
      return new Response(null, { status: 416, headers });
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    headers.set('Content-Length', String(end - start + 1));
    return new Response(body.slice(start, end + 1), { status: 206, headers });
  },
};

function withRanges(response) {
  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
