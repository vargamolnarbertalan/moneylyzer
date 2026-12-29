import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Check, Copy, Download, ExternalLink, Ellipsis, History, Paperclip, SlidersHorizontal, SquarePen, Square, X } from "lucide-react";
import * as DM from "@radix-ui/react-dropdown-menu";
import { sourceLabel } from "../address";
import { RecentConversations } from "../components/ai/RecentConversations";
import { SharePopover } from "../components/ai/SharePopover";
import { StartersPopover } from "../components/ai/StartersPopover";
import { AI_ANSWER_NOTE } from "../legal";
import { MAX_QUESTION, QUICK_PROMPTS, clearChat, conversationLevel, conversationMarkdown, freshChat, historyBefore, loadChat, memoryStart, newId, dropQueuedQuestion, queuedQuestions, safeUrl, saveChat, type Chat, type ChatMessage } from "../advisor";
import { copyText, downloadText } from "../clipboard";
import { MAX_FILES, MAX_TOTAL_BYTES, addFiles, fileSize, type PendingFile } from "../attachments";
import { AnswerFailed, AnswerLeft, AnswerStopped, ApiError, FULL_DETAIL_ITEMS, RELATIVE_ITEMS, endpoints, errorMessage, type AdvisorAnswer, type AnswerRef, type AskProgress, type Effort, type ProposalCard, type Provider } from "../api";
import { ProposalCards, adjustPrefix, type CardStatus } from "../components/ai/ProposalCards";
import { effortPhrase } from "../effort";
import { ModelMenu, chatModel, withEffort } from "../components/ai/ChatPickers";
import { Alert } from "../components/Alert";
import { Card } from "../components/Card";
import { Markdown } from "../components/Markdown";
import { SendButton } from "../components/SendButton";
import { useMediaQuery, useResource, useTitle } from "../hooks";
import { useLive } from "../live";
import { usePref } from "../prefs";
import { Link, navigate, useSearch } from "../router";
import { SEND_KEYS, composerHint, sendsQuestion } from "../sendKey";
import { answerPreview, stepLabel, visibleSteps, type Step } from "../stream";

const PREVIEW_EVERY_MS = 120; // how often the text being written is redrawn (each redraw re-parses the Markdown)
const MAX_STEPS = 5;
const SWAP_GUARD_MS = 500; // Stop and Send take each other's place: the second tap of a double tap must not land on the other

