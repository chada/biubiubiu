import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { AccountPrompt } from "@/components/account-prompt";
import { PendingScreen } from "@/components/client-screens";
import { BiuLoader } from "@/components/brand";
import {
  ActionSheet,
  ActionToolbar,
  AnswerBar,
  AnswerReceipt,
  DetailHeader,
  DetailsDisclosure,
  MessageArticle,
  QuestionCard,
  shownFields,
  useNow,
  type DeleteRequest,
  type DetailAction,
} from "@/components/message-detail";
import { copyText, needsPasskey, notificationTag, useDecrypted } from "@/components/message-view";
import { useToast } from "@/components/ui/toast";
import { ApiError, apiMe, getDeviceSecret } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { confirmAnswer, isPasskeyCancel, passkeysSupported } from "@/lib/passkeys";
import { closeNotification } from "@/lib/push";
import { isQuestion, questionStatus } from "@/lib/questions";
import type { ApiMessage } from "@/lib/types";
import type { Route } from "./+types/message";

export function meta({ params, matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("meta.message", { id: params.id })} - biubiubiu` }];
}

/** `answering` while a typed reply is in flight (never a real choice: choices are trimmed). */
const TYPED = " typed";

export default function MessageRoute() {
  const { id } = useParams();
  const { requests } = useClient();
  // Local async work (including decryption and reply drafts) belongs to this view too.
  return <Message key={`${requests.scopeKey}:${id}`} />;
}

function Message() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { status, device, requests, revision, handleAccessError } = useClient();
  const [message, setMessage] = useState<ApiMessage | null>(null);
  const [error, setError] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const { decrypted, decryptError } = useDecrypted(message);
  const { toast } = useToast();
  const { t } = useI18n();
  const generation = useRef(0);
  const view = useRef(0);
  const readAttempt = useRef<string | null>(null);
  const answerRun = useRef(0);
  const [answering, setAnswering] = useState("");

  useEffect(() => {
    setMessage(null);
    setError("");
    setAnswering("");
    setSheetOpen(false);
    readAttempt.current = null;
    return () => { view.current++; generation.current++; answerRun.current++; };
  }, [id, status, requests.scopeKey]);

  const load = useCallback(async () => {
    const token = ++generation.current;
    if (!id || status === "loading" || status === "locked") return;
    if (status !== "ready") {
      setError(t("detail.unavailable"));
      return;
    }
    if (requests.blocked) return;
    const request = requests.read();
    const current = () => token === generation.current && request.current();
    try {
      const data = await apiMe<{ message: ApiMessage }>(`/messages/${encodeURIComponent(id)}`);
      if (!current()) return;
      setMessage(data.message);
      setError("");
      if (!data.message.read && readAttempt.current !== id) {
        const write = requests.beginWrite();
        if (!write) return;
        readAttempt.current = id;
        const viewId = view.current;
        let count: number | undefined;
        try {
          const read = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(id)}/read`, {
            method: "POST",
          });
          await write.commit(() => {
            count = read.unread;
            if (viewId === view.current) setMessage((prev) => prev && { ...prev, read: 1 });
          });
        } catch (err) {
          await write.commit(() => {
            if (viewId === view.current && !handleAccessError(err)) toast(t.error(err, "common.actionFailed"), { tone: "error" });
          });
        } finally {
          write.finish(count);
        }
      }
    } catch (err) {
      if (current() && !handleAccessError(err)) {
        if (err instanceof ApiError && err.status === 404) setMessage(null);
        setError(
          err instanceof ApiError && (err.status === 404 || err.status === 401)
            ? t("detail.unavailable")
            : t.error(err, "common.loadFailed")
        );
      }
    }
  }, [id, status, requests, handleAccessError, toast, t]);

  useEffect(() => {
    void load();
    return () => { generation.current++; };
  }, [load, revision]);

  // A question answered on another device or expired arrives as a push: refresh it.
  useEffect(() => {
    if (!id || status !== "ready" || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== "pushed") return;
      requests.invalidateReads();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [id, status, requests]);

  // Countdowns tick while the question is open; the bar leaves when the deadline passes.
  const ticking = message?.deadline_at && !message.answer && message.deadline_at > Date.now();
  const now = useNow(ticking ? 1000 : null);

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
      if (!message || requests.blocked) return false;
      const intent = requests.captureAccess();
      const viewId = view.current;
      const run = ++answerRun.current;
      const sameView = () => viewId === view.current && run === answerRun.current;
      const operation: {
        write?: NonNullable<ReturnType<typeof requests.beginWrite>>;
        response?: Promise<Response>;
      } = {};
      let count: number | undefined;
      let accepted = false;
      setAnswering(typed ? TYPED : choice);
      const fail = (text: string) => toast(text, { tone: "error" });
      try {
        const body: { choice: string } | { text: string } = typed ? { text: choice } : { choice };
        let assertion: unknown;
        if (needsPasskey(message, choice, typed)) {
          try {
            assertion = await confirmAnswer(message.id, body, async () => {
              let current = false;
              await intent.commit(() => { current = sameView(); });
              return current;
            });
          } catch (err) {
            const problem = await passkeyProblem(err);
            await intent.commit(() => {
              if (sameView() && !handleAccessError(err) && problem) fail(problem);
            });
            return false;
          }
        }
        // Native authentication is not itself a write. Only start the mutation after
        // the original view/identity is still current and any access check has finished.
        await intent.commit(() => {
          if (!sameView()) return;
          const write = requests.beginWrite();
          if (!write) return;
          operation.write = write;
          operation.response = fetch(`/api/me/messages/${encodeURIComponent(message.id)}/answer`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Device ${getDeviceSecret()}` },
            body: JSON.stringify(assertion ? { ...body, assertion } : body),
          });
        });
        if (!operation.response || !operation.write) return false;
        const res = await operation.response;
        const data = (await res.json().catch(() => ({}))) as {
          question?: {
            answer: string | null; answeredAt: number | null; answeredBy: string | null;
            deadlineAt: number | null; verified?: boolean;
          };
          reason?: string; error?: string; unread?: number;
        };
        await operation.write.commit(() => {
          if (res.ok) count = data.unread;
          if (!sameView()) return;
          if (!res.ok && handleAccessError(new ApiError(data.error ?? "", res.status, data.reason))) return;
          if (data.question) {
            const { answer: chosen, answeredAt, answeredBy, deadlineAt, verified } = data.question;
            setMessage({ ...message, answer: chosen, answered_at: answeredAt, answered_by: answeredBy,
              deadline_at: deadlineAt, answer_verified: verified ? 1 : 0 });
          }
          if (data.reason === "passkey_required") return void fail(t("question.passkeyFailed"));
          if (res.status === 409) return void fail(t("question.alreadyAnswered"));
          if (res.status === 410) return void fail(t("question.expiredNow"));
          if (!res.ok) return void fail(t("question.answerFailed"));
          closeNotification(notificationTag(message));
          toast(t("question.sent"), { tone: "success" });
          accepted = true;
        });
        return accepted;
      } catch (err) {
        await intent.commit(() => {
          if (sameView() && !handleAccessError(err)) fail(t("question.answerFailed"));
        });
        return false;
      } finally {
        operation.write?.finish(count);
        if (sameView()) setAnswering("");
      }
    },
    [message, requests, handleAccessError, passkeyProblem, toast, t]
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
    if (!message || requests.blocked) return;
    const write = requests.beginWrite();
    if (!write) return;
    const viewId = view.current;
    let count: number | undefined;
    try {
      const data = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(message.id)}/unread`, {
        method: "POST",
      });
      await write.commit(() => {
        count = data.unread;
        if (viewId === view.current) navigate("/");
      });
    } catch (err) {
      await write.commit(() => {
        if (viewId === view.current && !handleAccessError(err)) toast(t.error(err, "common.actionFailed"), { tone: "error" });
      });
    } finally {
      write.finish(count);
    }
  }, [message, navigate, requests, handleAccessError, toast, t]);

  // The inbox deletes it, with Undo.
  const remove = useCallback(() => {
    if (message && !requests.blocked) {
      navigate("/", { state: { deleted: message, accessScope: requests.scopeKey } satisfies DeleteRequest });
    }
  }, [message, navigate, requests]);

  // Opened from a notification while signed out: sign in here, then the message loads.
  if (status === "locked") return <AccountPrompt />;
  if (status === "pending" || status === "disabled") return <PendingScreen />;

  const question = message && isQuestion(message);
  const open = message !== null && questionStatus(message, now) === "open";
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  const actions: DetailAction[] = message
    ? [
        { key: "copy", label: t("common.copy"), onSelect: copy },
        ...(canShare ? [{ key: "share" as const, label: t("detail.share"), onSelect: share }] : []),
        { key: "unread", label: t("inbox.markUnread"), onSelect: markUnread, disabled: requests.blocked },
        { key: "delete", label: t("common.delete"), onSelect: remove, disabled: requests.blocked },
      ]
    : [];

  return (
    <div style={{ paddingBottom: barHeight ? barHeight + 16 : undefined }}>
      <DetailHeader onMore={message && open ? () => setSheetOpen(true) : undefined} />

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
            key={`${requests.scopeKey}:${message.id}`}
            message={message}
            now={now}
            answering={answering}
            disabled={requests.blocked}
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
