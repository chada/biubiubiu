import { deviceApproval } from "@/lib/device-approval";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MIN_PASSWORD_LENGTH, PasswordHint } from "@/components/password-hint";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ApiError, accountJson, changePassword, signOutClient, signOutEverywhere } from "@/lib/api";
import { useClient } from "@/lib/client";
import { formatRelative } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ApiMeAccount, OwnDevice, PersonalToken } from "@/lib/types";

type Report = (message: string, failed?: boolean) => void;

/** Accounts mode, on the Me page: the signed-in account, its devices, password and sign-out. */
export function AccountCard({ account, report }: { account: ApiMeAccount; report: Report }) {
  const { t } = useI18n();

  if (!account.signedIn) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("me.account.title")}</CardTitle>
          <CardDescription>{t("me.account.signedOut")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("me.account.title")}</CardTitle>
          <CardDescription>{t("me.account.signedInAs", { email: account.email ?? "" })}</CardDescription>
        </CardHeader>
        <CardContent>
          <SignOutButtons report={report} />
        </CardContent>
      </Card>
      <MyDevices report={report} />
      <SendTokens report={report} />
      <ChangePassword report={report} />
    </>
  );
}

function SignOutButtons({ report }: { report: Report }) {
  const { refreshDevice, requests } = useClient();
  const { t } = useI18n();

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      requests.invalidateAccess();
      try {
        await action();
      } catch (err) {
        report(t.error(err, "common.actionFailed"), true);
      } finally {
        await refreshDevice();
      }
    },
    [refreshDevice, requests, report, t]
  );

  return (
    <div className="flex flex-col gap-2">
      <Button variant="outline" className="h-11 w-full" onClick={() => run(signOutClient)}>
        {t("me.account.signOut")}
      </Button>
      <Button
        variant="ghost"
        className="h-11 w-full"
        onClick={() => confirm(t("me.account.confirmSignOutEverywhere")) && run(signOutEverywhere)}
      >
        {t("me.account.signOutEverywhere")}
      </Button>
    </div>
  );
}

