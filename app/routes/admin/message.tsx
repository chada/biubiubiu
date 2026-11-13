import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { BiuLoader } from "@/components/brand";
import { MessageView, copyText, useDecrypted } from "@/components/message-view";
import { Button } from "@/components/ui/button";
import { apiJson } from "@/lib/api";
import type { ApiMessage } from "@/lib/types";
import { metaTranslator, useI18n } from "@/lib/i18n";
import type { Route } from "./+types/message";

export function meta({ params, matches }: Route.MetaArgs) {
  return [{ title: `${metaTranslator(matches)("meta.message", { id: params.id })} - biubiubiu` }];
}

/** Global archive view: marks the archive-wide read flag and deletes for everyone. */
export default function AdminMessage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [message, setMessage] = useState<ApiMessage | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const { decrypted, decryptError } = useDecrypted(message);
  const { t } = useI18n();

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const data = await apiJson<{ message: ApiMessage }>(`/api/messages/${encodeURIComponent(id)}`);
        setMessage(data.message);
        await apiJson(`/api/messages/${encodeURIComponent(id)}/read`, { method: "POST" });
      } catch (err) {
        setError(t.error(err, "common.loadFailed"));
      }
    })();
    // `t` is deliberately not a dependency: a language switch must not re-fetch
    // and re-mark the message as read.
  }, [id]);

  const copyContent = useCallback(async () => {
    if (!message) return;
    try {
      await navigator.clipboard.writeText(copyText(message, decrypted));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      setError(t.error(err, "common.actionFailed"));
    }
  }, [message, decrypted, t]);

  const handleDelete = useCallback(async () => {
    if (!message) return;
    if (!confirm(t("detail.confirmDelete"))) return;
    try {
      await apiJson(`/api/messages/${encodeURIComponent(message.id)}`, { method: "DELETE" });
      navigate("/admin/messages");
    } catch (err) {
      setError(t.error(err, "common.deleteFailed"));
    }
  }, [message, navigate, t]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link to="/admin/messages">
          <Button variant="ghost" size="sm">
            {t("common.back")}
          </Button>
        </Link>
        {message && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={copyContent}>
              {copied ? t("common.copied") : t("detail.copyContent")}
            </Button>
            <Button variant="outline" size="sm" onClick={handleDelete}>
              {t("common.delete")}
            </Button>
          </div>
        )}
      </div>

      {error ? (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      ) : message ? (
        <MessageView message={message} decrypted={decrypted} decryptError={decryptError} />
      ) : (
        <BiuLoader label={t("common.loading")} />
      )}
    </div>
  );
}
