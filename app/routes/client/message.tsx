import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ChevronLeftIcon, CopyIcon, ExternalLinkIcon, Trash2Icon } from "lucide-react";
import { BiuLoader } from "@/components/brand";
import { MessageView, copyText, messageUrl, useDecrypted } from "@/components/message-view";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, apiMe } from "@/lib/api";
import { useClient } from "@/lib/client";
import { metaTranslator, useI18n } from "@/lib/i18n";
import { closeNotification } from "@/lib/push";
import type { ApiMessage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { Route } from "./+types/message";

export function meta({ params, matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("meta.message", { id: params.id })} - biubiubiu` }];
}

export default function Message() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { status, setUnread } = useClient();
  const [message, setMessage] = useState<ApiMessage | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const { decrypted, decryptError } = useDecrypted(message);
  const { t } = useI18n();

  useEffect(() => {
    // Wait for the layout: a device opened from a notification may still be re-registering.
    if (!id || status === "loading") return;
    if (status !== "ready") {
      setError(t("detail.unavailable"));
      return;
    }
    (async () => {
      try {
        const data = await apiMe<{ message: ApiMessage }>(`/messages/${encodeURIComponent(id)}`);
        setMessage(data.message);
        setError("");
        if (!data.message.read) {
          const read = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(id)}/read`, {
            method: "POST",
          });
          setUnread(read.unread);
        }
      } catch (err) {
        setError(
          err instanceof ApiError && (err.status === 404 || err.status === 401)
            ? t("detail.unavailable")
            : t.error(err, "common.loadFailed")
        );
      }
    })();
    // `t` is deliberately not a dependency: a language switch must not re-fetch.
  }, [id, status, setUnread]);

  const copy = useCallback(async () => {
    if (!message) return;
    await navigator.clipboard.writeText(copyText(message, decrypted));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [message, decrypted]);

  const hide = useCallback(async () => {
    if (!message) return;
    if (!confirm(t("detail.confirmHide"))) return;
    try {
      const data = await apiMe<{ unread: number }>(`/messages/${encodeURIComponent(message.id)}`, {
        method: "DELETE",
      });
      setUnread(data.unread);
      closeNotification(`msg-${message.notif_id || message.id}`);
      navigate("/");
    } catch (err) {
      setError(t.error(err, "common.deleteFailed"));
    }
  }, [message, navigate, setUnread, t]);

  const url = message ? messageUrl(message, decrypted) : null;

  return (
    <div className="space-y-4">
      <Link to="/" className={cn(buttonVariants({ variant: "ghost" }), "-ml-2 h-11")}>
        <ChevronLeftIcon className="size-5" />
        {t("nav.inbox")}
      </Link>

      {error ? (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      ) : !message ? (
        <BiuLoader label={t("common.loading")} />
      ) : (
        <>
          <MessageView message={message} decrypted={decrypted} decryptError={decryptError} />
          <div className="grid grid-cols-3 gap-2">
            <Button variant="outline" className="h-12 flex-col gap-0.5 text-xs" onClick={copy}>
              <CopyIcon className="size-5" />
              {copied ? t("common.copied") : t("common.copy")}
            </Button>
            {url ? (
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className={cn(buttonVariants({ variant: "outline" }), "h-12 flex-col gap-0.5 text-xs")}
              >
                <ExternalLinkIcon className="size-5" />
                {t("detail.openLink")}
              </a>
            ) : (
              <Button variant="outline" className="h-12 flex-col gap-0.5 text-xs" disabled>
                <ExternalLinkIcon className="size-5" />
                {t("detail.openLink")}
              </Button>
            )}
            <Button variant="destructive" className="h-12 flex-col gap-0.5 text-xs" onClick={hide}>
              <Trash2Icon className="size-5" />
              {t("common.delete")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
