/** Render the stored JSON object as readable text; React escapes it when displayed. */
export function eventDataText(data: string): string {
  try {
    const parsed: unknown = JSON.parse(data);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return data;
  }
}
