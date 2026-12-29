// Fetch wrapper + the API contract types (FastAPI backend on the same origin).
import type { Part } from "./backup";
import { sseParser, type Step } from "./stream";

export type Nullable<T> = T | null;

export interface Row {
  id: string;
  name: string;
  type: string;
  currency: string;
  symbol: Nullable<string>;
  price: Nullable<number>;
  price_currency: Nullable<string>;
  price_source: "live" | "daily" | "stored";
  as_of: Nullable<string>;
  prev_close: Nullable<number>;
  quantity: Nullable<number>;
  avg_cost: Nullable<number>;
  value: Nullable<number>;
  value_base: Nullable<number>;
  cost_base: Nullable<number>;
  pnl: Nullable<number>;
  pnl_base: Nullable<number>;
  pnl_pct: Nullable<number>;
  /** P/L in the holding's own currency, as a broker shows it (no exchange-rate move in it). */
  pnl_pct_local?: Nullable<number>;
  today_base: Nullable<number>;
  today_pct: Nullable<number>;
  /** Transactions recorded (buys and sells). */
  lots: number;
  /** How many of them are sells. */
  sells: number;
  /** Profit on the units sold (first in, first out), in the base currency; null when something it needs is unknown. */
  realized_base: Nullable<number>;
  /** Everything bought has been sold: no value, no weight; only the realized P/L remains. */
  closed: boolean;
  spark: number[];
  check: string;
  weight: Nullable<number>;
  /** Money-weighted return in the base currency (null: no transactions, or an amount is unknown). */
  mwr: Nullable<MoneyWeighted>;
}

/** XIRR from a year of history on; under a year the money-weighted return for the period (not annualised). */
export interface MoneyWeighted {
  rate: number;
  annualised: boolean;
  /** The first transaction's date (ISO). */
  since: string;
  /** The last flow: today while held, else the last sale (ISO). */
  until: string;
  /** Still held: the period runs until today. */
  ongoing: boolean;
}

export interface Totals {
  value_base: Nullable<number>;
  pnl_base: Nullable<number>;
  pnl_pct: Nullable<number>;
  today_base: Nullable<number>;
  today_pct: Nullable<number>;
  /** Null as soon as one holding's realized P/L is unknown. */
  realized_base: Nullable<number>;
  /** Holdings still held: closed ones are not counted here or in the figures below. */
  holdings: number;
  closed: number;
  valued: number;
  with_pnl: number;
  with_today: number;
  /** Over every holding with transactions whose amounts are known, sold-out ones included. */
  mwr: Nullable<MoneyWeighted>;
  mwr_holdings: number;
  /** Holdings with transactions left out because an amount (price or rate) is unknown. */
  mwr_left_out: number;
}

export interface Snapshot {
  /** The reporting currency: every *_base figure and the totals are in it. */
  base_currency: string;
  rows: Row[];
  totals: Totals;
  /** base-currency units per 1 unit of CCY, for every currency involved (the base itself is omitted). */
  fx: Record<string, Nullable<number>>;
  updated_at: string;
  refresh_seconds: number;
  errors: string[];
}

export interface HistoryPoint {
  date: string;
  value: number;
}

export interface RiskHolding {
  id: string;
  name: string;
  /** Share of the whole portfolio's value. */
  weight: number;
  /** Share among the holdings measured: the same 100% the risk shares add up to. */
  mix_weight: number;
  volatility: number;
  max_drawdown: number;
  /** Share of the portfolio's variance (the shares add up to 1); null when the portfolio does not move. */
  risk_share: Nullable<number>;
}

export interface RiskHistory {
  error?: string;
  from: string;
  to: string;
  observations: number;
  /** Share of today's value the figures cover (holdings with enough daily prices). */
  covered_weight: number;
  /** Holdings left out, with why (no prices across the whole range, no exchange rate, ...); also sent with some errors. */
  excluded?: { name: string; reason: string }[];
  volatility: number;
  max_drawdown: { value: number; peak: string; trough: string };
  worst_day: { value: number; date: string };
  worst_month: Nullable<{ value: number; month: string }>;
  /** On weekly returns; `from` is later than the range's start when the benchmark's stored prices start later. */
  beta: Nullable<{ value: number; correlation: number; benchmark: string; currency: string; from: string; to: string; weeks: number }>;
  /** Why there is no beta, when `beta` is null. */
  beta_note: Nullable<string>;
  holdings: RiskHolding[];
  drawdown: { date: string; value: number }[];
}

export interface RiskReport {
  range: "1Y" | "3Y";
  base_currency: string;
  concentration: Nullable<{ largest: { id: string; name: string; weight: number }; top3: number; effective: number; holdings: number }>;
  /** Holdings still held but without a value right now (no price or exchange rate), so in no weight. */
  unvalued: string[];
  exposure: { currency: { key: string; weight: number }[]; type: { key: string; weight: number }[] };
  history: RiskHistory;
}

export interface IntradayHistory {
  range: string;
  interval: string;
  currency: string;
  /** Oldest first; `t` is UTC. */
  points: { t: string; value: number }[];
  included: string[];
  /** Holdings Yahoo had no minute/hour prices for: valued at their stored daily price. */
  daily_only: string[];
}

