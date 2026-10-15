import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link } from "react-router";
import { MIN_PASSWORD_LENGTH, PasswordHint } from "@/components/password-hint";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  ADMIN_UNAUTHORIZED_EVENT,
  bootstrapAdmin,
  getAdminSession,
  getAuthMode,
  migrateLegacyMasterKey,
  signInAccount,
  signInAdmin,
  type AdminAccount,
  type AuthMode,
} from "@/lib/api";
import { useI18n, type MessageKey } from "@/lib/i18n";

interface AdminAuth {
  mode: AuthMode["mode"];
  /** Set when signed in with an account; absent for the master-key session. */
  account?: AdminAccount;
}

const AdminAuthContext = createContext<AdminAuth>({ mode: "master" });

/** The dashboard's auth mode and signed-in account, for pages inside AuthGate. */
export function useAdminAuth(): AdminAuth {
  return useContext(AdminAuthContext);
}

interface GateState {
  mode: AuthMode;
  authenticated: boolean;
  account?: AdminAccount;
}

/**
 * Locks the admin dashboard behind an admin session. In master mode the master key is
 * posted once and exchanged for an HttpOnly cookie. In accounts mode an admin signs in with
 * email and password, or creates the first admin account; the master key stays available
 * as a fallback for when no admin can sign in.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState | null>(null);

  const load = useCallback(async () => {
    await migrateLegacyMasterKey().catch(() => {});
    const [mode, session] = await Promise.all([
      getAuthMode().catch((): AuthMode => ({ mode: "master" })),
      getAdminSession().catch(() => ({ authenticated: false })),
    ]);
    setState({ mode, ...session });
  }, []);

  useEffect(() => {
    load();
    // An expired session locks the dashboard again.
    const lock = () => setState((prev) => prev && { ...prev, authenticated: false, account: undefined });
    window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, lock);
    return () => window.removeEventListener(ADMIN_UNAUTHORIZED_EVENT, lock);
  }, [load]);

  if (state === null) return null;
  if (state.authenticated) {
    return (
      <AdminAuthContext.Provider value={{ mode: state.mode.mode, account: state.account }}>{children}</AdminAuthContext.Provider>
    );
  }
  return <SignIn mode={state.mode} onSignedIn={load} />;
}

function SignIn({ mode, onSignedIn }: { mode: AuthMode; onSignedIn: () => Promise<void> }) {
  const [useMasterKey, setUseMasterKey] = useState(false);
  const { t } = useI18n();

  let form: ReactNode;
  if (mode.mode === "master" || useMasterKey) {
    form = <MasterKeyForm onSignedIn={onSignedIn} />;
  } else if (!mode.hasUsers) {
    form = <BootstrapForm onSignedIn={onSignedIn} />;
  } else {
    form = <AccountForm onSignedIn={onSignedIn} />;
  }

  return (
    <div className="max-w-md mx-auto p-4 pt-12 space-y-4">
      {form}
      {mode.mode === "accounts" && mode.hasUsers && (
        <button
          type="button"
          className="block w-full text-center text-sm text-muted-foreground hover:text-foreground"
          onClick={() => setUseMasterKey((v) => !v)}
        >
          {useMasterKey ? t("gate.useAccount") : t("gate.useMasterKey")}
        </button>
      )}
      <Link to="/" className="block text-center text-sm text-muted-foreground hover:text-foreground">
        {t("admin.backToApp")}
      </Link>
    </div>
  );
}

/** Runs `action` while showing a busy state and a translated error. */
function useSubmit(action: () => Promise<unknown>, onDone: () => Promise<void>, fallback: MessageKey) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { t } = useI18n();
  const submit = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault();
      if (busy) return;
      setBusy(true);
      setError("");
      try {
        await action();
        await onDone();
      } catch (err) {
        setError(t.error(err, fallback));
        setBusy(false);
      }
    },
    [action, onDone, busy, fallback, t]
  );
  return { busy, error, submit };
}

function Field({
  label,
  ...props
}: { label: string } & ComponentProps<typeof Input>) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <Input {...props} />
    </label>
  );
}

function MasterKeyForm({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [key, setKey] = useState("");
  const { t } = useI18n();
  const { busy, error, submit } = useSubmit(() => signInAdmin(key), onSignedIn, "gate.failed");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("gate.title")}</CardTitle>
        <CardDescription>{t("gate.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit}>
          <Input
            type="password"
            autoComplete="current-password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={t("gate.placeholder")}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={!key.trim() || busy}>
            {t("gate.unlock")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function AccountForm({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { t } = useI18n();
  const { busy, error, submit } = useSubmit(() => signInAccount(email, password), onSignedIn, "gate.failed");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("gate.title")}</CardTitle>
        <CardDescription>{t("gate.accountDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit}>
          <Field label={t("account.email")} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Field
            label={t("account.password")}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={!email.trim() || !password || busy}>
            {t("gate.unlock")}
          </Button>
          <Link to="/reset" className="block text-center text-sm text-muted-foreground hover:text-foreground">
            {t("signin.forgot")}
          </Link>
        </form>
      </CardContent>
    </Card>
  );
}

function BootstrapForm({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [masterKey, setMasterKey] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { t } = useI18n();
  const { busy, error, submit } = useSubmit(
    () => bootstrapAdmin({ masterKey, name, email, password }),
    onSignedIn,
    "gate.bootstrapFailed"
  );
  const ready = masterKey.trim() && name.trim() && email.trim() && password.length >= MIN_PASSWORD_LENGTH;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("gate.bootstrapTitle")}</CardTitle>
        <CardDescription>{t("gate.bootstrapDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit}>
          <Field
            label="MASTER_KEY"
            type="password"
            autoComplete="off"
            value={masterKey}
            onChange={(e) => setMasterKey(e.target.value)}
          />
          <Field label={t("account.name")} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          <Field label={t("account.email")} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Field
            label={t("account.newPassword")}
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <PasswordHint password={password} />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={!ready || busy}>
            {t("gate.bootstrapSubmit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
