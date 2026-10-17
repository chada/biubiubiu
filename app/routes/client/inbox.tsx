import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  BellIcon,
  CheckCheckIcon,
  KeyRoundIcon,
  LockIcon,
  MailIcon,
  MailOpenIcon,
  SettingsIcon,
  ShareIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { AccountPrompt } from "@/components/account-prompt";
import { BiuLoader, BrandGlyph } from "@/components/brand";
import { ClientCorner } from "@/components/client-corner";
import { choicesOf, needsPasskey, notificationTag } from "@/components/message-view";
import { SwipeRow } from "@/components/swipe-row";
import { Button, buttonVariants } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ApiError, apiMe } from "@/lib/api";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { formatListTime, formatTimeLeft } from "@/lib/format";
import { dayKey, groupHue, groupInitial, sectionInbox, timeLeft, type DayKey } from "@/lib/inbox";
import { stripMarkdown } from "@/lib/markdown-text";
import { metaTranslator, useI18n, type Locale, type MessageKey } from "@/lib/i18n";
import { closeNotification, getPermissionState, isIos, isPushSupported, isStandalone } from "@/lib/push";
import { questionStatus } from "@/lib/questions";
import type { ApiMessage, ApiMessageList } from "@/lib/types";
import { PULL_THRESHOLD, usePullToRefresh } from "@/lib/use-pull-refresh";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/inbox";

export function meta({ matches }: Route.MetaArgs) {
  const t = metaTranslator(matches);
  return [{ title: "biubiubiu" }, { name: "description", content: t("meta.description") }];
}

const PAGE_SIZE = 50;

