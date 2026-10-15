import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { accountJson, changePassword, signOutClient, signOutEverywhere } from "@/lib/api";
import { useClient } from "@/lib/client";
import { formatRelative } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { ApiMeAccount, OwnDevice } from "@/lib/types";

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
      <ChangePassword report={report} />
    </>
  );
}

function SignOutButtons({ report }: { report: Report }) {
  const { refreshDevice } = useClient();
  const { t } = useI18n();

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      try {
        await action();
        await refreshDevice();
      } catch (err) {
        report(t.error(err, "common.actionFailed"), true);
      }
    },
    [refreshDevice, report, t]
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
        report(t.error(err, "common.deleteFailed"), true);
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
                      {device.pending && <Badge variant="secondary">{t("home.pendingTitle")}</Badge>}
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {device.platform ? `${device.platform} · ` : ""}
                      {device.lastSeenAt
                        ? t("me.account.lastSeen", { time: formatRelative(device.lastSeenAt, locale) })
                        : ""}
                    </span>
                  </div>
                  {/* This device is removed by turning notifications off, not from here. */}
                  {!isCurrent && (
                    <Button variant="outline" className="h-11 shrink-0 px-4" onClick={() => remove(device)}>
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
            minLength={10}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            placeholder={t("account.newPassword")}
            aria-label={t("account.newPassword")}
          />
          <p className="text-xs text-muted-foreground">{t("account.passwordHint")}</p>
          <Button type="submit" className="h-11 w-full" disabled={busy || !current || next.length < 10}>
            {t("me.account.changePassword")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
