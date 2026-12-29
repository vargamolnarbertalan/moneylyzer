// Advisor conversation helpers: the quick prompts, the sessionStorage-backed conversation, the hand-over
// from the Overview card, and the history the API wants.
import type { AnswerMeta, AttachedFile, ChatTurn, DataLevel, Effort } from "./api";
import { EFFORTS } from "./effort";
import { readSession, removeSession, writeSession } from "./storage";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Only on questions: the files attached to it (names and sizes; the files themselves are not kept). */
  files?: AttachedFile[];
  /** Only on a question whose answer is still open: the attempt at it to come back to (server/runs.py). */
  run?: string;
  /** Only on answers. */
  meta?: AnswerMeta;
}

export interface Chat {
  /** The saved conversation this chat's answers go to (Recent conversations). */
  conversationId: string;
  providerId: string | null;
  /** Effort chosen in this conversation; null means the model's saved effort. Never saved to the model. */
  effort?: Effort | null;
  messages: ChatMessage[];
}

const isEffort = (v: unknown): v is Effort => typeof v === "string" && (EFFORTS as readonly string[]).includes(v);

const CHAT_KEY = "lia-advisor-chat";
const PENDING_KEY = "lia-advisor-pending";
export const MAX_HISTORY = 24;
export const MAX_QUESTION = 8000;

export interface QuickPrompt {
  label: string;
  question: string;
}

