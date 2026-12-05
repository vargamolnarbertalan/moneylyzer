// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DASH, decimalsOf, longestRun, money, noBreakHyphens, priceWithCcy, roundTo, signedMoney } from "../src/format.ts";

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

test("decimalsOf counts the decimals as written, at most 6", () => {
  assert.equal(decimalsOf(24350), 0);
  assert.equal(decimalsOf(52345.12), 2);
  assert.equal(decimalsOf(0.1), 1);
  assert.equal(decimalsOf(24350.5), 1);
  assert.equal(decimalsOf(1e-7), 6);
  assert.equal(decimalsOf(1 / 3), 6);
  assert.equal(decimalsOf(Number.NaN), 0);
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
