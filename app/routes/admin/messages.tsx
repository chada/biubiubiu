import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import type { ApiMessage } from "@/lib/types";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { Route } from "./+types/messages";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.messages")} - biubiubiu` }];
}

const PAGE_SIZE = 30;
const SEARCH_DELAY_MS = 300;

/** Select value for "any time"; never a range key. */
const ANY = "__any";

const RANGES: Record<string, { ms: number; label: MessageKey }> = {
  "24h": { ms: 24 * 3600_000, label: "activity.filter.last24h" },
  "7d": { ms: 7 * 24 * 3600_000, label: "activity.filter.last7d" },
  "30d": { ms: 30 * 24 * 3600_000, label: "activity.filter.last30d" },
};

interface MessageList {
  messages: ApiMessage[];
  nextCursor: string | null;
  groups: string[];
  unread: number;
}

export default function Messages() {
  const { t, locale } = useI18n();
  const [params, setParams] = useSearchParams();
  const group = params.get("group") ?? "";
  const q = params.get("q") ?? "";
  const range = params.get("range") && RANGES[params.get("range")!] ? params.get("range")! : ANY;
  const filtered = group !== "" || q !== "" || range !== ANY;

  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [groups, setGroups] = useState<string[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  // The search box updates the URL after a pause, so typing does not fetch on every key.
  const [search, setSearch] = useState(q);
  const latest = useRef(0);

  const fetchPage = useCallback(
    (cursor: string | null) => {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (group) query.set("group", group);
      if (q) query.set("q", q);
      if (range !== ANY) query.set("since", String(Date.now() - RANGES[range]!.ms));
      if (cursor) query.set("cursor", cursor);
      return apiJson<MessageList>(`/api/messages?${query}`);
    },
    [group, q, range]
  );

  const load = useCallback(async () => {
    const request = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const data = await fetchPage(null);
      if (request !== latest.current) return;
      setMessages(data.messages);
      setNextCursor(data.nextCursor);
      setGroups(data.groups);
      setUnread(data.unread);
    } catch (err) {
      if (request === latest.current) setError(t.error(err, "common.loadFailed"));
    }
    if (request === latest.current) setLoading(false);
  }, [fetchPage, t]);

  useEffect(() => {
    load();
  }, [load]);

  const loadMore = async () => {
    if (!nextCursor) return;
    const request = latest.current;
    setLoadingMore(true);
    try {
      const data = await fetchPage(nextCursor);
      // A filter change meanwhile started a new list; this page belongs to the old one.
      if (request !== latest.current) return;
      setMessages((prev) => [...prev, ...data.messages]);
      setNextCursor(data.nextCursor);
      setUnread(data.unread);
    } catch (err) {
      if (request === latest.current) setError(t.error(err, "common.loadFailed"));
    } finally {
      // Also on the early return above, or the new list's button would stay disabled.
      setLoadingMore(false);
    }
  };

  const setParam = useCallback(
    (name: string, value: string) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (value) next.set(name, value);
          else next.delete(name);
          return next;
        },
        { replace: true }
      ),
    [setParams]
  );

  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === q) return;
    const timer = setTimeout(() => setParam("q", trimmed), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, q, setParam]);

  const clearFilters = () => {
    setSearch("");
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const name of ["group", "q", "range"]) next.delete(name);
        return next;
      },
      { replace: true }
    );
  };

  const markAllRead = useCallback(async () => {
    try {
      await apiJson("/api/messages/read-all", { method: "POST" });
      setMessages((prev) => prev.map((m) => ({ ...m, read: 1 })));
      setUnread(0);
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    }
  }, [t]);

  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">
          {t("admin.nav.messages")}
          {unread > 0 && (
            <Badge className="ml-2" variant="destructive">
              {t("messages.unread", { count: unread })}
            </Badge>
          )}
        </h1>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            {t("common.refresh")}
          </Button>
          <Button variant="outline" size="sm" onClick={markAllRead} disabled={unread === 0}>
            {t("messages.markAllRead")}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("messages.search")}
          aria-label={t("messages.search")}
          className="sm:flex-1"
        />
        <Select value={range} onValueChange={(value) => value && setParam("range", value === ANY ? "" : value)}>
          <SelectTrigger className="w-full sm:w-44" aria-label={t("activity.filter.time")}>
            <SelectValue>
              {(value: string) => (RANGES[value] ? t(RANGES[value].label) : t("activity.filter.anyTime"))}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t("activity.filter.anyTime")}</SelectItem>
            {Object.entries(RANGES).map(([value, r]) => (
              <SelectItem key={value} value={value}>
                {t(r.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {["", ...groups].map((g) => (
          <Button
            key={g || "all"}
            variant={group === g ? "default" : "outline"}
            size="sm"
            className="shrink-0"
            onClick={() => setParam("group", g)}
          >
            {g || t("messages.all")}
          </Button>
        ))}
        {filtered && (
          <Button variant="ghost" size="sm" className="shrink-0" onClick={clearFilters}>
            {t("messages.clearFilters")}
          </Button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {loading && messages.length === 0 ? (
        <BiuLoader label={t("common.loading")} />
      ) : messages.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-muted-foreground">
            {filtered ? t("messages.noMatch") : t("messages.empty")}
          </CardContent>
        </Card>
      ) : (
        <div className={`space-y-2 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {messages.map((msg) => (
            <Link key={msg.id} to={`/admin/messages/${msg.id}`} className="block">
              <Card
                size="sm"
                className={`transition-colors hover:bg-muted/50 ${msg.read ? "" : "border-primary/40"}`}
              >
                <CardHeader className="pb-1">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-sm truncate">
                      {!msg.read && <span className="mr-1.5 inline-block size-2 rounded-full bg-primary align-middle" />}
                      {msg.encrypted ? "🔒 " : ""}
                      {msg.title || (msg.encrypted ? t("messages.encryptedTitle") : t("common.untitled"))}
                    </CardTitle>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {formatRelative(msg.created_at, locale)}
                    </span>
                  </div>
                  {msg.subtitle && <CardDescription className="text-xs">{msg.subtitle}</CardDescription>}
                </CardHeader>
                <CardContent className="flex items-end justify-between gap-3">
                  <CardDescription className="line-clamp-2 break-all text-xs">
                    {msg.encrypted ? t("messages.encryptedPreview") : msg.body}
                  </CardDescription>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {msg.level !== "active" && (
                      <Badge variant="secondary" className="text-xs">
                        {msg.level}
                      </Badge>
                    )}
                    <Badge variant="outline" className="text-xs">
                      {msg.group_name}
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore || loading}>
                {loadingMore ? t("common.loading") : t("messages.loadMore")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
