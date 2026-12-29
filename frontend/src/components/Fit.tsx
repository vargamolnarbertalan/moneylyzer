import type { CSSProperties, ReactNode } from "react";
import { longestRun } from "../format";

/** A value in a number slot (`.big`, `.mid`) that shrinks to fit its card instead of breaking between
 *  digits: `--run` is the length of its longest unbreakable piece, which `.fit` in styles.css sizes against
 *  the card's width. `text` is what is shown; `children` replaces it when the markup is richer. */
export function Fit({ text, className, children }: { text: string; className?: string; children?: ReactNode }) {
  return (
    <span className={className ? `fit ${className}` : "fit"} style={{ "--run": longestRun(text) } as CSSProperties}>
      {children ?? text}
    </span>
  );
}
