// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { idHint, symbolNote, unitsLabel, unitsText } from "../src/symbols.ts";

test("symbolNote says what a gold futures price is", () => {
  const note = symbolNote("GC=F");
  assert.ok(note);
  assert.match(note, /COMEX gold futures/);
  assert.match(note, /troy ounce/);
  assert.match(note, /above the spot/);
  assert.equal(symbolNote("gc=f"), note); // as typed
});

test("symbolNote is null for an ordinary symbol", () => {
  assert.equal(symbolNote("VWCE.DE"), null);
  assert.equal(symbolNote(null), null);
  assert.equal(symbolNote(""), null);
});

test("unitsLabel names the unit to count in", () => {
  assert.equal(unitsLabel("GC=F"), "Troy ounces bought");
  assert.equal(unitsLabel("AAPL"), "Units bought");
});

test("idHint suggests XAU for gold, the symbol otherwise", () => {
  assert.equal(idHint("GC=F"), "XAU");
  assert.equal(idHint("VWCE.DE"), "VWCE.DE");
});

test("unitsText counts gold in troy ounces", () => {
  assert.equal(unitsText("GC=F", 0.5, "0,5"), "0,5 troy ounces");
  assert.equal(unitsText("GC=F", 1, "1"), "1 troy ounce");
  assert.equal(unitsText("AAPL", 9, "9"), "9 units");
  assert.equal(unitsText("AAPL", 1, "1"), "1 unit");
});
