import { deviceApproval } from "@/lib/device-approval";
import { useCallback, useEffect, useState } from "react";
import { CopyIcon } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { SettingsGroup, SettingsPage, SettingsRow } from "@/components/settings-list";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useToast } from "@/components/ui/toast";
import { apiMe, signOutClient } from "@/lib/api";
import { useClient } from "@/lib/client";
import { lastPushEvent, watchPushEvents } from "@/lib/push-diagnostics";
import { formatDateTime } from "@/lib/format";
import { getEncryptionKey } from "@/lib/crypto";
import { useCopy, useSendTest } from "@/lib/feedback";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { ApiMe, ApiMeAccount } from "@/lib/types";
import type { Route } from "./+types/me";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("nav.me")} - biubiubiu` }];
}

/** Selects shown as a row's value: no border, right-aligned, muted. */
const ROW_SELECT =
  "h-9 w-auto max-w-[60%] justify-end gap-1 border-0 bg-transparent px-0 text-[15px] text-muted-foreground shadow-none hover:bg-transparent dark:bg-transparent dark:hover:bg-transparent focus-visible:ring-0";

export default function Me() {
  const { device, refreshDevice, requests } = useClient();
  const [encryption, setEncryption] = useState<boolean | null>(null);
  const { toast } = useToast();
  const { t } = useI18n();
  const account = device?.account;
  const [event, setEvent] = useState<ReturnType<typeof lastPushEvent>>(null);
  useEffect(() => watchPushEvents(() => setEvent(lastPushEvent())), []);

  useEffect(() => {
    getEncryptionKey().then((key) => setEncryption(Boolean(key)));
  }, []);

  const signOut = useCallback(async () => {
    requests.invalidateAccess();
    try {
      await signOutClient();
    } catch (err) {
      toast(t.error(err, "common.actionFailed"), { tone: "error" });
    } finally {
      await refreshDevice();
    }
  }, [refreshDevice, requests, toast, t]);

  return (
    <SettingsPage title={t("nav.me")} back={{ to: "/", label: t("nav.inbox") }}>
      {account && (
        <SettingsGroup footer={account.signedIn ? undefined : t("me.account.signedOut")}>
          <AccountRow account={account} />
        </SettingsGroup>
      )}

      {device ? (
        <>
          <SettingsGroup header={t("me.device")} footer={t("me.groupsHint")}>
            <SettingsRow label={t("devices.status." + deviceApproval(device) as "devices.status.active" | "devices.status.pending" | "devices.status.disabled")} />
            <NameRow key={requests.scopeKey} device={device} />
            <SettingsRow
              label={t("groups.label")}
              value={device.groups.length ? device.groups.join(", ") : t("groups.none")}
            />
          </SettingsGroup>

          <SettingsGroup header={t("settings.notifications")} footer={t("me.mutedHint")}>
            <SettingsRow
              label={t("me.muted")}
              value={device.mutedGroups.length ? device.mutedGroups.join(", ") : t("common.none")}
              to="/me/muted"
            />
          </SettingsGroup>
        </>
      ) : (
        <SettingsGroup>
          <SettingsRow label={<span className="text-muted-foreground">{t("me.notSubscribed")}</span>} />
        </SettingsGroup>
      )}

      <SettingsGroup header={t("settings.security")}>
        {account?.signedIn && <SettingsRow label={t("passkeys.title")} to="/me/passkeys" />}
        <SettingsRow
          label={t("settings.enc.short")}
          value={encryption === null ? "" : encryption ? t("common.on") : t("common.off")}
          to="/me/encryption"
        />
      </SettingsGroup>

      <SettingsGroup header={t("settings.appearance")}>
        <SettingsRow label={t("settings.theme.title")}>
          <ThemeSwitcher className={ROW_SELECT} />
        </SettingsRow>
        <SettingsRow label={t("settings.language.title")}>
          <LanguageSwitcher className={ROW_SELECT} />
        </SettingsRow>
      </SettingsGroup>

      {event && (
        <SettingsGroup header={t("me.pushEvent")} footer={formatDateTime(event.at)}>
          <SettingsRow label={t(`me.pushEvent.${event.code}`)} />
        </SettingsGroup>
      )}

      {device && <DeveloperGroup device={device} />}

      {account?.signedIn && (
        <SettingsGroup footer={t("signin.stillReceiving")}>
          <SettingsRow label={t("me.account.signOut")} tone="destructive" onClick={signOut} className="justify-center" />
        </SettingsGroup>
      )}
    </SettingsPage>
  );
}

function AccountRow({ account }: { account: ApiMeAccount }) {
  const { t } = useI18n();
  if (!account.signedIn) return <SettingsRow label={t("me.account.title")} value={t("me.account.notSignedIn")} />;
  const name = account.name || account.email || "";
  return (
    <SettingsRow
      to="/me/account"
      className="py-3"
      label={
        <span className="flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-primary text-lg font-semibold text-primary-foreground">
            {Array.from(name)[0]?.toUpperCase() ?? "?"}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[17px] font-semibold">{name}</span>
            {account.name && account.email && (
              <span className="block truncate text-[13px] text-muted-foreground">{account.email}</span>
            )}
          </span>
        </span>
      }
    />
  );
}

/** The device name, edited in place and saved when the field loses focus. */
function NameRow({ device }: { device: ApiMe }) {
  const { setDevice, requests, handleAccessError } = useClient();
  const [name, setName] = useState(device.name);
  const { toast } = useToast();
  const { t } = useI18n();

  useEffect(() => setName(device.name), [device.name]);

  const save = useCallback(async () => {
    if (name === device.name) return;
    const intent = requests.captureAccess();
    if (!intent.current()) return;
    try {
      const data = await apiMe<{ device: ApiMe }>("", { method: "PATCH", body: JSON.stringify({ name }) });
      await intent.commit(() => {
        setDevice(data.device);
        toast(t("me.saved"), { tone: "success" });
      });
    } catch (err) {
      await intent.commit(() => {
        setName(device.name);
        if (!handleAccessError(err)) toast(t.error(err, "common.saveFailed"), { tone: "error" });
      });
    }
  }, [name, device.name, setDevice, requests, handleAccessError, toast, t]);

  return (
    <SettingsRow label={t("devices.name")}>
      <input
        value={name}
        maxLength={100}
        onChange={(e) => setName(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        placeholder={t("devices.namePlaceholder")}
        aria-label={t("devices.name")}
        className="h-9 w-full min-w-0 bg-transparent text-right text-[15px] text-foreground outline-none placeholder:text-muted-foreground focus:text-primary"
      />
    </SettingsRow>
  );
}

function DeveloperGroup({ device }: { device: ApiMe }) {
  const { send, sending } = useSendTest(device.deviceKey);
  const copy = useCopy();
  const { t } = useI18n();
  const key = device.deviceKey;

  return (
    <SettingsGroup header={t("settings.developer")} footer={t("me.curlHint")}>
      <SettingsRow label={t("me.deviceKey")} onClick={() => copy(key)}>
        <code className="truncate font-mono text-[13px]">
          {key.length > 10 ? `${key.slice(0, 4)}…${key.slice(-4)}` : key}
        </code>
        <CopyIcon className="size-4 shrink-0 text-primary" aria-label={t("common.copy")} />
      </SettingsRow>
      <SettingsRow label={t("me.curlExample")} onClick={() => copy(`curl ${window.location.origin}/${key}/Title/Body`)}>
        <CopyIcon className="size-4 shrink-0 text-primary" aria-label={t("common.copy")} />
      </SettingsRow>
      <SettingsRow
        label={sending ? t("common.loading") : t("inbox.sendTest")}
        tone="accent"
        onClick={sending ? undefined : send}
      />
    </SettingsGroup>
  );
}
