import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface SwipeAction {
  label: string;
  icon: ReactNode;
  /** Background colour classes, e.g. "bg-destructive". */
  className: string;
  onClick: () => void;
}

const ACTION_WIDTH = 76;
/** Movement before a drag picks an axis; below it a tap stays a tap. */
const SLOP = 8;

/**
 * A list row that slides left to reveal actions (touch, pen or mouse). Vertical drags are
 * left to the page (`touch-action: pan-y`). While open, a tap on the row closes it instead
 * of following its link. Only one row should be open at a time: the parent owns `open`.
 */
export function SwipeRow({
  open,
  onOpenChange,
  actions,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: SwipeAction[];
  children: ReactNode;
}) {
  const width = ACTION_WIDTH * actions.length;
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ x: number; y: number; base: number; axis: "x" | "y" | null } | null>(null);
  const dragged = useRef(false);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragged.current = false;
    start.current = { x: event.clientX, y: event.clientY, base: open ? -width : 0, axis: null };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    const dx = event.clientX - s.x;
    const dy = event.clientY - s.y;
    if (s.axis === null) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      s.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (s.axis === "x") event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (s.axis !== "x") return;
    // Resist past the actions, and don't slide right of closed.
    const raw = s.base + dx;
    setDrag(raw < -width ? -width + (raw + width) / 3 : Math.min(0, raw));
  };

  const onPointerEnd = () => {
    const s = start.current;
    start.current = null;
    if (s?.axis === "x") {
      dragged.current = true;
      onOpenChange((drag ?? 0) < -width / 2);
    }
    setDrag(null);
  };

  const offset = drag ?? (open ? -width : 0);

  return (
    <div className="relative overflow-hidden">
      {/* Hidden while closed, so no sliver shows at the row's edges. */}
      <div
        className={cn("absolute inset-y-0 right-0 flex", offset === 0 && !open && "invisible")}
        style={{ width }}
        aria-hidden={!open}
        inert={!open}
      >
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={cn(
              "flex flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold text-white",
              action.className
            )}
            onClick={() => {
              onOpenChange(false);
              action.onClick();
            }}
          >
            {action.icon}
            {action.label}
          </button>
        ))}
      </div>
      <div
        className={cn("relative bg-background touch-pan-y", drag === null && "transition-transform duration-200 ease-out")}
        style={{ transform: `translateX(${offset}px)` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onClickCapture={(event) => {
          if (dragged.current || open) {
            event.preventDefault();
            event.stopPropagation();
            if (!dragged.current) onOpenChange(false);
          }
          dragged.current = false;
        }}
      >
        {children}
      </div>
    </div>
  );
}
