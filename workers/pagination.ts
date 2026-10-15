// Keyset pagination shared by the list endpoints.
//
// A list is ordered newest first by `(created_at DESC, id DESC)`. The cursor is the
// last row's `[created_at, id]` pair, base64url-encoded so clients treat it as opaque.
// Unlike OFFSET, a keyset page reads only the rows it returns (D1 bills rows read),
// and rows inserted while paging do not shift later pages.

import { b64url, b64urlDecode } from './util';

// The same bounds the lists have always had, so existing API callers see no change.
export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 500;

export interface Cursor {
  createdAt: number;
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
  return b64url(new TextEncoder().encode(JSON.stringify([cursor.createdAt, cursor.id])));
}

/** Returns null for a missing or malformed cursor. */
export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(b64urlDecode(raw)));
    if (!Array.isArray(value) || value.length !== 2) return null;
    const [createdAt, id] = value;
    if (!Number.isSafeInteger(createdAt)) return null;
    if (!Number.isSafeInteger(id) && typeof id !== 'string') return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/** The WHERE fragment for rows after `cursor`, for columns `<alias>.created_at` and `<alias>.id`. */
export function afterCursor(cursor: Cursor, alias: string): { sql: string; bindings: unknown[] } {
  return {
    sql: `(${alias}.created_at < ? OR (${alias}.created_at = ? AND ${alias}.id < ?))`,
    bindings: [cursor.createdAt, cursor.createdAt, cursor.id],
  };
}

/** Turns `limit + 1` fetched rows into a page: the extra row only signals that more exist. */
export function toPage<T extends { created_at: number; id: number | string }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null,
  };
}
