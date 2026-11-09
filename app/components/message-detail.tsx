// The client's message screen: a summary card for questions, an article for plain
// messages, the answer bar, and the actions (toolbar or sheet). The admin page keeps
// MessageView.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";
import {
  ChevronLeftIcon,
  CircleCheckIcon,
  ClockIcon,
  CopyIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LockIcon,
  MailIcon,
  SendIcon,
  ShareIcon,
  Trash2Icon,
} from "lucide-react";
import { choicesOf, needsPasskey, type Decrypted } from "@/components/message-view";
import { EventBadges } from "@/components/event-metadata";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { formatDateTime, formatShortDateTime, formatTimeLeft } from "@/lib/format";
import { eventDataText } from "@/lib/event-data";
import { DEADLINE_TEXT, deadlineTone, groupHue, groupInitial, timeLeft } from "@/lib/inbox";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { Markdown } from "@/lib/markdown";
import { questionStatus } from "@/lib/questions";
import type { ApiMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Location state for the inbox: delete this message there, with Undo. */
export interface DeleteRequest {
  deleted: ApiMessage;
  accessScope: string;
}

/** Matches the server's MAX_TEXT_ANSWER_LENGTH. */
export const MAX_REPLY_LENGTH = 1000;

/** Avatar colours by groupHue(); the default group stays neutral. Same as the inbox. */
const GROUP_COLORS = [
  "bg-violet-600",
  "bg-cyan-600",
  "bg-emerald-600",
  "bg-pink-600",
  "bg-amber-600",
  "bg-sky-600",
  "bg-rose-600",
  "bg-teal-600",
];

const PILL_TONE = {
  urgent: "bg-destructive/10 text-destructive",
  soon: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  later: "bg-muted text-muted-foreground",
} as const;

const TRACK_TONE = { urgent: "bg-destructive", soon: "bg-amber-500", later: "bg-primary" } as const;

const LEVEL_LABELS: Record<string, MessageKey> = {
  active: "send.level.active",
  passive: "send.level.passive",
  timeSensitive: "send.level.timeSensitive",
  critical: "send.level.critical",
};

/** What the screen shows: decrypted fields win over the stored ones. */
export interface Shown {
  title: string;
  subtitle: string;
  body: string;
  url: string | null;
  markdown: boolean;
}

export function shownFields(message: ApiMessage, decrypted: Decrypted | null): Shown {
  return {
    title: decrypted?.title || message.title,
    subtitle: decrypted?.subtitle || message.subtitle,
    body: decrypted?.body ?? message.body,
    url: decrypted?.url || message.url,
    markdown: !message.encrypted && message.body_type === "markdown",
  };
}

/** Re-renders every `ms` while `ms` is set, for countdowns. */
export function useNow(ms: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ms) return;
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

export function GroupAvatar({ group, size = "md" }: { group: string; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center font-semibold text-white",
        size === "sm" ? "size-5 rounded-md text-[11px]" : "size-10 rounded-xl text-[15px]",
        group === "default" ? "bg-zinc-500" : GROUP_COLORS[groupHue(group)]
      )}
    >
      {groupInitial(group)}
    </span>
  );
}

function Pill({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold", className)}>
      {children}
    </span>
  );
}

function Body({ shown }: { shown: Shown }) {
  if (!shown.body) return null;
  return shown.markdown ? (
    <Markdown text={shown.body} />
  ) : (
    <p className="text-base whitespace-pre-wrap break-words">{shown.body}</p>
  );
}

/** Decrypting, or why decryption failed. */
function EncryptionNote({ message, decrypted, error }: { message: ApiMessage; decrypted: Decrypted | null; error: string }) {
  const { t } = useI18n();
  if (!message.encrypted) return null;
  if (error) {
    return <p className="rounded-xl bg-amber-500/15 p-3 text-sm text-amber-700 dark:text-amber-400">{error}</p>;
  }
  if (!decrypted) return <p className="text-sm text-muted-foreground">{t("detail.decrypting")}</p>;
  return null;
}

