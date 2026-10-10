import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getMasterKey, setMasterKey } from "@/lib/api";

export function MasterKeyGate({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState<string | null>(null);
  const [input, setInput] = useState("");

  useEffect(() => {
    setStored(getMasterKey());
  }, []);

  if (stored === null) return null;

  if (stored) return <>{children}</>;

  return (
    <div className="max-w-md mx-auto p-4">
      <Card>
        <CardHeader>
          <CardTitle>需要主密钥</CardTitle>
          <CardDescription>
            该页面需要 MASTER_KEY。密钥只保存在本机浏览器中，不会上传到其他地方。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="MASTER_KEY"
            onKeyDown={(e) => {
              if (e.key === "Enter" && input.trim()) {
                setMasterKey(input);
                setStored(input.trim());
              }
            }}
          />
          <Button
            className="w-full"
            disabled={!input.trim()}
            onClick={() => {
              setMasterKey(input);
              setStored(input.trim());
            }}
          >
            解锁
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
