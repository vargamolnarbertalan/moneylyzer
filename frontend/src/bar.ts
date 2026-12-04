import type { CSSProperties } from "react";

/** Style for a bar fill (`.bars .b .t i`) showing `fraction` (0..1) of its track. The fill stays full width and
 *  slides left, so its length animates as a transform; its gradient is sized to the visible part (anchored right)
 *  so a short bar still shows the whole gradient. */
export function barFill(fraction: number): CSSProperties {
  const pct = Math.min(Math.max(fraction, 0), 1) * 100;
  return { transform: `translateX(${(pct - 100).toFixed(1)}%)`, backgroundSize: `${pct.toFixed(1)}% 100%` };
}