export function LinkCard({ url }: { url: string }) {
  const { t } = useI18n();
  let host = url;
  try {
    const parsed = new URL(url);
    host = parsed.host + parsed.pathname.replace(/\/$/, "");
  } catch {
    // Not an absolute URL: show it as is.
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-3 rounded-2xl border px-4 py-3 transition-colors hover:bg-muted/50 active:bg-muted"
    >
      <ExternalLinkIcon className="size-5 shrink-0 text-primary" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{t("detail.openLink")}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{host}</span>
      </span>
    </a>
  );
}

/** Raw details most readers don't need: ids, level, encryption, the exact time. */
export function DetailsDisclosure({ message }: { message: ApiMessage }) {
  const { t } = useI18n();
  const rows: Array<[string, ReactNode]> = [
    [t("detail.received"), formatDateTime(message.created_at)],
    [t("detail.group"), message.group_name],
    [t("detail.level"), message.level in LEVEL_LABELS ? t(LEVEL_LABELS[message.level]) : message.level],
    [t("detail.encryption"), message.encrypted ? t("detail.e2e") : t("detail.notEncrypted")],
    [t("detail.messageId"), <code className="text-xs break-all">{message.id}</code>],
  ];
  if (message.notif_id) rows.push([t("detail.notifId"), <code className="text-xs break-all">{message.notif_id}</code>]);
  if (!message.encrypted) {
    if (message.source) rows.push([t("event.silences.field.source"), message.source]);
    if (message.severity) rows.push([t("event.silences.field.severity"), t(`event.severity.${message.severity}`)]);
    if (message.fingerprint) rows.push([t("event.fingerprint"), message.fingerprint]);
    if (message.silenced) rows.push([t("event.silencedFilter"), t("event.silenced")]);
  }
  return (
    <details className="group border-t pt-3 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-muted-foreground [&::-webkit-details-marker]:hidden">
        {t("detail.details")}
        <span className="text-xs transition-transform group-open:rotate-180" aria-hidden>
          ▾
        </span>
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 text-right break-all">{value}</dd>
          </div>
        ))}
      </dl>
      {!message.encrypted && message.data && (
        <div className="mt-4">
          <p className="mb-1 font-medium">{t("event.data")}</p>
          <pre className="max-h-96 overflow-auto rounded-xl bg-muted p-3 text-xs whitespace-pre-wrap break-all" aria-label={t("event.data")}>
            {eventDataText(message.data)}
          </pre>
        </div>
      )}
    </details>
  );
}

/** Back to the inbox, and ⋯ for the actions when `onMore` is set (the answer bar hides the toolbar). */
export function DetailHeader({ onMore }: { onMore?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="-mx-2 mb-2 flex items-center justify-between">
      <Link to="/" className={cn(buttonVariants({ variant: "ghost" }), "h-11 px-2 text-base text-primary")}>
        <ChevronLeftIcon className="size-5" />
        {t("nav.inbox")}
      </Link>
      {onMore && (
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-primary"
          aria-label={t("detail.more")}
          title={t("detail.more")}
          onClick={onMore}
        >
          <EllipsisIcon className="size-5" />
        </Button>
      )}
    </div>
  );
}

/** A plain message, read like an article. */
export function MessageArticle({
  message,
  decrypted,
  decryptError,
}: {
  message: ApiMessage;
  decrypted: Decrypted | null;
  decryptError: string;
}) {
  const { t, locale } = useI18n();
  const shown = shownFields(message, decrypted);
  return (
    <article className="space-y-4">
      <div className="flex items-center gap-3">
        <GroupAvatar group={message.group_name} />
        <div className="min-w-0 text-[13px] text-muted-foreground">
          <span className="block truncate text-sm font-semibold text-foreground">{message.group_name}</span>
          {formatShortDateTime(message.created_at, locale)}
        </div>
      </div>
      <div className="space-y-1">
        <h1 className="flex items-start gap-2 text-2xl leading-tight font-bold tracking-tight break-words">
          {message.encrypted === 1 && <LockIcon className="mt-1.5 size-5 shrink-0 text-muted-foreground" aria-hidden />}
          <span>{shown.title || t("common.untitled")}</span>
        </h1>
        {shown.subtitle && <p className="text-muted-foreground break-words">{shown.subtitle}</p>}
      </div>
      {!message.encrypted && (message.source || message.severity || message.silenced) && (
        <div className="flex flex-wrap gap-1.5"><EventBadges message={message} /></div>
      )}
      <EncryptionNote message={message} decrypted={decrypted} error={decryptError} />
      <Body shown={shown} />
      {shown.url && <LinkCard url={shown.url} />}
      <DetailsDisclosure message={message} />
    </article>
  );
}

