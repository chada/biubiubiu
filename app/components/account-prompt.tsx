import { useCallback, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { BrandGlyph } from "@/components/brand";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, claimThisDevice, signInClient, signOutClient } from "@/lib/api";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Accounts mode, when the inbox is locked: sign in, or link this device to the signed-in
 * account. Notifications keep arriving either way; only the inbox waits.
 */
export function AccountPrompt() {
  const { device } = useClient();
  const account = device?.account;
  if (!account) return null;

  return (
    <div className="flex flex-col justify-between gap-6" style={FULL_HEIGHT}>
      <div className="space-y-3 text-center">
        <div className="flex justify-end pb-6">
          <LanguageSwitcher compact />
        </div>
        <BrandGlyph className="mx-auto h-12 w-auto" />
      </div>
      {account.signedIn ? <ClaimDevice /> : <SignInForm />}
    </div>
  );
}

/** After signing in, links this device if it has no owner yet. */
async function claimIfFree(): Promise<void> {
  try {
    await claimThisDevice(false);
  } catch (err) {
    // Another account owns it: the next screen offers to take it over.
    if (!(err instanceof ApiError && err.reason === "owned_by_other")) throw err;
  }
}

function SignInForm() {
  const { refreshDevice } = useClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();

  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setError("");
      try {
        await signInClient(email, password);
        await claimIfFree();
        await refreshDevice();
      } catch (err) {
        setError(t.error(err, "signin.failed"));
        setBusy(false);
      }
    },
    [email, password, refreshDevice, t]
  );

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold">{t("signin.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("signin.description")}</p>
      </div>
      <Input
        className="h-12"
        type="email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder={t("account.email")}
        aria-label={t("account.email")}
      />
      <Input
        className="h-12"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        placeholder={t("account.password")}
        aria-label={t("account.password")}
      />
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>
      )}
      <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={busy || !email.trim() || !password}>
        {t("signin.submit")}
      </Button>
      <div className="flex gap-2">
        <Link to="/reset" className={cn(buttonVariants({ variant: "ghost" }), "h-11 flex-1")}>
          {t("signin.forgot")}
        </Link>
        <Link to="/join" className={cn(buttonVariants({ variant: "ghost" }), "h-11 flex-1")}>
          {t("signin.invite")}
        </Link>
      </div>
      <p className="text-center text-xs text-muted-foreground">{t("signin.stillReceiving")}</p>
    </form>
  );
}

function ClaimDevice() {
  const { device, refreshDevice } = useClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();
  const account = device!.account!;
  const ownedByOther = account.owner === "other";

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError("");
      try {
        await action();
        await refreshDevice();
      } catch (err) {
        setError(t.error(err, "claim.failed"));
      }
      setBusy(false);
    },
    [refreshDevice, t]
  );

  const claim = () => {
    if (ownedByOther && !confirm(t("claim.confirmTransfer", { email: account.email ?? "" }))) return;
    run(() => claimThisDevice(ownedByOther));
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold">{ownedByOther ? t("claim.otherTitle") : t("claim.noneTitle")}</h1>
        <p className="text-sm text-muted-foreground">
          {ownedByOther
            ? t("claim.otherDescription", { email: account.email ?? "" })
            : t("claim.noneDescription", { email: account.email ?? "" })}
        </p>
      </div>
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>
      )}
      <Button size="lg" className="h-12 w-full text-base" disabled={busy} onClick={claim}>
        {ownedByOther ? t("claim.transfer") : t("claim.link")}
      </Button>
      <Button variant="ghost" className="h-11 w-full" disabled={busy} onClick={() => run(signOutClient)}>
        {t("claim.signOut")}
      </Button>
    </div>
  );
}