export function AdvisorPage() {
  useTitle("AI analyst");
  const search = useSearch();
  const holdingId = new URLSearchParams(search).get("holding");
  const live = useLive();
  const providers = useResource(() => endpoints.aiProviders(), []);

  const [chat, setChat] = useState<Chat>(() => loadChat());
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const [waiting, setWaiting] = useState(false);
  // While an answer streams in: the steps the model took and the text written so far (redrawn at most every
  // PREVIEW_EVERY_MS from the ref, which every piece of text lands in at once).
  const [steps, setSteps] = useState<Step[]>([]);
  const [written, setWritten] = useState("");
  const stepsRef = useRef<Step[]>([]);
  const writtenRef = useRef("");
  const [reconnecting, setReconnecting] = useState(false);
  // Stopping: the answer on its way, when it started, whether the server took the stop, and what became of it.
  const current = useRef<{ runId: string; at: number; stopped: boolean } | null>(null);
  const takenBackAt = useRef(-Infinity);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [sendKey] = usePref("send_key", SEND_KEYS, "enter");
  const [sendHold] = usePref("send_hold", ["off", "on"], "off");
  const touch = useMediaQuery("(pointer: coarse)");
  const phone = useMediaQuery("(max-width: 760px)"); // the styles' phone breakpoint: the header is one row there
  const redraw = useRef<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // the model's sharing level changed (409): retrying cannot work, only a new conversation
  const [stale, setStale] = useState(false);
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLFormElement | null>(null);
  const mounted = useRef(false);
  const busy = useRef(false);
  const [recent, setRecent] = useState(false);
  const recentBtn = useRef<HTMLButtonElement | null>(null);
  // Files for the next question (sent with it only); the last question's files stay for "Try again".
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const filesRef = useRef<PendingFile[]>([]);
  filesRef.current = files;
  const lastFiles = useRef<{ turnId: string; files: PendingFile[] } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  // One read at a time, each starting from the files the previous one left; Send waits while one runs,
  // so a question never leaves without a file that was still being read.
  const attachQueue = useRef<Promise<void>>(Promise.resolve());
  const filesGeneration = useRef(0); // bumped by dropFiles: a read still running then lands nowhere
  const readingRef = useRef(0);
  const [reading, setReading] = useState(false);
  const attach = (chosen: File[]) => {
    if (!chosen.length) return;
    readingRef.current += 1;
    setReading(true);
    const generation = filesGeneration.current;
    attachQueue.current = attachQueue.current.then(async () => {
      try {
        if (generation !== filesGeneration.current) return; // chosen before a conversation switch: dropped
        const start = filesRef.current;
        const res = await addFiles(chosen, start);
        if (generation !== filesGeneration.current) return; // the switch happened while reading
        // onto the list as it is now: a chip removed during the read stays removed
        const next = [...filesRef.current, ...res.files.slice(start.length)];
        filesRef.current = next;
        setFiles(next);
        setFileError(res.error);
      } finally {
        readingRef.current -= 1;
        setReading(readingRef.current > 0);
      }
    });
  };

  const list: Provider[] = providers.data ?? [];
  const holdingName = holdingId ? (live.snapshot?.rows.find((r) => r.id === holdingId)?.name ?? holdingId) : null;
  // Claude models take an effort; a choice made here applies to this conversation only (never saved to the model).
  const { selected, effort } = chatModel(chat, list);
  // What the picker shows is what the next question sends.
  const effortRef = useRef<Effort | null>(effort);
  effortRef.current = effort;

  useEffect(() => {
    saveChat(chat);
  }, [chat]);

  // When an answer arrives and focus was lost (the button that started it is gone), put it back in the composer.
  const wasWaiting = useRef(false);
  useEffect(() => {
    if (wasWaiting.current && !waiting && (document.activeElement === document.body || document.activeElement === null)) areaRef.current?.focus();
    wasWaiting.current = waiting;
  }, [waiting]);

  // Keep the newest message in view (not on the first render: a restored conversation stays where it is).
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    // Only ever down, and only as far as the top of the composer (sticky over the bottom of the screen):
    // lining the end up with the window's bottom pulled a reader already at the bottom up by the composer's
    // height, once for every step of a streamed answer.
    const end = endRef.current;
    if (!end) return;
    const visibleBottom = composerRef.current?.getBoundingClientRect().top ?? window.innerHeight;
    if (end.getBoundingClientRect().bottom <= visibleBottom) return;
    end.style.scrollMarginBottom = `${Math.max(0, window.innerHeight - visibleBottom) + 8}px`;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    end.scrollIntoView({ block: "end", behavior: reduce ? "auto" : "smooth" });
  }, [chat.messages.length, waiting, failure, steps.length, written !== ""]);

  // Leaving the page stops following the answer (the server finishes it; coming back picks it up again).
  // Checked a moment later, because React's development mode unmounts and remounts every page once.
  const leave = useRef(new AbortController());
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      window.setTimeout(() => {
        if (!here.current) leave.current.abort();
      }, 0);
    };
  }, []);

  /** A stopped question goes back to the message box, with its files, as if it had not been sent. */
  const takeBack = useCallback((turnId: string) => {
    const question = chatRef.current.messages.find((m) => m.id === turnId);
    if (!question) return;
    setChat((c) => ({ ...c, messages: c.messages.filter((m) => m.id !== turnId) }));
    setDraft((d) => (d.trim() ? `${question.content}\n${d}` : question.content));
    setFailure(null);
    if (lastFiles.current?.turnId === turnId) {
      filesRef.current = lastFiles.current.files;
      setFiles(filesRef.current);
      lastFiles.current = null;
    } else if (question.files?.length) {
      setFileError(`Attach the files again: ${question.files.map((f) => f.name).join(", ")}`); // the page was reloaded since
    }
    takenBackAt.current = performance.now();
    requestAnimationFrame(() => areaRef.current?.focus());
  }, []);

  /** Shows an answer on its way, from a question just sent or one the page comes back to. */
  const deliver = useCallback(async (turnId: string, runId: string, follow: (ref: AnswerRef, onProgress: (p: AskProgress) => void) => Promise<AdvisorAnswer>) => {
    busy.current = true;
    const answer = { runId, at: performance.now(), stopped: false };
    current.current = answer;
    setWaiting(true);
    setStopping(false);
    setStopError(null);
    setReconnecting(false);
    stepsRef.current = [];
    setSteps([]);
    writtenRef.current = "";
    setWritten("");
    setFailure(null);
    setRecent(false); // nothing may switch or delete the conversation while its answer is on the way
    const started = chatRef.current.conversationId;
    // the attempt goes with the question for as long as its answer is open, so a reload finds its way back to it
    const mark = (run?: string) => setChat((c) => ({ ...c, messages: c.messages.map((m) => (m.id === turnId ? { ...m, run } : m)) }));
    mark(runId);
    const ref: AnswerRef = { conversationId: started, turnId, runId, stopped: () => answer.stopped, signal: leave.current.signal };
    try {
      const res = await follow(ref, (p) => {
        if (p.type === "reconnecting") {
          setReconnecting(true);
          return;
        }
        if (p.type === "restart") {
          // everything comes again: collected first, so what is on screen stays until its replacement is there
          stepsRef.current = [];
          writtenRef.current = "";
          setReconnecting(false);
          return;
        }
        if (p.type === "step") {
          // a web search or page read after some text: that text was the model thinking aloud, not the answer
          if (p.step.kind !== "thinking") writtenRef.current = "";
          setWritten(writtenRef.current);
          stepsRef.current = [...stepsRef.current, p.step];
          setSteps(stepsRef.current);
          return;
        }
        writtenRef.current += p.delta;
        redraw.current ??= window.setTimeout(() => {
          redraw.current = null;
          setWritten(writtenRef.current);
        }, PREVIEW_EVERY_MS);
      });
      if (lastFiles.current?.turnId === turnId) lastFiles.current = null; // answered: no retry will need them
      if (chatRef.current.conversationId !== started) return; // another conversation is on screen now
      setChat((c) => ({
        ...c,
        providerId: c.providerId ?? res.provider.id, // later questions go to the model that answered, not a new default
        messages: [...c.messages.map((m) => (m.id === turnId ? { ...m, run: undefined } : m)), { id: newId(), role: "assistant", content: res.text, meta: { provider: res.provider, model: res.model, effort: res.effort ?? null, sources: res.sources ?? [], shared: res.shared, proposals: res.proposals ?? [], proposal_notes: res.proposal_notes ?? [], ...(res.stopped ? { stopped: true } : {}) } }],
      }));
    } catch (err) {
      if (err instanceof AnswerLeft) return;
      if (err instanceof AnswerStopped) {
        if (chatRef.current.conversationId === started) takeBack(turnId);
        return;
      }
      setFailure(errorMessage(err));
      if (err instanceof AnswerFailed) mark(); // it is over: nothing to come back to
      if (err instanceof ApiError && err.status === 409) {
        setStale(true);
        providers.reload();
      }
    } finally {
      if (redraw.current !== null) window.clearTimeout(redraw.current);
      redraw.current = null;
      busy.current = false;
      current.current = null;
      setWaiting(false);
      setStopping(false);
    }
  }, []);

  const run = useCallback((question: string, before: ChatMessage[], holding: string | null, turnId: string, sending: PendingFile[] = []) => {
    const runId = newId();
    const body = {
      question,
      history: historyBefore(before, before.length),
      expected_level: conversationLevel(before),
      provider_id: chatRef.current.providerId || undefined,
      effort: effortRef.current ?? undefined,
      conversation_id: chatRef.current.conversationId, // the server saves the answer there (Recent)
      turn_id: turnId, // a retry never adds the question twice, nor asks again for an answer that was only missed
      run_id: runId,
      attachments: sending.length ? sending.map((f) => ({ name: f.name, data: f.data })) : undefined,
      instrument_id: holding || undefined,
    };
    return deliver(turnId, runId, (ref, onProgress) => endpoints.askStream(body, ref, onProgress));
  }, []);

  // The page opens on a question whose answer is open (left while it ran, or the phone unloaded it): the server
  // went on with it, or finished it, so pick it up from there.
  useEffect(() => {
    const { messages } = chatRef.current;
    const last = messages[messages.length - 1];
    if (last?.role !== "user" || !last.run || busy.current) return;
    void deliver(last.id, last.run, endpoints.followAnswer);
  }, []);

  const stop = async () => {
    const answer = current.current;
    if (!answer || stopping || performance.now() - answer.at < SWAP_GUARD_MS) return;
    setStopping(true);
    setStopError(null);
    try {
      await endpoints.stopAnswer(answer.runId); // the answer's stream now ends, and deliver() with it
      answer.stopped = true;
    } catch (err) {
      if (current.current !== answer) return; // it ended meanwhile
      setStopping(false);
      setStopError(`Not stopped, the analyst is still working: ${errorMessage(err)}.`);
    }
  };

  const send = useCallback(
    (text: string, holding: string | null = holdingId) => {
      const question = text.trim().slice(0, MAX_QUESTION);
      if (!question || busy.current || readingRef.current > 0) return;
      if (orphanedRef.current) {
        // a reopened conversation whose model was removed is read-only: a new question starts a new one
        clearChat();
        chatRef.current = freshChat(null);
        setChat(chatRef.current);
      }
      for (const a of adjusting.current.filter((x) => question.includes(x.prefix.trim()))) setCardStatus(a.messageId, a.cardId, "adjusted");
      adjusting.current = adjusting.current.filter((x) => !question.includes(x.prefix.trim()));
      const before = chatRef.current.messages;
      const turnId = newId();
      const sending = filesRef.current;
      const attached = sending.length ? sending.map((f) => ({ name: f.name, size: f.size })) : undefined;
      setChat((c) => ({ ...c, messages: [...c.messages, { id: turnId, role: "user", content: question, files: attached }] }));
      setDraft("");
      filesRef.current = [];
      setFiles([]);
      setFileError(null);
      lastFiles.current = sending.length ? { turnId, files: sending } : null;
      void run(question, before, holding, turnId, sending);
    },
    [run, holdingId],
  );

  // A change card's outcome: shown at once, and recorded in the saved answer (Recent) when there is one.
  const setCardStatus = useCallback((messageId: string, cardId: string, status: CardStatus, pickedDate?: string) => {
    const set = (p: ProposalCard): ProposalCard => (p.id === cardId ? { ...p, status, ...(pickedDate ? { picked_date: pickedDate } : {}) } : p);
    setChat((c) => ({
      ...c,
      messages: c.messages.map((x) => (x.id === messageId && x.meta?.proposals ? { ...x, meta: { ...x.meta, proposals: x.meta.proposals.map(set) } } : x)),
    }));
    endpoints.proposalStatus(chatRef.current.conversationId, cardId, status, pickedDate).catch(() => {}); // not saved (yet): the chat keeps it
  }, []);
  // Adjust: the card's text goes after whatever is already typed; the card counts as adjusted once a question
  // carrying that text is sent (a cleared box leaves it open).
  const adjusting = useRef<{ messageId: string; cardId: string; prefix: string }[]>([]);
  const adjust = useCallback((messageId: string, card: ProposalCard) => {
    const prefix = adjustPrefix(card);
    adjusting.current = [...adjusting.current.filter((a) => a.cardId !== card.id), { messageId, cardId: card.id, prefix }];
    setDraft((d) => (d.trim() ? `${d.trimEnd()} ${prefix}` : prefix));
    requestAnimationFrame(() => {
      const area = areaRef.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(area.value.length, area.value.length);
    });
  }, []);

  const retry = () => {
    const msgs = chatRef.current.messages;
    const last = msgs[msgs.length - 1];
    if (!last || last.role !== "user" || busy.current) return;
    if (last.files?.length && lastFiles.current?.turnId !== last.id) {
      takeBack(last.id); // its files went with a reload: they have to be attached again before it is sent
      return;
    }
    void run(last.content, msgs.slice(0, -1), holdingId, last.id, lastFiles.current?.turnId === last.id ? lastFiles.current.files : []);
  };

  // A question handed over from the Overview card is sent as soon as the page opens, or once the answer that is
  // still on its way has ended. If that one was stopped, its question is back in the message box and goes first.
  const [queue, setQueue] = useState(queuedQuestions);
  const next = queue[0];
  const sendNext = () => {
    if (!next || busy.current) return;
    setQueue(dropQueuedQuestion());
    if (next.holding) navigate(`/analyst?holding=${encodeURIComponent(next.holding)}`, { replace: true });
    const typed = draft;
    send(next.question, next.holding ?? holdingId);
    setDraft(typed); // send() clears the box it usually sends
  };
  useEffect(() => {
    if (!waiting && !draft.trim()) sendNext();
  }, [waiting]);

  const sendDraft = () => {
    if (performance.now() - takenBackAt.current >= SWAP_GUARD_MS) send(draft);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    sendDraft();
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (sendsQuestion({ key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, isComposing: e.nativeEvent.isComposing }, sendKey)) {
      e.preventDefault();
      sendDraft();
    }
  };

  // Pending files belong to the conversation they were chosen in: like the draft, they don't follow a switch.
  const dropFiles = () => {
    filesGeneration.current += 1;
    filesRef.current = [];
    setFiles([]);
    setFileError(null);
    lastFiles.current = null;
  };

  const newConversation = () => {
    clearChat();
    dropFiles();
    setChat((c) => freshChat(selected?.id ?? null, c.providerId === selected?.id ? (c.effort ?? null) : null));
    setFailure(null);
    setStale(false);
    setDraft("");
  };

  const exportChat = () => {
    const now = new Date();
    downloadText(`moneylyzer-conversation-${now.toISOString().slice(0, 10)}.md`, conversationMarkdown(chat.messages, now, AI_ANSWER_NOTE));
  };

  const textareaId = useId();
  const rows = Math.min(6, Math.max(2, draft.split("\n").length));
  const empty = chat.messages.length === 0;
  // Only the last MAX_HISTORY messages go with the next question: mark where the analyst's memory begins.
  const forgotten = memoryStart(chat.messages);
  const lastIsUser = chat.messages[chat.messages.length - 1]?.role === "user";
  // A reopened conversation whose model was deleted: readable, but it can't go on with another model.
  const orphaned = !empty && !!chat.providerId && list.length > 0 && !list.some((p) => p.id === chat.providerId);
  const orphanedRef = useRef(orphaned);
  orphanedRef.current = orphaned;
  const newConvBtn = useRef<HTMLButtonElement | null>(null);

  return (
    <div className="advisor-layout">
      <Card as="section" className="chat" aria-label="AI analyst chat">
        <div className="chat-head">
          <div className="chat-head-side">
            {selected && <SharePopover provider={selected} short={phone} />}
            <span className="chat-head-gap" aria-hidden="true" />
            {!phone && (
              <>
                <Link className="btn ghost small" to="/settings#ai">
                  <SlidersHorizontal aria-hidden="true" />
                  Models, rules &amp; persona
                </Link>
                {!empty && (
                  <button type="button" className="btn ghost small" onClick={exportChat}>
                    <Download aria-hidden="true" />
                    Export
                  </button>
                )}
              </>
            )}
            <button
              ref={recentBtn}
              type="button"
              className={phone ? "icon-btn" : "btn ghost small"}
              aria-label={phone ? "Recent conversations" : undefined}
              title={phone ? "Recent conversations" : undefined}
              aria-expanded={recent}
              onClick={() => setRecent((v) => !v)}
              disabled={waiting}
            >
              <History aria-hidden="true" />
              {!phone && "Recent"}
            </button>
            {!empty && (
              <button
                ref={newConvBtn}
                type="button"
                className={phone ? "icon-btn" : "btn ghost small"}
                aria-label={phone ? "New conversation" : undefined}
                title={phone ? "New conversation" : undefined}
                onClick={newConversation}
                disabled={waiting}
              >
                {phone ? <SquarePen aria-hidden="true" /> : "New conversation"}
              </button>
            )}
            {phone && (
              <DM.Root modal={false}>
                <DM.Trigger asChild>
                  <button type="button" className="icon-btn" aria-label="More actions" title="More actions">
                    <Ellipsis />
                  </button>
                </DM.Trigger>
                <DM.Portal>
                  <DM.Content className="glass menu-pop" side="bottom" align="end" sideOffset={8} collisionPadding={8}>
                    <DM.Item className="menu-item" onSelect={() => navigate("/settings#ai")}>
                      <SlidersHorizontal aria-hidden="true" />
                      Models, rules &amp; persona
                    </DM.Item>
                    {!empty && (
                      <DM.Item className="menu-item" onSelect={exportChat}>
                        <Download aria-hidden="true" />
                        Export conversation
                      </DM.Item>
                    )}
                  </DM.Content>
                </DM.Portal>
              </DM.Root>
            )}
          </div>
        </div>
        {recent && (
          <RecentConversations
            currentId={chat.conversationId}
            disabled={waiting}
            onClose={() => {
              setRecent(false);
              recentBtn.current?.focus();
            }}
            onOpen={(c) => {
              // read it, export it, or continue it with the model it was written with
              setChat({
                conversationId: c.id,
                providerId: c.provider_id ?? null,
                effort: null,
                messages: c.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, files: m.files, meta: m.meta })),
              });
              setFailure(null);
              setStale(false);
              setRecent(false);
              dropFiles();
              // its model removed: the message box is off, so focus goes to New conversation instead
              const readOnly = !!c.provider_id && list.length > 0 && !list.some((p) => p.id === c.provider_id);
              requestAnimationFrame(() => (readOnly ? newConvBtn.current : areaRef.current)?.focus());
            }}
            onCurrentDeleted={newConversation}
          />
        )}
        {orphaned && (
          <Alert tone="info">
            The model this conversation used has been removed. You can read and export it; start a new conversation to ask more.
          </Alert>
        )}
        {providers.error && !providers.data && <Alert tone="err">Could not load the models: {providers.error}</Alert>}

        <div className="starters-row">
          <StartersPopover prompts={QUICK_PROMPTS} disabled={waiting || reading} onPick={send} />
        </div>

        {holdingId && (
          <div className="focus-chip">
            <span>About: {holdingName}</span>
            <button type="button" aria-label={`Remove focus on ${holdingName}`} onClick={() => navigate("/analyst", { replace: true })}>
              <X />
            </button>
          </div>
        )}

        {/* keyed per conversation: opening a saved one replaces the region instead of announcing every message */}
        <div key={chat.conversationId} className="chat-log" role="log" aria-label="Conversation" aria-live="polite" aria-relevant="additions">
          {empty && !waiting && (
            <div className="empty">
              <b>Ask about your portfolio, a holding or the markets</b>
              The AI analyst sees your holdings ({RELATIVE_ITEMS}, unless you turned on full detail for the model), market benchmarks and recent news. Pick a conversation starter or type your own.
            </div>
          )}
          {chat.messages.map((m, i) => (
            <Fragment key={m.id}>
              {i === forgotten && forgotten > 0 && (
                <div className="memory-line" role="separator" aria-label="The analyst no longer sees the messages above">
                  <span>The analyst no longer sees the messages above. Start a new conversation, or repeat what still matters.</span>
                </div>
              )}
              {m.role === "user" ? (
                <div className="msg user">
                  <p>{m.content}</p>
                  {m.files?.length ? (
                    <ul className="file-chips sent" aria-label="Attached files">
                      {m.files.map((f, i) => (
                        <li key={`${f.name}-${i}`}>
                          <Paperclip aria-hidden="true" />
                          {f.name} · {fileSize(f.size)}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : (
                <Answer m={m} onStatus={(id, status, picked) => setCardStatus(m.id, id, status, picked)} onAdjust={(card) => adjust(m.id, card)} />
              )}
            </Fragment>
          ))}
          {waiting && <Pending steps={steps} written={written} reconnecting={reconnecting} model={selected ? `${selected.model}${effort ? `, ${effortPhrase(effort)}` : ""}` : null} />}
          {next && (waiting || draft.trim() !== "") && (
            <div className="next-question">
              <p className="note">
                {waiting ? "Next, once this answer is done" : "Next, after the question in the message box"}: “{next.question}”{queue.length > 1 ? ` (and ${queue.length - 1} more)` : ""}
              </p>
              {!waiting && (
                <button type="button" className="link-btn" onClick={sendNext}>
                  Send it now
                </button>
              )}
              <button type="button" className="link-btn" onClick={() => setQueue(dropQueuedQuestion())}>
                Remove
              </button>
            </div>
          )}
          {stopError && waiting && <Alert tone="err">{stopError}</Alert>}
          {failure && !waiting && (
            <Alert tone="err">
              {failure}
              {lastIsUser && !stale && (
                <>
                  {" "}
                  <button type="button" className="link-btn" onClick={retry}>
                    Try again
                  </button>
                </>
              )}
            </Alert>
          )}
          <div ref={endRef} />
        </div>

        <form
          ref={composerRef}
          className="composer"
          onSubmit={submit}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            if (!e.dataTransfer.files.length) return;
            e.preventDefault(); // even when busy: otherwise the browser leaves the app to open the file
            if (!waiting && !orphaned) attach([...e.dataTransfer.files]);
          }}
        >
          {files.length > 0 && (
            <div className="composer-files">
              <ul className="file-chips" aria-label="Files for this question">
                {files.map((f, i) => (
                  <li key={f.id}>
                    <Paperclip aria-hidden="true" />
                    {f.name} · {fileSize(f.size)}
                    <button
                      type="button"
                      className="chip-x"
                      aria-label={`Remove file ${i + 1}, ${f.name}`} /* two pasted screenshots are both "image.png" */
                      onClick={() => {
                        filesRef.current = filesRef.current.filter((x) => x.id !== f.id);
                        setFiles(filesRef.current);
                        setFileError(null);
                        areaRef.current?.focus();
                      }}
                    >
                      <X aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <p className="help">{selected ? `They go to ${selected.name} with this question only. ` : ""}Moneylyzer keeps only their names and sizes.</p>
            </div>
          )}
          <p className="sr-only" role="status">
            {reading ? "Reading the files…" : files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} attached` : ""}
          </p>
          {fileError && (
            <p className="field-err" role="alert">
              {fileError}
            </p>
          )}
          <label className="sr-only" htmlFor={textareaId}>
            Ask the AI analyst
          </label>
          <textarea
            id={textareaId}
            ref={areaRef}
            rows={rows}
            value={draft}
            maxLength={MAX_QUESTION}
            placeholder={composerHint(sendKey, touch)}
            enterKeyHint={sendKey === "enter" ? "send" : "enter"}
            disabled={waiting || orphaned}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onPaste={(e) => {
              // a pasted screenshot or file becomes an attachment; pasted text stays text, even when the
              // clipboard also carries a picture of it (cells copied from Excel or Word bring one along).
              // A copied file that isn't a picture is attached even if its name came along as text.
              const pasted = [...e.clipboardData.files];
              if (pasted.length && (!e.clipboardData.types.includes("text/plain") || pasted.some((f) => !f.type.startsWith("image/")))) {
                e.preventDefault();
                attach(pasted);
              }
            }}
          />
          {/* Model and effort live in the message box, where the question is written (as in Claude's own app). */}
          <div className="composer-bar">
            <div className="composer-tools">
              <button
                type="button"
                className="icon-btn"
                aria-label={`Attach files (up to ${MAX_FILES}, ${fileSize(MAX_TOTAL_BYTES)} in total)`}
                title="Attach files: text, CSV, Excel, Word, PDF or images"
                onClick={() => {
                  // stays enabled when full (disabling it would drop keyboard focus): says why instead
                  if (filesRef.current.length >= MAX_FILES) setFileError(`At most ${MAX_FILES} files per question: remove one to attach another.`);
                  else fileInput.current?.click();
                }}
                disabled={waiting || orphaned}
              >
                <Paperclip />
              </button>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  attach([...(e.target.files ?? [])]);
                  e.target.value = ""; // the same file can be chosen again after removing it
                }}
              />
              <ModelMenu
                chat={chat}
                list={list}
                loading={providers.loading}
                disabled={waiting || orphaned /* read-only: its model was removed; New conversation picks another */}
                onModel={(v) => {
                  // another model starts a new conversation: earlier answers stay with the model (and the
                  // sharing level) they were written for
                  clearChat();
                  dropFiles();
                  setChat(freshChat(v));
                  setFailure(null);
                  setStale(false);
                }}
                onEffort={(v) => setChat((c) => withEffort(c, selected, v))}
              />
            </div>
            {waiting ? (
              <button key="stop" type="button" className="btn ghost send-btn" onClick={() => void stop()} disabled={stopping}>
                {stopping ? <span className="spinner" aria-hidden="true" /> : <Square aria-hidden="true" fill="currentColor" />}
                {stopping ? "Stopping…" : "Stop"}
                <span className="sr-only"> the answer</span>
              </button>
            ) : (
              <SendButton key="send" hold={sendHold === "on"} className="btn send-btn" onSend={sendDraft} disabled={reading || !draft.trim() || !selected || orphaned}>
                Send
              </SendButton>
            )}
          </div>
        </form>
        <p className="note">
          AI-generated research and decision support, not financial advice. It can be wrong, and it won't push you to buy out of greed or sell out of fear. You decide.
        </p>
      </Card>

    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(t);
  }, [state]);
  return (
    <>
      <button type="button" className="btn ghost small copy-btn" onClick={async () => setState((await copyText(text)) ? "done" : "failed")}>
        {state === "done" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {state === "done" ? "Copied" : state === "failed" ? "Copy failed" : "Copy"}
        <span className="sr-only"> answer</span>
      </button>
      <span className="sr-only" role="status">
        {state === "done" ? "Answer copied" : state === "failed" ? "Could not copy the answer" : ""}
      </span>
    </>
  );
}

/** The answer on its way: what the model is doing (the newest steps) and the text it has written so far. */
function Pending({ steps, written, reconnecting, model }: { steps: Step[]; written: string; reconnecting: boolean; model: string | null }) {
  const preview = answerPreview(written);
  const all = preview.trim() ? [...steps, { kind: "writing", detail: null }] : steps;
  const { shown, hidden } = visibleSteps(all, MAX_STEPS);
  const last = shown[shown.length - 1];
  const current = last ? stepLabel(last) : "";
  return (
    <div className={`msg assistant pending${preview.trim() ? " has-preview" : ""}`}>
      <div className="pending-head" role="status">
        <span className="spinner" aria-hidden="true" />
        <span>
          {reconnecting ? "Reconnecting to the answer…" : `The AI analyst is working${model ? ` (${model})` : ""}… Deep research can take several minutes; you can leave the app meanwhile.`}
          {current && <span className="sr-only"> {current}.</span>}
        </span>
      </div>
      {shown.length > 0 && (
        <ol className="answer-steps" aria-label="What the analyst has done so far">
          {hidden > 0 && <li className="answer-steps-more">{hidden === 1 ? "1 earlier step" : `${hidden} earlier steps`}</li>}
          {shown.map((s, i) => {
            const now = i === shown.length - 1;
            return (
              <li key={hidden + i} className={now ? "now" : undefined}>
                {now ? <span className="spinner" aria-hidden="true" /> : <Check aria-hidden="true" />}
                <span>{stepLabel(s)}</span>
              </li>
            );
          })}
        </ol>
      )}
      {preview.trim() && (
        <div className="msg-preview" aria-busy="true">
          <Markdown source={preview} />
        </div>
      )}
    </div>
  );
}

function Answer({ m, onStatus, onAdjust }: {
  m: ChatMessage;
  onStatus: (cardId: string, status: CardStatus, pickedDate?: string) => void;
  onAdjust: (card: ProposalCard) => void;
}) {
  const meta = m.meta;
  const sources = (meta?.sources ?? []).map((s) => ({ ...s, href: safeUrl(s.url) })).filter((s) => s.href);
  const shared = meta?.shared;
  return (
    <div className="msg assistant" data-ai-generated="true" aria-label="AI-generated answer" role="article">
      {meta && (
        <div className="msg-meta">
          {meta.provider.name} · {meta.model}
          {meta.effort ? ` · ${effortPhrase(meta.effort)}` : ""}
        </div>
      )}
      <Markdown source={m.content} />
      {meta?.stopped && <p className="ai-note stopped-note">You stopped this answer, so it may be incomplete.</p>}
      <ProposalCards cards={meta?.proposals ?? []} notes={meta?.proposal_notes ?? []} onStatus={onStatus} onAdjust={onAdjust} />
      <div className="msg-tools">
        <p className="ai-note">{AI_ANSWER_NOTE}</p>
        <CopyButton text={m.content} />
      </div>
      {sources.length > 0 && (
        <div className="sources">
          <b>Sources</b>
          <ul className="chip-list">
            {sources.map((s, i) => (
              <li key={`${s.href}-${i}`}>
                <a className="chip-link" href={s.href as string} title={s.href as string} target="_blank" rel="noopener noreferrer">
                  <span className="chip-text">{sourceLabel(s.href as string, s.title)}</span>
                  <ExternalLink aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {shared && (
        <details className="shared">
          <summary>What was shared</summary>
          <ul className="plain-list">
            <li>{shared.data_level === "full" ? `Full detail (${FULL_DETAIL_ITEMS})` : `Relative figures only (${RELATIVE_ITEMS})`}</li>
            <li>
              {shared.holdings} {shared.holdings === 1 ? "holding" : "holdings"} · {shared.benchmarks} market {shared.benchmarks === 1 ? "benchmark" : "benchmarks"} · {shared.news_items} news {shared.news_items === 1 ? "item" : "items"}
            </li>
            {(shared.notes ?? 0) > 0 && <li>{shared.notes === 1 ? "1 holding note" : `${shared.notes} holding notes`}</li>}
            {shared.files?.length ? <li>Attached: {shared.files.map((f) => f.name).join(", ")}</li> : null}
            <li>Web research: {shared.web_research ? "on" : "off"}</li>
          </ul>
        </details>
      )}
    </div>
  );
}
