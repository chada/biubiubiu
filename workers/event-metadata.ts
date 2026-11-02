import type { MessageInput } from './types';

export const SEVERITIES = ['info', 'success', 'warning', 'error', 'critical'] as const;
export type EventSeverity = (typeof SEVERITIES)[number];
export const MAX_EVENT_DATA_BYTES = 16 * 1024;

export class InvalidMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidMetadataError';
  }
}

const SECRET_KEYS = new Set([
  'password', 'password_confirmation', 'secret', 'token', 'access_token', 'refresh_token',
  'api_key', 'authorization', 'cookie', 'set_cookie', 'private_key',
]);

function optionalString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new InvalidMetadataError(`${field} must be a string`);
  const trimmed = value.trim();
  if (Array.from(trimmed).length > max) throw new InvalidMetadataError(`${field} must be at most ${max} characters`);
  return trimmed || undefined;
}

function redact(value: unknown, depth = 0): unknown {
  if (depth > 64) throw new InvalidMetadataError('data is nested too deeply');
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key,
      SECRET_KEYS.has(key.toLowerCase().replace(/-/g, '_')) ? '[REDACTED]' : redact(item, depth + 1),
    ]));
  }
  return value;
}

export function normalizeEventMetadata(params: Record<string, unknown>): Pick<MessageInput, 'source' | 'severity' | 'fingerprint' | 'data'> {
  const source = optionalString(params.source, 'source', 100);
  const fingerprint = optionalString(params.fingerprint, 'fingerprint', 200);
  let severity: EventSeverity | undefined;
  if (params.severity !== undefined && params.severity !== null) {
    if (typeof params.severity !== 'string' || !SEVERITIES.includes(params.severity as EventSeverity)) {
      throw new InvalidMetadataError(`severity must be one of ${SEVERITIES.join(', ')}`);
    }
    severity = params.severity as EventSeverity;
  }

  let data: string | undefined;
  if (params.data !== undefined && params.data !== null) {
    if (typeof params.data !== 'object' || Array.isArray(params.data)) {
      throw new InvalidMetadataError('data must be a JSON object');
    }
    try {
      const raw = JSON.stringify(params.data);
      if (new TextEncoder().encode(raw).length > MAX_EVENT_DATA_BYTES) {
        throw new InvalidMetadataError('data must be at most 16 KiB');
      }
      const safe = JSON.stringify(redact(JSON.parse(raw)));
      if (new TextEncoder().encode(safe).length > MAX_EVENT_DATA_BYTES) {
        throw new InvalidMetadataError('redacted data must be at most 16 KiB');
      }
      data = safe;
    } catch (error) {
      if (error instanceof InvalidMetadataError) throw error;
      throw new InvalidMetadataError('data must be a valid JSON object');
    }
  }
  return {
    ...(source ? { source } : {}),
    ...(severity ? { severity } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    ...(data ? { data } : {}),
  };
}
