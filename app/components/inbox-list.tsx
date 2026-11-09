// The inbox list: large title, group chips and the "Needs you" and day sections of rows.
// Presentational, so the marketing site can render it with sample messages.
import { useState, type ReactNode, type Ref } from "react";
import { Link } from "react-router";
import { CheckCheckIcon, KeyRoundIcon, Layers3Icon, LockIcon, MailIcon, MailOpenIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { EventBadges } from "@/components/event-metadata";
import { choicesOf, needsPasskey } from "@/components/message-view";
import { SwipeRow } from "@/components/swipe-row";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatListTime, formatTimeLeft } from "@/lib/format";
import { DEADLINE_TEXT, dayKey, deadlineTone, groupHue, groupInitial, timeLeft, type DayKey, type InboxSections } from "@/lib/inbox";
import { stripMarkdown } from "@/lib/markdown-text";
import { useI18n, type Locale, type MessageKey } from "@/lib/i18n";
import { questionStatus } from "@/lib/questions";
import type { ApiMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Mark all read (while anything is unread) and the way to Settings. */
export function InboxActions({ unread, onMarkAllRead, disabled }: { unread: number; onMarkAllRead?: () => void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="-mr-2 flex items-center">
      {unread > 0 && (
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-primary"
          aria-label={t("messages.markAllRead")}
          title={t("messages.markAllRead")}
          onClick={onMarkAllRead}
          disabled={disabled}
        >
          <CheckCheckIcon className="size-5" />
        </Button>
      )}
      <Link
        to="/me"
        aria-label={t("nav.me")}
        title={t("nav.me")}
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-11 text-primary")}
      >
        <SettingsIcon className="size-5" />
      </Link>
    </div>
  );
}

export function InboxTitle({
  unread,
  needCount,
  actions,
  ref,
}: {
  unread: number;
  needCount: number;
  actions: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  const { t } = useI18n();
  return (
    <div ref={ref} className="flex items-start justify-between gap-2">
      <div className="min-w-0 pt-1">
        <h1 className="text-[2rem] leading-tight font-bold tracking-tight">{t("nav.inbox")}</h1>
        <p className="text-sm text-muted-foreground">
          {unread > 0 ? t("messages.unread", { count: unread }) : t("messages.allRead")}
          {needCount > 0 && (
            <>
              {" · "}
              <span className="font-semibold text-primary">{t("inbox.needCount", { count: needCount })}</span>
            </>
          )}
        </p>
      </div>
      {actions}
    </div>
  );
}

/** "All" plus one chip per group; only worth showing with more than one group. */
export function GroupChips({
  groups,
  filter,
  onFilter,
}: {
  groups: string[];
  filter: string;
  onFilter?: (group: string) => void;
}) {
  const { t } = useI18n();
  if (groups.length < 2) return null;
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none]">
      {["", ...groups].map((g) => (
        <button
          key={g || "all"}
          type="button"
          aria-pressed={filter === g}
          className={cn(
            "h-9 shrink-0 rounded-full px-4 text-sm font-medium transition-colors",
            filter === g ? "bg-foreground text-background" : "bg-muted text-foreground hover:bg-muted/70"
          )}
          onClick={() => onFilter?.(g)}
        >
          {g || t("messages.all")}
        </button>
      ))}
    </div>
  );
}

