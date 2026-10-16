import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronLeftIcon, PlusIcon, XIcon } from "lucide-react";
import { AccountCard } from "@/components/account-card";
import { LanguageSwitcher } from "@/components/language-switcher";
import { PasskeysCard } from "@/components/passkeys-card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { apiMe, signOutClient } from "@/lib/api";
import { useClient } from "@/lib/client";
import { clearEncryptionKey, getEncryptionKey, setEncryptionKey } from "@/lib/crypto";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { ApiMe } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/me";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("nav.me")} - biubiubiu` }];
}

export default function Me() {
  const { device, refreshDevice } = useClient();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { t } = useI18n();

  const report = useCallback((message: string, failed = false) => {
    setNotice(failed ? "" : message);
    setError(failed ? message : "");
  }, []);

  // Confirmations fade on their own; errors stay until the next action.
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 2500);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <div className="space-y-4">
      <Link to="/" className={cn(buttonVariants({ variant: "ghost" }), "-ml-2 h-11")}>
        <ChevronLeftIcon className="size-5" />
        {t("nav.inbox")}
      </Link>
      <h1 className="text-2xl font-bold">{t("nav.me")}</h1>

      {notice && <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm">{notice}</div>}
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {device?.account && <AccountCard account={device.account} report={report} />}
      {device?.account?.signedIn && (
        <PasskeysCard
          scope="account"
          touch
          // Enrolling needs a fresh sign-in: sign out, and the app asks to sign in again.
          onSignInAgain={() => signOutClient().finally(refreshDevice)}
        />
      )}

      {device ? (
        <>
          <DeviceCard device={device} report={report} />
          <MutedGroupsCard device={device} report={report} />
        </>
      ) : (
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">{t("me.notSubscribed")}</p>
          </CardContent>
        </Card>
      )}

      <EncryptionCard report={report} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.language.title")}</CardTitle>
          <CardDescription>{t("settings.language.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguageSwitcher className="data-[size=default]:h-11" />
        </CardContent>
      </Card>
    </div>
  );
}

type Report = (message: string, failed?: boolean) => void;

function DeviceCard({ device, report }: { device: ApiMe; report: Report }) {
  const { setDevice } = useClient();
  const [name, setName] = useState(device.name);
  const [copied, setCopied] = useState("");
  const [origin, setOrigin] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const saveName = useCallback(async () => {
    try {
      const data = await apiMe<{ device: ApiMe }>("", { method: "PATCH", body: JSON.stringify({ name }) });
      setDevice(data.device);
      report(t("me.saved"));
    } catch (err) {
      report(t.error(err, "common.saveFailed"), true);
    }
  }, [name, setDevice, report, t]);

  const copy = useCallback(async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(text);
    setTimeout(() => setCopied(""), 1500);
  }, []);

  const curl = `curl ${origin}/${device.deviceKey}/Title/Body`;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">{t("me.device")}</CardTitle>
          {device.pending && <Badge variant="secondary">{t("home.pendingTitle")}</Badge>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="block space-y-1.5">
          <span className="text-sm text-muted-foreground">{t("devices.name")}</span>
          <div className="flex gap-2">
            <Input
              className="h-11"
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("devices.namePlaceholder")}
            />
            <Button className="h-11 px-4" onClick={saveName} disabled={name === device.name}>
              {t("common.save")}
            </Button>
          </div>
        </label>

        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">{t("groups.label")}</span>
          <span className="flex flex-wrap justify-end gap-1">
            {(device.groups ?? [device.group]).filter(Boolean).map((g) => (
              <Badge key={g} variant="outline">
                {g}
              </Badge>
            ))}
            {(device.groups ?? [device.group]).filter(Boolean).length === 0 && (
              <span className="text-sm text-muted-foreground">{t("groups.none")}</span>
            )}
          </span>
        </div>

        <div className="space-y-1.5">
          <span className="text-sm text-muted-foreground">{t("me.deviceKey")}</span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-muted p-2 font-mono text-xs">{device.deviceKey}</code>
            <Button variant="outline" className="h-11 px-4" onClick={() => copy(device.deviceKey)}>
              {copied === device.deviceKey ? t("common.copied") : t("common.copy")}
            </Button>
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-sm text-muted-foreground">{t("me.curl")}</span>
          <code className="block rounded bg-muted p-2 font-mono text-xs break-all">{curl}</code>
          <Button variant="outline" className="h-11 w-full" onClick={() => copy(curl)}>
            {copied === curl ? t("common.copied") : t("common.copy")}
          </Button>
          <p className="text-xs text-muted-foreground">{t("me.curlHint")}</p>
        </div>
      </CardContent>
    </Card>
  );
}

