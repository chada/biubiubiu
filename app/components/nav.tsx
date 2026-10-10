import { Link, useLocation } from "react-router";
import { Badge } from "@/components/ui/badge";

const NAV_ITEMS = [
  { to: "/", label: "Home" },
  { to: "/messages", label: "Messages" },
  { to: "/activity", label: "Activity" },
  { to: "/devices", label: "Devices" },
  { to: "/send", label: "Send" },
  { to: "/settings", label: "Settings" },
] as const;

export function Nav() {
  const location = useLocation();

  return (
    <nav className="border-b bg-background/80 backdrop-blur sticky top-0 z-50">
      <div className="max-w-3xl mx-auto flex items-center gap-1 px-4 h-12 overflow-x-auto">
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
              {label}
            </Link>
          );
        })}
        <div className="flex-1" />
        <Badge variant="outline" className="text-xs">
          PWA Push
        </Badge>
      </div>
    </nav>
  );
}
