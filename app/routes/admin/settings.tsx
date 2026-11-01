import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAdminAuth } from "@/components/auth-gate";
import { signOutAdmin } from "@/lib/api";
import { LanguageSwitcher } from "@/components/language-switcher";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { PasskeysCard } from "@/components/passkeys-card";
import { VersionCard } from "@/components/version-card";
import { SilenceSettings } from "@/components/silence-settings";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/settings";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("admin.nav.settings")} - biubiubiu` }];
}

export default function Settings() {
  const [origin, setOrigin] = useState("https://push.example.com");
  const { t } = useI18n();
  const { account } = useAdminAuth();

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const signOut = useCallback(async () => {
    await signOutAdmin().catch(() => {});
    // Reload so the dashboard locks again behind the sign-in gate.
    window.location.assign("/admin");
  }, []);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">{t("admin.nav.settings")}</h1>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.session.title")}</CardTitle>
          <CardDescription>
            {account
              ? t("settings.session.accountDescription", { email: account.email })
              : t("settings.session.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={signOut}>
            {t("settings.session.signOut")}
          </Button>
        </CardContent>
      </Card>

      <PasskeysCard scope="admin" onSignInAgain={signOut} />

      <SilenceSettings />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.api.title")}</CardTitle>
          <CardDescription>
            {t("settings.api.description")}{" "}
            <Link to="/admin/tokens" className="underline underline-offset-2">
              {t("settings.api.tokensLink")}
            </Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          <code className="block break-all bg-muted p-2 rounded">
            curl -X POST {origin}/api/send -H "Authorization: Bearer &lt;TOKEN&gt;" -H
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
            curl {origin}/api/devices -H "Authorization: Bearer &lt;TOKEN&gt;"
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("settings.theme.title")}</CardTitle>
          <CardDescription>{t("settings.theme.description")}</CardDescription>
        </CardHeader>
        <CardContent>
          <ThemeSwitcher />
        </CardContent>
      </Card>

      <VersionCard />
    </div>
  );
}
