import { useSyncExternalStore } from "react";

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
let snapshot: ReadonlySet<string> = new Set();

function emit() {
  snapshot = new Set([...timers.keys(), ...committing, ...deleted]);
  for (const listener of listeners) listener();
}

/**
 * Hides `id` now and runs `commit` after `ms`, unless undone first. `commit` resolves true
 * once the server deleted it (it then stays hidden), false to show the row again.
 */
export function scheduleDelete(id: string, commit: () => Promise<boolean>, ms: number): void {
  clearTimeout(timers.get(id));
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      committing.add(id);
      commit()
        .catch(() => false)
        .then((ok) => {
          committing.delete(id);
          if (ok) deleted.add(id);
          emit();
        });
    }, ms)
  );
  emit();
}

/** Cancels a waiting delete; false when it already ran. */
export function undoDelete(id: string): boolean {
  const timer = timers.get(id);
  if (timer === undefined) return false;
  clearTimeout(timer);
  timers.delete(id);
  emit();
  return true;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: ReadonlySet<string> = new Set();

/** Ids to hide from lists: waiting, being deleted, or deleted this session. */
export function hiddenIds(): ReadonlySet<string> {
  return snapshot;
}

export function usePendingDeletes(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, hiddenIds, () => EMPTY);
}
