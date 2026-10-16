import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ChevronLeftIcon, CopyIcon, ExternalLinkIcon, Trash2Icon } from "lucide-react";
import { AccountPrompt } from "@/components/account-prompt";
import { BiuLoader } from "@/components/brand";
import {
  MessageView,
  choicesOf,
  copyText,
  messageUrl,
  notificationTag,
  questionStatus,
  useDecrypted,
} from "@/components/message-view";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { closeNotification } from "@/lib/push";
import type { ApiMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/message";

export function meta({ params, matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("meta.message", { id: params.id })} - biubiubiu` }];
}

export default function Message() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { status, setUnread } = useClient();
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

  const answer = useCallback(
    async (choice: string) => {
      if (!message) return;
      setAnswering(choice);
      setError("");
      try {
        const res = await fetch(`/api/me/messages/${encodeURIComponent(message.id)}/answer`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Device ${getDeviceSecret()}` },
          body: JSON.stringify({ choice }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          question?: {
            answer: string | null;
            answeredAt: number | null;
            answeredBy: string | null;
            deadlineAt: number | null;
          };
          unread?: number;
        };
        if (data.question) {
          const { answer: chosen, answeredAt, answeredBy, deadlineAt } = data.question;
          setMessage({
            ...message,
            answer: chosen,
            answered_at: answeredAt,
            answered_by: answeredBy,
            deadline_at: deadlineAt,
          });
        }
        if (res.status === 409) setError(t("question.alreadyAnswered"));
        else if (res.status === 410) setError(t("question.expiredNow"));
        else if (!res.ok) setError(t("question.answerFailed"));
        else {
          if (typeof data.unread === "number") setUnread(data.unread);
          closeNotification(notificationTag(message));
        }
      } catch {
        setError(t("question.answerFailed"));
      } finally {
        setAnswering("");
      }
    },
    [message, setUnread, t]
  );

  const url = message ? messageUrl(message, decrypted) : null;
  const choices = message && questionStatus(message) === "open" ? choicesOf(message) : [];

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
                  {answering === choice ? t("common.loading") : choice}
                </Button>
              ))}
            </div>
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
