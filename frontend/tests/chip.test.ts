// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHIP_PALETTE, chipColor, chipText } from "../src/chip.ts";

test("chipColor is stable per id and comes from the palette", () => {
  for (const id of ["AAPL", "OTP.BD", "fund_HU0000702709", "", "árfolyam"]) {
    assert.equal(chipColor(id), chipColor(id));
    assert.ok(CHIP_PALETTE.includes(chipColor(id) as (typeof CHIP_PALETTE)[number]));
  }
});

test("chipColor spreads different ids over several colours", () => {
  const ids = ["AAPL", "MSFT", "NVDA", "TSLA", "OTP", "MOL", "RICHTER", "VWCE", "IWDA", "GOLD"];
  assert.ok(new Set(ids.map(chipColor)).size >= 4);
});

test("chipText keeps up to four characters, upper case", () => {
  assert.equal(chipText("aapl"), "AAPL");
  assert.equal(chipText("RICHTER"), "RICH");
  assert.equal(chipText("VWCE.DE"), "VWCE");
});

test("chipText never ends on a separator after the cut", () => {
  assert.equal(chipText("OTP_BANK"), "OTP");
  assert.equal(chipText("MOL-B"), "MOL");
  assert.equal(chipText("GC=F"), "GC");
  assert.equal(chipText("BRK.B"), "BRK");
});

test("chipText joins the parts when the first is a single letter", () => {
  assert.equal(chipText("S&P500"), "SP50");
  assert.equal(chipText("S&P 500 ETF"), "SP50");
  assert.equal(chipText("E.ON"), "EON");
  assert.equal(chipText("L'OREAL"), "LORE");
  assert.equal(chipText("X_TRACKERS"), "XTRA");
  assert.equal(chipText("AT&T"), "AT");
});

test("chipText keeps accents and stays at four characters after upper-casing", () => {
  assert.equal(chipText("árfolyam"), "ÁRFO");
  assert.equal(chipText("A\u0301RFOLYAM"), "\u00C1RFO"); // decomposed: A + combining acute
  assert.equal(chipText("Groß"), "GROS");
});

test("chipText skips leading separators and falls back for empty ids", () => {
  assert.equal(chipText("_otp"), "OTP");
  assert.equal(chipText(""), "?");
  assert.equal(chipText("--"), "?");
});
