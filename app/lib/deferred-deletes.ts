import { useCallback, useSyncExternalStore } from "react";

/**
 * Deletes that wait out an Undo window. Kept outside React so they survive the inbox
 * remounting (navigating to a message and back, or React's dev double-mount): the
 * timer and Undo always find each other.
 */
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Past the Undo window, request in flight: still hidden. */
const committing = new Set<string>();
/** Deleted on the server: hidden for the rest of the session, whichever list still holds them. */
const deleted = new Set<string>();
const listeners = new Set<() => void>();
let snapshots = new Map<string, ReadonlySet<string>>();
const keyOf = (id: string, scope: string) => JSON.stringify([scope, id]);

function emit() {
  const next = new Map<string, Set<string>>();
  for (const key of [...timers.keys(), ...committing, ...deleted]) {
    const [scope, id] = JSON.parse(key) as [string, string];
    if (!next.has(scope)) next.set(scope, new Set());
    next.get(scope)!.add(id);
  }
  snapshots = next;
  for (const listener of listeners) listener();
}

/**
 * Hides `id` now and runs `commit` after `ms`, unless undone first. `commit` resolves true
 * once the server deleted it (it then stays hidden), false to show the row again.
 */
export function scheduleDelete(id: string, commit: () => Promise<boolean>, ms: number, scope = ""): void {
  const key = keyOf(id, scope);
  clearTimeout(timers.get(key));
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      committing.add(key);
      commit()
        .catch(() => false)
        .then((ok) => {
          committing.delete(key);
          if (ok) deleted.add(key);
          emit();
        });
    }, ms)
  );
  emit();
}

/** Cancels a waiting delete; false when it already ran. */
export function undoDelete(id: string, scope = ""): boolean {
  const key = keyOf(id, scope);
  const timer = timers.get(key);
  if (timer === undefined) return false;
  clearTimeout(timer);
  timers.delete(key);
  emit();
  return true;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: ReadonlySet<string> = new Set();

/** Ids to hide from lists: waiting, being deleted, or deleted this session. */
export function hiddenIds(scope = ""): ReadonlySet<string> {
  return snapshots.get(scope) ?? EMPTY;
}

export function usePendingDeletes(scope = ""): ReadonlySet<string> {
  const getSnapshot = useCallback(() => hiddenIds(scope), [scope]);
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}
