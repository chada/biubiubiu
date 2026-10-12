import { GlobeIcon } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LOCALE_NAMES, LOCALES, useI18n, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * Language picker. `compact` renders a small globe trigger for the nav bar
 * (locale code on phones, native name from `sm` up); the default fills its container.
 */
export function LanguageSwitcher({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t, locale, setLocale } = useI18n();

  return (
    <Select value={locale} onValueChange={(value) => value && setLocale(value as Locale)}>
      <SelectTrigger
        size={compact ? "sm" : "default"}
        aria-label={t("settings.language.title")}
        className={cn(compact ? "shrink-0 border-transparent hover:bg-muted" : "w-full", className)}
      >
        {compact && <GlobeIcon className="text-muted-foreground" />}
        <SelectValue>
          {(value: Locale) =>
            compact ? (
              <>
                <span className="sm:hidden uppercase">{value}</span>
                <span className="hidden sm:inline">{LOCALE_NAMES[value]}</span>
              </>
            ) : (
              LOCALE_NAMES[value]
            )
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={!compact}>
        {LOCALES.map((l) => (
          <SelectItem key={l} value={l} lang={l}>
            {LOCALE_NAMES[l]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
