import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { clearMasterKey, getMasterKey, setMasterKey } from "@/lib/api";
import { LanguageSwitcher } from "@/components/language-switcher";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/settings";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.settings")} - biubiubiu` }];
}

function maskKey(key: string): string {
  if (key.length <= 4) return "••••";
  return `${"•".repeat(Math.max(4, key.length - 4))}${key.slice(-4)}`;
}

export default function Settings() {
  const [masterKey, setMasterKeyState] = useState<string | null>(null);
  const [masterInput, setMasterInput] = useState("");
  const [notice, setNotice] = useState("");
  const [origin, setOrigin] = useState("https://push.example.com");
  const { t } = useI18n();

  useEffect(() => {
    setMasterKeyState(getMasterKey());
    setOrigin(window.location.origin);
  }, []);

  const saveMaster = useCallback(() => {
    if (!masterInput.trim()) return;
    setMasterKey(masterInput);
    setMasterKeyState(masterInput.trim());
    setMasterInput("");
    setNotice(t("settings.master.saved"));
  }, [masterInput, t]);

  const clearMaster = useCallback(() => {
    if (!confirm(t("settings.master.confirmClear"))) return;
    clearMasterKey();
    // Reload so the dashboard locks again behind the master key gate.
    window.location.assign("/admin");
  }, [t]);

  return (
    <div className="max-w-3xl mx-auto p-4 md:p-8 space-y-6">
      <h1 className="text-2xl font-bold">{t("admin.nav.settings")}</h1>

      {notice && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm">{notice}</div>
      )}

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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.language.title")}</CardTitle>
          <CardDescription>{t("settings.language.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <LanguageSwitcher />
        </CardContent>
      </Card>
    </div>
  );
}