export default function Inbox() {
  const { status, error, refreshDevice } = useClient();
  const { t } = useI18n();

  // The layout shows the launch screen while loading.
  if (status === "loading") return null;
  if (status === "unsubscribed") return <Onboarding />;
  if (status === "locked") return <AccountPrompt />;
  if (status === "pending") {
    return (
      <div className="flex flex-col justify-between gap-6" style={FULL_HEIGHT}>
        <div className="space-y-3 text-center">
          <ClientCorner />
          <BellIcon className="mx-auto size-10 text-muted-foreground" />
          <h1 className="text-xl font-semibold">{t("home.pendingTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("home.pendingHint")}</p>
        </div>
        <Button size="lg" variant="outline" className="h-12 w-full text-base" onClick={() => refreshDevice()}>
          {t("home.checkAgain")}
        </Button>
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="flex flex-col justify-between gap-6" style={FULL_HEIGHT}>
        <div>
          <ClientCorner />
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        </div>
        <Button size="lg" className="h-12 w-full text-base" onClick={() => refreshDevice()}>
          {t("common.retry")}
        </Button>
      </div>
    );
  }
  return <MessageList />;
}


function Onboarding() {
  const { subscribe } = useClient();
  const [env, setEnv] = useState<{ supported: boolean; iosHint: boolean; denied: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    setEnv({
      supported: isPushSupported(),
      // Only iOS needs the app on the Home Screen before it can subscribe.
      iosHint: isIos() && !isStandalone(),
      denied: getPermissionState() === "denied",
    });
  }, []);

  const enable = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      await subscribe();
    } catch (err) {
      setError(t.error(err, "home.subscribeFailed"));
      if (getPermissionState() === "denied") setEnv((prev) => prev && { ...prev, denied: true });
    }
    setBusy(false);
  }, [subscribe, t]);

  if (!env) return null;

  return (
    <div className="flex flex-col justify-between gap-6" style={FULL_HEIGHT}>
      <div className="space-y-3 text-center">
        <ClientCorner />
        <BrandGlyph className="mx-auto h-12 w-auto" />
        <h1 className="text-2xl font-bold">biubiubiu</h1>
        <p className="text-sm text-muted-foreground">{t("home.tagline")}</p>
      </div>

      <div className="space-y-3">
        {env.iosHint && (
          <div className="flex gap-3 rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
            <ShareIcon className="mt-0.5 size-5 shrink-0" />
            <div>
              <p className="font-medium">{t("home.iosTitle")}</p>
              <p>{t("home.iosHint")}</p>
            </div>
          </div>
        )}
        {!env.supported && !env.iosHint && (
          <p className="text-center text-sm text-muted-foreground">{t("home.unsupported")}</p>
        )}
        {env.denied && <p className="text-center text-sm text-muted-foreground">{t("home.permissionHint")}</p>}
        {error && (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
        <Button
          size="lg"
          className="h-14 w-full text-base"
          disabled={busy || !env.supported || env.denied}
          onClick={enable}
        >
          {busy ? t("home.subscribing") : env.denied ? t("home.permissionDenied") : t("home.enable")}
        </Button>
      </div>
    </div>
  );
}

function MessageList() {
  const { device, unread, setUnread, refreshDevice } = useClient();
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [openQuestions, setOpenQuestions] = useState<ApiMessage[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [swiped, setSwiped] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const titleRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();
  const { t, locale } = useI18n();

  const load = useCallback(
    async (cursor?: string) => {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (filter) params.set("group", filter);
        if (cursor) params.set("cursor", cursor);
        const openParams = new URLSearchParams(params);
        openParams.delete("cursor");
        openParams.set("open", "1");
        // Open questions may be older than the first page; fetch them with it.
        const [data, open] = await Promise.all([
          apiMe<ApiMessageList>(`/messages?${params}`),
          cursor ? null : apiMe<ApiMessageList>(`/messages?${openParams}`),
        ]);
        setMessages((prev) => (cursor ? [...prev, ...data.messages] : data.messages));
        if (open) setOpenQuestions(open.messages);
        setGroups(data.groups);
        setUnread(data.unread);
        setNextCursor(data.nextCursor);
        setLoaded(true);
      } catch (err) {
        // Signed out elsewhere, or the device moved to another account: the layout locks again.
        if (err instanceof ApiError && err.reason) {
          refreshDevice();
          return;
        }
        setError(t.error(err, "common.loadFailed"));
      }
      setLoading(false);
    },
    [filter, setUnread, refreshDevice, t]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Reload when the app returns to the foreground, or when a push arrives while it is open.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    const onPush = (event: MessageEvent) => {
      if (event.data?.type === "pushed") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    navigator.serviceWorker?.addEventListener("message", onPush);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      navigator.serviceWorker?.removeEventListener("message", onPush);
    };
  }, [load]);

  const { pull, refreshing } = usePullToRefresh(() => load());

  // The large title gives way to a compact bar once it scrolls out of view.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const deletions = useDeferredDeletes(setUnread);
  const sections = useMemo(() => {
    const visible = (list: ApiMessage[]) => list.filter((m) => !deletions.pending.has(m.id));
    return sectionInbox(visible(messages), visible(openQuestions));
  }, [messages, openQuestions, deletions.pending]);
  // Re-render on the minute so countdowns stay current and expired questions leave "Needs you".
  useTick(sections.needsYou.some((m) => m.deadline_at) ? 30_000 : null);

  const markAllRead = useCallback(async () => {
    try {
      const data = await apiMe<{ unread: number }>("/messages/read-all", { method: "POST" });
      setMessages((prev) => prev.map((m) => ({ ...m, read: 1 })));
      setOpenQuestions((prev) => prev.map((m) => ({ ...m, read: 1 })));
      setUnread(data.unread);
    } catch (err) {
      toast(t.error(err, "common.actionFailed"), { tone: "error" });
    }
  }, [setUnread, toast, t]);

  const setRead = useCallback(
    async (message: ApiMessage, read: boolean) => {
      try {
        const data = await apiMe<{ unread: number }>(
          `/messages/${encodeURIComponent(message.id)}/${read ? "read" : "unread"}`,
          { method: "POST" }
        );
        const update = (list: ApiMessage[]) => list.map((m) => (m.id === message.id ? { ...m, read: read ? 1 : 0 } : m));
        setMessages(update);
        setOpenQuestions(update);
        setUnread(data.unread);
      } catch (err) {
        toast(t.error(err, "common.actionFailed"), { tone: "error" });
      }
    },
    [setUnread, toast, t]
  );

  const remove = useCallback(
    (message: ApiMessage) => {
      deletions.schedule(message, () => toast(t("common.deleteFailed"), { tone: "error" }));
      toast(t("inbox.deleted"), {
        duration: UNDO_MS,
        action: { label: t("common.undo"), onClick: () => deletions.undo(message.id) },
      });
    },
    [deletions, toast, t]
  );

  const needCount = sections.needsYou.length;
  const empty = sections.needsYou.length === 0 && sections.days.length === 0;
  const actions = (
    <div className="-mr-2 flex items-center">
      {unread > 0 && (
        <Button
          variant="ghost"
          size="icon"
          className="size-11 text-primary"
          aria-label={t("messages.markAllRead")}
          title={t("messages.markAllRead")}
          onClick={markAllRead}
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

  const rowProps = (message: ApiMessage) => ({
    message,
    open: swiped === message.id,
    onOpenChange: (open: boolean) => setSwiped(open ? message.id : null),
    onRead: setRead,
    onDelete: remove,
  });

  return (
    <div className="pb-4">
      <PullIndicator pull={pull} refreshing={refreshing} />

      <div ref={titleRef} className="flex items-start justify-between gap-2">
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

      {/* Sticky: the group chips, plus a compact title bar once the large title is gone. */}
      <div
        className={cn(
          "sticky top-0 z-20 -mx-4 px-4 transition-colors",
          scrolled && "border-b bg-background/85 backdrop-blur-lg supports-[backdrop-filter]:bg-background/70"
        )}
        style={scrolled ? { paddingTop: "env(safe-area-inset-top)" } : undefined}
      >
        {scrolled && (
          <div className="relative flex h-11 items-center justify-center">
            <span className="font-semibold">{t("nav.inbox")}</span>
            <div className="absolute right-0">{actions}</div>
          </div>
        )}
        {groups.length > 1 && (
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
                onClick={() => setFilter(g)}
              >
                {g || t("messages.all")}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
          <span>{error}</span>
          <Button variant="ghost" className="h-9 text-destructive" onClick={() => load()}>
            {t("common.retry")}
          </Button>
        </div>
      )}

      {!loaded && loading ? (
        <SkeletonRows />
      ) : empty ? (
        filter ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t("inbox.noneInGroup")}</p>
        ) : (
          device && <EmptyInbox deviceKey={device.deviceKey} />
        )
      ) : (
        <div className="-mx-4">
          {sections.needsYou.length > 0 && (
            <section>
              <h2 className="px-4 pt-4 pb-1 text-[13px] font-semibold text-primary">{t("inbox.needsYou")}</h2>
              <ul>
                {sections.needsYou.map((message) => (
                  <li key={message.id}>
                    <MessageRow {...rowProps(message)} day={dayKey(message.created_at)} locale={locale} />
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
                    <MessageRow {...rowProps(message)} day={key} locale={locale} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {nextCursor && (
        <Button variant="outline" className="mt-4 h-11 w-full" disabled={loading} onClick={() => load(nextCursor)}>
          {loading ? <BiuLoader label={t("common.loading")} /> : t("messages.loadMore")}
        </Button>
      )}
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

/** How long Undo stays offered before a delete is sent. */
const UNDO_MS = 5000;

/**
 * Deletes that wait for the Undo window: the row disappears at once, the server call runs
 * when the window closes (or right away when the inbox unmounts).
 */
function useDeferredDeletes(setUnread: (unread: number) => void) {
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; commit: () => void }>());

  const drop = useCallback((id: string) => {
    timers.current.delete(id);
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const schedule = useCallback(
    (message: ApiMessage, onFail: () => void) => {
      const commit = () => {
        timers.current.delete(message.id);
        apiMe<{ unread: number }>(`/messages/${encodeURIComponent(message.id)}`, { method: "DELETE" })
          .then((data) => {
            setUnread(data.unread);
            closeNotification(notificationTag(message));
          })
          // The row comes back so the user can see it wasn't removed.
          .catch(() => {
            drop(message.id);
            onFail();
          });
      };
      timers.current.set(message.id, { timer: setTimeout(commit, UNDO_MS), commit });
      setPending((prev) => new Set(prev).add(message.id));
    },
    [drop, setUnread]
  );

  const undo = useCallback(
    (id: string) => {
      const entry = timers.current.get(id);
      if (!entry) return;
      clearTimeout(entry.timer);
      drop(id);
    },
    [drop]
  );

  // Leaving the inbox sends what is still waiting.
  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const { timer, commit } of [...map.values()]) {
        clearTimeout(timer);
        commit();
      }
    };
  }, []);

  return useMemo(() => ({ pending, schedule, undo }), [pending, schedule, undo]);
}

/** Re-renders every `ms` milliseconds while `ms` is set. */
function useTick(ms: number | null) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!ms) return;
    const timer = setInterval(() => setTick(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
}

function PullIndicator({ pull, refreshing }: { pull: number; refreshing: boolean }) {
  const { t } = useI18n();
  if (pull === 0 && !refreshing) return null;
  return (
    <div
      className="flex items-end justify-center overflow-hidden"
      style={{ height: pull }}
      role={refreshing ? "status" : undefined}
      aria-label={refreshing ? t("inbox.refreshing") : undefined}
    >
      <BrandGlyph
        animated={refreshing}
        className="mb-3 h-5 w-auto"
        style={{ opacity: refreshing ? 1 : Math.min(1, pull / PULL_THRESHOLD) }}
      />
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="-mx-4 pt-4" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex gap-3 px-4 py-3">
          <div className="size-10 shrink-0 animate-pulse rounded-xl bg-muted" />
          <div className="flex-1 space-y-2 pt-1">
            <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
            <div className="h-3 w-full animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** First run: an empty inbox offers a one-tap test push to this device. */
function EmptyInbox({ deviceKey }: { deviceKey: string }) {
  const [sending, setSending] = useState(false);
  const { toast } = useToast();
  const { t } = useI18n();

  const sendTest = useCallback(async () => {
    setSending(true);
    try {
      const res = await fetch(
        `/${encodeURIComponent(deviceKey)}/${encodeURIComponent(t("inbox.testTitle"))}/${encodeURIComponent(t("inbox.testBody"))}`
      );
      // Bark-style reply: HTTP 200 even when the push service refused the delivery.
      const body = (await res.json().catch(() => null)) as { data?: { sent?: number } } | null;
      if (res.ok && body?.data?.sent) toast(t("inbox.testSent"), { tone: "success" });
      else toast(t("inbox.testFailed"), { tone: "error" });
    } catch (err) {
      toast(t.error(err, "common.actionFailed"), { tone: "error" });
    }
    setSending(false);
  }, [deviceKey, toast, t]);

  const copyCurl = useCallback(async () => {
    await navigator.clipboard.writeText(`curl ${window.location.origin}/${deviceKey}/Hello`);
    toast(t("common.copied"), { tone: "success" });
  }, [deviceKey, toast, t]);

  return (
    <div className="flex flex-col items-center px-4 pt-20 pb-8 text-center">
      <BrandGlyph className="h-12 w-auto" />
      <h2 className="mt-5 text-lg font-semibold">{t("inbox.emptyTitle")}</h2>
      <p className="mt-1.5 max-w-xs text-sm text-muted-foreground">{t("inbox.emptyBody")}</p>
      <Button className="mt-6 h-12 w-full max-w-xs rounded-xl text-base" disabled={sending} onClick={sendTest}>
        {t("inbox.sendTest")}
      </Button>
      <Button variant="ghost" className="mt-2 h-11 text-primary" onClick={copyCurl}>
        <TerminalIcon className="size-4" />
        {t("inbox.copyCurl")}
      </Button>
    </div>
  );
}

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

function MessageRow({
  message,
  day,
  locale,
  open,
  onOpenChange,
  onRead,
  onDelete,
}: {
  message: ApiMessage;
  day: DayKey;
  locale: Locale;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRead: (message: ApiMessage, read: boolean) => void;
  onDelete: (message: ApiMessage) => void;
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
                <span className={cn("font-semibold", left.urgent ? "text-destructive" : "text-amber-600 dark:text-amber-400")}>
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
          {(question || level || group) && (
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
            </div>
          )}
        </div>
      </Link>
    </SwipeRow>
  );
}

const TAG = "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold";
const TAG_QUESTION = cn(TAG, "bg-primary/10 text-primary");