export interface HistoryResponse {
  range: string;
  /** Currency of every point: the base currency the curve was converted to. */
  currency: string;
  points: HistoryPoint[];
  /** Holding ids the stored curve includes (others have no daily prices yet). */
  included?: string[];
}

export interface Instrument {
  instrument_id: string;
  name: string;
  asset_type: string;
  quantity: number;
  avg_cost: Nullable<number>;
  currency: string;
  market_symbol: Nullable<string>;
  price_divisor: number;
  notes: Nullable<string>;
  updated_at?: Nullable<string>;
  /** Units on its record without transactions (an old holding): turned into a buy once, with endpoints.recordToBuy. */
  record_only?: boolean;
}

/** A holding's description. No units or cost: those come only from its buys and sells. */
export interface InstrumentInput {
  instrument_id: string;
  name: string;
  asset_type: string;
  currency: string;
  market_symbol: Nullable<string>;
  price_divisor: number;
  notes: Nullable<string>;
  /** Create only: the holding's first buy, stored with it in one step (both or neither). */
  buy?: Omit<LotInput, "instrument_id" | "side" | "notes"> & { notes?: Nullable<string> };
}

export interface Metrics {
  observations: number;
  as_of: Nullable<string>;
  latest_price: Nullable<number>;
  return_1m: Nullable<number>;
  return_3m: Nullable<number>;
  return_6m: Nullable<number>;
  return_1y: Nullable<number>;
  drawdown: Nullable<number>;
  annual_volatility: Nullable<number>;
  rsi_14: Nullable<number>;
  sma_50: Nullable<number>;
  sma_200: Nullable<number>;
  score: Nullable<number>;
  signal: string;
  reasons: string[];
  failed_checks?: string[];
  signal_note?: string;
}

export interface Scenario {
  observations_ahead: number;
  p10: number;
  median: number;
  p90: number;
  change_p10: number;
  change_median: number;
  change_p90: number;
}

export interface PricePoint {
  date: string;
  close: number;
}

export type Side = "buy" | "sell";

/** One transaction: a buy or a sell (the API still calls them lots). */
export interface Lot {
  lot_id: number;
  instrument_id: string;
  /** The trade date. */
  buy_date: string;
  side: Side;
  quantity: number;
  unit_price: number;
  /** What was paid (buy) or received (sell), fees included, in paid_currency. */
  paid_amount: Nullable<number>;
  paid_currency: Nullable<string>;
  notes: Nullable<string>;
  /** Broker / app / bank the transaction was made at (free text). */
  platform?: Nullable<string>;
  /** Sells only: realized P/L in the base currency; null when unknown (and for buys). */
  realized_base?: Nullable<number>;
}

export interface LotInput {
  instrument_id: string;
  side?: Side;
  buy_date: string;
  quantity: number;
  unit_price: number;
  paid_amount: Nullable<number>;
  paid_currency: Nullable<string>;
  notes: Nullable<string>;
  platform?: Nullable<string>;
}

/** GET /api/lookup: a candidate for the add-holding wizard. */
export interface LookupResult {
  symbol: string;
  name: string;
  type: "stock" | "etf" | "mutual_fund" | "government_bond" | "commodity";
  exchange: string;
}

/** GET /api/quote: price preview before a holding is saved. */
export interface QuotePreview {
  /** As quoted (pence for a London listing). */
  price: number;
  /** Major currency (GBP for a pence quote). */
  currency: string | null;
  /** As Yahoo/the fund source quotes it ("GBp"). */
  quote_currency: string | null;
  /** Quoted units per major unit (100 for pence); the holding's price_divisor. */
  divisor: number;
  as_of: string | null;
  source: string;
}

export interface IntradayChart {
  range: string;
  interval: string;
  /** As Yahoo quotes it ("GBp"). */
  currency: string;
  /** Oldest first; `t` is UTC ("2026-11-25T14:30:00Z"). */
  points: { t: string; close: number }[];
}

export interface InstrumentDetail {
  instrument: Instrument;
  position: Nullable<Row>;
  metrics: Metrics;
  scenarios: Scenario[];
  prices: PricePoint[];
  price_currency: Nullable<string>;
  lots: Lot[];
}

export interface AuthState {
  setup_required: boolean;
  user: Nullable<string>;
}

export interface ClaudeStatus {
  /** Connect can work here: Claude Code is installed, or the server can download it on the first Connect. */
  available: boolean;
  /** False until the first Connect has downloaded Claude Code onto the server. */
  installed?: boolean;
  install_note?: string;
  /** The background download of Claude Code (only while it is not installed). */
  download?: ClaudeDownload;
  /** Why Connect cannot work on this server (only when available is false). */
  reason?: string;
  loggedIn: boolean;
  authMethod?: Nullable<string>;
  subscription?: Nullable<string>;
  email?: Nullable<string>;
  error?: string;
}

export interface ClaudeDownload {
  downloading: boolean;
  done: number;
  total: Nullable<number>;
  error: Nullable<string>;
}

