import { Hono } from 'hono';
import { errorResponse, requireScope, type AppEnv } from './auth';

type SilenceField = 'source' | 'fingerprint' | 'severity';

interface SilenceRule {
  id: string;
  field: SilenceField;
  value: string;
  source: string | null;
  created_at: number;
}

const MAX_RULES = 100;
const MAX_SOURCE_LENGTH = 100;
const MAX_FINGERPRINT_LENGTH = 200;
const SEVERITIES = new Set(['info', 'success', 'warning', 'error', 'critical']);

function parseRule(body: unknown): Pick<SilenceRule, 'field' | 'value' | 'source'> | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Expected a JSON object.';
  const { field, value, source } = body as Record<string, unknown>;
  if (field !== 'source' && field !== 'severity' && field !== 'fingerprint') return 'Invalid silence field.';
  if (typeof value !== 'string') return 'Silence value must be a string.';
  const trimmedValue = value.trim();
  const maxLength = field === 'fingerprint' ? MAX_FINGERPRINT_LENGTH : MAX_SOURCE_LENGTH;
  if (!trimmedValue || Array.from(trimmedValue).length > maxLength) {
    return `Silence value must be 1-${maxLength} characters.`;
  }
  if (field === 'severity' && !SEVERITIES.has(trimmedValue)) return 'Invalid severity.';
  if (source !== undefined && source !== null && typeof source !== 'string') return 'Source must be a string.';
  const trimmedSource = typeof source === 'string' ? source.trim() : null;
  if (trimmedSource !== null && (!trimmedSource || Array.from(trimmedSource).length > MAX_SOURCE_LENGTH)) {
    return `Source must be 1-${MAX_SOURCE_LENGTH} characters.`;
  }
  return { field, value: trimmedValue, source: trimmedSource };
}

export const silenceApi = new Hono<AppEnv>();
silenceApi.use('/api/silences', requireScope('admin'));
silenceApi.use('/api/silences/*', requireScope('admin'));

silenceApi.get('/api/silences', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, field, value, source, created_at FROM event_silences ORDER BY created_at DESC, id DESC LIMIT 100'
  ).all<SilenceRule>();
  return c.json({ success: true, rules: results });
});

silenceApi.post('/api/silences', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = parseRule(body);
  if (typeof parsed === 'string') return errorResponse(400, parsed);

  const rule: SilenceRule = { id: crypto.randomUUID(), ...parsed, created_at: Date.now() };
  // A single D1 write checks both constraints so concurrent requests cannot exceed the cap.
  const result = await c.env.DB.prepare(
    `INSERT INTO event_silences (id, field, value, source, created_at)
     SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM event_silences) < ?
       AND NOT EXISTS (
         SELECT 1 FROM event_silences WHERE field = ? AND value = ? AND source IS ?
       )`
  ).bind(rule.id, rule.field, rule.value, rule.source, rule.created_at, MAX_RULES,
    rule.field, rule.value, rule.source).run();

  if (!result.meta.changes) {
    const duplicate = await c.env.DB.prepare(
      'SELECT id FROM event_silences WHERE field = ? AND value = ? AND source IS ? LIMIT 1'
    ).bind(rule.field, rule.value, rule.source).first<{ id: string }>();
    return duplicate
      ? errorResponse(409, 'This silence rule already exists.')
      : errorResponse(422, `Only ${MAX_RULES} silence rules are allowed.`);
  }
  return c.json({ success: true, rule }, 201);
});

silenceApi.delete('/api/silences/:id', async (c) => {
  const result = await c.env.DB.prepare('DELETE FROM event_silences WHERE id = ?')
    .bind(c.req.param('id')).run();
  return result.meta.changes ? c.json({ success: true }) : errorResponse(404, 'Silence rule not found.');
});
