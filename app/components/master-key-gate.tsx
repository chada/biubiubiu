import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ADMIN_UNAUTHORIZED_EVENT, getAdminSession, migrateLegacyMasterKey, signInAdmin } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

/**
 * Locks the admin dashboard behind an admin session. The master key is posted once to
 * /api/admin/session, which sets an HttpOnly cookie; nothing is stored in the browser.
 */
export function MasterKeyGate({ children }: { children: ReactNode }) {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    let active = true;
    migrateLegacyMasterKey()
      .then(getAdminSession)
      .catch(() => false)
      .then((ok) => active && setAuthenticated(ok));
    // An expired session locks the dashboard again.
    const lock = () => setAuthenticated(false);
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, lock);
    return () => {
      active = false;
      window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, lock);
    };
  }, []);

  const unlock = useCallback(async () => {
    if (!input.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await signInAdmin(input);
      setInput("");
      setAuthenticated(true);
    } catch (err) {
      setError(t.error(err, "gate.failed"));
    }
    setBusy(false);
  }, [input, busy, t]);

  if (authenticated === null) return null;

  if (authenticated) return <>{children}</>;

  return (
    <div className="max-w-md mx-auto p-4 pt-12 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("gate.title")}</CardTitle>
          <CardDescription>{t("gate.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            type="password"
            autoComplete="current-password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("gate.placeholder")}
            onKeyDown={(e) => {
              if (e.key === "Enter") unlock();
            }}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button className="w-full" disabled={!input.trim() || busy} onClick={unlock}>
            {t("gate.unlock")}
          </Button>
        </CardContent>
      </Card>
      <Link to="/" className="block text-center text-sm text-muted-foreground hover:text-foreground">
        {t("admin.backToApp")}
      </Link>
    </div>
  );
}
