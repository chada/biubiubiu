// Pure helpers for the client inbox: sections, group colours and deadlines.
import { questionStatus } from "./questions";
import type { ApiMessage } from "./types";

export type DayKey = "today" | "yesterday" | "week" | "earlier";

export interface InboxSections {
  /** Open questions, soonest deadline first; questions without one come last, newest first. */
  needsYou: ApiMessage[];
  /** Everything else, newest first, in day buckets; empty buckets are left out. */
  days: Array<{ key: DayKey; messages: ApiMessage[] }>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** Which day bucket a timestamp falls in, by the local calendar. */
export function dayKey(timestamp: number, now = Date.now()): DayKey {
  const today = startOfDay(now);
  if (timestamp >= today) return "today";
  if (timestamp >= today - DAY_MS) return "yesterday";
  if (timestamp >= today - 6 * DAY_MS) return "week";
  return "earlier";
}

/**
 * Splits the inbox into "Needs you" and day buckets. `open` holds open questions fetched
 * separately (they may be older than the loaded pages); duplicates are merged by id.
 */
export function sectionInbox(messages: ApiMessage[], open: ApiMessage[] = [], now = Date.now()): InboxSections {
  const byId = new Map<string, ApiMessage>();
  for (const message of [...open, ...messages]) byId.set(message.id, message);

  const needsYou: ApiMessage[] = [];
  const rest: ApiMessage[] = [];
  for (const message of byId.values()) {
    (questionStatus(message, now) === "open" ? needsYou : rest).push(message);
  }

  needsYou.sort((a, b) => {
    const da = a.deadline_at ?? Infinity;
    const db = b.deadline_at ?? Infinity;
    return da !== db ? da - db : b.created_at - a.created_at;
  });
  rest.sort((a, b) => b.created_at - a.created_at);

  const days: InboxSections["days"] = [];
  for (const message of rest) {
    const key = dayKey(message.created_at, now);
    const last = days[days.length - 1];
    if (last?.key === key) last.messages.push(message);
    else days.push({ key, messages: [message] });
  }
  return { needsYou, days };
}

/** Avatar colours by groupHue(); the default group stays neutral. */
export const GROUP_COLORS = [
  "bg-violet-600",
  "bg-cyan-600",
  "bg-emerald-600",
  "bg-pink-600",
  "bg-amber-600",
  "bg-sky-600",
  "bg-rose-600",
  "bg-teal-600",
] as const;

/** Number of group avatar colours. */
export const GROUP_HUES = GROUP_COLORS.length;

/** A stable colour index for a group name (FNV-1a hash). */
export function groupHue(name: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % GROUP_HUES;
}

/** The first letter of a group name, for its avatar. */
export function groupInitial(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

export interface TimeLeft {
  value: number;
  unit: "minute" | "hour" | "day";
  /** Under five minutes: show it as urgent. */
  urgent: boolean;
}

/** How loudly to show a deadline: red in the last five minutes, amber within the hour. */
export function deadlineTone(left: TimeLeft): "urgent" | "soon" | "later" {
  if (left.urgent) return "urgent";
  return left.unit === "minute" ? "soon" : "later";
}

/** Text colour classes for each deadline tone. */
export const DEADLINE_TEXT = {
  urgent: "text-destructive",
  soon: "text-amber-600 dark:text-amber-400",
  later: "text-muted-foreground",
} as const;

/** Time until a deadline, rounded up to whole minutes, hours or days; null when passed. */
export function timeLeft(deadline: number, now = Date.now()): TimeLeft | null {
  const ms = deadline - now;
  if (ms <= 0) return null;
  const minutes = Math.ceil(ms / 60_000);
  const urgent = minutes <= 5;
  if (minutes < 60) return { value: minutes, unit: "minute", urgent };
  const hours = Math.ceil(minutes / 60);
  if (hours < 48) return { value: hours, unit: "hour", urgent };
  return { value: Math.ceil(hours / 24), unit: "day", urgent };
}
