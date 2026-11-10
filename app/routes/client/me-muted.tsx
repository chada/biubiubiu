import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SettingsGroup, SettingsPage, SettingsRow } from "@/components/settings-list";
import { useToast } from "@/components/ui/toast";
import { apiMe } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { ApiMe, ApiMessageList } from "@/lib/types";
import type { Route } from "./+types/me-muted";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("me.muted")} - biubiubiu` }];
}

/** Mute or unmute categories, picked from those the inbox has seen; typing one stays possible. */
export default function MeMuted() {
  const { device, setDevice, status, requests, revision, handleAccessError } = useClient();
  const [seen, setSeen] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const { toast } = useToast();
  const { t } = useI18n();

  useEffect(() => setInput(""), [requests.scopeKey]);

  useEffect(() => {
    setSeen([]);
    if (status !== "ready" || !device || device.pending || requests.blocked) return;
    const request = requests.read();
    let active = true;
    apiMe<ApiMessageList>("/messages?limit=1")
      .then((data) => { if (active && request.current()) setSeen(data.groups); })
      .catch((err: unknown) => { if (active && request.current()) handleAccessError(err); });
    return () => { active = false; };
  }, [device?.id, device?.pending, status, requests, revision, handleAccessError]);

  const save = useCallback(
    async (mutedGroups: string[]) => {
      const intent = requests.captureAccess();
      if (!intent.current()) return;
      try {
        const data = await apiMe<{ device: ApiMe }>("", { method: "PATCH", body: JSON.stringify({ mutedGroups }) });
        await intent.commit(() => {
          setDevice(data.device);
          toast(t("me.saved"), { tone: "success" });
        });
      } catch (err) {
        await intent.commit(() => {
          if (!handleAccessError(err)) toast(t.error(err, "common.saveFailed"), { tone: "error" });
        });
      }
    },
    [setDevice, requests, handleAccessError, toast, t]
  );

  if (!device) {
    return (
      <SettingsPage title={t("me.muted")} back={{ to: "/me", label: t("nav.me") }}>
        <p className="text-sm text-muted-foreground">{t("me.notSubscribed")}</p>
      </SettingsPage>
    );
  }

  const muted = device.mutedGroups;
  const unmuted = seen.filter((g) => !muted.includes(g));

  const add = (event: FormEvent) => {
    event.preventDefault();
    const group = input.trim();
    setInput("");
    if (group && !muted.includes(group)) save([...muted, group]);
  };

  return (
    <SettingsPage title={t("me.muted")} back={{ to: "/me", label: t("nav.me") }}>
      <SettingsGroup header={t("me.mutedNow")} footer={t("me.mutedHint")}>
        {muted.length === 0 ? (
          <SettingsRow label={<span className="text-muted-foreground">{t("me.mutedNone")}</span>} />
        ) : (
          muted.map((group) => (
            <SettingsRow
              key={group}
              label={group}
              onClick={() => save(muted.filter((g) => g !== group))}
            >
              <span className="text-destructive">{t("me.unmuteShort")}</span>
            </SettingsRow>
          ))
        )}
      </SettingsGroup>

      {unmuted.length > 0 && (
        <SettingsGroup header={t("me.seenGroups")}>
          {unmuted.map((group) => (
            <SettingsRow key={group} label={group} onClick={() => save([...muted, group])}>
              <span className="text-primary">{t("me.mute")}</span>
            </SettingsRow>
          ))}
        </SettingsGroup>
      )}

      <SettingsGroup header={t("me.muteOther")}>
        <form onSubmit={add} className="flex items-center">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("me.mutedPlaceholder")}
            aria-label={t("me.mutedPlaceholder")}
            className="h-12 min-w-0 flex-1 bg-transparent px-4 text-[15px] outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className="h-12 shrink-0 px-4 text-[15px] font-medium text-primary disabled:text-muted-foreground"
          >
            {t("me.mute")}
          </button>
        </form>
      </SettingsGroup>
    </SettingsPage>
  );
}
