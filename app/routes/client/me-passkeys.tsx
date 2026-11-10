import { PasskeysCard } from "@/components/passkeys-card";
import { SettingsPage } from "@/components/settings-list";
import { signOutClient } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/me-passkeys";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("passkeys.title")} - biubiubiu` }];
}

export default function MePasskeys() {
  const { device, refreshDevice, requests } = useClient();
  const { t } = useI18n();

  return (
    <SettingsPage title={t("passkeys.title")} back={{ to: "/me", label: t("nav.me") }}>
      {device?.account?.signedIn ? (
        <PasskeysCard
          key={requests.scopeKey}
          scope="account"
          touch
          // Enrolling needs a fresh sign-in: sign out, and the app asks to sign in again.
          onSignInAgain={() => {
            requests.invalidateAccess();
            return signOutClient().finally(refreshDevice);
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t("me.account.signedOut")}</p>
      )}
    </SettingsPage>
  );
}