/** "Needs you" first, then the rest by day. `swiped` is the one row whose actions are showing. */
export function InboxList({
  sections,
  swiped = null,
  onSwipe,
  onRead,
  onDelete,
  onOccurrence,
}: {
  sections: InboxSections;
  swiped?: string | null;
  onSwipe?: (id: string | null) => void;
  onRead?: (message: ApiMessage, read: boolean) => void;
  onDelete?: (message: ApiMessage) => void;
  onOccurrence?: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const rowProps = (message: ApiMessage) => ({
    message,
    locale,
    open: swiped === message.id,
    onOpenChange: (open: boolean) => onSwipe?.(open ? message.id : null),
    onRead: (m: ApiMessage, read: boolean) => onRead?.(m, read),
    onDelete: (m: ApiMessage) => onDelete?.(m),
    onOccurrence,
  });

  return (
    <div className="-mx-4">
      {sections.needsYou.length > 0 && (
        <section>
          <h2 className="px-4 pt-4 pb-1 text-[13px] font-semibold text-primary">{t("inbox.needsYou")}</h2>
          <ul>
            {sections.needsYou.map((message) => (
              <li key={message.id}>
                <MessageRow {...rowProps(message)} day={dayKey(message.created_at)} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {sections.days.map(({ key, messages: list }) => (
        <section key={key}>
          <h2 className="px-4 pt-4 pb-1 text-[13px] font-semibold text-muted-foreground">{t(DAY_LABELS[key])}</h2>
          <ul>
            {list.map((message) => (
              <li key={message.id}>
                <MessageRow {...rowProps(message)} day={key} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const DAY_LABELS: Record<DayKey, MessageKey> = {
  today: "inbox.today",
  yesterday: "inbox.yesterday",
  week: "inbox.week",
  earlier: "inbox.earlier",
};

/** Avatar colours by groupHue(); the default group stays neutral. */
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

function GroupAvatar({ message }: { message: ApiMessage }) {
  const [broken, setBroken] = useState(false);
  if (message.icon && !broken) {
    return (
      <img
        src={message.icon}
        alt=""
        className="size-10 shrink-0 rounded-xl bg-muted object-cover"
        onError={() => setBroken(true)}
      />
    );
  }
  const group = message.group_name || "default";
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-xl text-[15px] font-semibold text-white",
        group === "default" ? "bg-zinc-500" : GROUP_COLORS[groupHue(group)]
      )}
    >
      {groupInitial(group)}
    </span>
  );
}

export function MessageRow({
  message,
  day,
  locale,
  open,
  onOpenChange,
  onRead,
  onDelete,
  onOccurrence,
}: {
  message: ApiMessage;
  day: DayKey;
  locale: Locale;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRead: (message: ApiMessage, read: boolean) => void;
  onDelete: (message: ApiMessage) => void;
  onOccurrence?: (id: string) => void;
}) {
  const { t } = useI18n();
  const encrypted = Boolean(message.encrypted);
  // Without a title the body becomes the headline.
  const body = message.body_type === "markdown" ? stripMarkdown(message.body) : message.body;
  const headline = encrypted
    ? message.title || t("messages.encryptedTitle")
    : message.title || body || t("common.untitled");
  const preview = encrypted ? t("messages.encryptedPreview") : message.title ? body : "";
  const question = questionStatus(message);
  const left = question === "open" && message.deadline_at ? timeLeft(message.deadline_at) : null;
  const unread = !message.read;
  const choices = question === "open" ? choicesOf(message) : [];
  const passkey = question === "open" && (Boolean(message.passkey_text) || choices.some((c) => needsPasskey(message, c, false)));
  const answerHint = [...choices, ...(message.allow_text ? [t("question.reply")] : [])].join(" · ");
  const level = message.level === "timeSensitive" || message.level === "critical" ? message.level : null;
  const group = message.group_name !== "default" ? message.group_name : "";

  return (
    <SwipeRow
      open={open}
      onOpenChange={onOpenChange}
      actions={[
        {
          label: unread ? t("inbox.markRead") : t("inbox.markUnread"),
          icon: unread ? <MailOpenIcon className="size-5" /> : <MailIcon className="size-5" />,
          className: "bg-zinc-500",
          onClick: () => onRead(message, unread),
        },
        {
          label: t("common.delete"),
          icon: <Trash2Icon className="size-5" />,
          className: "bg-destructive",
          onClick: () => onDelete(message),
        },
      ]}
    >
      <Link
        to={`/messages/${message.id}`}
        draggable={false}
        className="flex gap-3 px-4 pt-3 select-none active:bg-muted/60 [-webkit-touch-callout:none]"
      >
        <GroupAvatar message={message} />
        <div className="min-w-0 flex-1 border-b pb-3">
          <div className="flex items-baseline justify-between gap-2">
            <p className={cn("flex min-w-0 items-center gap-1 truncate text-[15px]", unread ? "font-semibold" : "font-normal")}>
              {encrypted && <LockIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              <span className="truncate">{headline}</span>
            </p>
            <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground">
              {left ? (
                <span className={cn("font-semibold", DEADLINE_TEXT[deadlineTone(left)])}>
                  {formatTimeLeft(left, locale)}
                </span>
              ) : (
                <time dateTime={new Date(message.created_at).toISOString()}>
                  {formatListTime(message.created_at, locale, day)}
                </time>
              )}
              {unread && (
                <>
                  <span className="size-2.5 rounded-full bg-primary" aria-hidden />
                  <span className="sr-only">{t("inbox.markUnread")}</span>
                </>
              )}
            </span>
          </div>
          {preview && <p className="mt-0.5 line-clamp-2 text-sm break-words text-muted-foreground">{preview}</p>}
          {(question || level || group || (!encrypted && (message.source || message.severity || message.silenced))) && (
            <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {passkey && (
                <span className={TAG_QUESTION}>
                  <KeyRoundIcon className="size-3" aria-hidden />
                  {t("inbox.passkey")}
                </span>
              )}
              {question === "open" && answerHint && <span className={cn(TAG_QUESTION, "max-w-full truncate")}>{answerHint}</span>}
              {question === "answered" && (
                <span className={cn(TAG, "max-w-full truncate bg-green-500/15 text-green-700 dark:text-green-400")}>
                  {t("question.answered", { answer: message.answer ?? "" })}
                </span>
              )}
              {question === "expired" && <span className={cn(TAG, "bg-muted")}>{t("inbox.expired")}</span>}
              {level && (
                <span
                  className={cn(
                    TAG,
                    level === "critical"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                  )}
                >
                  {t(level === "critical" ? "send.level.critical" : "send.level.timeSensitive")}
                </span>
              )}
              {group && <span className="truncate">{group}</span>}
              <EventBadges message={message} />
            </div>
          )}
        </div>
      </Link>
      {onOccurrence && !encrypted && message.fingerprint && (message.aggregation?.count ?? 0) > 1 && (
        <button
          type="button"
          className="mb-2 ml-[4.75rem] flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-primary hover:bg-primary/10"
          aria-label={t("event.viewOccurrences", { count: message.aggregation!.count })}
          onClick={() => onOccurrence(message.id)}
        >
          <Layers3Icon className="size-3.5" aria-hidden />
          {t("event.repeatCount", { count: message.aggregation!.count })}
        </button>
      )}
    </SwipeRow>
  );
}

const TAG = "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold";
const TAG_QUESTION = cn(TAG, "bg-primary/10 text-primary");
