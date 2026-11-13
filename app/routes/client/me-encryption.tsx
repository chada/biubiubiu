import { useCallback, useEffect, useState, type FormEvent } from "react";
import { SettingsGroup, SettingsPage, SettingsRow } from "@/components/settings-list";
import { useToast } from "@/components/ui/toast";
import { clearEncryptionKey, getEncryptionKey, setEncryptionKey } from "@/lib/crypto";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/me-encryption";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("settings.enc.short")} - biubiubiu` }];
}

/** The Bark-compatible AES key that decrypts end-to-end encrypted pushes on this device. */
export default function MeEncryption() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [input, setInput] = useState("");
  const { toast } = useToast();
  const { t } = useI18n();

  useEffect(() => {
    getEncryptionKey().then((key) => setConfigured(Boolean(key)));
  }, []);

  const save = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      const key = input.trim();
      const bytes = new TextEncoder().encode(key).length;
      if (bytes !== 16 && bytes !== 32) {
        toast(t("settings.enc.invalid"), { tone: "error" });
        return;
      }
      await setEncryptionKey(key);
      setConfigured(true);
      setInput("");
      toast(t("settings.enc.saved"), { tone: "success" });
    },
    [input, toast, t]
  );

  const clear = useCallback(async () => {
    if (!confirm(t("settings.enc.confirmClear"))) return;
    await clearEncryptionKey();
    setConfigured(false);
    toast(t("settings.enc.cleared"), { tone: "success" });
  }, [toast, t]);

  return (
    <SettingsPage title={t("settings.enc.short")} back={{ to: "/me", label: t("nav.me") }}>
      <SettingsGroup footer={t("settings.enc.description")}>
        <SettingsRow
          label={t("settings.enc.title")}
          value={configured === null ? "" : configured ? t("common.on") : t("common.off")}
        />
      </SettingsGroup>

      <SettingsGroup header={configured ? t("settings.enc.replace") : t("settings.enc.set")} footer={t("settings.enc.hint")}>
        <form onSubmit={save}>
          <SettingsRow label={t("settings.enc.key")}>
            <input
              type="password"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t("settings.enc.placeholder")}
              aria-label={t("settings.enc.key")}
              autoComplete="off"
              className="h-9 w-full min-w-0 bg-transparent text-right text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
            />
          </SettingsRow>
          <button
            type="submit"
            disabled={!input.trim()}
            className="flex min-h-12 w-full items-center border-t border-border/70 px-4 text-[15px] text-primary transition-colors active:bg-muted disabled:text-muted-foreground"
          >
            {t("common.save")}
          </button>
        </form>
      </SettingsGroup>

      {configured && (
        <SettingsGroup>
          <SettingsRow label={t("settings.enc.clear")} tone="destructive" onClick={clear} />
        </SettingsGroup>
      )}
    </SettingsPage>
  );
}