// What paid portfolio tools sell (diversification and risk scores, SWOT-style reviews, stress tests, goal
// planners, fee analysers, rebalancing checks), written as prompts the analyst can answer from the data it
// gets. The Overview card shows the first three; the AI analyst page has all of them behind its "Conversation starters" button.
export const QUICK_PROMPTS: readonly QuickPrompt[] = [
  {
    label: "Daily briefing",
    question:
      "Daily briefing: what moved in my portfolio today and why, which news items matter for my holdings and which are noise, and what, if anything, deserves my attention. Keep it short.",
  },
  {
    label: "Monthly check-up",
    question:
      "Give me a monthly check-up of my portfolio in these sections, in this order: Summary (three lines); What changed this month (holdings, markets, news); Rules and preferences (each standing rule and preference: met, drifting or broken, with the figure that shows it); Risks to watch; Data gaps (anything missing, stale or unpriced, or \"none\"). Finish with Recommendations if direct recommendations are enabled for me, otherwise with Options.",
  },
  {
    label: "Diversification score",
    question:
      "Score my diversification from 0 to 100 and show the working: (1) concentration: the Herfindahl index (the sum of squared weights) and the effective number of holdings (1 divided by it); (2) the combined weight of my top 3 holdings; (3) how spread my currencies are; (4) the share of all holding pairs (n × (n − 1) / 2) correlated above 0.7, where pairs not listed are weaker than the weakest listed. For each part give the formula, its sub-score and its weight in the total. Then give the total, the three biggest drivers and what would raise the score most. Where sector or region data is not supplied, say so instead of guessing.",
  },
  {
    label: "SWOT analysis",
    question:
      "Write a SWOT analysis of my portfolio: strengths, weaknesses, opportunities and threats, at most four points each, every point backed by a figure from my data, the market context or a dated news item. Finish with the three questions I should think about.",
  },
  {
    label: "Risk & safety score",
    question:
      "Give my portfolio a risk score from 1 (very low) to 10 (very high) and show the working: weighted volatility, each holding's current drawdown from its peak, each holding's approximate share of the total risk (approximate where correlation pairs are missing), and currency risk. Compare the score with my risk tolerance and horizon and say plainly whether they match. Then check safety beyond price swings: how concentrated I am in one platform or one issuer (if you cannot see my platforms, say so in one line and skip that part), which investor and deposit protection schemes and limits apply (check them live; if you cannot see my amounts, state the limits and let me compare), and how easily each holding can be sold.",
  },
  {
    label: "Set up a goal",
    question:
      "Help me set up a financial goal. Interview me one question at a time, at most 8 questions: what the goal is, by when, how big it is compared with my current portfolio (for example twice its size), how much I expect to add each year as a share of the portfolio, how I would react to a 20% drop on the way, and any fixed constraints. Wait for each answer before asking the next. Then summarise the goal and show how the portfolio and contributions could cover it in a pessimistic, a base and an optimistic case, with the assumptions stated. Finish with a one-line version without any amounts that I can paste into the Notes field of my investing preferences in Settings.",
  },
  {
    label: "Platforms & fees",
    question:
      "Review where I hold my investments and what that costs me. Compare the platforms in my purchases with the two or three strongest alternatives available in my country on commissions, currency conversion, custody and account fees, plans, investor protection and product range, checked live with sources and dates. Then set out my options (keep as is, consolidate or split) with the cost, risk and effort of each, and whether buying government securities directly from the state is better. If you cannot see my platforms or my country, ask me where I hold my investments and where I live; never ask for amounts.",
  },
  {
    label: "Stress test",
    question:
      "Stress-test my portfolio, one scenario at a time: global equities fall 20%; interest rates rise 1 percentage point; oil rises 30%; the US dollar moves 10% either way against my reporting currency; a 2008-style crisis. Use my weights, the correlations and my currency exposure. For each scenario give a rough range for the whole portfolio, the holdings hit hardest, and the assumptions behind the estimate.",
  },
  {
    label: "Five perspectives",
    question:
      "Review my portfolio from five perspectives, a short paragraph each: a cautious investor close to retirement, a long-term growth investor, a macro strategist, a planner focused on costs and taxes, and a sceptic looking for what could go badly wrong. Then say where they agree and where they disagree.",
  },
  {
    label: "Rules & drift check",
    question:
      "Check my portfolio against my standing rules, my preferences and my notes, and list every breach, and any drift from targets they state, with its size. Then describe three ways to rebalance (new money only, partial, full) with the effect, costs and tax points (in general terms) of each.",
  },
  {
    label: "Buying habits",
    question:
      "Review my buying habits from my purchase history: how do my purchase prices compare with today's prices and trend (no price history around each purchase is supplied, so say what you cannot tell), how regular are my contributions, how spread across platforms, and do the purchases follow my rules and horizon? Score each from 0 to 5 with the evidence, then suggest process rules that would help. If you cannot see my purchases because this model gets relative figures only, say so in one line and stop.",
  },
  {
    label: "What to watch next",
    question: "What should I watch next: upcoming events, price levels and news that could affect my holdings, with dates where known.",
  },
];

export function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const CONVERSATION_ID = /^[A-Za-z0-9_-]{8,40}$/;

/** A new, empty conversation (its own id: the server saves its answers under it). */
export function freshChat(providerId: string | null, effort: Effort | null = null): Chat {
  return { conversationId: newId(), providerId, effort, messages: [] };
}

export function loadChat(): Chat {
  const c = readSession<Chat>(CHAT_KEY);
  if (!c || !Array.isArray(c.messages)) return freshChat(null);
  const messages = c.messages.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string");
  return {
    conversationId: typeof c.conversationId === "string" && CONVERSATION_ID.test(c.conversationId) ? c.conversationId : newId(),
    providerId: typeof c.providerId === "string" ? c.providerId : null,
    effort: isEffort(c.effort) ? c.effort : null,
    messages,
  };
}

export function saveChat(chat: Chat): void {
  writeSession(CHAT_KEY, { conversationId: chat.conversationId, providerId: chat.providerId, effort: chat.effort ?? null, messages: chat.messages.slice(-80) });
}

export function clearChat(): void {
  removeSession(CHAT_KEY);
}

/** Questions the Overview card hands over to the AI analyst page, through sessionStorage: they wait there while an
 *  answer is still on its way, so leaving the page doesn't lose them. */
export interface QueuedQuestion {
  question: string;
  holding: string | null;
}

