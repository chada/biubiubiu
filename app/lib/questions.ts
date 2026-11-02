import type { ApiMessage } from "./types";

/** A question has choices (possibly none, when it takes only a typed answer). */
export function isQuestion(message: ApiMessage): boolean {
  return (message.choices !== null && message.choices !== undefined) || message.allow_text === 1;
}

export type QuestionStatus = "open" | "answered" | "expired";

/** Where a question stands; null for a plain message. */
export function questionStatus(message: ApiMessage, now = Date.now()): QuestionStatus | null {
  if (!isQuestion(message)) return null;
  if (message.answer) return "answered";
  return message.deadline_at && message.deadline_at <= now ? "expired" : "open";
}
