// The online demo (GitHub Pages): the real interface without a server. Loaded only in a build with VITE_DEMO set, so
// none of this is in the app you install. Answers come from JSON files written by scripts/demo.py (an invented
// market); what would change data is refused with a note, and the AI analyst's answers are written in advance.
import type { AdvisorAnswer, Row, Snapshot } from "./api";
import { DISCLAIMER_VERSION } from "./legal";

const DATA = `${import.meta.env.BASE_URL}demo-data/`;
const READ_ONLY = "This online demo is read-only. Run Moneylyzer yourself to change things: it takes one command.";
const TICK_MS = 6_000;
const DAY = 86_400_000;

const realFetch = window.fetch.bind(window);
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const refuse = () => json({ detail: READ_ONLY }, 403);

/** The files were made on some day: move every date in them forward by whole weeks, so weekdays stay weekdays. */
let shiftDays: Promise<number> | null = null;
function weeksSince(): Promise<number> {
  return (shiftDays ??= realFetch(`${DATA}made.json`)
    .then((r) => r.json() as Promise<{ date: string }>)
    .then(({ date }) => Math.max(0, Math.floor((Date.now() - Date.parse(date)) / (7 * DAY)) * 7)));
}

/** "/api/risk?range=1Y" -> "risk_range-1Y.json", as scripts/demo.py names them. */
const fileName = (path: string) => `${path.replace(/^\/api\//, "").replaceAll("=", "-").replace(/[^A-Za-z0-9.-]+/g, "_")}.json`;

const cache = new Map<string, Promise<string | null>>();
function file(path: string): Promise<string | null> {
  const known = cache.get(path);
  if (known) return known;
  const loading = Promise.all([realFetch(DATA + fileName(path)), weeksSince()]).then(async ([res, days]) => {
    if (!res.ok) return null;
    const text = await res.text();
    if (!days) return text;
    return text.replace(/\b20\d\d-\d\d-\d\d\b/g, (d) => new Date(Date.parse(d) + days * DAY).toISOString().slice(0, 10));
  });
  cache.set(path, loading);
  return loading;
}

// ---- live prices: a few holdings move a little every few seconds, and the totals with them

let live: Snapshot | null = null;

async function snapshot(): Promise<Snapshot> {
  live ??= JSON.parse((await file("/api/portfolio")) ?? "{}") as Snapshot;
  live = { ...live, updated_at: new Date().toISOString() };
  return live;
}

const add = (a: number | null, b: number) => (a === null ? null : a + b);

function tick(s: Snapshot): Snapshot {
  const rows = s.rows.map((r): Row => {
    if (Math.random() > 0.35 || r.price === null || r.value_base === null) return r;
    const f = 1 + (Math.random() - 0.48) * 0.003;
    const gain = r.value_base * (f - 1);
    const pnl_base = add(r.pnl_base, gain);
    const today_base = add(r.today_base, gain);
    return {
      ...r,
      price: r.price * f,
      value: r.value === null ? null : r.value * f,
      value_base: r.value_base * f,
      pnl_base,
      pnl_pct: pnl_base !== null && r.cost_base ? pnl_base / r.cost_base : r.pnl_pct,
      today_base,
      today_pct: today_base === null ? r.today_pct : today_base / (r.value_base * f - today_base),
      as_of: new Date().toISOString(),
    };
  });
  const sum = (pick: (r: Row) => number | null) => rows.reduce((n, r) => n + (pick(r) ?? 0), 0);
  const value = sum((r) => r.value_base);
  const today = sum((r) => r.today_base);
  const pnl = sum((r) => r.pnl_base);
  return {
    ...s,
    updated_at: new Date().toISOString(),
    rows: rows.map((r) => ({ ...r, weight: r.value_base === null ? null : r.value_base / value })),
    totals: { ...s.totals, value_base: value, pnl_base: pnl, pnl_pct: pnl / (value - pnl), today_base: today, today_pct: today / (value - today) },
  };
}

/** Stands in for EventSource("/api/stream"). */
class DemoStream extends EventTarget {
  static readonly CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private timer = 0;

  constructor() {
    super();
    void snapshot().then((s) => {
      if (this.readyState === DemoStream.CLOSED) return;
      this.onopen?.();
      this.send(s);
      this.timer = window.setInterval(() => {
        if (live) this.send((live = tick(live)));
      }, TICK_MS);
    });
  }

  private send(s: Snapshot) {
    this.dispatchEvent(new MessageEvent("snapshot", { data: JSON.stringify(s) }));
  }

  close() {
    this.readyState = DemoStream.CLOSED;
    window.clearInterval(this.timer);
  }
}

// ---- the AI analyst: scripted answers, streamed like real ones

