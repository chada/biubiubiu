import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiJson } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { EventSilenceField, EventSilenceRule, EventSeverity } from "@/lib/types";

const FIELDS: EventSilenceField[] = ["source", "fingerprint", "severity"];
const SEVERITIES: EventSeverity[] = ["info", "success", "warning", "error", "critical"];

export function SilenceSettings() {
  const { t } = useI18n();
  const [rules, setRules] = useState<EventSilenceRule[]>([]);
  const [field, setField] = useState<EventSilenceField>("source");
  const [value, setValue] = useState("");
  const [scope, setScope] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState("");
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiJson<{ rules: EventSilenceRule[] }>("/api/silences");
      setRules(data.rules);
    } catch (err) {
      setError(t.error(err, "common.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void reload(); }, [reload]);

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = value.trim();
    const source = scope.trim();
    if (
      !trimmed ||
      (scope !== "" && !source) ||
      (field === "severity" && !SEVERITIES.includes(trimmed as EventSeverity)) ||
      [...trimmed].length > (field === "fingerprint" ? 200 : 100) ||
      [...source].length > 100
    ) {
      setError(t("event.silences.invalid"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const data = await apiJson<{ rule: EventSilenceRule }>("/api/silences", {
        method: "POST",
        body: JSON.stringify({ field, value: trimmed, ...(source ? { source } : {}) }),
      });
      setRules((previous) => [data.rule, ...previous]);
      setValue("");
      setScope("");
    } catch (err) {
      setError(t.error(err, "common.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    setDeleting(id);
    setError("");
    try {
      await apiJson(`/api/silences/${encodeURIComponent(id)}`, { method: "DELETE" });
      setRules((previous) => previous.filter((rule) => rule.id !== id));
    } catch (err) {
      setError(t.error(err, "common.deleteFailed"));
    } finally {
      setDeleting("");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("event.silences.title")}</CardTitle>
        <CardDescription>{t("event.silences.description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <form onSubmit={create} className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>{t("event.silences.field")}</span>
            <Select value={field} onValueChange={(next) => { if (next) { setField(next as EventSilenceField); setValue(""); } }}>
              <SelectTrigger className="w-full" aria-label={t("event.silences.field")}>
                <SelectValue>{(selected: EventSilenceField) => t(`event.silences.field.${selected}`)}</SelectValue>
              </SelectTrigger>
              <SelectContent>{FIELDS.map((item) => <SelectItem key={item} value={item}>{t(`event.silences.field.${item}`)}</SelectItem>)}</SelectContent>
            </Select>
          </label>
          <label className="space-y-1 text-sm">
            <span>{t("event.silences.value")}</span>
            {field === "severity" ? (
              <Select value={value} onValueChange={(next) => setValue(next ?? "")}>
                <SelectTrigger className="w-full" aria-label={t("event.silences.value")}>
                  <SelectValue placeholder={t("event.silences.chooseSeverity")}>
                    {(selected: string) => selected ? t(`event.severity.${selected as EventSeverity}`) : t("event.silences.chooseSeverity")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>{SEVERITIES.map((item) => <SelectItem key={item} value={item}>{t(`event.severity.${item}`)}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <Input value={value} onChange={(e) => setValue(e.target.value)} maxLength={field === "fingerprint" ? 200 : 100} required />
            )}
          </label>
          <label className="space-y-1 text-sm sm:col-span-2">
            <span>{t("event.silences.scope")}</span>
            <Input value={scope} onChange={(e) => setScope(e.target.value)} maxLength={100} placeholder={t("event.silences.global")} />
          </label>
          <Button type="submit" disabled={saving || loading || Boolean(deleting)} className="sm:w-fit">
            {saving ? t("common.loading") : t("event.silences.add")}
          </Button>
        </form>
        {error && <p role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
        <div aria-live="polite" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{t("event.silences.rules")}</h3>
            <Button variant="ghost" size="sm" onClick={reload} disabled={loading || saving || Boolean(deleting)}>{t("common.refresh")}</Button>
          </div>
          {loading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("event.silences.empty")}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {rules.map((rule) => (
                <li key={rule.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="break-all font-medium">{t(`event.silences.field.${rule.field}`)}: {rule.value}</p>
                    <p className="break-all text-xs text-muted-foreground">
                      {rule.source ? t("event.silences.onlySource", { source: rule.source }) : t("event.silences.allSources")}
                      {" · "}{formatDateTime(rule.created_at)}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" disabled={Boolean(deleting) || saving || loading} onClick={() => remove(rule.id)} aria-label={t("event.silences.removeRule", { value: rule.value })}>
                    {deleting === rule.id ? t("common.loading") : t("common.delete")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
