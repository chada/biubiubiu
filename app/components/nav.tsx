import { Link, useLocation } from "react-router";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n";

const NAV_ITEMS = [
  { to: "/", label: "nav.home" },
  { to: "/messages", label: "nav.messages" },
  { to: "/activity", label: "nav.activity" },
  { to: "/devices", label: "nav.devices" },
  { to: "/send", label: "nav.send" },
  { to: "/settings", label: "nav.settings" },
] as const;

export function Nav() {
  const location = useLocation();
  const { t } = useI18n();

  return (
    <nav className="border-b bg-background/80 backdrop-blur sticky top-0 z-50">
      <div className="max-w-3xl mx-auto flex items-center gap-2 px-4 h-12">
        <div className="flex flex-1 min-w-0 items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map(({ to, label }) => {
            const active =
              to === "/"
                ? location.pathname === "/"
                : location.pathname.startsWith(to);
            return (
              <Link
                key={to}
                to={to}
                className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                }`}
              >
                {t(label)}
              </Link>
            );
          })}
        </div>
        <Badge variant="outline" className="hidden md:inline-flex text-xs shrink-0">
          biubiubiu
        </Badge>
        <LanguageSwitcher compact />
      </div>
    </nav>
  );
}
