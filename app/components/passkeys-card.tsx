import { useCallback, useEffect, useState } from "react";
import { KeyRoundIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiError } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  deletePasskey,
  enrollPasskey,
  isPasskeyCancel,
  listPasskeys,
  passkeysSupported,
  type Passkey,
  type PasskeyScope,
} from "@/lib/passkeys";
import { cn } from "@/lib/utils";

/**
 * Lists, adds and deletes passkeys: the dashboard's (operator, or in accounts mode everyone's
 * with their owner) or the signed-in account's on the Me page. Adding needs a recent sign-in;
 * `onSignInAgain` starts one.
 */
export function PasskeysCard({
  scope,
  onSignInAgain,
  touch = false,
}: {
  scope: PasskeyScope;
  onSignInAgain: () => void;
  /** Bigger tap targets, for the PWA. */
  touch?: boolean;
}) {
  const { t, locale } = useI18n();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [needsSignIn, setNeedsSignIn] = useState(false);

  const load = useCallback(async () => {
    try {
      setPasskeys(await listPasskeys(scope));
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    }
  }, [scope, t]);

  useEffect(() => {
    load();
    passkeysSupported().then(setSupported);
  }, [load]);

  const add = useCallback(async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await enrollPasskey(scope);
      setNotice(t("passkeys.added"));
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.reason === "reauth_required") setNeedsSignIn(true);
      else if (!isPasskeyCancel(err)) setError(t.error(err, "passkeys.addFailed"));
    } finally {
      setBusy(false);
    }
  }, [scope, load, t]);

  const remove = useCallback(
    async (passkey: Passkey) => {
      if (!confirm(t("passkeys.confirmDelete", { name: passkey.name }))) return;
      setError("");
      try {
        await deletePasskey(scope, passkey.id);
        setNotice(t("passkeys.deleted"));
        await load();
      } catch (err) {
        setError(t.error(err, "common.actionFailed"));
      }
    },
    [scope, load, t]
  );

  const height = touch ? "h-11" : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("passkeys.title")}</CardTitle>
        <CardDescription>{t("passkeys.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && <p className="text-sm text-green-700 dark:text-green-400">{notice}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {needsSignIn && (
          <div className="space-y-2 rounded-lg border border-border bg-muted p-3 text-sm">
            <p>{t("passkeys.reauth")}</p>
            <Button variant="outline" className={height} onClick={onSignInAgain}>
              {t("passkeys.signInAgain")}
            </Button>
          </div>
        )}
        {passkeys !== null && passkeys.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("passkeys.empty")}</p>
        )}
        {passkeys !== null && passkeys.length > 0 && (
          <ul className="divide-y">
            {passkeys.map((passkey) => (
              <li key={passkey.id} className={cn("flex items-center justify-between gap-2 py-2", touch && "min-h-14")}>
                <div className="flex min-w-0 items-center gap-2">
                  <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">
                      {passkey.name}
                      {passkey.owner !== undefined && (
                        <span className="font-normal text-muted-foreground">
                          {" · "}
                          {passkey.ownerEmail ?? t("passkeys.operator")}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {passkey.lastUsedAt
                        ? t("passkeys.lastUsed", { time: formatRelative(passkey.lastUsedAt, locale) })
                        : t("passkeys.neverUsed")}
                    </div>
                  </div>
                </div>
                <Button
                  variant="outline"
                  className={cn("shrink-0", touch && "h-11 px-4")}
                  onClick={() => remove(passkey)}
                >
                  {t("common.delete")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {supported ? (
          <Button className={height} disabled={busy} onClick={add}>
            <KeyRoundIcon className="size-4" />
            {busy ? t("passkeys.adding") : t("passkeys.add")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{t("passkeys.unsupported")}</p>
        )}
      </CardContent>
    </Card>
  );
}
