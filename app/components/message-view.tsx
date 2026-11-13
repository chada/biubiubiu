import { useEffect, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { EventBadges } from "@/components/event-metadata";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { decryptMessage, getEncryptionKey } from "@/lib/crypto";
import { formatDateTime } from "@/lib/format";
import { eventDataText } from "@/lib/event-data";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { Markdown } from "@/lib/markdown";
import { isQuestion, questionStatus, type QuestionStatus } from "@/lib/questions";
import type { ApiMessage } from "@/lib/types";
import { safeHref } from "@/lib/utils";

export interface Decrypted {
  title?: string;
  subtitle?: string;
  body?: string;
  url?: string;
}

/** Decrypts an end-to-end encrypted message with this browser's key. */
export function useDecrypted(message: ApiMessage | null): { decrypted: Decrypted | null; decryptError: string } {
  const [decrypted, setDecrypted] = useState<Decrypted | null>(null);
  const [decryptError, setDecryptError] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    setDecrypted(null);
    setDecryptError("");
    if (!message?.encrypted || !message.ciphertext || !message.iv) return;
    const { ciphertext, iv } = message;
    (async () => {
      try {
        const key = await getEncryptionKey();
        if (!key) {
          setDecryptError(t("detail.noKey"));
          return;
        }
        setDecrypted(JSON.parse(await decryptMessage(ciphertext, iv, key)) as Decrypted);
      } catch (err) {
        setDecryptError(
          err instanceof Error
            ? t("detail.decryptFailedWith", { error: t.error(err, "detail.decryptFailed") })
            : t("detail.decryptFailed")
        );
      }
    })();
    // Decrypt once per message; a language switch does not need to redo it.
  }, [message?.id]);

  return { decrypted, decryptError };
}

/** Text the Copy action puts on the clipboard. */
export function copyText(message: ApiMessage, decrypted: Decrypted | null): string {
  return message.copy_text || decrypted?.body || message.body;
}

/** The answer buttons of a question message; empty for a plain message. */
export function choicesOf(message: ApiMessage): string[] {
  if (!message.choices) return [];
  try {
    const value: unknown = JSON.parse(message.choices);
    return Array.isArray(value) ? value.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

/** Whether this answer needs the user's passkey (the asker marked it high-risk). */
export function needsPasskey(message: ApiMessage, answer: string, typed: boolean): boolean {
  if (typed) return message.passkey_text === 1;
  if (!message.passkey_choices) return false;
  try {
    const value: unknown = JSON.parse(message.passkey_choices);
    return Array.isArray(value) && value.includes(answer);
  } catch {
    return false;
  }
}

export { isQuestion, questionStatus, type QuestionStatus };

/** Badge labels for non-default interruption levels; reuses the send form's names. */
const LEVEL_LABELS: Record<string, MessageKey> = {
  passive: "send.level.passive",
  timeSensitive: "send.level.timeSensitive",
  critical: "send.level.critical",
};

/** The tag the service worker gave this message's notification. */
export function notificationTag(message: ApiMessage): string {
  return isQuestion(message) ? `q-${message.id}` : `msg-${message.notif_id || message.id}`;
}

/** Who answered a question and when, that it expired, or its deadline while open. */
function AnswerNote({ message }: { message: ApiMessage }) {
  const { t } = useI18n();
  const status = questionStatus(message);
  if (status === "answered") {
    return (
      <div className="rounded-lg border border-primary/40 bg-primary/10 p-3 text-sm">
        {t("question.answeredBy", {
          answer: message.answer ?? "",
          device: message.answered_by || "?",
          time: message.answered_at ? formatDateTime(message.answered_at) : "",
        })}
        {message.answer_verified === 1 && (
          <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <KeyRoundIcon className="size-3.5" aria-hidden />
            {t("question.confirmedWithPasskey")}
          </span>
        )}
      </div>
    );
  }
  if (status === "expired") {
    return (
      <div className="rounded-lg border border-border bg-muted p-3 text-sm text-muted-foreground">
        {t("question.expired")}
      </div>
    );
  }
  if (status === "open" && message.deadline_at) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("question.answerBy", { time: formatDateTime(message.deadline_at) })}
      </p>
    );
  }
  return null;
}

export function messageUrl(message: ApiMessage, decrypted: Decrypted | null): string | null {
  return decrypted?.url || message.url;
}

export function MessageView({
  message,
  decrypted,
  decryptError,
}: {
  message: ApiMessage;
  decrypted: Decrypted | null;
  decryptError: string;
}) {
  const { t } = useI18n();
  const title = decrypted?.title || message.title;
  const subtitle = decrypted?.subtitle || message.subtitle;
  const body = decrypted?.body ?? message.body;
  const url = messageUrl(message, decrypted);
  const isMarkdown = !message.encrypted && message.body_type === "markdown";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="break-words text-lg">
            {message.encrypted ? "🔒 " : ""}
            {title || t("common.untitled")}
          </CardTitle>
          <span className="shrink-0 text-xs text-muted-foreground">{formatDateTime(message.created_at)}</span>
        </div>
        {subtitle && <CardDescription className="break-words">{subtitle}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">
        {message.encrypted === 1 && decryptError && (
          <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
            {decryptError}
          </div>
        )}
        {message.encrypted === 1 && !decrypted && !decryptError && (
          <p className="text-sm text-muted-foreground">{t("detail.decrypting")}</p>
        )}
        {body &&
          (isMarkdown ? (
            <Markdown text={body} />
          ) : (
            <p className="text-base whitespace-pre-wrap break-words md:text-sm">{body}</p>
          ))}
        {url &&
          (safeHref(url) ? (
            <a href={safeHref(url)!} target="_blank" rel="noreferrer" className="block text-sm break-all text-primary underline">
              {url}
            </a>
          ) : (
            <p className="block text-sm break-all text-muted-foreground">{url}</p>
          ))}
        <AnswerNote message={message} />
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{message.group_name}</Badge>
          {message.level !== "active" && (
            <Badge variant="secondary">
              {message.level in LEVEL_LABELS ? t(LEVEL_LABELS[message.level]) : message.level}
            </Badge>
          )}
          {message.encrypted === 1 && <Badge variant="secondary">{t("detail.e2e")}</Badge>}
          <EventBadges message={message} />
          {questionStatus(message) === "open" && <Badge>{t("question.needsAnswer")}</Badge>}
          {message.notif_id && (
            <Badge variant="outline" className="font-mono text-xs">
              id: {message.notif_id}
            </Badge>
          )}
        </div>
        {!message.encrypted && (message.fingerprint || message.data) && (
          <div className="space-y-3 border-t pt-4 text-sm">
            {message.fingerprint && (
              <div>
                <p className="font-medium">{t("event.fingerprint")}</p>
                <p className="break-all text-muted-foreground">{message.fingerprint}</p>
              </div>
            )}
            {message.data && (
              <div>
                <p className="mb-1 font-medium">{t("event.data")}</p>
                <pre className="max-h-96 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap break-all" aria-label={t("event.data")}>
                  {eventDataText(message.data)}
                </pre>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
