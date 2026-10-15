import type { Env } from './types';

/** Email goes out only with both the send_email binding (EMAIL) and a sender (EMAIL_FROM). */
export function emailEnabled(env: Env): boolean {
  return Boolean(env.EMAIL && env.EMAIL_FROM);
}

/**
 * Sends one transactional email through Cloudflare Email Service. Returns false, and logs,
 * when email is not configured or the send fails: callers always have another channel.
 */
export async function sendAccountEmail(
  env: Env,
  message: { to: string; subject: string; text: string; html: string }
): Promise<boolean> {
  if (!env.EMAIL || !env.EMAIL_FROM) return false;
  try {
    await env.EMAIL.send({ ...message, from: { email: env.EMAIL_FROM, name: 'biubiubiu' } });
    return true;
  } catch (err) {
    console.error('Email send failed', err);
    return false;
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** A short email with one link and a typed-in code; plain text and HTML. */
export function linkEmail({
  intro,
  url,
  code,
  footer,
}: {
  intro: string;
  url: string;
  code: string;
  footer: string;
}): { text: string; html: string } {
  return {
    text: `${intro}\n\n${url}\n\nOr enter this code in the app: ${code}\n\n${footer}`,
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(url)}</a></p><p>Or enter this code in the app: <strong>${escapeHtml(code)}</strong></p><p style="color:#666">${escapeHtml(footer)}</p>`,
  };
}