export interface AppSettings {
  base_currency: string;
  currencies: string[];
  /** How often live prices refresh while a browser is open. */
  live_seconds: number;
  live_choices: number[];
}

export type ProviderKind = "claude_code" | "anthropic" | "openai_compat";
export type DataLevel = "relative" | "full";
/** What "full detail" adds, in one place for every text that describes it (server: analyzer/persona.py). */
/** What a model sees at the relative level (the one shared text, like FULL_DETAIL_ITEMS below). */
export const RELATIVE_ITEMS = "weights, % changes and whether a holding is sold out";
export const FULL_DETAIL_ITEMS ="amounts, quantities, costs, realized profit, purchase and sale dates, platforms and holding notes";
/** "default" sends no effort: the model's own default. */
export type Effort = "default" | "low" | "medium" | "high" | "xhigh" | "max";

export interface Provider {
  id: string;
  name: string;
  kind: ProviderKind;
  model: string;
  base_url: string;
  data_level: DataLevel;
  web_research: boolean;
  effort: Effort;
  is_default: boolean;
  builtin: boolean;
  local: boolean;
  key_hint: Nullable<string>;
  can_browse: boolean;
  /** Whether an effort is sent for this model (Claude login always; Claude API for models that document it). */
  takes_effort: boolean;
}

export interface ProviderInput {
  id?: string;
  name: string;
  kind: ProviderKind;
  model: string;
  base_url: string;
  data_level: DataLevel;
  web_research: boolean;
  effort: Effort;
  api_key?: string;
  clear_key: boolean;
}

export interface Preset {
  id: string;
  label: string;
  kind: ProviderKind;
  base_url: string;
  models: string[];
  local: boolean;
  needs_key: boolean;
}

export type Horizon = "short" | "medium" | "long";
export type Risk = "conservative" | "moderate" | "growth";

export interface Preferences {
  horizon: Horizon;
  risk: Risk;
  allow_short_term: boolean;
  /** Direct buy/sell/hold recommendations; confirmed opt-in, off by default. */
  allow_recommendations: boolean;
  language: "auto" | "en" | "hu";
  /** Country of residence as the user wrote it; empty = the analyst infers it and asks. */
  country: string;
  notes: string;
}

/** Ranges /api/portfolio/history accepts (server/main.py RANGE_DAYS). */
export type HistoryRange = "1W" | "1M" | "3M" | "6M" | "1Y" | "3Y" | "ALL";

