import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { EVENT_SEVERITIES as SEVERITIES, type ApiMessage } from "@/lib/types";

export function hasEventBadges(message: ApiMessage) {
  return !message.encrypted && Boolean(message.source || message.severity || message.silenced);
}

export function EventBadges({ message }: { message: ApiMessage }) {
  const { t } = useI18n();
  if (message.encrypted) return null;
  return (
    <>
      {message.source && <Badge variant="outline" className="max-w-full truncate text-xs">{message.source}</Badge>}
      {message.severity && SEVERITIES.includes(message.severity) && (
        <Badge variant={message.severity === "error" || message.severity === "critical" ? "destructive" : "secondary"} className="text-xs">
          {t(`event.severity.${message.severity}`)}
        </Badge>
      )}
      {Boolean(message.silenced) && <Badge variant="outline" className="text-xs">{t("event.silenced")}</Badge>}
    </>
  );
}

export function RepeatCount({ message, onOpen }: { message: ApiMessage; onOpen: (id: string) => void }) {
  const { t } = useI18n();
  if (message.encrypted || !message.fingerprint || !message.aggregation || message.aggregation.count < 2) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-7 shrink-0 text-xs"
      onClick={() => onOpen(message.id)}
      aria-label={t("event.viewOccurrences", { count: message.aggregation.count })}
    >
      {t("event.repeatCount", { count: message.aggregation.count })}
    </Button>
  );
}
