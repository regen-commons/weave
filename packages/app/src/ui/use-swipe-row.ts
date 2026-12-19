import { useEffect, useRef, useState } from "react";
import { bounceAtEdges } from "@regen-commons/design-system/carousel";

/**
 * A list that swipes sideways where it is narrow: it bounces at either end (DL-128), and takes the
 * keyboard's focus while it scrolls, so it can be moved along without a pointer.
 */
export function useSwipeRow(count: number) {
  const list = useRef<HTMLUListElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const row = bounceAtEdges(element);
    const measure = () => setScrolls(element.scrollWidth > element.clientWidth + 1);
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => { row.dispose(); observer?.disconnect(); };
  }, [count]);
  return { ref: list, tabIndex: scrolls ? 0 : undefined } as const;
}
