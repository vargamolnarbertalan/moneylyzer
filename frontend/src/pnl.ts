// P/L in a holding's own currency next to the reporting-currency figure (backlog M-16). A broker shows the first
// (TKO: +44,12% in USD at Revolut); Moneylyzer's headline is the second, which includes how the exchange rate
// moved since each purchase (+24,43% in HUF). The gap between them is the currency effect.
// Self-contained (no imports), so Node's test runner can load it directly like the other helpers.
type Num = number | null | undefined;
const MINUS = String.fromCharCode(0x2212); // format.ts MINUS
const isNum = (v: Num): v is number => typeof v === "number" && Number.isFinite(v);

export interface CurrencySplit {
  currency: string;
  /** P/L as a fraction in the holding's own currency. */
  local: number;
  /** Reporting-currency P/L minus own-currency P/L (fraction); null when the former is unknown. */
  effect: number | null;
}

export function currencySplit(
  r: { currency: string; pnl_pct: Num; pnl_pct_local?: Num },
  base: string,
): CurrencySplit | null {
  if (r.currency.toUpperCase() === base.toUpperCase() || !isNum(r.pnl_pct_local)) return null;
  return { currency: r.currency, local: r.pnl_pct_local, effect: isNum(r.pnl_pct) ? r.pnl_pct - r.pnl_pct_local : null };
}

const nf2 = new Intl.NumberFormat("hu-HU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A difference of two fractions as percentage points: "−19,69 pt". */
export function points(fraction: number): string {
  const p = Math.round(fraction * 10000) / 100;
  return `${p < 0 ? MINUS : "+"}${nf2.format(Math.abs(p))} pt`;
}
