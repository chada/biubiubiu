import { storageKey } from "./storage";

const events = [
  "subscription-missing", "permission-denied", "permission-default",
  "device-rejected", "subscribe-failed", "sync-failed", "recovered",
] as const;
type PushEventCode = typeof events[number];
const key = storageKey("last-push-event");

// Never retain error messages, credentials, subscription data or notification content.
export function recordPushEvent(code: PushEventCode) {
  try {
    localStorage.setItem(key, JSON.stringify({ code, at: Date.now() }));
  } catch { /* Diagnostics must not interrupt registration. */ }
}

export function lastPushEvent(): { code: PushEventCode; at: number } | null {
  try {
    const event = JSON.parse(localStorage.getItem(key) ?? "null");
    if (events.includes(event?.code) && Number.isFinite(event.at)) return event;
  } catch { /* Storage may be unavailable. */ }
  return null;
}