export interface AiSettings {
  persona: string;
  is_default_persona: boolean;
  default_persona: string;
  preferences: Preferences;
  /** Standing rules sent with every advisor question (server: analyzer/persona.py normalize_rules). */
  rules: string[];
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AdvisorShared {
  data_level: DataLevel;
  holdings: number;
  benchmarks: number;
  news_items: number;
  web_research: boolean;
  /** Holdings whose notes were sent (full detail only). */
  notes?: number;
  /** Files attached to this question (names and sizes; they went to this model only). */
  files?: AttachedFile[];
}

export interface AttachedFile {
  name: string;
  size: number;
}

export interface AdvisorSource {
  title?: string;
  url: string;
}

/** A change the AI analyst suggested (server: analyzer/proposals.py). `changes` were computed from the settings
 *  when the answer came; the card re-checks them (endpoints.proposalPreview) before applying. */
export interface ProposalCard {
  id: string;
  type:
    | "rules.add"
    | "rules.remove"
    | "preferences.update"
    | "settings.base_currency"
    | "holding.add"
    | "holding.update"
    | "purchase.add"
    | "holding.delete"
    | "purchase.delete";
  /** The card in the form the server re-checks it (endpoints.proposalPreview); opaque to the browser for holdings. */
  payload: { rule?: string; changes?: Partial<Preferences>; currency?: string; [key: string]: unknown };
  summary: string;
  reason: string;
  changes: ProposalChange[];
  /** The question to ask before a second press: a delete, or a change that loses or overwrites something. Such a
   *  card is never part of "Apply all"; the preview says whether it (still) asks. */
  confirm?: string;
  /** A buy or sale whose date wasn't given: the card shows a date field and sends the date with its payload. */
  needs_date?: boolean;
  /** The date picked when such a card was applied (saved with its status). */
  picked_date?: string;
  status: "pending" | "applied" | "dismissed" | "adjusted";
}

export interface ProposalChange {
  label: string;
  /** null: nothing before (a new rule) or nothing after (a removed rule). */
  before: Nullable<string>;
  after: Nullable<string>;
  /** Follows from other cards on the same holding (units held after a transaction): "Apply all" doesn't compare it. */
  derived?: boolean;
  /** The trade's date: a date field on a card that needs one; never compared (it is what the user picks). */
  date?: boolean;
}

/** The body for the app's own endpoint, built by the server from today's state (holdings and transactions). */
export type ProposalApply = Partial<InstrumentInput> &
  Partial<LotInput> & { instrument_id?: string; confirm_purchases?: number; lot_id?: number; preferences?: Partial<Preferences> };

export type ProposalPreview =
  | {
      ok: true;
      summary: string;
      changes: ProposalChange[];
      payload: ProposalCard["payload"];
      apply: Nullable<ProposalApply>;
      confirm: Nullable<string>;
    }
  /** retry: the price source didn't answer; the same card may work in a moment. */
  | { ok: false; reason: string; retry?: boolean };

export interface AdvisorAnswer {
  text: string;
  /** Change cards from this answer, and a note per suggestion that couldn't become one. */
  proposals?: ProposalCard[];
  proposal_notes?: string[];
  model: string;
  sources: AdvisorSource[];
  provider: { id: string; name: string; kind: ProviderKind };
  /** The effort this answer ran at; null for a model that takes none (OpenAI-compatible). */
  effort?: Effort | null;
  shared: AdvisorShared;
  /** The user stopped it: the text is what was written by then. */
  stopped?: boolean;
}

/** What a saved or shown answer keeps besides its text. */
export type AnswerMeta = Pick<AdvisorAnswer, "provider" | "model" | "effort" | "sources" | "shared" | "proposals" | "proposal_notes" | "stopped">;

/** A saved AI analyst conversation in the Recent list (no messages). */
export interface ConversationSummary {
  id: string;
  title: string;
  provider_id: Nullable<string>;
  provider_name: Nullable<string>;
  model: Nullable<string>;
  created_at: string;
  updated_at: string; // "YYYY-MM-DD HH:MM:SS", UTC
  count: number;
}

export interface SavedConversation {
  id: string;
  title: string;
  provider_id: Nullable<string>;
  updated_at: string;
  /** `turn`: the browser's id for a question (its message id on the AI analyst page). */
  messages: { id: string; turn?: string; role: "user" | "assistant"; content: string; files?: AttachedFile[]; meta?: AnswerMeta }[];
}

export interface MarketItem {
  symbol: string;
  name: string;
  kind: string;
  last: number | null;
  as_of: Nullable<string>;
  change_1w: Nullable<number>;
  change_1m: Nullable<number>;
  change_3m: Nullable<number>;
  change_unit: "fraction" | "pp";
  vol_30d_annualized: Nullable<number>;
}

export interface NewsItem {
  source: string;
  title: string;
  summary: Nullable<string>;
  url: string;
  published: Nullable<string>;
  tickers: Nullable<string>;
}

export interface Research {
  market: MarketItem[];
  news: NewsItem[];
  feeds: { name: string; url: string }[];
}

/** What a backup file holds (analyzer/backup.py Backup.summary). */
export interface BackupSummary {
  parts: Part[];
  created_at: string;
  app_version: string;
  encrypted: boolean;
  keys_included: boolean;
  /** Rows per table: instruments, lots, prices, ... */
  counts: Record<string, number>;
  /** The AI models a settings backup brings (they come in at relative detail). */
  providers: { name: string; kind: string; model: string; base_url: string; default: boolean }[];
}

/** The state saved before the last import, which Undo brings back. */
export interface RestorePoint {
  created_at: string;
  parts: Part[];
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** Called once on any 401 from a request that did not opt out (the sign-in forms do). */
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

interface RequestOptions {
  body?: unknown;
  form?: FormData;
  /** Do not treat 401 as "session expired" (wrong password on the login form). */
  keepOn401?: boolean;
  signal?: AbortSignal;
}

function detailMessage(status: number, payload: unknown): string {
  if (status === 413) return "That is too much to send at once.";
  if (payload && typeof payload === "object" && "detail" in payload) {
    const detail = (payload as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      const first = detail[0] as { msg?: unknown; loc?: unknown } | undefined;
      const msg = first && typeof first.msg === "string" ? first.msg : "";
      const loc = first && Array.isArray(first.loc) ? String(first.loc[first.loc.length - 1] ?? "") : "";
      const where = loc && loc !== "body" ? ` (${loc})` : "";
      return msg ? `Check the fields: ${msg}${where}` : "Check the fields.";
    }
  }
  if (status === 403) return "The server refused the request.";
  if (status >= 500) return `Server error (${status}).`;
  return `Request failed (${status}).`;
}

async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: BodyInit | undefined;
  if (method !== "GET") headers["X-Requested-With"] = "lia"; // CSRF guard: the server answers 403 without it
  if (opts.form) {
    body = opts.form; // the browser sets the multipart boundary
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  let res: Response;
  try {
    res = await fetch(path, { method, headers, body, credentials: "same-origin", signal: opts.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new ApiError(0, "Cannot reach the server; check that it is running");
  }

  let payload: unknown = null;
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !opts.keepOn401) unauthorizedHandler?.();
    throw new ApiError(res.status, detailMessage(res.status, payload));
  }
  return payload as T;
}

/** A POST that answers with a file (the backup export): the body and the server's file name. */
async function postForFile(path: string, body: unknown): Promise<{ blob: Blob; disposition: string | null }> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Requested-With": "lia" },
      body: JSON.stringify(body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Cannot reach the server; check that it is running");
  }
  if (!res.ok) {
    if (res.status === 401) unauthorizedHandler?.();
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    throw new ApiError(res.status, detailMessage(res.status, payload));
  }
  return { blob: await res.blob(), disposition: res.headers.get("content-disposition") };
}

export type AskBody = { question: string; history: ChatTurn[]; provider_id?: string; instrument_id?: string; expected_level?: DataLevel; effort?: Effort; conversation_id: string; turn_id: string; run_id: string; attachments?: { name: string; data: string }[] };
/** Progress of a streamed answer: a step the model took, or the next piece of its text. "restart": the browser
 * came back to the answer and gets it from its beginning again; "reconnecting": it is still trying to. */
export type AskProgress = { type: "step"; step: Step } | { type: "text"; delta: string } | { type: "restart" } | { type: "reconnecting" };

/** The answer ended in an error, or its question was refused: there is nothing to come back to. (Any other ApiError
 *  while following one is about the connection; the answer may well go on.) */
export class AnswerFailed extends ApiError {}
/** The user stopped the answer before any of it was written. */
export class AnswerStopped extends Error {}
/** The page that was following the answer is gone; the answer goes on without it. */
export class AnswerLeft extends Error {}
/** The connection is gone (the phone switched apps, the network changed), not the answer. */
class Dropped extends Error {}

const GONE = "The answer was interrupted and the server no longer has it (it may have restarted). Try again.";
const UNSENT = "The question didn't reach the server: the connection was lost. Try again.";
const UNREACHABLE = "Cannot reach the server. The analyst may still finish the answer: Try again picks it up, and it is saved under Recent.";
const QUIET_MS = 45_000; // the server sends something at least every 15 s
const AWAY_MS = 3_000; // hidden for longer than this, a phone has usually cut the connection without saying so
const PROBE_MS = 10_000; // how often a question without a response yet is looked up on the server
const CONNECT_MS = 15_000;
const MAX_FAILED_TRIES = 24; // about 3 minutes of trying, counted only while the page is visible
const MAX_SENDS = 3; // a question that never reached the server is sent again this often

/** Attempts whose request is still on its way: the server not knowing them yet means nothing. */
const posting = new Set<string>();

/** Wait, but not past the moment the network comes back. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const go = () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", go);
      resolve();
    };
    const timer = window.setTimeout(go, ms);
    window.addEventListener("online", go);
  });
}

function whenVisible(): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
  });
}

/** Calls `back` when the page is shown again after being hidden for more than AWAY_MS. Returns the clean-up. */
function onComeBack(back: () => void): () => void {
  let hiddenAt = document.hidden ? Date.now() : 0;
  const check = () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > AWAY_MS) back();
  };
  document.addEventListener("visibilitychange", check);
  return () => document.removeEventListener("visibilitychange", check);
}

