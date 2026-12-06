// The confirmation text for removing a holding from its own page (pages/Holding.tsx). Self-contained (no imports),
// so Node's test runner can load it directly like the other helpers.

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What removing the holding deletes: the server takes its transactions and stored prices with it. */
export function removalSummary(name: string, transactions: number, prices: number): string {
  const extra = [
    transactions > 0 ? `its ${count(transactions, "transaction", "transactions")}` : "",
    prices > 0 ? `its ${count(prices, "stored daily price", "stored daily prices")}` : "",
  ].filter(Boolean);
  if (!extra.length) return `This permanently deletes ${name}.`;
  const tail = extra.length === 2 ? `${extra[0]} and ${extra[1]}` : extra[0];
  return `This permanently deletes ${name}, ${tail}.`;
}
