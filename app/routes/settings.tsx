import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { clearMasterKey, getMasterKey, setMasterKey } from "@/lib/api";
import { clearEncryptionKey, getEncryptionKey, setEncryptionKey } from "@/lib/crypto";
import type { Route } from "./+types/settings";

export function meta({}: Route.MetaArgs) {
  return [{ title: "Settings - PWA Push" }];
}

function maskKey(key: string): string {
  if (key.length <= 4) return "••••";
  return `${"•".repeat(Math.max(4, key.length - 4))}${key.slice(-4)}`;
}

export default function Settings() {
  const [masterKey, setMasterKeyState] = useState<string | null>(null);
  const [masterInput, setMasterInput] = useState("");
  const [encryptionKey, setEncryptionKeyState] = useState<string>("");
  const [encryptionInput, setEncryptionInput] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    setMasterKeyState(getMasterKey());
    getEncryptionKey().then(setEncryptionKeyState);
  }, []);

  const saveMaster = useCallback(() => {
    if (!masterInput.trim()) return;
    setMasterKey(masterInput);
    setMasterKeyState(masterInput.trim());
    setMasterInput("");
    setNotice("主密钥已保存到本机浏览器");
    setError("");
  }, [masterInput]);

  const clearMaster = useCallback(() => {
    if (!confirm("清除本机保存的主密钥？清除后需重新输入才能使用管理功能。")) return;
    clearMasterKey();
    setMasterKeyState("");
    setNotice("主密钥已清除");
    setError("");
  }, []);

  const saveEncryption = useCallback(async () => {
    const key = encryptionInput.trim();
    if (key.length !== 16 && key.length !== 32) {
      setError("加密密钥必须是 16 或 32 个字符（与发送端使用的密钥一致）");
      setNotice("");
      return;
    }
    await setEncryptionKey(key);
    setEncryptionKeyState(key);
    setEncryptionInput("");
    setNotice("加密密钥已保存（仅存于本机 IndexedDB，服务端无法读取）");
    setError("");
  }, [encryptionInput]);

  const clearEncryption = useCallback(async () => {
    if (!confirm("清除本机加密密钥？清除后无法解密加密推送。")) return;
    await clearEncryptionKey();
    setEncryptionKeyState("");
    setNotice("加密密钥已清除");
    setError("");
  }, []);

  const origin = typeof window !== "undefined" ? window.location.origin : "https://push.example.com";

  return (
    <div className="max-w-2xl mx-auto p-4 space-y-6">
      <h1 className="text-2xl font-bold">Settings</h1>

      {notice && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm">{notice}</div>
      )}
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">主密钥 MASTER_KEY</CardTitle>
            <Badge variant={masterKey ? "default" : "secondary"}>
              {masterKey ? "已配置" : "未配置"}
            </Badge>
          </div>
          <CardDescription>
            用于发送管理接口（发送、设备管理、消息中心）。只保存在本机浏览器。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {masterKey && (
            <code className="block text-xs font-mono bg-muted p-2 rounded break-all">
              {maskKey(masterKey)}
            </code>
          )}
          <div className="flex items-center gap-2">
            <Input
              type="password"
              value={masterInput}
              onChange={(e) => setMasterInput(e.target.value)}
              placeholder={masterKey ? "输入新密钥替换" : "输入 MASTER_KEY"}
            />
            <Button onClick={saveMaster} disabled={!masterInput.trim()}>
              保存
            </Button>
            {masterKey && (
              <Button variant="outline" onClick={clearMaster}>
                清除
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">端到端加密密钥</CardTitle>
            <Badge variant={encryptionKey ? "default" : "secondary"}>
              {encryptionKey ? "已配置" : "未配置"}
            </Badge>
          </div>
          <CardDescription>
            Bark 兼容的 AES-CBC 密钥（16 字符）。加密推送的内容服务器无法读取，只在本机解密。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              type="password"
              value={encryptionInput}
              onChange={(e) => setEncryptionInput(e.target.value)}
              placeholder="16 或 32 字符密钥"
            />
            <Button onClick={saveEncryption} disabled={!encryptionInput.trim()}>
              保存
            </Button>
            {encryptionKey && (
              <Button variant="outline" onClick={clearEncryption}>
                清除
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            加密示例：先生成 JSON 载荷，再用相同密钥 AES-128-CBC 加密，最后把 ciphertext 与 iv
            传给发送接口（见下方 API 参考）。
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">API 参考</CardTitle>
          <CardDescription>所有发送接口都需要主密钥（Bark 风格 URL 用 device key 本身鉴权）</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          <code className="block break-all bg-muted p-2 rounded">
            curl -X POST {origin}/api/send -H "Authorization: Bearer &lt;MASTER_KEY&gt;" -H
            "Content-Type: application/json" -d '{`{"title":"Hi","body":"Hello"}`}'
          </code>
          <code className="block break-all bg-muted p-2 rounded">
            curl {origin}/&lt;deviceKey&gt;/Title/Body?group=vip&url=https://example.com
          </code>
          <code className="block break-all bg-muted p-2 rounded">
            curl -X POST {origin}/push -H "Content-Type: application/json" -d
            '{`{"device_key":"<deviceKey>","body":"Hello"}`}'
          </code>
          <code className="block break-all bg-muted p-2 rounded">
            curl {origin}/api/devices -H "Authorization: Bearer &lt;MASTER_KEY&gt;"
          </code>
          <p className="text-muted-foreground">
            MCP 端点：POST {origin}/mcp（Bearer 主密钥）· 支持更多参数：subtitle、markdown、badge、
            id、ttl、level、scheduledAt、toGroup、deviceKeys。
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
