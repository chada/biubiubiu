import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { decryptMessage, getEncryptionKey } from "@/lib/crypto";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { Markdown } from "@/lib/markdown";
import type { ApiMessage } from "@/lib/types";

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
        {url && (
          <a href={url} target="_blank" rel="noreferrer" className="block text-sm break-all text-primary underline">
            {url}
          </a>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{message.group_name}</Badge>
          {message.level !== "active" && <Badge variant="secondary">{message.level}</Badge>}
          {message.encrypted === 1 && <Badge variant="secondary">{t("detail.e2e")}</Badge>}
          {message.notif_id && (
            <Badge variant="outline" className="font-mono text-xs">
              id: {message.notif_id}
            </Badge>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
