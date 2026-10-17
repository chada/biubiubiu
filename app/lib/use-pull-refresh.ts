import { useEffect, useRef, useState } from "react";

/** Pull distance (after damping) that triggers a refresh. */
export const PULL_THRESHOLD = 64;
const MAX_PULL = 96;

/**
 * Pull to refresh for touch screens: dragging down while the page is scrolled to the top.
 * Returns how far the user has pulled (to size an indicator) and whether a refresh runs.
 * Installed apps have no browser reload, so this is the way to force one.
 */
export function usePullToRefresh(onRefresh: () => Promise<unknown>, enabled = true) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const busy = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    let startY: number | null = null;
    let distance = 0;

    const onStart = (event: TouchEvent) => {
      if (busy.current || window.scrollY > 0 || event.touches.length !== 1) return;
      startY = event.touches[0].clientY;
      distance = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (startY === null) return;
      const dy = event.touches[0].clientY - startY;
      // Scrolling up, or the page moved: this is not a pull.
      distance = dy > 0 && window.scrollY <= 0 ? Math.min(MAX_PULL, dy * 0.5) : 0;
      setPull(distance);
    };
    const onEnd = async () => {
      if (startY === null) return;
      startY = null;
      if (distance < PULL_THRESHOLD) {
        setPull(0);
        return;
      }
      busy.current = true;
      setRefreshing(true);
      setPull(PULL_THRESHOLD);
      try {
        await refreshRef.current();
      } finally {
        busy.current = false;
        setRefreshing(false);
        setPull(0);
      }
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    window.addEventListener("touchend", onEnd);
    window.addEventListener("touchcancel", onEnd);
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [enabled]);

  return { pull, refreshing };
}
