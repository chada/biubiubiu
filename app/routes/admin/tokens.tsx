import { useCallback, useEffect, useState } from "react";
import { AdminHeader, AlertBanner, EmptyCard, RefreshButton } from "@/components/admin-shared";
import { BiuLoader } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import { metaTranslator, useI18n, type MessageKey } from "@/lib/i18n";
import type { ApiToken, ApiTokenScope } from "@/lib/types";
import type { Route } from "./+types/tokens";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.tokens")} - biubiubiu` }];
}

const SCOPES: Array<{ value: ApiTokenScope; label: MessageKey; hint: MessageKey }> = [
  { value: "notify", label: "tokens.scope.notify", hint: "tokens.scope.notifyHint" },
  { value: "send", label: "tokens.scope.send", hint: "tokens.scope.sendHint" },
  { value: "read", label: "tokens.scope.read", hint: "tokens.scope.readHint" },
  { value: "admin", label: "tokens.scope.admin", hint: "tokens.scope.adminHint" },
];

export default function Tokens() {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState("");
  const [scopes, setScopes] = useState<ApiTokenScope[]>(["send"]);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const { t, locale } = useI18n();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiJson<{ tokens: ApiToken[] }>("/api/admin/tokens");
      setTokens(data.tokens);
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleScope = (scope: ApiTokenScope, checked: boolean) => {
    setScopes((prev) => (checked ? [...prev, scope] : prev.filter((s) => s !== scope)));
  };

  const create = useCallback(async () => {
    setCreating(true);
    setError("");
    setCopied(false);
    try {
      const data = await apiJson<{ token: string; apiToken: ApiToken }>("/api/admin/tokens", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), scopes, expiresAt: expiry ? new Date(expiry).getTime() : undefined }),
      });
      setCreated({ name: data.apiToken.name, token: data.token });
      setName("");
      load();
    } catch (err) {
      setError(t.error(err, "tokens.createFailed"));
    }
    setCreating(false);
  }, [name, scopes, expiry, load, t]);

  const revoke = useCallback(
    async (token: ApiToken) => {
      if (!confirm(t("tokens.confirmRevoke", { name: token.name }))) return;
      setError("");
      try {
        await apiJson(`/api/admin/tokens/${encodeURIComponent(token.id)}`, { method: "DELETE" });
        load();
      } catch (err) {
        setError(t.error(err, "common.actionFailed"));
      }
    },
    [load, t]
  );

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    }
  }, [t]);

  return (
    <div className="space-y-4">
      <AdminHeader title={t("admin.nav.tokens")} actions={<RefreshButton onClick={load} disabled={loading} label={t("common.refresh")} />} />
      <p className="text-sm text-muted-foreground">{t("tokens.description")}</p>
      <AlertBanner error={error} />

      {created && (
        <Card className="border-green-500/50">
          <CardHeader>
            <CardTitle className="text-base">{t("tokens.created", { name: created.name })}</CardTitle>
            <CardDescription>{t("tokens.onceWarning")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 rounded bg-muted p-2 font-mono text-xs break-all">{created.token}</code>
              <Button variant="outline" size="sm" onClick={() => copy(created.token)}>
                {copied ? t("common.copied") : t("common.copy")}
              </Button>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
              {t("tokens.done")}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("tokens.new")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("tokens.name")}</span>
            <Input
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("tokens.namePlaceholder")}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">{t("tokens.expiry")}</span>
            <Input type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} />
          </label>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("tokens.scopes")}</legend>
            {SCOPES.map(({ value, label, hint }) => (
              <label key={value} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-primary"
                  checked={scopes.includes(value)}
                  onChange={(e) => toggleScope(value, e.target.checked)}
                />
                <span>
                  <span className="font-medium">{t(label)}</span>
                  <span className="block text-xs text-muted-foreground">{t(hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Button onClick={create} disabled={creating || !name.trim() || scopes.length === 0}>
            {t("tokens.create")}
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <BiuLoader label={t("common.loading")} />
      ) : tokens.length === 0 ? (
        <EmptyCard>{t("tokens.empty")}</EmptyCard>
      ) : (
        <div className="space-y-2">
          {tokens.map((token) => (
            <Card key={token.id} className={token.revokedAt ? "opacity-60" : undefined}>
              <CardContent className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{token.name}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    {token.scopes.map((scope) => (
                      <Badge key={scope} variant="outline" className="text-xs">
                        {scope}
                      </Badge>
                    ))}
                    {token.ownerId && (
                      <Badge variant="secondary" className="max-w-48 truncate text-xs">
                        {t("tokens.personal", { email: token.owner?.email ?? "?" })}
                      </Badge>
                    )}
                    {token.revokedAt && (
                      <Badge variant="secondary" className="text-xs">
                        {t("tokens.revoked")}
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">
                    {t("tokens.createdAt", { date: formatDateTime(token.createdAt) })} ·{" "}
                    {token.expiresAt && <>{t("tokens.expires", { date: formatDateTime(token.expiresAt) })} · </>}
                    {token.lastUsedAt
                      ? t("tokens.lastUsed", { time: formatRelative(token.lastUsedAt, locale) })
                      : t("tokens.neverUsed")}
                  </span>
                  {!token.revokedAt && (
                    <Button variant="outline" size="sm" className="shrink-0" onClick={() => revoke(token)}>
                      {t("tokens.revoke")}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
