import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { ChevronLeftIcon, EllipsisIcon } from "lucide-react";
import { AccountPrompt } from "@/components/account-prompt";
import { BiuLoader } from "@/components/brand";
import {
  ActionSheet,
  ActionToolbar,
  AnswerBar,
  AnswerReceipt,
  DetailsDisclosure,
  MessageArticle,
  QuestionCard,
  shownFields,
  useNow,
  type DeleteRequest,
  type DetailAction,
} from "@/components/message-detail";
import { copyText, needsPasskey, notificationTag, useDecrypted } from "@/components/message-view";
import { Button, buttonVariants } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { confirmAnswer, isPasskeyCancel, passkeysSupported } from "@/lib/passkeys";
import { closeNotification } from "@/lib/push";
import { isQuestion, questionStatus } from "@/lib/questions";
import type { ApiMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/message";

export function meta({ params, matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("meta.message", { id: params.id })} - biubiubiu` }];
}

/** `answering` while a typed reply is in flight (never a real choice: choices are trimmed). */
const TYPED = " typed";

export default function Message() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { status, device, setUnread } = useClient();
  const [message, setMessage] = useState<ApiMessage | null>(null);
  const [error, setError] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const { decrypted, decryptError } = useDecrypted(message);
  const { toast } = useToast();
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

  // Countdowns tick while the question is open; the bar leaves when the deadline passes.
  const ticking = message?.deadline_at && !message.answer && message.deadline_at > Date.now();
  const now = useNow(ticking ? 1000 : null);

  const [answering, setAnswering] = useState("");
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
   * high-risk is first confirmed with the user's passkey. Resolves true once it counted.
   */
  const answer = useCallback(
    async (choice: string, typed = false): Promise<boolean> => {
      if (!message) return false;
      setAnswering(typed ? TYPED : choice);
      const fail = (text: string) => {
        toast(text, { tone: "error" });
        return false;
      };
      try {
        const body: { choice: string } | { text: string } = typed ? { text: choice } : { choice };
        let assertion: unknown;
        if (needsPasskey(message, choice, typed)) {
          try {
            assertion = await confirmAnswer(message.id, body);
          } catch (err) {
            const problem = await passkeyProblem(err);
            return problem ? fail(problem) : false;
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
        if (data.reason === "passkey_required") return fail(t("question.passkeyFailed"));
        if (res.status === 409) return fail(t("question.alreadyAnswered"));
        if (res.status === 410) return fail(t("question.expiredNow"));
        if (!res.ok) return fail(t("question.answerFailed"));
        if (typeof data.unread === "number") setUnread(data.unread);
        closeNotification(notificationTag(message));
        toast(t("question.sent"), { tone: "success" });
        return true;
      } catch {
        return fail(t("question.answerFailed"));
      } finally {
        setAnswering("");
      }
    },
    [message, passkeyProblem, setUnread, toast, t]
  );

  const copy = useCallback(async () => {
    if (!message) return;
    try {
      await navigator.clipboard.writeText(copyText(message, decrypted));
      toast(t("common.copied"), { tone: "success" });
    } catch (err) {
      toast(t.error(err, "common.actionFailed"), { tone: "error" });
    }
  }, [message, decrypted, toast, t]);

  const share = useCallback(async () => {
    if (!message) return;
    const shown = shownFields(message, decrypted);
    try {
      await navigator.share({ title: shown.title || undefined, text: shown.body, url: shown.url ?? undefined });
    } catch (err) {
      // Dismissing the share sheet is not an error.
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        toast(t.error(err, "common.actionFailed"), { tone: "error" });
      }
    }
  }, [message, decrypted, toast, t]);

  // Back to the inbox, as Mail does, with the message unread again.
  const markUnread = useCallback(async () => {
    if (!message) return;
    try {
      const data = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(message.id)}/unread`, {
        method: "POST",
      });
      setUnread(data.unread);
      navigate("/");
    } catch (err) {
      toast(t.error(err, "common.actionFailed"), { tone: "error" });
    }
  }, [message, navigate, setUnread, toast, t]);

  // The inbox deletes it, with Undo.
  const remove = useCallback(() => {
    if (message) navigate("/", { state: { deleted: message } satisfies DeleteRequest });
  }, [message, navigate]);

  // Opened from a notification while signed out: sign in here, then the message loads.
  if (status === "locked") return <AccountPrompt />;

  const question = message && isQuestion(message);
  const open = message !== null && questionStatus(message, now) === "open";
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  const actions: DetailAction[] = message
    ? [
        { key: "copy", label: t("common.copy"), onSelect: copy },
        ...(canShare ? [{ key: "share" as const, label: t("detail.share"), onSelect: share }] : []),
        { key: "unread", label: t("inbox.markUnread"), onSelect: markUnread },
        { key: "delete", label: t("common.delete"), onSelect: remove },
      ]
    : [];

  return (
    <div style={{ paddingBottom: barHeight ? barHeight + 16 : undefined }}>
      <div className="-mx-2 mb-2 flex items-center justify-between">
        <Link to="/" className={cn(buttonVariants({ variant: "ghost" }), "h-11 px-2 text-base text-primary")}>
          <ChevronLeftIcon className="size-5" />
          {t("nav.inbox")}
        </Link>
        {message && open && (
          <Button
            variant="ghost"
            size="icon"
            className="size-11 text-primary"
            aria-label={t("detail.more")}
            title={t("detail.more")}
            onClick={() => setSheetOpen(true)}
          >
            <EllipsisIcon className="size-5" />
          </Button>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">{error}</div>
      )}
      {!message ? (
        !error && <BiuLoader label={t("common.loading")} className="py-12 justify-center" />
      ) : question ? (
        <div className="space-y-3">
          <QuestionCard message={message} decrypted={decrypted} decryptError={decryptError} now={now} />
          <AnswerReceipt message={message} deviceName={device?.name} />
          <div className="px-1">
            <DetailsDisclosure message={message} />
          </div>
        </div>
      ) : (
        <MessageArticle message={message} decrypted={decrypted} decryptError={decryptError} />
      )}

      {message &&
        (open ? (
          <AnswerBar
            message={message}
            now={now}
            answering={answering}
            autoFocusReply={focusReply}
            onAnswer={answer}
            onHeight={setBarHeight}
          />
        ) : (
          <ActionToolbar actions={actions} onHeight={setBarHeight} />
        ))}
      <ActionSheet open={sheetOpen} onOpenChange={setSheetOpen} actions={actions} />
    </div>
  );
}
