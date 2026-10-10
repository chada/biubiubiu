import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { MasterKeyGate } from "@/components/master-key-gate";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { apiJson } from "@/lib/api";
import { decryptMessage, getEncryptionKey } from "@/lib/crypto";
import { formatDateTime } from "@/lib/format";
import { Markdown } from "@/lib/markdown";
import { closeNotification, syncAppBadge } from "@/lib/push";
import type { ApiMessage } from "@/lib/types";
import type { Route } from "./+types/message-detail";

export function meta({ params }: Route.MetaArgs) {
  return [{ title: `Message ${params.id} - PWA Push` }];
}

interface Decrypted {
  title?: string;
  subtitle?: string;
  body?: string;
  url?: string;
}

function Detail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [message, setMessage] = useState<ApiMessage | null>(null);
  const [decrypted, setDecrypted] = useState<Decrypted | null>(null);
  const [decryptError, setDecryptError] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!id) return;
    (async () => {
      try {
        const data = await apiJson<{ message: ApiMessage }>(`/api/messages/${id}`);
        setMessage(data.message);
        const read = await apiJson<{ unread: number }>(`/api/messages/${id}/read`, {
          method: "POST",
        });
        syncAppBadge(read.unread);

        if (data.message.encrypted && data.message.ciphertext && data.message.iv) {
          try {
            const key = await getEncryptionKey();
            if (!key) {
              setDecryptError("本机未配置加密密钥，请先到 Settings 设置。");
            } else {
              const plain = await decryptMessage(data.message.ciphertext, data.message.iv, key);
              setDecrypted(JSON.parse(plain) as Decrypted);
            }
          } catch (err) {
            setDecryptError(err instanceof Error ? `解密失败：${err.message}` : "解密失败");
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载失败");
      }
    })();
  }, [id]);

  const copyContent = useCallback(async () => {
    if (!message) return;
    const text = message.copy_text || decrypted?.body || message.body;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }, [message, decrypted]);

  const handleDelete = useCallback(async () => {
    if (!message) return;
    if (!confirm("删除这条消息？通知中心里的对应通知也会尽力关闭。")) return;
    try {
      await apiJson(`/api/messages/${message.id}`, { method: "DELETE" });
      const tagId = message.notif_id || message.id;
      closeNotification(`msg-${tagId}`);
      navigate("/messages");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    }
  }, [message, navigate]);

  if (error) {
    return (
      <div className="max-w-2xl mx-auto p-4 space-y-4">
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
        <Link to="/messages">
          <Button variant="ghost" size="sm">
            ← 返回
          </Button>
        </Link>
      </div>
    );
  }

  if (!message) {
    return <p className="max-w-2xl mx-auto p-4 text-sm text-muted-foreground">加载中...</p>;
  }

  const title = decrypted?.title || message.title;
  const body = decrypted?.body ?? message.body;
  const url = decrypted?.url || message.url;
  const isMarkdown = !message.encrypted && message.body_type === "markdown";

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-4">
      <div className="flex items-center justify-between">
        <Link to="/messages">
          <Button variant="ghost" size="sm">
            ← 返回
          </Button>
        </Link>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={copyContent}>
            {copied ? "已复制" : "复制内容"}
          </Button>
          <Button variant="outline" size="sm" onClick={handleDelete}>
            删除
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="break-all">
              {message.encrypted ? "🔒 " : ""}
              {title || "(无标题)"}
            </CardTitle>
            <span className="text-xs text-muted-foreground shrink-0">
              {formatDateTime(message.created_at)}
            </span>
          </div>
          {(decrypted?.subtitle || message.subtitle) && (
            <CardDescription className="break-all">
              {decrypted?.subtitle || message.subtitle}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {message.encrypted && decryptError && (
            <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/10 p-3 text-sm text-yellow-700 dark:text-yellow-400">
              {decryptError}
            </div>
          )}
          {message.encrypted && !decrypted && !decryptError && (
            <p className="text-sm text-muted-foreground">解密中...</p>
          )}
          {body &&
            (isMarkdown ? (
              <Markdown text={body} />
            ) : (
              <p className="text-sm whitespace-pre-wrap break-all">{body}</p>
            ))}
          {url && (
            <a href={url} target="_blank" rel="noreferrer" className="block text-sm text-primary underline break-all">
              {url}
            </a>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{message.group_name}</Badge>
            {message.level !== "active" && <Badge variant="secondary">{message.level}</Badge>}
            {message.encrypted === 1 && <Badge variant="secondary">端到端加密</Badge>}
            {message.notif_id && (
              <Badge variant="outline" className="font-mono text-xs">
                id: {message.notif_id}
              </Badge>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function MessageDetail() {
  return (
    <MasterKeyGate>
      <Detail />
    </MasterKeyGate>
  );
}
