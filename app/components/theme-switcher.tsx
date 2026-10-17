import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { THEMES, useTheme, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const LABELS: Record<Theme, MessageKey> = {
  system: "settings.theme.system",
  light: "settings.theme.light",
  dark: "settings.theme.dark",
};

const ICONS = { system: MonitorIcon, light: SunIcon, dark: MoonIcon } satisfies Record<Theme, unknown>;

/** Light, dark, or follow the system. The choice is saved in this browser. */
export function ThemeSwitcher({ className }: { className?: string }) {
  const { t } = useI18n();
  const [theme, setTheme] = useTheme();

  return (
    <Select value={theme} onValueChange={(value) => value && setTheme(value as Theme)}>
      <SelectTrigger aria-label={t("settings.theme.title")} className={cn("w-full", className)}>
        <SelectValue>
          {(value: Theme) => {
            const Icon = ICONS[value];
            return (
              <span className="flex items-center gap-2">
                <Icon className="text-muted-foreground" />
                {t(LABELS[value])}
              </span>
            );
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger>
        {THEMES.map((value) => (
          <SelectItem key={value} value={value}>
            {t(LABELS[value])}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
