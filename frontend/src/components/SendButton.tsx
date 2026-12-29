import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { HOLD_MS } from "../sendKey";

const HINT_MS = 2500;

/** Sends a question: a plain submit button, or with `hold` one that must be held for HOLD_MS (it fills up
 *  meanwhile), so a stray tap sends nothing. Space or Enter held on the focused button counts the same. */
export function SendButton({ hold, disabled, className, onSend, children }: {
  hold: boolean;
  disabled: boolean;
  className: string;
  onSend: () => void;
  children: ReactNode;
}) {
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const timer = useRef<number | null>(null);
  const send = useRef(onSend);
  send.current = onSend;

  const cancel = () => {
    if (timer.current === null) return false;
    window.clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
    return true;
  };
  useEffect(() => () => void cancel(), []);
  useEffect(() => {
    if (disabled) cancel(); // e.g. a file started loading: letting go must not leave a send behind
  }, [disabled]);
  useEffect(() => {
    if (!hint) return;
    const t = window.setTimeout(() => setHint(false), HINT_MS);
    return () => window.clearTimeout(t);
  }, [hint]);

  if (!hold) {
    return (
      <button type="submit" className={className} disabled={disabled}>
        {children}
      </button>
    );
  }

  const press = () => {
    if (disabled || timer.current !== null) return;
    setHint(false);
    setHolding(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setHolding(false);
      send.current();
    }, HOLD_MS);
  };
  const release = () => {
    if (cancel()) setHint(true);
  };
  const isKey = (e: KeyboardEvent) => e.key === "Enter" || e.key === " ";
  return (
    <span className="hold-wrap">
      <button
        type="button"
        className={`${className} hold-btn${holding ? " holding" : ""}`}
        style={{ "--hold": `${HOLD_MS}ms` } as CSSProperties}
        disabled={disabled}
        title="Press and hold to send"
        onPointerDown={(e) => {
          if (e.button === 0) press();
        }}
        onPointerUp={release}
        onPointerLeave={release}
        onPointerCancel={release}
        onContextMenu={(e) => e.preventDefault()} // a long press on a phone
        onKeyDown={(e) => {
          if (!isKey(e)) return;
          e.preventDefault();
          if (!e.repeat) press();
        }}
        onKeyUp={(e) => {
          if (isKey(e)) release();
        }}
        onBlur={release}
      >
        {children}
        <span className="sr-only"> (press and hold)</span>
      </button>
      <span className="hold-hint" role="status">
        {hint ? "Hold to send" : ""}
      </span>
    </span>
  );
}
