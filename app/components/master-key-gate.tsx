import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getMasterKey, setMasterKey } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

export function MasterKeyGate({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const { t } = useI18n();

  useEffect(() => {
    setStored(getMasterKey());
  }, []);

  if (stored === null) return null;

  if (stored) return <>{children}</>;

  return (
    <div className="max-w-md mx-auto p-4 pt-12 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{t("gate.title")}</CardTitle>
          <CardDescription>{t("gate.description")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t("settings.master.placeholder")}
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
            {t("gate.unlock")}
          </Button>
        </CardContent>
      </Card>
      <Link to="/" className="block text-center text-sm text-muted-foreground hover:text-foreground">
        {t("admin.backToApp")}
      </Link>
    </div>
  );
}