async function refused(res: Response): Promise<ApiError> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (res.status === 401) unauthorizedHandler?.();
  return new ApiError(res.status, detailMessage(res.status, payload));
}

/** Read an answer's event stream to its end: the answer, an ApiError with the status the server reported (409: the
 * model's sharing level changed), AnswerStopped, or Dropped when the connection went first. */
async function readAnswer(res: Response, onProgress: (p: AskProgress) => void, signal: AbortSignal): Promise<AdvisorAnswer> {
  if (!res.body) throw new Dropped();
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const cut = () => void reader.cancel().catch(() => {}); // the pending read then ends
  const feed = sseParser();
  let quiet = window.setTimeout(cut, QUIET_MS);
  const unwatch = onComeBack(cut);
  signal.addEventListener("abort", cut);
  try {
    for (;;) {
      if (signal.aborted) throw new AnswerLeft();
      const { value, done } = await reader.read();
      if (done) break;
      window.clearTimeout(quiet);
      quiet = window.setTimeout(cut, QUIET_MS);
      for (const e of feed(value)) {
        const data = JSON.parse(e.data) as Record<string, unknown>;
        if (e.event === "done") return data as unknown as AdvisorAnswer;
        if (e.event === "stopped") throw new AnswerStopped();
        if (e.event === "error") {
          const status = typeof data.status === "number" ? data.status : 502;
          const detail = typeof data.detail === "string" ? data.detail : "The answer failed.";
          throw status === 504 ? new ApiError(status, detail) : new AnswerFailed(status, detail); // 504: it may still finish
        }
        if (e.event === "step") onProgress({ type: "step", step: { kind: String(data.kind), detail: typeof data.detail === "string" ? data.detail : null } });
        else if (e.event === "text" && typeof data.delta === "string") onProgress({ type: "text", delta: data.delta });
      }
    }
  } catch (err) {
    if (err instanceof ApiError || err instanceof AnswerStopped || err instanceof AnswerLeft) throw err;
    // the connection broke half-way, or a garbled event
  } finally {
    window.clearTimeout(quiet);
    unwatch();
    signal.removeEventListener("abort", cut);
    cut();
  }
  throw signal.aborted ? new AnswerLeft() : new Dropped();
}

/** The answer to this question in its saved conversation, if it is there. */
async function savedAnswer(conversationId: string, turnId: string): Promise<AdvisorAnswer | null> {
  try {
    const { messages } = await api.get<SavedConversation>(`/api/advisor/conversations/${encodeURIComponent(conversationId)}`);
    const reply = messages[messages.findIndex((m) => m.turn === turnId) + 1];
    const asked = messages.some((m) => m.turn === turnId);
    return asked && reply?.role === "assistant" && reply.meta ? { ...reply.meta, text: reply.content } : null;
  } catch {
    return null; // no such conversation (nothing was answered in it yet), or no connection
  }
}