/** A question: status pills, the question, then facts the client has. */
export function QuestionCard({
  message,
  decrypted,
  decryptError,
  now,
}: {
  message: ApiMessage;
  decrypted: Decrypted | null;
  decryptError: string;
  now: number;
}) {
  const { t, locale } = useI18n();
  const shown = shownFields(message, decrypted);
  const status = questionStatus(message, now);
  const left = status === "open" && message.deadline_at ? timeLeft(message.deadline_at, now) : null;
  const passkey =
    status === "open" && (message.passkey_text === 1 || choicesOf(message).some((c) => needsPasskey(message, c, false)));

  return (
    <section className="rounded-3xl border bg-card p-4 shadow-sm dark:shadow-none">
      <div className="flex flex-wrap items-center gap-2">
        {status === "open" &&
          (left ? (
            <Pill
              className={PILL_TONE[deadlineTone(left)]}
            >
              <ClockIcon className="size-3.5" aria-hidden />
              {t("question.timeLeft", { time: formatTimeLeft(left, locale) })}
            </Pill>
          ) : (
            <Pill className="bg-primary/10 text-primary">{t("question.needsAnswer")}</Pill>
          ))}
        {passkey && (
          <Pill className="bg-primary/10 text-primary">
            <KeyRoundIcon className="size-3.5" aria-hidden />
            {t("question.needsPasskey")}
          </Pill>
        )}
        {status === "answered" && (
          <Pill className="bg-green-500/15 text-green-700 dark:text-green-400">
            <CircleCheckIcon className="size-3.5" aria-hidden />
            {t("question.answeredPill")}
          </Pill>
        )}
        {status === "expired" && <Pill className="bg-muted text-muted-foreground">{t("inbox.expired")}</Pill>}
      </div>

      <h1 className="mt-3 flex items-start gap-2 text-[1.375rem] leading-tight font-bold tracking-tight break-words">
        {message.encrypted === 1 && <LockIcon className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden />}
        <span>{shown.title || t("common.untitled")}</span>
      </h1>
      {shown.subtitle && <p className="mt-1 text-sm text-muted-foreground break-words">{shown.subtitle}</p>}

      <div className="mt-3 space-y-3">
        <EncryptionNote message={message} decrypted={decrypted} error={decryptError} />
        <Body shown={shown} />
        {shown.url && <LinkCard url={shown.url} />}
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 border-t pt-4 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{t("detail.group")}</dt>
          <dd className="mt-0.5 flex min-w-0 items-center gap-1.5">
            <GroupAvatar group={message.group_name} size="sm" />
            <span className="truncate">{message.group_name}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("detail.received")}</dt>
          <dd className="mt-0.5">{formatShortDateTime(message.created_at, locale)}</dd>
        </div>
        {message.deadline_at && status === "open" && (
          <div>
            <dt className="text-xs text-muted-foreground">{t("question.answerByLabel")}</dt>
            <dd className="mt-0.5">{formatShortDateTime(message.deadline_at, locale)}</dd>
          </div>
        )}
        {(message.level === "timeSensitive" || message.level === "critical") && (
          <div>
            <dt className="text-xs text-muted-foreground">{t("detail.level")}</dt>
            <dd className={cn("mt-0.5", message.level === "critical" && "text-destructive")}>
              {t(LEVEL_LABELS[message.level])}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** After the answer: what was chosen, on which device, when, and whether a passkey confirmed it. */
export function AnswerReceipt({ message, deviceName }: { message: ApiMessage; deviceName: string | undefined }) {
  const { t, locale } = useI18n();
  const status = questionStatus(message);
  if (status === "expired") {
    return <p className="rounded-2xl bg-muted p-4 text-sm text-muted-foreground">{t("question.expired")}</p>;
  }
  if (status !== "answered") return null;
  const mine = Boolean(deviceName) && message.answered_by === deviceName;
  const time = message.answered_at ? formatShortDateTime(message.answered_at, locale) : "";
  return (
    <div className="flex gap-3 rounded-2xl bg-green-500/12 p-4 text-sm text-green-800 dark:text-green-300">
      <CircleCheckIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold break-words">
          {mine
            ? t("question.youAnswered", { answer: message.answer ?? "" })
            : t("question.answeredWith", { answer: message.answer ?? "" })}
        </p>
        <p className="mt-0.5 text-muted-foreground">
          {t("question.answeredOn", { device: message.answered_by || "?", time })}
          {message.answer_verified === 1 && ` · ${t("question.confirmedWithPasskey")}`}
        </p>
      </div>
    </div>
  );
}

/** Pins `children` to the bottom of the screen and reports its height, so content can clear it. */
function BottomBar({ children, onHeight }: { children: ReactNode; onHeight: (height: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      onHeight(el.offsetHeight);
      // Toasts read this to sit above the bar.
      root.style.setProperty("--bottom-bar", `${el.offsetHeight}px`);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      onHeight(0);
      root.style.removeProperty("--bottom-bar");
    };
    // onHeight is a state setter.
  }, []);
  return (
    <div
      ref={ref}
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/85 backdrop-blur-lg supports-[backdrop-filter]:bg-background/70"
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <div className="mx-auto w-full max-w-lg px-4 pt-3">{children}</div>
    </div>
  );
}

/**
 * The open question's choices, all the same weight so none looks like the default, and
 * the typed reply when allowed. `answering` is the choice (or reply) in flight.
 */
export function AnswerBar({
  message,
  now,
  answering,
  autoFocusReply,
  onAnswer,
  onHeight,
  disabled = false,
}: {
  message: ApiMessage;
  now: number;
  answering: string;
  autoFocusReply: boolean;
  onAnswer: (answer: string, typed: boolean) => Promise<boolean>;
  onHeight: (height: number) => void;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const [reply, setReply] = useState("");
  const choices = choicesOf(message);
  const left = message.deadline_at ? timeLeft(message.deadline_at, now) : null;
  // Share of the answer window still left, for the draining bar.
  const remaining =
    message.deadline_at && message.deadline_at > message.created_at
      ? Math.max(0, Math.min(1, (message.deadline_at - now) / (message.deadline_at - message.created_at)))
      : null;
  const passkeyChoices = choices.filter((c) => needsPasskey(message, c, false));
  const busy = Boolean(answering) || disabled;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const text = reply.trim();
    if (text && (await onAnswer(text, true))) setReply("");
  };

  return (
    <BottomBar onHeight={onHeight}>
      {left && remaining !== null && (
        <div className="mb-3">
          <div className="mb-2 flex items-center justify-between text-[13px] text-muted-foreground">
            <span
              className={cn(
                "flex items-center gap-1.5 font-semibold",
                DEADLINE_TEXT[deadlineTone(left)]
              )}
            >
              <ClockIcon className="size-4" aria-hidden />
              {t("question.timeLeft", { time: formatTimeLeft(left, locale) })}
            </span>
            {message.deadline_at && (
              <span>{t("question.answerBy", { time: formatShortDateTime(message.deadline_at, locale) })}</span>
            )}
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className={cn("h-full rounded-full transition-[width] duration-1000", TRACK_TONE[deadlineTone(left)])}
              style={{ width: `${remaining * 100}%` }}
            />
          </div>
        </div>
      )}

      {choices.length > 0 && (
        <div className={cn("grid gap-2.5", choices.length === 2 ? "grid-cols-2" : "grid-cols-1")}>
          {choices.map((choice) => (
            <button
              key={choice}
              type="button"
              disabled={busy}
              onClick={() => onAnswer(choice, false)}
              className={cn(
                "flex min-h-14 items-center justify-center gap-2 rounded-2xl border border-foreground/15 bg-card px-4 py-2 text-base font-semibold break-words transition-colors",
                "hover:bg-muted active:bg-muted disabled:opacity-50"
              )}
            >
              {needsPasskey(message, choice, false) && (
                <KeyRoundIcon className="size-4 shrink-0" aria-label={t("question.needsPasskey")} />
              )}
              {answering === choice ? t("common.loading") : choice}
            </button>
          ))}
        </div>
      )}
      {passkeyChoices.length > 0 && (
        <p className="mt-2 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
          <LockIcon className="size-3 shrink-0" aria-hidden />
          {passkeyChoices.length === 1 && passkeyChoices.length < choices.length
            ? t("question.choiceNeedsPasskey", { choice: passkeyChoices[0] })
            : t("question.needsPasskey")}
        </p>
      )}

      {message.allow_text === 1 && (
        <form className={cn("flex items-end gap-2", choices.length > 0 && "mt-3")} onSubmit={submit}>
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            maxLength={MAX_REPLY_LENGTH}
            rows={1}
            autoFocus={autoFocusReply}
            placeholder={t(choices.length > 0 ? "question.orReply" : "question.replyPlaceholder")}
            aria-label={t("question.reply")}
            disabled={busy}
            className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-3xl border border-input bg-card px-4 py-2.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={busy || !reply.trim()}
            aria-label={t("question.sendReply")}
            title={t("question.sendReply")}
            className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity disabled:bg-muted disabled:text-muted-foreground"
          >
            {message.passkey_text === 1 ? <KeyRoundIcon className="size-5" /> : <SendIcon className="size-5" />}
          </button>
        </form>
      )}
    </BottomBar>
  );
}

export interface DetailAction {
  key: "copy" | "share" | "unread" | "delete";
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

const ACTION_ICONS = { copy: CopyIcon, share: ShareIcon, unread: MailIcon, delete: Trash2Icon };

/** Bottom toolbar for plain messages and closed questions. */
export function ActionToolbar({ actions, onHeight }: { actions: DetailAction[]; onHeight: (height: number) => void }) {
  return (
    <BottomBar onHeight={onHeight}>
      <div className="flex justify-around pb-1">
        {actions.map(({ key, label, onSelect, disabled }) => {
          const Icon = ACTION_ICONS[key];
          return (
            <button
              key={key}
              type="button"
              onClick={onSelect}
              disabled={disabled}
              className={cn(
                "flex min-w-16 flex-col items-center gap-1 rounded-xl px-2 py-1 text-[11px] font-medium transition-colors hover:bg-muted active:bg-muted",
                key === "delete" ? "text-destructive" : "text-primary"
              )}
            >
              <Icon className="size-[22px]" aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
    </BottomBar>
  );
}

/** The same actions as a bottom sheet, from the ⋯ button while the answer bar is up. */
export function ActionSheet({
  open,
  onOpenChange,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: DetailAction[];
}) {
  const { t } = useI18n();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="gap-0 rounded-t-3xl px-4 pt-2"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-muted" aria-hidden />
        <SheetTitle className="sr-only">{t("detail.more")}</SheetTitle>
        <div className="mx-auto w-full max-w-lg overflow-hidden rounded-2xl bg-muted/60">
          {actions.map(({ key, label, onSelect, disabled }) => {
            const Icon = ACTION_ICONS[key];
            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                className={cn(
                  "flex h-14 w-full items-center gap-3 border-b border-background px-4 text-left text-base last:border-0 active:bg-muted",
                  key === "delete" && "text-destructive"
                )}
                onClick={() => {
                  onOpenChange(false);
                  onSelect();
                }}
              >
                <Icon className="size-5" aria-hidden />
                {label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="mx-auto mt-2 h-14 w-full max-w-lg rounded-2xl bg-muted/60 text-base font-semibold active:bg-muted"
          onClick={() => onOpenChange(false)}
        >
          {t("common.cancel")}
        </button>
      </SheetContent>
    </Sheet>
  );
}
