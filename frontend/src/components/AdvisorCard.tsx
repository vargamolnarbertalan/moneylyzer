import { useId, useState, type FormEvent } from "react";
import { QUICK_PROMPTS, clearChat, freshChat, loadChat, queueQuestion, saveChat, type Chat } from "../advisor";
import { RELATIVE_ITEMS, endpoints } from "../api";
import { ShieldCheck, Sparkles } from "lucide-react";
import { useResource } from "../hooks";
import { usePref } from "../prefs";
import { Link, navigate } from "../router";
import { SEND_KEYS, sendsQuestion } from "../sendKey";
import { AiMark } from "./AiMark";
import { Card } from "./Card";
import { SendButton } from "./SendButton";
import { ModelMenu, withEffort, chatModel } from "./ai/ChatPickers";

const CHIPS = QUICK_PROMPTS.slice(0, 3);

/** Overview card: one line to ask the AI analyst. Submitting opens its page with the question already sent. */
export function AdvisorCard({ className }: { className?: string }) {
  const uid = useId();
  const [text, setText] = useState("");
  // The same conversation the AI analyst page continues: a model or effort picked here is what answers there.
  const providers = useResource(() => endpoints.aiProviders(), []);
  const [chat, setChatState] = useState<Chat>(() => loadChat());
  const setChat = (next: Chat) => {
    saveChat(next);
    setChatState(next);
  };
  const list = providers.data ?? [];
  const { selected } = chatModel(chat, list);
  const [sendKey] = usePref("send_key", SEND_KEYS, "enter");
  const [sendHold] = usePref("send_hold", ["off", "on"], "off");

  const go = (question: string) => {
    const q = question.trim();
    if (!q) return;
    queueQuestion(q);
    navigate("/analyst");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    go(text);
  };

  return (
    <Card as="section" className={`ai ${className ?? ""}`.trim()} aria-labelledby={`${uid}h`}>
      <div className="card-h">
        <div className="who">
          <AiMark />
          <h2 id={`${uid}h`}>AI analyst</h2>
        </div>
        <span className="tag">online · on send</span>
      </div>
      <form className="advisor-ask" onSubmit={submit}>
        <label className="sr-only" htmlFor={`${uid}q`}>
          Ask about your portfolio
        </label>
        <input
          id={`${uid}q`}
          className="input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // the same keys as in the AI analyst's message box (Settings > Sending questions)
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (sendsQuestion({ key: e.key, shiftKey: false, ctrlKey: e.ctrlKey, metaKey: e.metaKey, isComposing: false }, sendKey)) go(text);
          }}
          placeholder="Ask about your portfolio…"
          autoComplete="off"
          maxLength={2000}
        />
        <ModelMenu
          chat={chat}
          list={list}
          loading={providers.loading}
          side="bottom"
          onModel={(v) => {
            clearChat(); // another model starts a new conversation, as on the AI analyst page
            setChat(freshChat(v));
          }}
          onEffort={(v) => setChat(withEffort(chat, selected, v))}
        />
        <SendButton hold={sendHold === "on"} className="btn ask-btn" onSend={() => go(text)} disabled={!text.trim()}>
          <Sparkles aria-hidden="true" />
          {/* Both labels share one grid cell, so the button is as wide as the longer one and the hover
              swap never moves anything. The accessible name stays "Ask". */}
          <span className="ask-labels">
            <span className="ask-rest">Ask</span>
            <span className="ask-hover" aria-hidden="true">
              Ask away
            </span>
          </span>
        </SendButton>
      </form>
      <div className="chips" role="group" aria-label="Quick questions">
        {CHIPS.map((c) => (
          <button key={c.label} type="button" className="chip" onClick={() => go(c.question)}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="ai-foot">
        <p className="note">Shares {RELATIVE_ITEMS} only, unless you turned on full detail for a model in Data &amp; privacy. Not investment advice.</p>
        <Link className="link-btn" to="/privacy">
          <ShieldCheck aria-hidden="true" />
          Data &amp; privacy
        </Link>
      </div>
    </Card>
  );
}
