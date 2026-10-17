import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";

export type ToastTone = "default" | "success" | "error";

export interface ToastOptions {
  tone?: ToastTone;
  /** A single action, e.g. Undo. Tapping it also closes the toast. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds before it closes; defaults to 3 s, 6 s for errors. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  message: string;
}

interface ToastApi {
  /** Shows a short message at the bottom of the screen; returns its id. */
  toast: (message: string, options?: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** At most this many toasts show at once; older ones make way. */
const MAX_VISIBLE = 3;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((message: string, options: ToastOptions = {}) => {
    const id = nextId.current++;
    setItems((prev) => [...prev, { id, message, ...options }].slice(-MAX_VISIBLE));
    return id;
  }, []);

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-90 flex flex-col items-center gap-2 px-4"
        // Above a page's bottom bar (answer bar, toolbar) when one sets --bottom-bar.
        style={{
          paddingBottom:
            "max(calc(max(1rem, env(safe-area-inset-bottom)) + 0.5rem), calc(var(--bottom-bar, 0px) + 0.5rem))",
        }}
      >
        {items.map((item) => (
          <Toast key={item.id} item={item} onClose={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ item, onClose }: { item: ToastItem; onClose: () => void }) {
  const { message, tone = "default", action, duration = tone === "error" ? 6000 : 3000 } = item;

  useEffect(() => {
    const timer = setTimeout(onClose, duration);
    return () => clearTimeout(timer);
    // The timer starts once per toast; onClose is a fresh closure on every render.
  }, [duration]);

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-2xl bg-foreground py-3 pr-2 pl-4 text-sm text-background shadow-lg duration-200 animate-in fade-in-0 slide-in-from-bottom-4 motion-reduce:animate-none"
      onClick={action ? undefined : onClose}
    >
      {tone === "success" && <CircleCheckIcon className="size-4 shrink-0 text-green-400 dark:text-green-600" aria-hidden />}
      {tone === "error" && <CircleAlertIcon className="size-4 shrink-0 text-red-400 dark:text-red-600" aria-hidden />}
      <p className="min-w-0 flex-1 py-1 break-words">{message}</p>
      {action && (
        <button
          type="button"
          className="-my-1 h-9 shrink-0 rounded-lg px-3 font-semibold text-indigo-300 hover:bg-background/10 dark:text-indigo-600"
          onClick={() => {
            action.onClick();
            onClose();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast needs a ToastProvider");
  return api;
}
