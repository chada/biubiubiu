import { Link, Outlet, useLocation, useNavigate } from "react-router";
import {
  ClockIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  MessageSquareIcon,
  ScrollTextIcon,
  SendIcon,
  SettingsIcon,
  SmartphoneIcon,
  UsersIcon,
} from "lucide-react";
import { BrandGlyph } from "@/components/brand";
import { AuthGate, useAdminAuth } from "@/components/auth-gate";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const ALL_NAV_ITEMS = [
  { to: "/admin", label: "admin.nav.overview", icon: LayoutDashboardIcon },
  { to: "/admin/devices", label: "admin.nav.devices", icon: SmartphoneIcon },
  { to: "/admin/messages", label: "admin.nav.messages", icon: MessageSquareIcon },
  { to: "/admin/logs", label: "admin.nav.logs", icon: ScrollTextIcon },
  { to: "/admin/scheduled", label: "admin.nav.scheduled", icon: ClockIcon },
  { to: "/admin/console", label: "admin.nav.console", icon: SendIcon },
  { to: "/admin/users", label: "admin.nav.users", icon: UsersIcon, accountsOnly: true },
  { to: "/admin/tokens", label: "admin.nav.tokens", icon: KeyRoundIcon },
  { to: "/admin/settings", label: "admin.nav.settings", icon: SettingsIcon },
] as const;

export default function AdminLayout() {
  return (
    <AuthGate>
      <AdminShell />
    </AuthGate>
  );
}

function AdminShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useI18n();
  const { mode, account } = useAdminAuth();
  // Users exist only in accounts mode.
  const NAV_ITEMS = ALL_NAV_ITEMS.filter((item) => !("accountsOnly" in item) || mode === "accounts");

  const path = location.pathname.replace(/\/+$/, "") || "/";
  // The overview only matches exactly; other sections also cover their sub-pages.
  const current =
    NAV_ITEMS.find(({ to }) => (to === "/admin" ? path === to : path === to || path.startsWith(`${to}/`)))?.to ??
    "/admin";

  return (
    <div className="min-h-dvh md:flex">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 border-r p-3 md:flex">
        <Link to="/admin" className="flex items-center gap-2 px-3 py-2 font-semibold">
          <BrandGlyph className="h-4 w-auto" />
          biubiubiu · {t("admin.title")}
        </Link>
        {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            aria-current={current === to ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              current === to
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Icon className="size-4" />
            {t(label)}
          </Link>
        ))}
        <Link to="/" className="mt-auto px-3 py-2 text-sm text-muted-foreground hover:text-foreground">
          {t("admin.backToApp")}
        </Link>
      </aside>

      <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur md:hidden">
        <Link to="/admin" aria-label="biubiubiu" className="shrink-0 pr-1">
          <BrandGlyph className="h-5 w-auto" />
        </Link>
        <Select value={current} onValueChange={(value) => value && navigate(value)}>
          <SelectTrigger className="flex-1 data-[size=default]:h-10" aria-label={t("admin.title")}>
            <SelectValue>
              {(value: string) => {
                const item = NAV_ITEMS.find((i) => i.to === value);
                return `${t("admin.title")} · ${item ? t(item.label) : ""}`;
              }}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {NAV_ITEMS.map(({ to, label }) => (
              <SelectItem key={to} value={to} className="min-h-10">
                {t(label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Link to="/" className="shrink-0 px-2 text-sm text-muted-foreground">
          {t("admin.backToApp")}
        </Link>
      </header>

      <main className="min-w-0 flex-1">
        {/* Accounts mode, signed in with the master key: meant for recovery only. */}
        {mode === "accounts" && !account && (
          <div className="border-b border-yellow-500/50 bg-yellow-500/10 px-4 py-2 text-sm text-yellow-800 dark:text-yellow-300">
            {t("admin.masterKeyBanner")}
          </div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
