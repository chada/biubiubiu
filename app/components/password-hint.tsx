import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Same as the server's minimum (workers/account-api.ts). */
export const MIN_PASSWORD_LENGTH = 10;

/**
 * The password rule under a new-password field. Once something too short is typed it turns
 * red and counts down, so a disabled submit button never goes unexplained.
 */
export function PasswordHint({ password }: { password: string }) {
  const { t } = useI18n();
  const missing = MIN_PASSWORD_LENGTH - password.length;
  const tooShort = password.length > 0 && missing > 0;
  return (
    <p className={cn("text-xs", tooShort ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
      {tooShort ? t("account.passwordTooShort", { count: missing }) : t("account.passwordHint")}
    </p>
  );
}
