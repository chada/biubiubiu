import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { BiuLoader } from "@/components/brand";
import { EventBadges, RepeatCount } from "@/components/event-metadata";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import type { ApiMessage, ApiMessageList, EventSeverity } from "@/lib/types";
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

const SEVERITIES: EventSeverity[] = ["info", "success", "warning", "error", "critical"];

export default function Messages() {
  const { t, locale } = useI18n();
  const [params, setParams] = useSearchParams();
  const group = params.get("group") ?? "";
  const q = params.get("q") ?? "";
  const source = params.get("source") ?? "";
  const severity = params.get("severity") ?? "";
  const silenced = params.get("silenced") ?? "";
  const grouped = params.get("grouped") === "true";
  const occurrencesOf = params.get("occurrencesOf") ?? "";
  const range = params.get("range") && RANGES[params.get("range")!] ? params.get("range")! : ANY;
  const filtered = Boolean(group || q || source || severity || silenced || occurrencesOf) || range !== ANY;

  const [messages, setMessages] = useState<ApiMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [groups, setGroups] = useState<string[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  // The search box updates the URL after a pause, so typing does not fetch on every key.
  const [search, setSearch] = useState(q);
  const [sourceSearch, setSourceSearch] = useState(source);
  const latest = useRef(0);

  const fetchPage = useCallback(
    (cursor: string | null) => {
      const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
      if (group) query.set("group", group);
      if (q) query.set("q", q);
      if (range !== ANY) query.set("since", String(Date.now() - RANGES[range]!.ms));
      if (source) query.set("source", source);
      if (severity) query.set("severity", severity);
      if (silenced) query.set("silenced", silenced);
      if (grouped && !occurrencesOf) query.set("grouped", "true");
      if (occurrencesOf) query.set("occurrencesOf", occurrencesOf);
      if (cursor) query.set("cursor", cursor);
      return apiJson<ApiMessageList>(`/api/messages?${query}`);
    },
    [group, q, range, source, severity, silenced, grouped, occurrencesOf]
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
          if (name !== "occurrencesOf") next.delete("occurrencesOf");
          if (value) next.set(name, value);
          else next.delete(name);
          return next;
        },
        { replace: true }
      ),
    [setParams]
  );

  useEffect(() => setSearch(q), [q]);
  useEffect(() => setSourceSearch(source), [source]);
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === q) return;
    const timer = setTimeout(() => setParam("q", trimmed), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, q, setParam]);
  useEffect(() => {
    const trimmed = sourceSearch.trim();
    if (trimmed === source) return;
    const timer = setTimeout(() => setParam("source", trimmed), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [sourceSearch, source, setParam]);

  const clearFilters = () => {
    setSearch("");
    setSourceSearch("");
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const name of ["group", "q", "range", "source", "severity", "silenced", "occurrencesOf"]) next.delete(name);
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
    <div className="space-y-4">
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

      {occurrencesOf && (
        <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
          <Button variant="outline" size="sm" onClick={() => setParam("occurrencesOf", "")}>
            {t("common.back")}
          </Button>
          <span>{t("event.occurrences")}</span>
        </div>
      )}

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

      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          type="search"
          value={sourceSearch}
          onChange={(e) => setSourceSearch(e.target.value)}
          placeholder={t("event.sourceFilter")}
          aria-label={t("event.sourceFilter")}
        />
        <Select value={severity || ANY} onValueChange={(value) => setParam("severity", value === ANY ? "" : value ?? "")}>
          <SelectTrigger className="w-full" aria-label={t("event.severityFilter")}>
            <SelectValue>
              {(value: string) => SEVERITIES.includes(value as EventSeverity)
                ? t(`event.severity.${value as EventSeverity}`)
                : t("event.allSeverities")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t("event.allSeverities")}</SelectItem>
            {SEVERITIES.map((value) => (
              <SelectItem key={value} value={value}>{t(`event.severity.${value}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={silenced || ANY} onValueChange={(value) => setParam("silenced", value === ANY ? "" : value ?? "")}>
          <SelectTrigger className="w-full" aria-label={t("event.silencedFilter")}>
            <SelectValue>
              {(value: string) => value === "true"
                ? t("event.silencedOnly")
                : value === "false" ? t("event.notSilenced") : t("event.allSilences")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t("event.allSilences")}</SelectItem>
            <SelectItem value="true">{t("event.silencedOnly")}</SelectItem>
            <SelectItem value="false">{t("event.notSilenced")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Button
        variant={grouped ? "default" : "outline"}
        size="sm"
        aria-pressed={grouped}
        onClick={() => setParam("grouped", grouped ? "" : "true")}
      >
        {t("event.groupRepeats")}
      </Button>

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
            <div key={msg.id}>
              <Link to={`/admin/messages/${msg.id}`} className="block">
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
                  <CardContent className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <CardDescription className="min-w-0 line-clamp-2 break-all text-xs">
                      {msg.encrypted ? t("messages.encryptedPreview") : msg.body}
                    </CardDescription>
                    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:justify-end">
                      {msg.level !== "active" && <Badge variant="secondary" className="text-xs">{msg.level}</Badge>}
                      <EventBadges message={msg} />
                      <Badge variant="outline" className="text-xs">{msg.group_name}</Badge>
                    </div>
                  </CardContent>
                </Card>
              </Link>
              {grouped && !occurrencesOf && (msg.aggregation?.count ?? 0) > 1 && (
                <div className="mt-1 flex justify-end">
                  <RepeatCount message={msg} onOpen={(id) => setParam("occurrencesOf", id)} />
                </div>
              )}
            </div>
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
