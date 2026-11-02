/** The message fields needed to decide whether a newly delivered event is silenced. */
export interface SilenceInput {
  source?: string | null;
  severity?: string | null;
  fingerprint?: string | null;
  ciphertext?: string | null;
  choices?: readonly unknown[] | null;
  allowText?: boolean | null;
}

/** Return the first matching rule; questions and encrypted pushes bypass event silences. */
export async function matchingSilence(db: D1Database, input: SilenceInput): Promise<string | null> {
  if (input.ciphertext || (input.choices !== undefined && input.choices !== null) || input.allowText) return null;

  const source = input.source?.trim() || null;
  const severity = input.severity?.trim() || null;
  const fingerprint = input.fingerprint?.trim() || null;
  if (!source && !severity && !fingerprint) return null;

  const rule = await db.prepare(
    `SELECT id FROM event_silences
     WHERE (source IS NULL OR source = ?)
       AND ((field = 'source' AND value = ?)
         OR (field = 'severity' AND value = ?)
         OR (field = 'fingerprint' AND value = ?))
     ORDER BY created_at ASC, id ASC LIMIT 1`
  ).bind(source, source, severity, fingerprint).first<{ id: string }>();
  return rule?.id ?? null;
}