export function queuedQuestions(): QueuedQuestion[] {
  const stored = readSession<unknown>(PENDING_KEY);
  return (Array.isArray(stored) ? stored : [stored]).flatMap((p: { question?: unknown; holding?: unknown } | null) =>
    p && typeof p.question === "string" && p.question.trim() ? [{ question: p.question, holding: typeof p.holding === "string" ? p.holding : null }] : [],
  );
}

export function queueQuestion(question: string, holding?: string): void {
  writeSession(PENDING_KEY, [...queuedQuestions(), { question, holding: holding ?? null }]);
}

/** Takes the first one off the list, and returns what is left. */
export function dropQueuedQuestion(): QueuedQuestion[] {
  const rest = queuedQuestions().slice(1);
  if (rest.length) writeSession(PENDING_KEY, rest);
  else removeSession(PENDING_KEY);
  return rest;
}

/** The last turns before a question, as the API wants them: plain question and answer text, at most 24 entries. */
/** Index of the oldest message the next question still sends (historyBefore keeps the last MAX_HISTORY);
 *  0 while the whole conversation fits. Messages before it are no longer seen by the analyst. */
export function memoryStart(messages: readonly ChatMessage[]): number {
  return Math.max(0, messages.length - MAX_HISTORY);
}

/** The conversation as a Markdown document: questions, answers with their model, effort and sources. */
export function conversationMarkdown(messages: readonly ChatMessage[], exportedAt: Date, aiNote: string): string {
  const lines = [`# AI analyst conversation`, "", `Exported from Moneylyzer on ${exportedAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`, "", `> ${aiNote}`];
  for (const m of messages) {
    if (m.role === "user") {
      lines.push("", "## Question", "", m.content);
      if (m.files?.length) lines.push("", "Attached: " + m.files.map((f) => f.name).join(", "));
      continue;
    }
    const meta = m.meta;
    const by = meta ? [meta.provider.name, meta.model, meta.effort ? (meta.effort === "default" ? "model default effort" : `effort ${meta.effort}`) : null].filter(Boolean).join(" · ") : null;
    lines.push("", by ? `## Answer (${by})` : "## Answer", "", m.content);
    if (meta?.stopped) lines.push("", "_Stopped before its end._");
    const sources = meta?.sources ?? [];
    if (sources.length) {
      lines.push("", "Sources:");
      for (const s of sources) lines.push(`- [${(s.title || s.url).replace(/[[\]]/g, "")}](${s.url})`);
    }
  }
  return lines.join("\n") + "\n";
}

export function historyBefore(messages: readonly ChatMessage[], index: number): ChatTurn[] {
  return messages
    .slice(0, index)
    // files go with their own question only: say so, or a follow-up ("row 12 of that statement?") invites
    // the model to answer from its earlier summary as if it still had the file
    .map((m) => ({
      role: m.role,
      content: m.files?.length ? `${m.content}\n\n(Attached to this question and not sent again: ${m.files.map((f) => f.name).join(", ")}.)` : m.meta?.stopped ? `${m.content}\n\n(The user stopped this answer before its end.)` : m.content,
    }) satisfies ChatTurn)
    .slice(-MAX_HISTORY);
}

/** The sharing level this conversation's answers were written at (none yet: undefined). A conversation stays
 *  at one level: the server refuses to continue it on a model whose level differs, so answers written
 *  from full detail never reach a model on relative figures. */
export function conversationLevel(messages: readonly ChatMessage[]): DataLevel | undefined {
  const levels = messages.map((m) => m.meta?.shared?.data_level).filter((l): l is DataLevel => l !== undefined);
  if (levels.length === 0) return undefined;
  return levels.includes("full") ? "full" : "relative"; // one full-detail answer makes the conversation full detail
}

/** Only http(s) links are ever rendered as links. */
export function safeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function relativeTime(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} d ago`;
  return new Date(t).toISOString().slice(0, 10);
}
