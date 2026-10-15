import { Link } from "react-router";
import { SettingsIcon } from "lucide-react";
import { LanguageSwitcher } from "@/components/language-switcher";
import { buttonVariants } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Top-right controls for the screens shown instead of the inbox (onboarding, waiting for
 * approval, sign-in, errors): the language picker and the way into Settings.
 */
export function ClientCorner() {
  const { t } = useI18n();
  return (
    <div className="-mr-2 flex items-center justify-end gap-1 pb-6">
      <LanguageSwitcher compact />
      <Link
        to="/me"
        aria-label={t("nav.me")}
        title={t("nav.me")}
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-11")}
      >
        <SettingsIcon className="size-5" />
      </Link>
    </div>
  );
}
