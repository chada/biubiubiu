import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { BellIcon, ShareIcon, TerminalIcon } from "lucide-react";
import { AccountPrompt } from "@/components/account-prompt";
import { BiuLoader, BrandGlyph } from "@/components/brand";
import { ErrorScreen, Onboarding, PendingScreen } from "@/components/client-screens";
import { GroupChips, InboxActions, InboxList, InboxTitle } from "@/components/inbox-list";
import type { DeleteRequest } from "@/components/message-detail";
import { notificationTag } from "@/components/message-view";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { ApiError, apiMe } from "@/lib/api";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { sectionInbox } from "@/lib/inbox";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { scheduleDelete, undoDelete, usePendingDeletes } from "@/lib/deferred-deletes";
import { closeNotification, getPermissionState, isIos, isPushSupported, isStandalone } from "@/lib/push";
import type { ApiMessage, ApiMessageList } from "@/lib/types";
import { PULL_THRESHOLD, usePullToRefresh } from "@/lib/use-pull-refresh";
import { useCopy, useSendTest } from "@/lib/feedback";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/inbox";

export function meta({ matches }: Route.MetaArgs) {
  const t = metaTranslator(matches);
  return [{ title: "biubiubiu" }, { name: "description", content: t("meta.description") }];
}

const PAGE_SIZE = 50;

export default function Inbox() {
  const { status } = useClient();

  // The layout shows the launch screen while loading.
  if (status === "loading") return null;
  if (status === "unsubscribed") return <Onboarding />;
  if (status === "locked") return <AccountPrompt />;
  if (status === "pending") return <PendingScreen />;
  if (status === "error") return <ErrorScreen />;
  return <MessageList />;
}

