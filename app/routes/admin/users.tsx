import { useCallback, useEffect, useState } from "react";
import { BiuLoader } from "@/components/brand";
import { useAdminAuth } from "@/components/auth-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatDateTime, formatRelative } from "@/lib/format";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { AccountInvite, AccountRole, AccountUser } from "@/lib/types";
import type { Route } from "./+types/users";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.users")} - biubiubiu` }];
}

const ROLE_LABELS = { admin: "users.role.admin", user: "users.role.user" } as const;

export default function Users() {
  const [users, setUsers] = useState<AccountUser[]>([]);
  const [invites, setInvites] = useState<AccountInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AccountRole>("user");
  const [inviting, setInviting] = useState(false);
  const [created, setCreated] = useState<{
    kind: "invite" | "reset";
    email: string;
    url: string;
    code: string;
    emailed: boolean;
  } | null>(null);
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const { account } = useAdminAuth();
  const { t, locale } = useI18n();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiJson<{ users: AccountUser[]; invites: AccountInvite[] }>("/api/admin/users");
      setUsers(data.users);
      setInvites(data.invites);
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  const invite = useCallback(async () => {
    setInviting(true);
    setError("");
    setCopied("");
    try {
      const data = await apiJson<{ url: string; code: string; emailed: boolean; invite: AccountInvite }>(
        "/api/admin/invites",
        { method: "POST", body: JSON.stringify({ email: email.trim(), role }) }
      );
      setCreated({ kind: "invite", email: data.invite.email, url: data.url, code: data.code, emailed: data.emailed });
      setEmail("");
      setRole("user");
      load();
    } catch (err) {
      setError(t.error(err, "users.inviteFailed"));
    }
    setInviting(false);
  }, [email, role, load, t]);

  /** Runs an admin action after an optional confirm, then reloads. */
  const act = useCallback(
    async (confirmText: string | null, path: string, init: RequestInit) => {
      if (confirmText && !confirm(confirmText)) return;
      setError("");
      try {
        await apiJson(path, init);
        load();
      } catch (err) {
        setError(t.error(err, "common.actionFailed"));
      }
    },
    [load, t]
  );

  const reset = useCallback(
    async (user: AccountUser) => {
      if (!confirm(t("users.confirmReset", { name: user.name }))) return;
      setError("");
      setCopied("");
      try {
        const data = await apiJson<{ url: string; code: string; emailed: boolean }>(
          `/api/admin/users/${encodeURIComponent(user.id)}/reset`,
          { method: "POST" }
        );
        setCreated({ kind: "reset", email: user.email, url: data.url, code: data.code, emailed: data.emailed });
      } catch (err) {
        setError(t.error(err, "common.actionFailed"));
      }
    },
    [t]
  );

  const copy = useCallback(async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(""), 1500);
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    }
  }, [t]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("admin.nav.users")}</h1>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {t("common.refresh")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("users.description")}</p>

      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {created && (
        <Card className="border-green-500/50">
          <CardHeader>
            <CardTitle className="text-base">
              {created.kind === "invite"
                ? t("users.invited", { email: created.email })
                : t("users.resetCreated", { email: created.email })}
            </CardTitle>
            <CardDescription>
              {created.emailed ? t("users.emailed", { email: created.email }) : t("users.inviteOnce")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">{t("users.inviteLink")}</span>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded bg-muted p-2 font-mono text-xs break-all">{created.url}</code>
                <Button variant="outline" size="sm" onClick={() => copy("url", created.url)}>
                  {copied === "url" ? t("common.copied") : t("common.copy")}
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <span className="text-xs font-medium text-muted-foreground">{t("users.inviteCode")}</span>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 rounded bg-muted p-2 font-mono text-base tracking-widest">{created.code}</code>
                <Button variant="outline" size="sm" onClick={() => copy("code", created.code)}>
                  {copied === "code" ? t("common.copied") : t("common.copy")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t(created.kind === "invite" ? "users.inviteCodeHint" : "users.resetCodeHint", {
                  origin: new URL(created.url).origin,
                })}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
              {t("tokens.done")}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("users.invite")}</CardTitle>
          <CardDescription>{t("users.inviteDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              invite();
            }}
          >
            <Input
              type="email"
              className="flex-1"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("users.emailPlaceholder")}
              aria-label={t("account.email")}
            />
            <Select value={role} onValueChange={(value) => value && setRole(value as AccountRole)}>
              <SelectTrigger className="w-full sm:w-36" aria-label={t("users.roleLabel")}>
                <SelectValue>{(value: AccountRole) => t(ROLE_LABELS[value])}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="user">{t("users.role.user")}</SelectItem>
                <SelectItem value="admin">{t("users.role.admin")}</SelectItem>
              </SelectContent>
            </Select>
            <Button type="submit" disabled={inviting || !email.trim()}>
              {t("users.sendInvite")}
            </Button>
          </form>
        </CardContent>
      </Card>

      {invites.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{t("users.pending")}</h2>
          {invites.map((inv) => (
            <Card key={inv.id}>
              <CardContent className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{inv.email}</span>
                    <Badge variant="outline" className="text-xs">
                      {t(ROLE_LABELS[inv.role])}
                    </Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {t("users.expires", { time: formatDateTime(inv.expiresAt) })}
                  </span>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() =>
                    act(t("users.confirmRevokeInvite", { email: inv.email }), `/api/admin/invites/${encodeURIComponent(inv.id)}`, {
                      method: "DELETE",
                    })
                  }
                >
                  {t("tokens.revoke")}
                </Button>
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      {loading ? (
        <BiuLoader label={t("common.loading")} />
      ) : (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{t("users.accounts")}</h2>
          {users.map((user) => {
            const self = account?.email === user.email;
            const path = `/api/admin/users/${encodeURIComponent(user.id)}`;
            return (
              <Card key={user.id} className={user.banned ? "opacity-60" : undefined}>
                <CardContent className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {user.name} {self && <span className="text-muted-foreground">({t("users.you")})</span>}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">{user.email}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge variant={user.role === "admin" ? "default" : "outline"} className="text-xs">
                        {t(ROLE_LABELS[user.role])}
                      </Badge>
                      {user.banned && (
                        <Badge variant="secondary" className="text-xs">
                          {t("users.disabled")}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {t("users.devices", { count: user.deviceCount })} ·{" "}
                    {t("users.joined", { time: formatRelative(user.createdAt, locale) })}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        act(null, path, {
                          method: "PATCH",
                          body: JSON.stringify({ role: user.role === "admin" ? "user" : "admin" }),
                        })
                      }
                    >
                      {user.role === "admin" ? t("users.makeMember") : t("users.makeAdmin")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        act(user.banned ? null : t("users.confirmDisable", { name: user.name }), path, {
                          method: "PATCH",
                          body: JSON.stringify({ banned: !user.banned }),
                        })
                      }
                    >
                      {user.banned ? t("users.enable") : t("users.disable")}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => reset(user)}>
                      {t("users.resetPassword")}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="text-destructive"
                      onClick={() => act(t("users.confirmDelete", { name: user.name }), path, { method: "DELETE" })}
                    >
                      {t("common.delete")}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </section>
      )}
    </div>
  );
}
