import { useCallback, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { useI18n } from "./i18n";

/**
 * Sends this device a test push through its quick-send URL, and says whether it arrived
 * at the push service. Used by the empty inbox and Settings.
 */
export function useSendTest(deviceKey: string | undefined) {
  const [sending, setSending] = useState(false);
  const { toast } = useToast();
  const { t } = useI18n();

  const send = useCallback(async () => {
    if (!deviceKey) return;
    setSending(true);
    try {
      const res = await fetch(
        `/${encodeURIComponent(deviceKey)}/${encodeURIComponent(t("inbox.testTitle"))}/${encodeURIComponent(t("inbox.testBody"))}`
      );
      // Bark-style reply: HTTP 200 even when the push service refused the delivery.
      const body = (await res.json().catch(() => null)) as { data?: { sent?: number } } | null;
      if (res.ok && body?.data?.sent) toast(t("inbox.testSent"), { tone: "success" });
      else toast(t("inbox.testFailed"), { tone: "error" });
    } catch (err) {
      toast(t.error(err, "common.actionFailed"), { tone: "error" });
    }
    setSending(false);
  }, [deviceKey, toast, t]);

  return { send, sending };
}

/** Copies text and confirms with a toast. */
export function useCopy() {
  const { toast } = useToast();
  const { t } = useI18n();
  return useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast(t("common.copied"), { tone: "success" });
      } catch (err) {
        toast(t.error(err, "common.actionFailed"), { tone: "error" });
      }
    },
    [toast, t]
  );
}

/** `report(message, failed?)` for older cards: a success or error toast. */
export function useReport() {
  const { toast } = useToast();
  return useCallback(
    (message: string, failed = false) => {
      toast(message, { tone: failed ? "error" : "success" });
    },
    [toast]
  );
}
