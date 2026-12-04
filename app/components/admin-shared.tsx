import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { MessageKey } from "@/lib/i18n";

export const TIME_RANGES: Record<string, { ms: number; label: MessageKey }> = {
  "24h": { ms: 24 * 3600_000, label: "activity.filter.last24h" },
  "7d": { ms: 7 * 24 * 3600_000, label: "activity.filter.last7d" },
  "30d": { ms: 30 * 24 * 3600_000, label: "activity.filter.last30d" },
};

export function AlertBanner({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      {error && (
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-green-500/50 bg-green-500/10 p-3 text-sm break-all">
          {notice}
        </div>
      )}
    </>
  );
}

export function AdminHeader({ title, extra, actions }: { title: string; extra?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <h1 className="text-2xl font-bold">{title}{extra}</h1>
      {actions}
    </div>
  );
}

export function RefreshButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label: string }) {
  return <Button variant="outline" size="sm" onClick={onClick} disabled={disabled}>{label}</Button>;
}

export function EmptyCard({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent className="pt-6 text-center text-sm text-muted-foreground">{children}</CardContent>
    </Card>
  );
}

export function FilterSelect({
  value,
  onChange,
  label,
  triggerClassName,
  display,
  options,
}: {
  value: string;
  onChange: (value: string | null) => void;
  label: string;
  triggerClassName?: string;
  display?: (value: string) => ReactNode;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={triggerClassName} aria-label={label}>
        <SelectValue>{display}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