/** Which answer to follow, and whether the user has stopped it (then "never heard of it" is as good as stopped). */
export interface AnswerRef {
  conversationId: string;
  turnId: string;
  runId: string;
  stopped: () => boolean;
  /** Stop following (the page is left); the answer goes on. */
  signal: AbortSignal;
}

function runStream(runId: string, signal: AbortSignal): Promise<Response> {
  return fetch(`/api/advisor/runs/${encodeURIComponent(runId)}/stream`, { headers: { Accept: "text/event-stream" }, credentials: "same-origin", signal });
}

/** Whether the server has this attempt (null: it could not be asked). */
async function knows(runId: string): Promise<boolean | null> {
  const connection = new AbortController();
  const late = window.setTimeout(() => connection.abort(), CONNECT_MS);
  try {
    const res = await runStream(runId, connection.signal);
    return res.status >= 500 ? null : res.ok;
  } catch {
    return null;
  } finally {
    window.clearTimeout(late);
    connection.abort();
  }
}

/** Follow an answer the server is working on, or has finished: it runs there whether or not anyone is connected. */
async function followAnswer(ref: AnswerRef, onProgress: (p: AskProgress) => void): Promise<AdvisorAnswer> {
  let unknown = 0;
  let failed = 0;
  for (;;) {
    await whenVisible();
    if (ref.signal.aborted) throw new AnswerLeft();
    let res: Response | null = null;
    const connection = new AbortController();
    const late = window.setTimeout(() => connection.abort(), CONNECT_MS);
    try {
      res = await runStream(ref.runId, connection.signal);
    } catch {
      // no connection (yet): counted below
    } finally {
      window.clearTimeout(late);
    }
    if (res?.ok) {
      failed = 0;
      onProgress({ type: "restart" });
      try {
        return await readAnswer(res, onProgress, ref.signal);
      } catch (err) {
        if (!(err instanceof Dropped)) throw err;
      }
    } else if (res?.status === 404) {
      const saved = await savedAnswer(ref.conversationId, ref.turnId);
      if (saved) return saved;
      if (ref.stopped()) throw new AnswerStopped();
      if (!posting.has(ref.runId) && ++unknown > 1) throw new ApiError(0, GONE);
    } else if (res && res.status < 500) {
      throw await refused(res);
    } else if (++failed > MAX_FAILED_TRIES) {
      throw new ApiError(0, UNREACHABLE);
    }
    onProgress({ type: "reconnecting" });
    await pause(Math.min(1000 * 2 ** Math.max(0, failed - 1), 8000));
  }
}

/** One request with the question; null when its connection was lost before the server answered. */
async function sendOnce(body: AskBody, stopped: () => boolean): Promise<Response | null> {
  const connection = new AbortController();
  // The server answers as soon as it has the whole question. One that it has, but whose response doesn't come, lost
  // its connection without a word; one that it doesn't have is still uploading, and is left alone.
  const probe = window.setInterval(() => {
    if (!document.hidden) void knows(body.run_id).then((known) => known && connection.abort());
  }, PROBE_MS);
  const halt = window.setInterval(() => stopped() && connection.abort(), 300); // no need to upload the rest
  try {
    return await fetch("/api/advisor/ask/stream", {
      method: "POST",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json", "X-Requested-With": "lia" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      signal: connection.signal,
    });
  } catch {
    return null; // it may have arrived all the same
  } finally {
    window.clearInterval(probe);
    window.clearInterval(halt);
  }
}

/** Get the question to the server, again if it never arrived (`run_id` makes that safe: one attempt is asked once).
 * Goes on after the page is left: only here the question still has its files. Null: the server has it, but this
 * connection to it was lost. */
async function sendQuestion(body: AskBody, stopped: () => boolean, onProgress: (p: AskProgress) => void): Promise<Response | null> {
  posting.add(body.run_id);
  try {
    let failed = 0;
    for (let sends = 1; ; sends++) {
      const res = await sendOnce(body, stopped);
      if (res?.ok) return res;
      if (res && res.status < 500) {
        const err = await refused(res);
        throw err.status === 401 || err.status === 403 ? err : new AnswerFailed(err.status, err.message);
      }
      let known = await knows(body.run_id); // no response, or a proxy's error page: did it arrive?
      while (known === null) {
        if (++failed > MAX_FAILED_TRIES) throw new ApiError(0, UNREACHABLE);
        onProgress({ type: "reconnecting" });
        await pause(Math.min(1000 * 2 ** (failed - 1), 8000));
        await whenVisible();
        known = await knows(body.run_id);
      }
      if (known) return null;
      if (stopped()) throw new AnswerStopped();
      if (sends >= MAX_SENDS) throw res ? await refused(res) : new ApiError(0, UNSENT);
      await pause(1000);
    }
  } finally {
    posting.delete(body.run_id);
  }
}

/** POST /api/advisor/ask/stream: progress goes to `onProgress` as it arrives; resolves with the answer. A lost
 * connection is picked up again instead of failing. */
