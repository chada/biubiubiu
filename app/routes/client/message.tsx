import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ChevronLeftIcon, CopyIcon, ExternalLinkIcon, KeyRoundIcon, SendIcon, Trash2Icon } from "lucide-react";
import { AccountPrompt } from "@/components/account-prompt";
import { BiuLoader } from "@/components/brand";
import {
  MessageView,
  choicesOf,
  copyText,
  messageUrl,
  needsPasskey,
  notificationTag,
  questionStatus,
  useDecrypted,
} from "@/components/message-view";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { confirmAnswer, isPasskeyCancel, passkeysSupported } from "@/lib/passkeys";
import { closeNotification } from "@/lib/push";
import type { ApiMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/message";

export function meta({ params, matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("meta.message", { id: params.id })} - biubiubiu` }];
}

/** Matches the server's MAX_TEXT_ANSWER_LENGTH. */
const MAX_REPLY_LENGTH = 1000;
/** `answering` while a typed reply is in flight (never a real choice: choices are trimmed). */
const TYPED = " typed";

export default function Message() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { status, device, setUnread } = useClient();
  const [message, setMessage] = useState<ApiMessage | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const { decrypted, decryptError } = useDecrypted(message);
  const { t } = useI18n();

  useEffect(() => {
    // Wait for the layout: a device opened from a notification may still be re-registering.
    // A locked inbox shows the sign-in prompt; the message loads once it opens.
    if (!id || status === "loading" || status === "locked") return;
    if (status !== "ready") {
      setError(t("detail.unavailable"));
      return;
    }
    (async () => {
      try {
        const data = await apiMe<{ message: ApiMessage }>(`/messages/${encodeURIComponent(id)}`);
        setMessage(data.message);
        setError("");
        if (!data.message.read) {
          const read = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(id)}/read`, {
            method: "POST",
          });
          setUnread(read.unread);
        }
      } catch (err) {
        setError(
          err instanceof ApiError && (err.status === 404 || err.status === 401)
            ? t("detail.unavailable")
            : t.error(err, "common.loadFailed")
        );
      }
    })();
    // `t` is deliberately not a dependency: a language switch must not re-fetch.
  }, [id, status, setUnread]);

  // A question answered on another device or expired arrives as a push: refresh it.
  useEffect(() => {
    if (!id || status !== "ready" || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "pushed") return;
      apiMe<{ message: ApiMessage }>(`/messages/${encodeURIComponent(id)}`)
        .then((data) => setMessage(data.message))
        .catch(() => {});
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [id, status]);

  // Re-render at the deadline so the buttons disappear on time.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!message?.deadline_at || message.answer) return;
    const ms = message.deadline_at - Date.now();
    if (ms <= 0) return;
    const timer = setTimeout(() => setTick(Date.now()), Math.min(ms + 250, 2 ** 31 - 1));
    return () => clearTimeout(timer);
  }, [message]);

  const copy = useCallback(async () => {
    if (!message) return;
    await navigator.clipboard.writeText(copyText(message, decrypted));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [message, decrypted]);

  const hide = useCallback(async () => {
    if (!message) return;
    if (!confirm(t("detail.confirmHide"))) return;
    try {
      const data = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(message.id)}`, {
        method: "DELETE",
      });
      setUnread(data.unread);
      closeNotification(notificationTag(message));
      navigate("/");
    } catch (err) {
      setError(t.error(err, "common.deleteFailed"));
    }
  }, [message, navigate, setUnread, t]);

  const [answering, setAnswering] = useState("");
  const [reply, setReply] = useState("");
  // The notification's Reply button opens the message with ?reply=1.
  const [searchParams] = useSearchParams();
  const focusReply = searchParams.get("reply") === "1";

  /** Why a passkey couldn't confirm an answer, in the user's words; null when they cancelled. */
  const passkeyProblem = useCallback(
    async (err: unknown): Promise<string | null> => {
      if (isPasskeyCancel(err)) return null;
      if (err instanceof ApiError && err.reason === "passkey_not_enrolled") {
        // Accounts mode: on the Me page. Master mode: the operator adds one in the dashboard.
        return t(device?.account ? "question.passkeyNotEnrolledMe" : "question.passkeyNotEnrolledAdmin");
      }
      if (!(await passkeysSupported())) return t("question.passkeyUnsupported");
      return t("question.passkeyFailed");
    },
    [device, t]
  );

  /**
   * Sends a button's `choice`, or with `typed` the reply text. An answer the asker marked
   * high-risk is first confirmed with the user's passkey.
   */
  const answer = useCallback(
    async (choice: string, typed = false) => {
      if (!message) return;
      setAnswering(typed ? TYPED : choice);
      setError("");
      try {
        const body: { choice: string } | { text: string } = typed ? { text: choice } : { choice };
        let assertion: unknown;
        if (needsPasskey(message, choice, typed)) {
          try {
            assertion = await confirmAnswer(message.id, body);
          } catch (err) {
            const problem = await passkeyProblem(err);
            if (problem) setError(problem);
            return;
          }
        }
        const res = await fetch(`/api/me/messages/${encodeURIComponent(message.id)}/answer`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Device ${getDeviceSecret()}` },
          body: JSON.stringify(assertion ? { ...body, assertion } : body),
        });
        const data = (await res.json().catch(() => ({}))) as {
          question?: {
            answer: string | null;
            answeredAt: number | null;
            answeredBy: string | null;
            deadlineAt: number | null;
            verified?: boolean;
          };
          reason?: string;
          unread?: number;
        };
        if (data.question) {
          const { answer: chosen, answeredAt, answeredBy, deadlineAt, verified } = data.question;
          setMessage({
            ...message,
            answer: chosen,
            answered_at: answeredAt,
            answered_by: answeredBy,
            deadline_at: deadlineAt,
            answer_verified: verified ? 1 : 0,
          });
        }
        if (data.reason === "passkey_required") setError(t("question.passkeyFailed"));
        else if (res.status === 409) setError(t("question.alreadyAnswered"));
        else if (res.status === 410) setError(t("question.expiredNow"));
        else if (!res.ok) setError(t("question.answerFailed"));
        else {
          if (typed) setReply("");
          if (typeof data.unread === "number") setUnread(data.unread);
          closeNotification(notificationTag(message));
        }
      } catch {
        setError(t("question.answerFailed"));
      } finally {
        setAnswering("");
      }
    },
    [message, passkeyProblem, setUnread, t]
  );

  const url = message ? messageUrl(message, decrypted) : null;
  const open = message !== null && questionStatus(message) === "open";
  const choices = open ? choicesOf(message) : [];
  const takesText = open && message.allow_text === 1;

  // Opened from a notification while signed out: sign in here, then the message loads.
  if (status === "locked") return <AccountPrompt />;

  return (
    <div className="space-y-4">
      <Link to="/" className={cn(buttonVariants({ variant: "ghost" }), "-ml-2 h-11")}>
        <ChevronLeftIcon className="size-5" />
        {t("nav.inbox")}
      </Link>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}
      {!message ? (
        !error && <BiuLoader label={t("common.loading")} />
      ) : (
        <>
          <MessageView message={message} decrypted={decrypted} decryptError={decryptError} />
          {choices.length > 0 && (
            <div className={cn("grid gap-2", choices.length === 2 ? "grid-cols-2" : "grid-cols-1")}>
              {choices.map((choice, i) => (
                <Button
                  key={choice}
                  variant={i === 0 ? "default" : "outline"}
                  className="h-14 text-base"
                  disabled={Boolean(answering)}
                  onClick={() => answer(choice)}
                >
                  {needsPasskey(message, choice, false) && (
                    <KeyRoundIcon className="size-4" aria-label={t("question.needsPasskey")} />
                  )}
                  {answering === choice ? t("common.loading") : choice}
                </Button>
              ))}
            </div>
          )}
          {takesText && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (reply.trim()) answer(reply.trim(), true);
              }}
            >
              <textarea
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                maxLength={MAX_REPLY_LENGTH}
                rows={3}
                autoFocus={focusReply}
                placeholder={t("question.replyPlaceholder")}
                aria-label={t("question.reply")}
                disabled={Boolean(answering)}
                className="w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
              />
              <Button
                type="submit"
                variant={choices.length > 0 ? "outline" : "default"}
                className="h-12 w-full text-base"
                disabled={Boolean(answering) || !reply.trim()}
              >
                {message.passkey_text === 1 ? (
                  <KeyRoundIcon className="size-5" aria-label={t("question.needsPasskey")} />
                ) : (
                  <SendIcon className="size-5" />
                )}
                {answering === TYPED ? t("common.loading") : t("question.sendReply")}
              </Button>
            </form>
          )}
          <div className="flex gap-2">
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className={cn(buttonVariants(), "h-12 flex-1 text-base")}
              >
                <ExternalLinkIcon className="size-5" />
                {t("detail.openLink")}
              </a>
            )}
            <Button variant="outline" className="h-12 flex-1 text-base" onClick={copy}>
              <CopyIcon className="size-5" />
              {copied ? t("common.copied") : t("common.copy")}
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="size-12 shrink-0 text-destructive"
              aria-label={t("common.delete")}
              title={t("common.delete")}
              onClick={hide}
            >
              <Trash2Icon className="size-5" />
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