function MessageList() {
  const { device, unread, setUnread, refreshDevice } = useClient();
  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [openQuestions, setOpenQuestions] = useState<ApiMessage[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [grouped, setGrouped] = useState(false);
  const [occurrencesOf, setOccurrencesOf] = useState("");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [swiped, setSwiped] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const titleRef = useRef<HTMLDivElement>(null);
  const latest = useRef(0);
  const { toast } = useToast();
  const { t } = useI18n();

  const load = useCallback(
    async (cursor?: string) => {
      const request = cursor ? latest.current : ++latest.current;
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (filter) params.set("group", filter);
        if (grouped && !occurrencesOf) params.set("grouped", "true");
        if (occurrencesOf) params.set("occurrencesOf", occurrencesOf);
        if (cursor) params.set("cursor", cursor);
        const openParams = new URLSearchParams(params);
        openParams.delete("cursor");
        openParams.delete("grouped");
        openParams.delete("occurrencesOf");
        openParams.set("open", "1");
        // Open questions may be older than the first page; fetch them with it.
        const [data, open] = await Promise.all([
          apiMe<ApiMessageList>(`/messages?${params}`),
          cursor || occurrencesOf ? null : apiMe<ApiMessageList>(`/messages?${openParams}`),
        ]);
        if (request !== latest.current) return;
        setMessages((prev) => (cursor ? [...prev, ...data.messages] : data.messages));
        if (open) setOpenQuestions(open.messages);
        else if (!cursor) setOpenQuestions([]);
        setGroups(data.groups);
        setUnread(data.unread);
        setNextCursor(data.nextCursor);
        setLoaded(true);
      } catch (err) {
        if (request !== latest.current) return;
        // Signed out elsewhere, or the device moved to another account: the layout locks again.
        if (err instanceof ApiError && err.reason) {
          refreshDevice();
          return;
        }
        setError(t.error(err, "common.loadFailed"));
      }
      setLoading(false);
    },
    [filter, grouped, occurrencesOf, setUnread, refreshDevice, t]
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

  // The large title gives way to a compact bar as soon as it reaches the top edge,
  // so it never sits half-hidden under the status bar's blur.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(entry.intersectionRatio < 1), {
      rootMargin: `-${topEdge() - 1}px 0px 0px 0px`,
      threshold: 1,
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pendingDeletes = usePendingDeletes();
  const sections = useMemo(() => {
    const visible = (list: ApiMessage[]) => list.filter((m) => !pendingDeletes.has(m.id));
    return sectionInbox(visible(messages), visible(openQuestions));
  }, [messages, openQuestions, pendingDeletes]);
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
      // The row hides now; the server hears about it once Undo has expired.
      scheduleDelete(
        message.id,
        () =>
          apiMe<{ unread: number }>(`/messages/${encodeURIComponent(message.id)}`, { method: "DELETE" })
            .then((data) => {
              setUnread(data.unread);
              closeNotification(notificationTag(message));
              void load();
              return true;
            })
            // The row comes back, so the user can see it wasn't removed.
            .catch(() => {
              toast(t("common.deleteFailed"), { tone: "error" });
              return false;
            }),
        UNDO_MS
      );
      toast(t("inbox.deleted"), {
        duration: UNDO_MS,
        action: { label: t("common.undo"), onClick: () => undoDelete(message.id) },
      });
    },
    [load, setUnread, toast, t]
  );

  // Delete from the message screen lands here, so it gets the same Undo.
  const location = useLocation();
  const navigate = useNavigate();
  const handledDelete = useRef<string | null>(null);
  useEffect(() => {
    const deleted = (location.state as Partial<DeleteRequest> | null)?.deleted;
    if (!deleted || handledDelete.current === deleted.id) return;
    handledDelete.current = deleted.id;
    navigate(location.pathname, { replace: true, state: null });
    remove(deleted);
  }, [location.state, location.pathname, navigate, remove]);

  const needCount = sections.needsYou.length;
  const empty = sections.needsYou.length === 0 && sections.days.length === 0;
  const actions = <InboxActions unread={unread} onMarkAllRead={markAllRead} />;

  return (
    <div className="pb-4">
      <PullIndicator pull={pull} refreshing={refreshing} />

      <InboxTitle ref={titleRef} unread={unread} needCount={needCount} actions={actions} />

      {/* Sticky: the group chips, plus a compact title bar once the large title is gone. */}
      <div
        className={cn(
          "sticky top-0 z-20 -mx-4 px-4 transition-colors",
          scrolled && "border-b bg-background/85 backdrop-blur-lg supports-[backdrop-filter]:bg-background/70"
        )}
        style={scrolled ? { paddingTop: "var(--top-edge)" } : undefined}
      >
        {scrolled && (
          <div className="relative flex h-11 items-center justify-center">
            <span className="font-semibold">{t("nav.inbox")}</span>
            <div className="absolute right-0">{actions}</div>
          </div>
        )}
        <GroupChips groups={groups} filter={filter} onFilter={(group) => { setOccurrencesOf(""); setFilter(group); }} />
        <div className="flex flex-wrap items-center gap-2 pb-3">
          {occurrencesOf && (
            <Button variant="ghost" size="sm" className="text-primary" onClick={() => setOccurrencesOf("")}>
              {t("common.back")}
            </Button>
          )}
          {occurrencesOf && <span className="text-xs text-muted-foreground">{t("event.occurrences")}</span>}
          <Button
            variant={grouped ? "default" : "outline"}
            size="sm"
            aria-pressed={grouped}
            onClick={() => { setOccurrencesOf(""); setGrouped((value) => !value); }}
          >
            {t("event.groupRepeats")}
          </Button>
        </div>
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
        filter || occurrencesOf ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{occurrencesOf ? t("messages.noMatch") : t("inbox.noneInGroup")}</p>
        ) : (
          device && <EmptyInbox deviceKey={device.deviceKey} />
        )
      ) : (
        <InboxList
          sections={sections}
          swiped={swiped}
          onSwipe={setSwiped}
          onRead={setRead}
          onDelete={remove}
          onOccurrence={grouped && !occurrencesOf ? (id) => {
            setSwiped(null);
            setMessages([]);
            setOpenQuestions([]);
            setLoaded(false);
            setNextCursor(null);
            setOccurrencesOf(id);
            window.scrollTo({ top: 0, behavior: "smooth" });
          } : undefined}
        />
      )}

      {nextCursor && (
        <Button variant="outline" className="mt-4 h-11 w-full" disabled={loading} onClick={() => load(nextCursor)}>
          {loading ? <BiuLoader label={t("common.loading")} /> : t("messages.loadMore")}
        </Button>
      )}
    </div>
  );
}

/** `--top-edge` in pixels; rootMargin can't read CSS variables or `env()` itself. */
function topEdge(): number {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;top:0;height:var(--top-edge);visibility:hidden";
  document.body.appendChild(probe);
  const inset = probe.offsetHeight;
  probe.remove();
  return inset;
}

/** How long Undo stays offered before a delete is sent. */
const UNDO_MS = 5000;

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
  const { send, sending } = useSendTest(deviceKey);
  const copy = useCopy();
  const { t } = useI18n();

  return (
    <div className="flex flex-col items-center px-4 pt-20 pb-8 text-center">
      <BrandGlyph className="h-12 w-auto" />
      <h2 className="mt-5 text-lg font-semibold">{t("inbox.emptyTitle")}</h2>
      <p className="mt-1.5 max-w-xs text-sm text-muted-foreground">{t("inbox.emptyBody")}</p>
      <Button className="mt-6 h-12 w-full max-w-xs rounded-xl text-base" disabled={sending} onClick={send}>
        {t("inbox.sendTest")}
      </Button>
      <Button
        variant="ghost"
        className="mt-2 h-11 text-primary"
        onClick={() => copy(`curl ${window.location.origin}/${deviceKey}/Hello`)}
      >
        <TerminalIcon className="size-4" />
        {t("inbox.copyCurl")}
      </Button>
    </div>
  );
}
