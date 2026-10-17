// iOS-style inset grouped list for the client's Settings pages.
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A Settings page: back link, large title, then groups. */
export function SettingsPage({
  title,
  back,
  children,
}: {
  title: string;
  back: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="pb-8">
      <Link to={back.to} className={cn(buttonVariants({ variant: "ghost" }), "-ml-2 h-11 px-2 text-base text-primary")}>
        <ChevronLeftIcon className="size-5" />
        {back.label}
      </Link>
      <h1 className="mt-1 mb-5 text-[2rem] leading-tight font-bold tracking-tight">{title}</h1>
      <div className="space-y-6">{children}</div>
    </div>
  );
}

/** A titled group of rows with an optional explanation underneath. */
export function SettingsGroup({
  header,
  footer,
  children,
}: {
  header?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      {header && <h2 className="px-4 pb-1.5 text-[13px] text-muted-foreground">{header}</h2>}
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-foreground/5 dark:ring-0">{children}</div>
      {footer && <p className="px-4 pt-1.5 text-xs leading-relaxed text-muted-foreground">{footer}</p>}
    </section>
  );
}

const ROW =
  "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-[15px] [&+&]:border-t [&+&]:border-border/70";

/**
 * One row: a label on the left and a value or control on the right. With `to` it opens a
 * sub-page (chevron); with `onClick` it is a button (an action row, `tone` colours it).
 */
export function SettingsRow({
  label,
  value,
  to,
  onClick,
  tone,
  children,
  className,
}: {
  label: ReactNode;
  value?: ReactNode;
  to?: string;
  onClick?: () => void;
  tone?: "accent" | "destructive";
  children?: ReactNode;
  className?: string;
}) {
  const toneClass = tone === "accent" ? "text-primary" : tone === "destructive" ? "text-destructive" : "";
  const content = (
    <>
      <span className={cn("min-w-0 shrink-0", toneClass, !value && !children && "flex-1")}>{label}</span>
      {(value !== undefined || children) && (
        <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5 text-muted-foreground">
          {value !== undefined && <span className="min-w-0 truncate">{value}</span>}
          {children}
        </span>
      )}
      {to && <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />}
    </>
  );
  if (to) {
    return (
      <Link to={to} className={cn(ROW, "transition-colors active:bg-muted", className)}>
        {content}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn(ROW, "transition-colors active:bg-muted", className)}>
        {content}
      </button>
    );
  }
  return <div className={cn(ROW, className)}>{content}</div>;
}
