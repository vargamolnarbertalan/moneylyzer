// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DASH, longestRun, money, noBreakHyphens, priceWithCcy, roundTo, shownDecimals, signedMoney } from "../src/format.ts";

const NBSP = "\u00a0"; // no-break space: Intl's thousands separator in hu-HU
const NNBSP = "\u202f"; // narrow no-break space

test("longestRun counts the longest piece between breakable spaces", () => {
  assert.equal(longestRun("on units you sold"), 5);
  assert.equal(longestRun("abc"), 3);
  assert.equal(longestRun(""), 0);
});

test("longestRun treats no-break and narrow no-break spaces as part of the run", () => {
  assert.equal(longestRun(`+5${NBSP}268${NBSP}319 Ft`), 10);
  assert.equal(longestRun(`1${NNBSP}234${NNBSP}567`), 9);
});

test("longestRun sees a formatted amount as one run up to its currency, which may wrap", () => {
  // The thousands separators don't break; breakable() lets the currency go to the next line.
  assert.equal(longestRun(signedMoney(5268319, "HUF")), "+5_268_319".length);
  assert.equal(longestRun(money(15063431, "HUF")), "15_063_431".length);
});

test("longestRun counts signs, the dash placeholder and prices with a currency", () => {
  assert.equal(longestRun(signedMoney(-5268319, "HUF")), "-5_268_319".length); // U+2212 minus
  assert.equal(longestRun(money(-1234568, "HUF")), "-1_234_568".length); // hyphen-minus from Intl
  assert.equal(longestRun(DASH), 1);
  assert.equal(longestRun(priceWithCcy(52345.12, "EUR", true)), "52_345,12".length);
  assert.equal(longestRun("ab\tcd\nefg"), 3);
});

test("shownDecimals counts the digits after the decimal comma as displayed", () => {
  assert.equal(shownDecimals(money(24350, "HUF")), 0);
  assert.equal(shownDecimals(priceWithCcy(52345.12, "EUR", true)), 2);
  assert.equal(shownDecimals(signedMoney(-1526343.31, "EUR")), 2);
  assert.equal(shownDecimals(DASH), 0);
});

test("no count frame is wider than the wider end (Tween's places and widest)", () => {
  const cases: [number, number, (v: number) => string][] = [
    [24350, 24355.000000001, (v) => priceWithCcy(v, "HUF", true)], // a float tail the display hides
    [10000.5, 9999.123, (v) => priceWithCcy(v, "USD", true)], // crosses a power of ten, different decimals
    [52345.12, 52345.14, (v) => priceWithCcy(v, "EUR", true)],
    [-120, 5268319, (v) => signedMoney(v, "HUF")],
    [1.234567, 1.2341, (v) => priceWithCcy(v, "EUR", true)],
  ];
  for (const [from, target, fmt] of cases) {
    const start = fmt(from);
    const end = fmt(target);
    const budget = longestRun(start.length > end.length ? start : end);
    const places = Math.min(shownDecimals(start), shownDecimals(end));
    for (let p = 0; p <= 1; p += 0.01) {
      const v = roundTo(from + (target - from) * (1 - (1 - p) ** 3), places);
      assert.ok(longestRun(fmt(v)) <= budget, `${fmt(v)} is wider than ${start} / ${end}`);
    }
  }
});

test("roundTo keeps a count frame at the end values' decimals", () => {
  assert.equal(roundTo(52345.125421, 2), 52345.13);
  assert.equal(roundTo(24349.6, 0), 24350);
});

test("noBreakHyphens joins a date's parts with U+2011 so it never breaks", () => {
  const nbh = String.fromCharCode(0x2011);
  assert.equal(noBreakHyphens("since 2026-11-12, not annualised"), `since 2026${nbh}11${nbh}12, not annualised`);
  assert.equal(noBreakHyphens("a year"), "a year");
});