async function askStream(body: AskBody, ref: AnswerRef, onProgress: (p: AskProgress) => void): Promise<AdvisorAnswer> {
  const res = await sendQuestion(body, ref.stopped, onProgress);
  if (res) {
    try {
      return await readAnswer(res, onProgress, ref.signal);
    } catch (err) {
      if (!(err instanceof Dropped)) throw err;
    }
  }
  return followAnswer(ref, onProgress);
}

export const api = {
  get: <T>(path: string, opts?: RequestOptions) => request<T>("GET", path, opts),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>("POST", path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>("PUT", path, { ...opts, body }),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => request<T>("PATCH", path, { ...opts, body }),
  del: <T>(path: string, opts?: RequestOptions) => request<T>("DELETE", path, opts),
  upload: <T>(path: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<T>("POST", path, { form });
  },
};

// ---- typed endpoints -------------------------------------------------------

export const endpoints = {
  authState: () => api.get<AuthState>("/api/auth/state"),
  login: (username: string, password: string) =>
    api.post<{ user: string }>("/api/auth/login", { username, password }, { keepOn401: true }),
  /** baseCurrency: the new install's reporting currency (from the browser's region). */
  setup: (username: string, password: string, code: string, baseCurrency: string) =>
    api.post<{ user: string }>("/api/auth/setup", { username, password, code, base_currency: baseCurrency }, { keepOn401: true }),
  logout: () => api.post<{ ok: boolean }>("/api/auth/logout"),
  /** Which "not financial advice" notice version the owner accepted (src/legal.ts holds the text). */
  disclaimer: () => api.get<{ accepted_version: string | null; accepted_at: string | null }>("/api/disclaimer"),
  acceptDisclaimer: (version: string) =>
    api.post<{ accepted_version: string | null; accepted_at: string | null }>("/api/disclaimer/accept", { version }),
  /** Backup & restore (pages/Backup.tsx): a password encrypts the file and adds the AI API keys. */
  backupExport: (data: boolean, settings: boolean, password: string | null, accountPassword: string | null) =>
    postForFile("/api/backup/export", { data, settings, password, account_password: accountPassword }),
  backupPreview: (file: File, password: string | null) => {
    const form = new FormData();
    form.append("file", file);
    if (password) form.append("password", password);
    return request<BackupSummary | { needs_password: true }>("POST", "/api/backup/preview", { form });
  },
  backupImport: (file: File, password: string | null, parts: readonly Part[]) => {
    const form = new FormData();
    form.append("file", file);
    if (password) form.append("password", password);
    form.append("parts", parts.join(","));
    return request<BackupSummary>("POST", "/api/backup/import", { form });
  },
  restorePoint: () => api.get<{ point: RestorePoint | null }>("/api/backup/restore-point"),
  undoImport: () => api.post<RestorePoint>("/api/backup/undo"),
  changePassword: (oldPassword: string, newPassword: string) =>
    api.post<{ ok: boolean }>("/api/auth/password", { old: oldPassword, new: newPassword }),

  portfolio: () => api.get<Snapshot>("/api/portfolio"),
  refresh: () => api.post<Snapshot>("/api/portfolio/refresh"),
  history: (range: HistoryRange) => api.get<HistoryResponse>(`/api/portfolio/history?range=${encodeURIComponent(range)}`),
  /** The portfolio total at each minute/hour bar, rebuilt from Yahoo's prices when asked. */
  intradayHistory: (range: HistoryRange, interval: string) =>
    api.get<IntradayHistory>(`/api/portfolio/history?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`),

  instruments: () => api.get<Instrument[]>("/api/instruments"),
  /** Update only: 404 if the holding was deleted meanwhile (the edit form must never re-create one). */
  saveInstrument: (body: InstrumentInput) => api.post<{ ok: boolean }>("/api/instruments?update=1", body),
  /** Create only: 409 if the ID exists (the add-holding wizard must never overwrite a holding). */
  createInstrument: (body: InstrumentInput) => api.post<{ ok: boolean }>("/api/instruments?create=1", body),
  deleteInstrument: (id: string, confirmPurchases: number) =>
    api.del<{ ok: boolean }>(`/api/instruments/${encodeURIComponent(id)}?confirm_purchases=${confirmPurchases}`),
  instrument: (id: string) => api.get<InstrumentDetail>(`/api/instruments/${encodeURIComponent(id)}`),
  /** Intraday prices for the holding chart, fetched from Yahoo on demand (daily ones are in `instrument`). */
  instrumentChart: (id: string, range: string, interval: string) =>
    api.get<IntradayChart>(`/api/instruments/${encodeURIComponent(id)}/chart?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`),

  addLot: (body: LotInput) => api.post<{ ok: boolean }>("/api/lots", body),
  /** An old holding's recorded units become one buy on `buy_date` (at its average cost, or `unit_price`). */
  recordToBuy: (id: string, body: { buy_date: string; unit_price: Nullable<number>; platform: Nullable<string> }) =>
    api.post<{ ok: boolean }>(`/api/instruments/${encodeURIComponent(id)}/record-to-buy`, body),
  platforms: () => api.get<string[]>("/api/platforms"),
  lookup: (q: string) => api.get<LookupResult[]>(`/api/lookup?q=${encodeURIComponent(q)}`),
  quote: (symbol: string) => api.get<QuotePreview>(`/api/quote?symbol=${encodeURIComponent(symbol)}`),
  deleteLot: (lotId: number, instrumentId: string) =>
    api.del<{ ok: boolean }>(`/api/lots/${lotId}?instrument_id=${encodeURIComponent(instrumentId)}`),

  settings: () => api.get<AppSettings>("/api/settings"),
  saveSettings: (baseCurrency: string) => api.put<AppSettings>("/api/settings", { base_currency: baseCurrency }),
  saveLiveSeconds: (seconds: number) => api.put<AppSettings>("/api/settings/live", { seconds }),

  claudeStatus: () => api.get<ClaudeStatus>("/api/claude/status"),
  /** A sign-in URL, or `installing` while Claude Code downloads in the background (poll claudeStatus). */
  claudeLogin: () => api.post<{ url?: string; installing?: boolean }>("/api/claude/login"),
  claudeCode: (code: string) => api.post<ClaudeStatus>("/api/claude/code", { code }),
  claudeLogout: () => api.post<ClaudeStatus>("/api/claude/logout"),

  aiPresets: () => api.get<Preset[]>("/api/ai/presets"),
  aiProviders: () => api.get<Provider[]>("/api/ai/providers"),
  /** "full" needs confirm_full: true (the server refuses it otherwise). */
  setDataLevel: (id: string, data_level: DataLevel, confirm_full: boolean) =>
    api.post<{ ok: boolean; data_level: DataLevel }>(`/api/ai/providers/${encodeURIComponent(id)}/data-level`, { data_level, confirm_full }),
  saveProvider: (body: ProviderInput) => api.post<{ id: string }>("/api/ai/providers", body),
  /** The provider's own model list (Claude API or OpenAI-compatible); a saved key is used when none is typed. */
  listModels: (body: { kind: "anthropic" | "openai_compat"; base_url: string; api_key?: string; provider_id?: string }) =>
    api.post<{ models: string[]; total: number }>("/api/ai/models", body),
  deleteProvider: (id: string) => api.del<{ ok: boolean }>(`/api/ai/providers/${encodeURIComponent(id)}`),
  makeDefaultProvider: (id: string) => api.post<{ ok: boolean }>(`/api/ai/providers/${encodeURIComponent(id)}/default`),
  testProvider: (id: string) => api.post<{ ok: boolean; model: string; reply: string }>(`/api/ai/providers/${encodeURIComponent(id)}/test`),
  aiSettings: () => api.get<AiSettings>("/api/ai/settings"),
  /** View preferences synced across devices (src/prefs.ts). PATCH sets or clears (null) only the keys sent. */
  prefs: () => api.get<Record<string, unknown>>("/api/prefs"),
  savePrefs: (changes: Record<string, unknown>) => api.patch<Record<string, unknown>>("/api/prefs", changes),
  saveAiSettings: (body: { persona?: string; preferences?: Partial<Preferences>; rules?: string[]; rules_expected?: string[] }) => api.put<AiSettings>("/api/ai/settings", body),
  /** expected_level: the level the conversation's answers were written at (409 if the model's level changed). */
  /** A question to the AI analyst, streamed: steps and text while the model works, so long research outlasts
   * the proxy's read timeout. (/api/advisor/ask, the whole answer at once, stays for tabs from before 1.10.0.) */
  askStream,
  followAnswer,
  research: () => api.get<Research>("/api/research"),
  risk: (range: "1Y" | "3Y") => api.get<RiskReport>(`/api/risk?range=${range}`),
  conversations: () => api.get<ConversationSummary[]>("/api/advisor/conversations"),
  conversation: (id: string) => api.get<SavedConversation>(`/api/advisor/conversations/${encodeURIComponent(id)}`),
  /** `proposalId`: the card's id, so one already applied (another tab) is refused instead of applied again. */
  /** Cut an answer off so it uses no more tokens; its stream then ends (askStream, followAnswer). */
  stopAnswer: (runId: string) => api.post<{ ok: true }>(`/api/advisor/runs/${encodeURIComponent(runId)}/stop`),
  proposalPreview: (type: ProposalCard["type"], payload: ProposalCard["payload"], proposalId?: string) =>
    api.post<ProposalPreview>("/api/advisor/proposals/preview", { type, payload, proposal_id: proposalId ?? null }),
  proposalStatus: (conversationId: string, proposalId: string, status: Exclude<ProposalCard["status"], "pending">, pickedDate?: string) =>
    api.post<{ ok: true }>(`/api/advisor/conversations/${encodeURIComponent(conversationId)}/proposals/${encodeURIComponent(proposalId)}`, {
      status,
      picked_date: pickedDate ?? null,
    }),
  deleteConversation: (id: string) => api.del<{ ok: boolean }>(`/api/advisor/conversations/${encodeURIComponent(id)}`),
  deleteAllConversations: () => api.del<{ deleted: number }>("/api/advisor/conversations"),
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}
