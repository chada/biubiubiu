import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { BrandGlyph } from "@/components/brand";
import { MIN_PASSWORD_LENGTH, PasswordHint } from "@/components/password-hint";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { claimThisDevice, getDeviceSecret, lookupInvite, redeemInvite, type InviteInfo, type InviteRef } from "@/lib/api";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/join";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("join.title")} - biubiubiu` }];
}

/**
 * Accepts an invite: from the link (/join#<token>) or a code typed in by hand, which is
 * how an iPhone home-screen app joins, since links open in Safari instead.
 */
export default function Join() {
  const [ref, setRef] = useState<InviteRef | null>(null);
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [checkedLink, setCheckedLink] = useState(false);
  const { t } = useI18n();

  const look = useCallback(
    async (next: InviteRef) => {
      setBusy(true);
      setError("");
      try {
        setInvite(await lookupInvite(next));
        setRef(next);
      } catch (err) {
        setError(t.error(err, "join.invalid"));
      }
      setBusy(false);
    },
    [t]
  );

  useEffect(() => {
    const readToken = () => {
      const token = window.location.hash.slice(1);
      if (!token) return;
      // Keep the token out of history and anything that copies the URL from here on.
      history.replaceState(null, "", window.location.pathname);
      look({ token });
    };
    readToken();
    setCheckedLink(true);
    // An invite link opened while this page is already showing only changes the hash.
    window.addEventListener("hashchange", readToken);
    return () => window.removeEventListener("hashchange", readToken);
  }, [look]);

  const submitCode = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim()) look({ code: code.trim() });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ref || busy) return;
    if (password !== confirmPassword) {
      setError(t("join.mismatch"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await redeemInvite(ref, name, password);
      // Joining from the app itself: link this device to the new account right away.
      if (getDeviceSecret()) await claimThisDevice(false, undefined, result.user.id).catch(() => {});
      setDone(true);
    } catch (err) {
      setError(t.error(err, "join.failed"));
    }
    setBusy(false);
  };

  return (
    <div className="max-w-md mx-auto p-4 pt-12 space-y-4">
      <div className="flex justify-center">
        <BrandGlyph className="h-8 w-auto" />
      </div>

      {done && invite ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("join.doneTitle")}</CardTitle>
            <CardDescription>{t("join.doneDescription", { email: invite.email })}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Link to="/" className={buttonVariants({ size: "lg" })}>
              {t("join.openApp")}
            </Link>
            {invite.role === "admin" && (
              <Link to="/admin" className={buttonVariants({ variant: "outline", size: "lg" })}>
                {t("join.openDashboard")}
              </Link>
            )}
          </CardContent>
        </Card>
      ) : invite ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("join.title")}</CardTitle>
            <CardDescription>{t("join.description", { email: invite.email })}</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={submit}>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("account.name")}</span>
                <Input autoComplete="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              </label>
              {/* Lets password managers save the login under the invited email. */}
              <input type="email" autoComplete="username" value={invite.email} readOnly hidden />
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("account.newPassword")}</span>
                <Input
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">{t("join.confirmPassword")}</span>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>
              <PasswordHint password={password} />
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" disabled={busy || !name.trim() || password.length < MIN_PASSWORD_LENGTH}>
                {t("join.submit")}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : (
        checkedLink && (
          <Card>
            <CardHeader>
              <CardTitle>{t("join.title")}</CardTitle>
              <CardDescription>{t("join.codeDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <form className="space-y-3" onSubmit={submitCode}>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="XXXX-XXXX"
                  autoCapitalize="characters"
                  autoComplete="one-time-code"
                  className="font-mono tracking-widest"
                  aria-label={t("join.code")}
                />
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full" disabled={busy || !code.trim()}>
                  {t("join.continue")}
                </Button>
              </form>
            </CardContent>
          </Card>
        )
      )}

      {!done && (
        <Link to="/" className="block text-center text-sm text-muted-foreground hover:text-foreground">
          {t("join.back")}
        </Link>
      )}
    </div>
  );
}
