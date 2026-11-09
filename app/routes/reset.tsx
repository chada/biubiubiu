import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { BrandGlyph } from "@/components/brand";
import { MIN_PASSWORD_LENGTH, PasswordHint } from "@/components/password-hint";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  claimThisDevice,
  getAuthMode,
  getDeviceSecret,
  lookupReset,
  requestPasswordReset,
  resetPassword,
  type InviteRef,
} from "@/lib/api";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/reset";

export function meta({ matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("reset.title")} - biubiubiu` }];
}

/**
 * Password reset (accounts mode). Opened from a reset link (/reset#<token>, from a push or an
 * email), with a code typed in, or to ask for a new link.
 */
export default function Reset() {
  const [ref, setRef] = useState<InviteRef | null>(null);
  const [email, setEmail] = useState("");
  const [view, setView] = useState<"request" | "requested" | "code" | "password" | "done" | null>(null);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [signedIn, setSignedIn] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();

  const look = useCallback(
    async (next: InviteRef) => {
      setBusy(true);
      setError("");
      try {
        setEmail((await lookupReset(next)).email);
        setRef(next);
        setView("password");
      } catch (err) {
        setError(t.error(err, "reset.invalid"));
        setView((prev) => prev ?? "code");
      }
      setBusy(false);
    },
    [t]
  );

  useEffect(() => {
    getAuthMode()
      .then((mode) => setEmailEnabled(mode.mode === "accounts" && mode.emailEnabled))
      .catch(() => {});
    const readToken = () => {
      const token = window.location.hash.slice(1);
      if (!token) return false;
      // Keep the token out of history and anything that copies the URL from here on.
      history.replaceState(null, "", window.location.pathname);
      look({ token });
      return true;
    };
    if (!readToken()) setView("request");
    // A reset link opened while this page is already showing (e.g. tapping the reset
    // notification on the "check your devices" screen) only changes the hash.
    window.addEventListener("hashchange", readToken);
    return () => window.removeEventListener("hashchange", readToken);
  }, [look]);

  /** Wraps a submit handler with the busy flag and a translated error. */
  const submitting = (action: () => Promise<void>, fallback: Parameters<typeof t>[0]) => async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(t.error(err, fallback));
    }
    setBusy(false);
  };

  const errorBox = error && <p className="text-sm text-destructive">{error}</p>;

  let content = null;
  if (view === "request") {
    content = (
      <Card>
        <CardHeader>
          <CardTitle>{t("reset.title")}</CardTitle>
          <CardDescription>{emailEnabled ? t("reset.requestDescriptionEmail") : t("reset.requestDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3"
            onSubmit={submitting(async () => {
              await requestPasswordReset(email);
              setView("requested");
            }, "reset.failed")}
          >
            <Input
              className="h-11"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t("account.email")}
              aria-label={t("account.email")}
            />
            {errorBox}
            <Button type="submit" className="h-11 w-full" disabled={busy || !email.trim()}>
              {t("reset.send")}
            </Button>
            <Button type="button" variant="ghost" className="h-11 w-full" onClick={() => setView("code")}>
              {t("reset.haveCode")}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  } else if (view === "requested") {
    content = (
      <Card>
        <CardHeader>
          <CardTitle>{emailEnabled ? t("reset.sentTitleEmail") : t("reset.sentTitle")}</CardTitle>
          <CardDescription>{t("reset.sentDescription", { email })}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button className="h-11 w-full" onClick={() => setView("code")}>
            {t("reset.haveCode")}
          </Button>
        </CardContent>
      </Card>
    );
  } else if (view === "code") {
    content = (
      <Card>
        <CardHeader>
          <CardTitle>{t("reset.title")}</CardTitle>
          <CardDescription>{t("reset.codeDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-3" onSubmit={submitting(() => look({ code: code.trim() }), "reset.invalid")}>
            <Input
              className="h-11 font-mono tracking-widest"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX-XXXX"
              autoCapitalize="characters"
              autoComplete="one-time-code"
              aria-label={t("reset.code")}
            />
            {errorBox}
            <Button type="submit" className="h-11 w-full" disabled={busy || !code.trim()}>
              {t("join.continue")}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  } else if (view === "password" && ref) {
    content = (
      <Card>
        <CardHeader>
          <CardTitle>{t("reset.title")}</CardTitle>
          <CardDescription>{t("reset.passwordDescription", { email })}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3"
            onSubmit={submitting(async () => {
              if (password !== confirmPassword) throw new Error(t("join.mismatch"));
              const result = await resetPassword(ref, password);
              setSignedIn(result.signedIn !== false);
              setIsAdmin(result.user?.role === "admin");
              // Opened in the app: this device is linked again right away.
              if (result.signedIn !== false && result.user && getDeviceSecret()) await claimThisDevice(false, undefined, result.user.id).catch(() => {});
              setRef(null);
              setPassword("");
              setConfirmPassword("");
              setView("done");
            }, "reset.failed")}
          >
            {/* Lets password managers update the saved login. */}
            <input type="email" autoComplete="username" value={email} readOnly hidden />
            <Input
              className="h-11"
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={t("account.newPassword")}
              aria-label={t("account.newPassword")}
            />
            <Input
              className="h-11"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder={t("join.confirmPassword")}
              aria-label={t("join.confirmPassword")}
            />
            <PasswordHint password={password} />
            {errorBox}
            <Button type="submit" className="h-11 w-full" disabled={busy || password.length < MIN_PASSWORD_LENGTH}>
              {t("reset.save")}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  } else if (view === "done") {
    content = (
      <Card>
        <CardHeader>
          <CardTitle>{t("reset.doneTitle")}</CardTitle>
          <CardDescription>{t(signedIn ? "reset.doneDescription" : "reset.signInRequired")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Link to="/" className={buttonVariants({ size: "lg" })}>
            {t("join.openApp")}
          </Link>
          {isAdmin && (
            <Link to="/admin" className={buttonVariants({ variant: "ghost", size: "lg" })}>
              {t("join.openDashboard")}
            </Link>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="max-w-md mx-auto p-4 pt-12 space-y-4">
      <div className="flex justify-center">
        <BrandGlyph className="h-8 w-auto" />
      </div>
      {content}
      {view !== "done" && (
        <Link to="/" className="block text-center text-sm text-muted-foreground hover:text-foreground">
          {t("join.back")}
        </Link>
      )}
    </div>
  );
}
