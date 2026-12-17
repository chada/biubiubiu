import { deviceApproval } from "@/lib/device-approval";
import { useCallback, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { BiuLoader, BrandGlyph } from "@/components/brand";
import { ClientCorner } from "@/components/client-corner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, apiMe, getDeviceSecret, claimThisDevice, signInClient, signOutClient } from "@/lib/api";
import { replaceRegistration } from "@/lib/push";
import { FULL_HEIGHT, useClient } from "@/lib/client";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ApiMe } from "@/lib/types";

/**
 * Accounts mode, when the inbox is locked: sign in, or link this device to the signed-in
 * account. Delivery resumes after the owner signs in.
 */
export function AccountPrompt() {
  const { device, error, refreshDevice, requests } = useClient();
  const { t } = useI18n();
  const account = device?.account;

  return (
    <div className="flex flex-col justify-between gap-6" style={FULL_HEIGHT}>
      <div className="space-y-3 text-center">
        <ClientCorner />
        <BrandGlyph className="mx-auto h-12 w-auto" />
      </div>
      {account ? (account.signedIn ? <ClaimDevice /> : <SignInForm />) :
        !device ? <SignInForm /> : requests.checking ? <BiuLoader label={t("common.loading")} /> :
          !error && <Button variant="outline" onClick={() => refreshDevice()}>{t("common.retry")}</Button>}
      {device && deviceApproval(device) === "disabled" && <p className="text-sm text-muted-foreground">{t("home.disabledHint")}</p>}
      {error && <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{error}</p>
        <Button variant="outline" onClick={() => refreshDevice()}>{t("common.retry")}</Button>
      </div>}
    </div>
  );
}

/** After signing in, links this device if it has no owner yet. */
async function claimIfFree(userId: string): Promise<void> {
  try {
    await claimThisDevice(false, undefined, userId);
  } catch (err) {
    // Another account owns it: the next screen offers a fresh registration.
    if (!(err instanceof ApiError && err.reason === "owned_by_other")) throw err;
  }
}

function SignInForm() {
  const { refreshDevice, requests } = useClient();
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
      requests.invalidateAccess();
      try {
        const signedIn = await signInClient(email, password);
        if (getDeviceSecret()) await claimIfFree(signedIn.user.id);
      } catch (err) {
        setError(err instanceof ApiError && err.reason === "account_changed" ? t("claim.changed") : t.error(err, "signin.failed"));
      } finally {
        await refreshDevice();
        setBusy(false);
      }
    },
    [email, password, refreshDevice, requests, t]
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
  const { device, error: accessError, refreshDevice, requests } = useClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();
  const account = device!.account!;
  const ownedByOther = account.owner === "other";

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setBusy(true);
      setError("");
      requests.invalidateAccess();
      try {
        await action();
      } catch (err) {
        setError(err instanceof ApiError && ["account_changed", "snapshot_changed", "confirmation_required"].includes(err.reason ?? "")
          ? t("claim.changed") : t.error(err, "claim.failed"));
      } finally {
        await refreshDevice();
        setBusy(false);
      }
    },
    [refreshDevice, requests, t]
  );

  const claim = async () => {
    if (requests.blocked || !account.email || account.owner === "you") return;
    const request = requests.read();
    setBusy(true);
    setError("");
    try {
      // The session may have changed again while this prompt was open. Require a
      // new click on the refreshed identity instead of confirming the cached target.
      const { device: latest } = await apiMe<{ device: ApiMe }>("");
      if (!request.current()) return;
      if (latest.id !== device!.id || deviceApproval(latest) !== deviceApproval(device!) || latest.claimVersion !== device!.claimVersion ||
          latest.account?.userId !== account.userId ||
          !latest.account?.signedIn || !latest.account.email || latest.account.email !== account.email || latest.account.owner !== account.owner) {
        await refreshDevice();
        return;
      }
      if (ownedByOther) {
        if (!confirm(t("claim.confirmTransfer", { email: latest.account.email }))) return;
        // A native confirmation can stay open while another tab changes cookies.
        const { device: afterConfirm } = await apiMe<{ device: ApiMe }>("");
        if (!request.current()) return;
        if (afterConfirm.id !== latest.id || deviceApproval(afterConfirm) !== deviceApproval(latest) || afterConfirm.claimVersion !== latest.claimVersion ||
            afterConfirm.account?.userId !== latest.account?.userId ||
            !afterConfirm.account?.signedIn || afterConfirm.account.email !== latest.account.email ||
            afterConfirm.account.owner !== latest.account.owner) {
          await refreshDevice();
          return;
        }
      }
      const accountId = latest.account?.userId;
      if (!accountId) { setError(t("claim.refreshRequired")); return; }
      await run(async () => {
        const secret = getDeviceSecret();
        await claimThisDevice(ownedByOther, latest);
        if (ownedByOther) await replaceRegistration(accountId, secret);
      });
    } catch (err) {
      if (request.current()) {
        requests.invalidateAccess();
        setError(err instanceof ApiError && ["account_changed", "snapshot_changed", "confirmation_required"].includes(err.reason ?? "")
          ? t("claim.changed") : t.error(err, "claim.failed"));
      }
    } finally {
      setBusy(false);
    }
  };

  // A cached account is not a transfer target. Hide both its identity and actions
  // until /me confirms the current session and ownership; a failed check stays retryable.
  if (busy || !requests.verified || !account.email || account.owner === "you") {
    return (
      <div className="space-y-3">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {busy || requests.checking ? <BiuLoader label={t("common.loading")} /> :
          !accessError && <Button variant="outline" onClick={() => refreshDevice()}>{t("common.retry")}</Button>}
      </div>
    );
  }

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
      <Button size="lg" className="h-12 w-full text-base" disabled={busy || requests.blocked} onClick={claim}>
        {ownedByOther ? t("claim.transfer") : t("claim.link")}
      </Button>
      <Button variant="ghost" className="h-11 w-full" disabled={busy} onClick={() => run(signOutClient)}>
        {t("claim.signOut")}
      </Button>
    </div>
  );
}
