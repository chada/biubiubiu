import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { BellIcon, CheckCheckIcon, SettingsIcon, ShareIcon } from "lucide-react";
import { AccountPrompt } from "@/components/account-prompt";
import { BiuLoader, BrandGlyph } from "@/components/brand";
import { ClientCorner } from "@/components/client-corner";
import { questionStatus } from "@/components/message-view";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, apiMe } from "@/lib/api";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { formatRelative } from "@/lib/format";
import { stripMarkdown } from "@/lib/markdown-text";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { getPermissionState, isIos, isPushSupported, isStandalone } from "@/lib/push";
import type { ApiMessage, ApiMessageList } from "@/lib/types";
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
  const [groups, setGroups] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState("");
  const { t, locale } = useI18n();

  const load = useCallback(
    async (cursor?: string) => {
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
        if (filter) params.set("group", filter);
        if (cursor) params.set("cursor", cursor);
        const data = await apiMe<ApiMessageList>(`/messages?${params}`);
        setMessages((prev) => (cursor ? [...prev, ...data.messages] : data.messages));
        setGroups(data.groups);
        setUnread(data.unread);
        setNextCursor(data.nextCursor);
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

  const markAllRead = useCallback(async () => {
    try {
      const data = await apiMe<{ unread: number }>("/messages/read-all", { method: "POST" });
      setMessages((prev) => prev.map((m) => ({ ...m, read: 1 })));
      setUnread(data.unread);
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    }
  }, [setUnread, t]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">{t("nav.inbox")}</h1>
          <p className="text-xs text-muted-foreground">
            {unread > 0 ? t("messages.unread", { count: unread }) : t("messages.allRead")}
          </p>
        </div>
        <div className="-mr-2 flex items-center">
          {unread > 0 && (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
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
            className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-11")}
          >
            <SettingsIcon className="size-5" />
          </Link>
        </div>
      </div>

      {groups.length > 1 && (
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {["", ...groups].map((g) => (
            <Button
              key={g || "all"}
              variant={filter === g ? "default" : "outline"}
              className="h-11 shrink-0 rounded-full px-4"
              onClick={() => setFilter(g)}
            >
              {g || t("messages.all")}
            </Button>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {messages.length === 0 ? (
        loading ? (
          <BiuLoader label={t("common.loading")} className="justify-center py-12" />
        ) : (
          !filter && device && <EmptyInbox deviceKey={device.deviceKey} />
        )
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl ring-1 ring-foreground/10">
          {messages.map((msg) => (
            <li key={msg.id}>
              <MessageRow message={msg} time={formatRelative(msg.created_at, locale)} />
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <Button variant="outline" className="h-11 w-full" disabled={loading} onClick={() => load(nextCursor)}>
          {t("messages.loadMore")}
        </Button>
      )}
    </div>
  );
}

/** First run: an empty inbox shows how to send this device a test push. */
function EmptyInbox({ deviceKey }: { deviceKey: string }) {
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const curl = `curl ${origin}/${deviceKey}/Hello`;

  const copy = useCallback(async () => {
    await navigator.clipboard.writeText(curl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [curl]);

  return (
    <div className="space-y-3 py-12 text-center">
      <BrandGlyph className="mx-auto h-8 w-auto opacity-60" />
      <p className="text-sm text-muted-foreground">{t("messages.empty")}</p>
      <button
        type="button"
        onClick={copy}
        className="block w-full rounded-lg bg-muted p-3 text-left font-mono text-xs break-all active:opacity-70"
      >
        {curl}
      </button>
      <p className="text-xs text-muted-foreground">{copied ? t("common.copied") : t("messages.tapToCopy")}</p>
    </div>
  );
}

function MessageRow({ message, time }: { message: ApiMessage; time: string }) {
  const { t } = useI18n();
  const encrypted = Boolean(message.encrypted);
  // Without a title the body becomes the headline.
  const body = message.body_type === "markdown" ? stripMarkdown(message.body) : message.body;
  const headline = encrypted
    ? message.title || t("messages.encryptedTitle")
    : message.title || body || t("common.untitled");
  const preview = encrypted ? t("messages.encryptedPreview") : message.title ? body : "";
  const question = questionStatus(message);

  return (
    <Link to={`/messages/${message.id}`} className="flex min-h-16 gap-3 px-3 py-3 active:bg-muted hover:bg-muted/50">
      <span
        className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", message.read ? "bg-transparent" : "bg-primary")}
        aria-hidden
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex items-baseline justify-between gap-2">
          <p className={cn("truncate text-sm", message.read ? "font-normal" : "font-semibold")}>
            {encrypted ? "🔒 " : ""}
            {headline}
          </p>
          <time className="shrink-0 text-xs text-muted-foreground">{time}</time>
        </div>
        {preview && <p className="line-clamp-2 text-sm break-words text-muted-foreground">{preview}</p>}
        {(message.group_name !== "default" || question) && (
          <div className="flex flex-wrap gap-1.5">
            {question && (
              <Badge variant={question === "open" ? "default" : "secondary"} className="text-xs">
                {question === "answered"
                  ? t("question.answered", { answer: message.answer ?? "" })
                  : question === "expired"
                    ? t("question.expired")
                    : t("question.needsAnswer")}
              </Badge>
            )}
            {message.group_name !== "default" && (
              <Badge variant="outline" className="text-xs">
                {message.group_name}
              </Badge>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}