function MyDevices({ report }: { report: Report }) {
  const { device: current } = useClient();
  const [devices, setDevices] = useState<OwnDevice[] | null>(null);
  const { t, locale } = useI18n();

  const load = useCallback(async () => {
    try {
      setDevices((await accountJson<{ devices: OwnDevice[] }>("/devices")).devices);
    } catch (err) {
      report(t.error(err, "common.loadFailed"), true);
    }
  }, [report, t]);

  useEffect(() => {
    load();
  }, [load]);

  const remove = useCallback(
    async (device: OwnDevice) => {
      const name = device.name || t("common.unknownDevice");
      if (!confirm(t("me.account.confirmRemove", { name }))) return;
      try {
        await accountJson(`/devices/${encodeURIComponent(device.id)}`, { method: "DELETE" });
        load();
      } catch (err) {
        report(err instanceof ApiError && err.reason === "device_disabled" ? t("home.disabledHint") :
          err instanceof ApiError && err.reason === "snapshot_changed" ? t("claim.changed") : t.error(err, "common.deleteFailed"), true);
      }
    },
    [load, report, t]
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("me.account.devices")}</CardTitle>
        <CardDescription>{t("me.account.devicesHint")}</CardDescription>
      </CardHeader>
      <CardContent>
        {devices === null ? null : (
          <ul className="divide-y">
            {devices.map((device) => {
              const isCurrent = device.id === current?.id;
              return (
                <li key={device.id} className="flex min-h-14 items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{device.name || t("common.unknownDevice")}</span>
                      {isCurrent && <Badge variant="outline">{t("me.account.thisDevice")}</Badge>}
                      {deviceApproval(device) !== "active" && <Badge variant="secondary">{t(deviceApproval(device) === "disabled" ? "devices.status.disabled" : "home.pendingTitle")}</Badge>}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {device.platform ? `${device.platform} · ` : ""}
                      {device.lastSeenAt
                        ? t("me.account.lastSeen", { time: formatRelative(device.lastSeenAt, locale) })
                        : ""}
                    </span>
                    {deviceApproval(device) === "disabled" && <p className="text-xs text-muted-foreground">{t("home.disabledHint")}</p>}
                  </div>
                  {/* This device is removed by turning notifications off, not from here. */}
                  {!isCurrent && (
                    <Button variant="outline" className="h-11 shrink-0 px-4" disabled={deviceApproval(device) === "disabled"} onClick={() => remove(device)}>
                      {t("me.account.remove")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Personal tokens: send-only, and their pushes reach only this account's devices. */
function SendTokens({ report }: { report: Report }) {
  const [tokens, setTokens] = useState<PersonalToken[]>([]);
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  const { t, locale } = useI18n();

  const load = useCallback(async () => {
    try {
      setTokens((await accountJson<{ tokens: PersonalToken[] }>("/tokens")).tokens);
    } catch (err) {
      report(t.error(err, "common.loadFailed"), true);
    }
  }, [report, t]);

  useEffect(() => {
    setOrigin(window.location.origin);
    load();
  }, [load]);

  const create = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      try {
        const data = await accountJson<{ token: string }>("/tokens", {
          method: "POST",
          body: JSON.stringify({ name: name.trim() }),
        });
        setCreated(data.token);
        setCopied(false);
        setName("");
        load();
      } catch (err) {
        report(t.error(err, "tokens.createFailed"), true);
      }
    },
    [name, load, report, t]
  );

  const revoke = useCallback(
    async (token: PersonalToken) => {
      if (!confirm(t("tokens.confirmRevoke", { name: token.name }))) return;
      try {
        await accountJson(`/tokens/${encodeURIComponent(token.id)}`, { method: "DELETE" });
        load();
      } catch (err) {
        report(t.error(err, "common.actionFailed"), true);
      }
    },
    [load, report, t]
  );

  const curl = `curl -X POST ${origin}/api/send -H "Authorization: Bearer ${created ?? "<TOKEN>"}" -H "Content-Type: application/json" -d '{"title":"Hi","body":"Hello"}'`;

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      report(t.error(err, "common.actionFailed"), true);
    }
  }, [report, t]);

  const active = tokens.filter((token) => !token.revokedAt);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("me.tokens.title")}</CardTitle>
        <CardDescription>{t("me.tokens.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {created && (
          <div className="space-y-2 rounded-lg border border-green-500/50 bg-green-500/10 p-3">
            <p className="text-sm font-medium">{t("tokens.onceWarning")}</p>
            <code className="block rounded bg-muted p-2 font-mono text-xs break-all">{created}</code>
            <code className="block rounded bg-muted p-2 font-mono text-xs break-all">{curl}</code>
            <div className="flex gap-2">
              <Button variant="outline" className="h-11 flex-1" onClick={() => copy(created)}>
                {copied ? t("common.copied") : t("common.copy")}
              </Button>
              <Button variant="ghost" className="h-11" onClick={() => setCreated(null)}>
                {t("tokens.done")}
              </Button>
            </div>
          </div>
        )}
        {active.length > 0 && (
          <ul className="divide-y">
            {active.map((token) => (
              <li key={token.id} className="flex min-h-14 items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{token.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {token.lastUsedAt
                      ? t("tokens.lastUsed", { time: formatRelative(token.lastUsedAt, locale) })
                      : t("tokens.neverUsed")}
                  </div>
                </div>
                <Button variant="outline" className="h-11 shrink-0 px-4" onClick={() => revoke(token)}>
                  {t("tokens.revoke")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form className="flex gap-2" onSubmit={create}>
          <Input
            className="h-11"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("tokens.namePlaceholder")}
            aria-label={t("tokens.name")}
          />
          <Button type="submit" className="h-11 px-4" disabled={!name.trim()}>
            {t("me.tokens.create")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function ChangePassword({ report }: { report: Report }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const { t } = useI18n();

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setBusy(true);
      try {
        await changePassword(current, next);
        setCurrent("");
        setNext("");
        report(t("me.account.passwordChanged"));
      } catch (err) {
        report(t.error(err, "common.saveFailed"), true);
      }
      setBusy(false);
    },
    [current, next, report, t]
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("me.account.changePassword")}</CardTitle>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit}>
          <Input
            className="h-11"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            placeholder={t("me.account.currentPassword")}
            aria-label={t("me.account.currentPassword")}
          />
          <Input
            className="h-11"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            placeholder={t("account.newPassword")}
            aria-label={t("account.newPassword")}
          />
          <PasswordHint password={next} />
          <Button type="submit" className="h-11 w-full" disabled={busy || !current || next.length < MIN_PASSWORD_LENGTH}>
            {t("me.account.changePassword")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