const ANSWERS: { when: RegExp; text: string }[] = [
  {
    when: /diversif|risk|safety|concentrat|allocation/i,
    text: "### Where the risk sits\n\n- **Aurora World** is a broad index fund. A large weight there is not a concentration problem by itself.\n- **Kumo Robotics** and **Basalt Semiconductors** share one theme. If chip demand slows, both fall.\n- **Tidewater** and **gold** are the calm part.\n\n| Check | Why |\n|---|---|\n| Weight of the two technology stocks together | they act like one position |\n| Currency split on the **Risk** page | part of every gain or loss is the exchange rate |\n| Largest single stock | decide the most you want, then write it down as a rule |\n\nYou can save a limit under **Settings → AI analyst rules**, and every later answer follows it.",
  },
  {
    when: /today|daily|brief|news|watch|week|month/i,
    text: "### Quiet day, one thing to read\n\n1. **Kumo Robotics** opened a second product line. It matters for next year's numbers, not for this week.\n2. **Fjord Wind** delayed a park by a year. Check whether the reason you bought it still holds.\n3. The rate decision changed nothing for you.\n\n**Noise:** the Blokko Toys reissue. Nice story, tiny effect.\n\nNothing here needs action today.",
  },
];
const OTHERWISE =
  "This is the online demo, so no AI model is connected here and I can only show **what an answer looks like**.\n\nIn your own copy you connect the model you want:\n\n- your Claude subscription,\n- an API key (Claude, OpenAI, Gemini, Mistral and others),\n- or a **local model** through Ollama or LM Studio, so nothing leaves your network.\n\n> By default a model sees weights and percentage changes only, never your amounts.\n\nTry one of the **conversation starters** for a longer sample.";

const stops = new Map<string, () => void>();
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function answer(question: string, runId: string): Response {
  const text = ANSWERS.find((a) => a.when.test(question))?.text ?? OTHERWISE;
  const encoder = new TextEncoder();
  let stopped = false;
  stops.set(runId, () => (stopped = true));
  const body = new ReadableStream<Uint8Array>({
    async start(out) {
      const send = (event: string, data: unknown) => out.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      const done = (written: string): AdvisorAnswer => ({
        text: written,
        model: "scripted",
        provider: { id: "claude-login", name: "Demo analyst", kind: "claude_code" },
        effort: null,
        sources: [],
        shared: { data_level: "relative", holdings: live?.totals.holdings ?? 0, benchmarks: 14, news_items: 6, web_research: false },
        ...(stopped ? { stopped: true } : {}),
      });
      let written = "";
      try {
        send("step", { kind: "thinking", detail: null });
        for (let i = 0; i < 9 && !stopped; i++) await wait(100);
        for (const word of text.match(/\S+\s*/g) ?? []) {
          if (stopped) break;
          written += word;
          send("text", { delta: word });
          await wait(28);
        }
        if (stopped && !written) send("stopped", {});
        else send("done", done(written.trim()));
        out.close();
      } catch {
        /* the page stopped reading */
      } finally {
        stops.delete(runId);
      }
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

// ---- the API

const PREFS = "demo-prefs";
const savedPrefs = (): Record<string, unknown> => {
  try {
    return JSON.parse(window.sessionStorage.getItem(PREFS) ?? "{}") as Record<string, unknown>;
  } catch {
    return {};
  }
};

async function handle(path: string, method: string, body: unknown): Promise<Response> {
  const sent = (body ?? {}) as Record<string, unknown>;
  if (method === "GET") {
    if (path === "/api/auth/state") return json({ setup_required: false, user: "demo" });
    if (path === "/api/disclaimer") return json({ accepted_version: DISCLAIMER_VERSION, accepted_at: null });
    if (path === "/api/prefs") return json(savedPrefs());
    if (path === "/api/portfolio") return json(await snapshot());
    if (path.startsWith("/api/lookup") || path.startsWith("/api/quote")) return json({ detail: READ_ONLY }, 403);
    const text = await file(path);
    if (text !== null) return new Response(text, { headers: { "Content-Type": "application/json" } });
    return json({ detail: path.includes("interval=") ? "The online demo leaves out this step size." : "Not part of the online demo." }, 404);
  }
  if (path === "/api/portfolio/refresh") return json(await snapshot());
  if (path === "/api/prefs") {
    const next = Object.fromEntries(Object.entries({ ...savedPrefs(), ...sent }).filter(([, v]) => v !== null));
    window.sessionStorage.setItem(PREFS, JSON.stringify(next));
    return json(next);
  }
  if (path === "/api/advisor/ask/stream") return answer(String(sent.question ?? ""), String(sent.run_id));
  const stop = /^\/api\/advisor\/runs\/([^/]+)\/stop$/.exec(path);
  if (stop) {
    stops.get(stop[1] as string)?.();
    return json({ ok: true });
  }
  return refuse();
}

export function installDemo(): void {
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    if (!url.pathname.startsWith("/api/")) return realFetch(input, init);
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    return handle(url.pathname + url.search, (init?.method ?? "GET").toUpperCase(), body);
  };
  window.EventSource = DemoStream as unknown as typeof EventSource;
}
