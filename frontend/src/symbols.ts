// What a market symbol's price means, where it isn't obvious (backlog M-17). Self-contained (no imports), so
// Node's test runner can load it directly like the other helpers.

/** Yahoo's continuous COMEX gold future: the gold (XAU) preset prices Revolut-style gold from it (no free spot source). */
const GOLD_FUTURE = "GC=F";

export function symbolNote(symbol: string | null | undefined): string | null {
  if ((symbol ?? "").trim().toUpperCase() !== GOLD_FUTURE) return null;
  return "Priced from COMEX gold futures, USD per troy ounce, about 1% above the spot price a broker shows.";
}

/** The quantity label in the add-holding wizard: gold is counted in troy ounces (1 oz = 31.1035 g). */
export function unitsLabel(symbol: string | null | undefined): string {
  return (symbol ?? "").trim().toUpperCase() === GOLD_FUTURE ? "Troy ounces bought" : "Units bought";
}

/** The short ID the wizard suggests: gold is better known as XAU than by its futures symbol. */
export function idHint(symbol: string): string {
  return symbol.trim().toUpperCase() === GOLD_FUTURE ? "XAU" : symbol;
}

/** "0,5 troy ounces" for gold, "9 units" otherwise; `shown` is the quantity already formatted. */
export function unitsText(symbol: string | null | undefined, quantity: number, shown: string): string {
  const one = Math.abs(quantity - 1) < 1e-9;
  if ((symbol ?? "").trim().toUpperCase() === GOLD_FUTURE) return `${shown} ${one ? "troy ounce" : "troy ounces"}`;
  return `${shown} ${one ? "unit" : "units"}`;
}
