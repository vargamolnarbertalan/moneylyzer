// How a question to the AI analyst is sent (Settings > Sending questions). Self-contained (no imports) so
// Node's test runner can load it.

/** "enter": Enter sends, Shift+Enter adds a line. "ctrl_enter": Ctrl+Enter (⌘+Enter on a Mac) sends, Enter adds a line. */
export const SEND_KEYS = ["enter", "ctrl_enter"] as const;
export type SendKey = (typeof SEND_KEYS)[number];

/** How long Send must be held when "Hold to send" is on. */
export const HOLD_MS = 800;

interface KeyPress {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** Enter that only accepts a word an input method is composing. */
  isComposing: boolean;
}

export function sendsQuestion(e: KeyPress, mode: SendKey): boolean {
  if (e.key !== "Enter" || e.isComposing) return false;
  return mode === "ctrl_enter" ? e.ctrlKey || e.metaKey : !e.shiftKey;
}

/** The message box's placeholder: says what sends, where there is a key for it. */
export function composerHint(mode: SendKey, touch: boolean): string {
  const ask = "Ask the AI analyst…";
  if (mode === "ctrl_enter") return touch ? ask : `${ask}  (Ctrl+Enter sends)`;
  return touch ? `${ask}  (Enter sends)` : `${ask}  (Enter sends, Shift+Enter adds a line)`;
}
