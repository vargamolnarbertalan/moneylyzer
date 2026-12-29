// A streamed AI answer (POST /api/advisor/ask/stream): the server-sent-event reader, the steps shown while
// the model works, and the text preview. Self-contained (no imports) so Node's test runner can load it.

/** A progress step from the server: kind "thinking" | "search" | "read" (and "writing", added here). */
export interface Step {
  kind: string;
  detail: string | null;
}

export interface SseEvent {
  event: string;
  data: string;
}

/** Returns a function that takes the next chunk of the response text and gives back the events completed so
 * far (the server-sent events format: blocks split by a blank line, "event:" and "data:" fields, ":" comments). */
export function sseParser(): (chunk: string) => SseEvent[] {
  let buffer = "";
  return (chunk) => {
    let text = buffer + chunk;
    let held = "";
    if (text.endsWith("\r")) {
      held = "\r"; // may be the first half of a CRLF split across chunks
      text = text.slice(0, -1);
    }
    const blocks = text.replace(/\r\n?/g, "\n").split("\n\n");
    buffer = blocks.pop() + held;
    const out: SseEvent[] = [];
    for (const block of blocks) {
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (!line || line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        let value = colon < 0 ? "" : line.slice(colon + 1);
        if (value.startsWith(" ")) value = value.slice(1);
        if (field === "event") event = value;
        else if (field === "data") data.push(value);
      }
      if (data.length) out.push({ event, data: data.join("\n") });
    }
    return out;
  };
}

const CARD = "moneylyzer-proposal";
const CARD_BLOCK = /```[ \t]*moneylyzer-proposal\b[\s\S]*?```/g;
const CARD_OPEN = /```[ \t]*moneylyzer-proposal\b/;
const FENCE_TAIL = /^[ \t]*(`{1,3})[ \t]*([a-z-]*)$/;

/** The answer so far, as it may be shown: change-card blocks (the server turns them into buttons at the end)
 * are left out, whether closed or still being written, and so is a last line that may be starting one. */
export function answerPreview(raw: string): string {
  let text = raw.replace(CARD_BLOCK, "");
  const open = text.search(CARD_OPEN);
  if (open >= 0) text = text.slice(0, open);
  const lineStart = text.lastIndexOf("\n") + 1;
  const tail = FENCE_TAIL.exec(text.slice(lineStart));
  const ticks = tail?.[1] ?? "";
  const lang = tail?.[2] ?? "";
  if (tail && (ticks.length < 3 ? lang === "" : CARD.startsWith(lang))) text = text.slice(0, lineStart);
  return text;
}

export function stepLabel(step: Step): string {
  switch (step.kind) {
    case "thinking":
      return "Thinking";
    case "search":
      return step.detail ? `Searching the web: “${step.detail}”` : "Searching the web";
    case "read":
      return step.detail ? `Reading ${step.detail}` : "Reading a web page";
    case "writing":
      return "Writing the answer";
    default:
      return "Working";
  }
}

/** The newest `max` steps, and how many earlier ones are left out. */
export function visibleSteps(steps: Step[], max: number): { shown: Step[]; hidden: number } {
  return { shown: steps.slice(-max), hidden: Math.max(0, steps.length - max) };
}
