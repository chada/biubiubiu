import { LOCALE_TAGS, type Locale } from "./i18n";
import type { DayKey, TimeLeft } from "./inbox";

export function formatRelative(timestamp: number, locale: Locale): string {
  const rtf = new Intl.RelativeTimeFormat(LOCALE_TAGS[locale], { numeric: "auto" });
  const minutes = Math.floor((Date.now() - timestamp) / 60000);
  if (minutes < 1) return rtf.format(0, "second");
  if (minutes < 60) return rtf.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  const days = Math.floor(hours / 24);
  if (days < 7) return rtf.format(-days, "day");
  return formatDateTime(timestamp);
}

/**
 * A list row's time: the clock time for today and yesterday (their section says which day),
 * the weekday within a week, then the date.
 */
export function formatListTime(timestamp: number, locale: Locale, day: DayKey): string {
  const tag = LOCALE_TAGS[locale];
  if (day === "today" || day === "yesterday") {
    return new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(timestamp);
  }
  if (day === "week") return new Intl.DateTimeFormat(tag, { weekday: "short" }).format(timestamp);
  const sameYear = new Date(timestamp).getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", year: sameYear ? undefined : "numeric" }).format(
    timestamp
  );
}

/** The time alone for today, otherwise a short date and time ("Oct 16, 5:20 PM"). */
export function formatShortDateTime(timestamp: number, locale: Locale): string {
  const tag = LOCALE_TAGS[locale];
  const today = new Date().toDateString() === new Date(timestamp).toDateString();
  return new Intl.DateTimeFormat(
    tag,
    today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
  ).format(timestamp);
}

/** A countdown such as "8 min" or "2 hr", in the locale's short unit style. */
export function formatTimeLeft(left: TimeLeft, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale], { style: "unit", unit: left.unit, unitDisplay: "short" }).format(
    left.value
  );
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
