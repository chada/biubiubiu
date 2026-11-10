import { AccountCard } from "@/components/account-card";
import { SettingsPage } from "@/components/settings-list";
import { useClient } from "@/lib/client";
import { useReport } from "@/lib/feedback";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/me-account";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("me.account.title")} - biubiubiu` }];
}

/** Accounts mode: this account's devices, send tokens, password and sign-out. */
export default function MeAccount() {
  const { device, requests } = useClient();
  const report = useReport();
  const { t } = useI18n();
  const account = device?.account;

  return (
    <SettingsPage title={t("me.account.title")} back={{ to: "/me", label: t("nav.me") }}>
      {account ? (
        <div className="space-y-4">
          <AccountCard key={requests.scopeKey} account={account} report={report} />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("me.account.signedOut")}</p>
      )}
    </SettingsPage>
  );
}
