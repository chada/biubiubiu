// Keyset pagination shared by the list endpoints.
//
// A list is ordered newest first by `(<time column> DESC, id DESC)`, usually `created_at`.
// The cursor is the last row's `[time, id]` pair, base64url-encoded so clients treat it as opaque.
// Unlike OFFSET, a keyset page reads only the rows it returns (D1 bills rows read),
// and rows inserted while paging do not shift later pages.

import { b64url, b64urlDecode } from './util';

// The same bounds the lists have always had, so existing API callers see no change.
export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 500;

export interface Cursor {
  /** The sort column's value (ms) on the last row of the previous page. */
  at: number;
  id: number | string;
}

export interface Page<T> {
  items: T[];
  /** Pass back as `?cursor=` for the next (older) page; null on the last page. */
  nextCursor: string | null;
}

export function pageSize(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
}

export function encodeCursor(cursor: Cursor): string {
  return b64url(new TextEncoder().encode(JSON.stringify([cursor.at, cursor.id])));
}

/** Returns null for a missing or malformed cursor. */
export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(b64urlDecode(raw)));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [at, id] = value;
    if (!Number.isSafeInteger(at)) return null;
    if (!Number.isSafeInteger(id) && typeof id !== 'string') return null;
    return { at, id };
  } catch {
    return null;
  }
}

/** The WHERE fragment for rows after `cursor`, ordered by `<alias>.<column>` then `<alias>.id`. */
export function afterCursor(
  cursor: Cursor,
  alias: string,
  column = 'created_at'
): { sql: string; bindings: unknown[] } {
  const col = `${alias}.${column}`;
  return {
    sql: `(${col} < ? OR (${col} = ? AND ${alias}.id < ?))`,
    bindings: [cursor.at, cursor.at, cursor.id],
  };
}

/**
 * Turns `limit + 1` fetched rows into a page: the extra row only signals that more exist.
 * `at` reads the sort column, `created_at` unless the list is ordered by another time.
 */
export function toPage<T extends { id: number | string }>(
  rows: T[],
  limit: number,
  at: (row: T) => number = (row) => (row as T & { created_at: number }).created_at
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeCursor({ at: at(last), id: last.id }) : null,
  };
}