function MutedGroupsCard({ device, report }: { device: ApiMe; report: Report }) {
  const { setDevice } = useClient();
  const [input, setInput] = useState("");
  const { t } = useI18n();

  const save = useCallback(
    async (mutedGroups: string[]) => {
      try {
        const data = await apiMe<{ device: ApiMe }>("", {
          method: "PATCH",
          body: JSON.stringify({ mutedGroups }),
        });
        setDevice(data.device);
        report(t("me.saved"));
      } catch (err) {
        report(t.error(err, "common.saveFailed"), true);
      }
    },
    [setDevice, report, t]
  );

  const add = useCallback(() => {
    const group = input.trim();
    if (!group) return;
    setInput("");
    if (!device.mutedGroups.includes(group)) save([...device.mutedGroups, group]);
  }, [input, device.mutedGroups, save]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("me.muted")}</CardTitle>
        <CardDescription>{t("me.mutedHint")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {device.mutedGroups.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("me.mutedNone")}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {device.mutedGroups.map((group) => (
              <Button
                key={group}
                variant="secondary"
                className="h-11 rounded-full pr-3 pl-4"
                aria-label={t("me.unmute", { group })}
                onClick={() => save(device.mutedGroups.filter((g) => g !== group))}
              >
                {group}
                <XIcon className="size-4" />
              </Button>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <Input
            className="h-11"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
            placeholder={t("me.mutedPlaceholder")}
            aria-label={t("me.mutedPlaceholder")}
          />
          <Button variant="outline" className="h-11 px-4" onClick={add} disabled={!input.trim()}>
            <PlusIcon className="size-4" />
            {t("me.mute")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function EncryptionCard({ report }: { report: Report }) {
  const [encryptionKey, setEncryptionKeyState] = useState("");
  const [input, setInput] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    getEncryptionKey().then(setEncryptionKeyState);
  }, []);

  const save = useCallback(async () => {
    const key = input.trim();
    if (key.length !== 16 && key.length !== 32) {
      report(t("settings.enc.invalid"), true);
      return;
    }
    await setEncryptionKey(key);
    setEncryptionKeyState(key);
    setInput("");
    report(t("settings.enc.saved"));
  }, [input, report, t]);

  const clear = useCallback(async () => {
    if (!confirm(t("settings.enc.confirmClear"))) return;
    await clearEncryptionKey();
    setEncryptionKeyState("");
    report(t("settings.enc.cleared"));
  }, [report, t]);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">{t("settings.enc.title")}</CardTitle>
          <Badge variant={encryptionKey ? "default" : "secondary"}>
            {encryptionKey ? t("common.configured") : t("common.notConfigured")}
          </Badge>
        </div>
        <CardDescription>{t("settings.enc.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex gap-2">
          <Input
            className="h-11"
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("settings.enc.placeholder")}
          />
          <Button className="h-11 px-4" onClick={save} disabled={!input.trim()}>
            {t("common.save")}
          </Button>
        </div>
        {encryptionKey && (
          <Button variant="outline" className="h-11 w-full" onClick={clear}>
            {t("common.clear")}
          </Button>
        )}
        <p className="text-xs text-muted-foreground">{t("settings.enc.hint")}</p>
      </CardContent>
    </Card>
  );
}
