import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { clearMasterKey, getMasterKey, setMasterKey } from "@/lib/api";
import { clearEncryptionKey, getEncryptionKey, setEncryptionKey } from "@/lib/crypto";
import { LanguageSwitcher } from "@/components/language-switcher";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/settings";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("nav.settings")} - biubiubiu` }];
}

function maskKey(key: string): string {
  if (key.length <= 4) return "••••";
  return `${"•".repeat(Math.max(4, key.length - 4))}${key.slice(-4)}`;
}

export default function Settings() {
  const [masterKey, setMasterKeyState] = useState<string | null>(null);
  const [masterInput, setMasterInput] = useState("");
  const [encryptionKey, setEncryptionKeyState] = useState<string>("");
  const [encryptionInput, setEncryptionInput] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    setMasterKeyState(getMasterKey());
    getEncryptionKey().then(setEncryptionKeyState);
  }, []);

  const saveMaster = useCallback(() => {
    if (!masterInput.trim()) return;
    setMasterKey(masterInput);
    setMasterKeyState(masterInput.trim());
    setMasterInput("");
    setNotice(t("settings.master.saved"));
    setError("");
  }, [masterInput, t]);

  const clearMaster = useCallback(() => {
    if (!confirm(t("settings.master.confirmClear"))) return;
    clearMasterKey();
    setMasterKeyState("");
    setNotice(t("settings.master.cleared"));
    setError("");
  }, [t]);

  const saveEncryption = useCallback(async () => {
    const key = encryptionInput.trim();
    if (key.length !== 16 && key.length !== 32) {
      setError(t("settings.enc.invalid"));
      setNotice("");
      return;
    }
    await setEncryptionKey(key);
    setEncryptionKeyState(key);
    setEncryptionInput("");
    setNotice(t("settings.enc.saved"));
    setError("");
  }, [encryptionInput, t]);

  const clearEncryption = useCallback(async () => {
    if (!confirm(t("settings.enc.confirmClear"))) return;
    await clearEncryptionKey();
    setEncryptionKeyState("");
    setNotice(t("settings.enc.cleared"));
    setError("");
  }, [t]);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://push.example.com";

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-6">
      <h1 className="text-2xl font-bold">{t("nav.settings")}</h1>

      {notice && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm">{notice}</div>
      )}
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.language.title")}</CardTitle>
          <CardDescription>{t("settings.language.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguageSwitcher />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">{t("settings.master.title")}</CardTitle>
            <Badge variant={masterKey ? "default" : "secondary"}>
              {masterKey ? t("common.configured") : t("common.notConfigured")}
            </Badge>
          </div>
          <CardDescription>{t("settings.master.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {masterKey && (
            <code className="block text-xs font-mono bg-muted p-2 rounded break-all">
              {maskKey(masterKey)}
            </code>
          )}
          <div className="flex items-center gap-2">
            <Input
              type="password"
              value={masterInput}
              onChange={(e) => setMasterInput(e.target.value)}
              placeholder={masterKey ? t("settings.master.placeholderNew") : t("settings.master.placeholder")}
            />
            <Button onClick={saveMaster} disabled={!masterInput.trim()}>
              {t("common.save")}
            </Button>
            {masterKey && (
              <Button variant="outline" onClick={clearMaster}>
                {t("common.clear")}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">{t("settings.enc.title")}</CardTitle>
            <Badge variant={encryptionKey ? "default" : "secondary"}>
              {encryptionKey ? t("common.configured") : t("common.notConfigured")}
            </Badge>
          </div>
          <CardDescription>{t("settings.enc.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              type="password"
              value={encryptionInput}
              onChange={(e) => setEncryptionInput(e.target.value)}
              placeholder={t("settings.enc.placeholder")}
            />
            <Button onClick={saveEncryption} disabled={!encryptionInput.trim()}>
              {t("common.save")}
            </Button>
            {encryptionKey && (
              <Button variant="outline" onClick={clearEncryption}>
                {t("common.clear")}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t("settings.enc.hint")}</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.api.title")}</CardTitle>
          <CardDescription>{t("settings.api.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          <code className="block break-all bg-muted p-2 rounded">
            curl -X POST {origin}/api/send -H "Authorization: Bearer &lt;MASTER_KEY&gt;" -H
            "Content-Type: application/json" -d '{`{"title":"Hi","body":"Hello"}`}'
          </code>
          <code className="block break-all bg-muted p-2 rounded">
            curl {origin}/&lt;deviceKey&gt;/Title/Body?group=vip&url=https://example.com
          </code>
          <code className="block break-all bg-muted p-2 rounded">
            curl -X POST {origin}/push -H "Content-Type: application/json" -d
            '{`{"device_key":"<deviceKey>","body":"Hello"}`}'
          </code>
          <code className="block break-all bg-muted p-2 rounded">
            curl {origin}/api/devices -H "Authorization: Bearer &lt;MASTER_KEY&gt;"
          </code>
          <p className="text-muted-foreground">{t("settings.api.mcp", { origin })}</p>
        </CardContent>
      </Card>
    </div>
  );
}
