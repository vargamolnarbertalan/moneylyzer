// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { currencySplit, points } from "../src/pnl.ts";

const MINUS = String.fromCharCode(0x2212);
const tko = { currency: "USD", pnl_pct: 0.2443, pnl_pct_local: 0.4412 };

test("currencySplit gives the holding's own-currency P/L and the exchange-rate effect", () => {
  const split = currencySplit(tko, "HUF");
  assert.ok(split);
  assert.equal(split.currency, "USD");
  assert.equal(split.local, 0.4412);
  assert.ok(Math.abs((split.effect ?? 0) - -0.1969) < 1e-9);
});

test("currencySplit is null in the reporting currency or without an own-currency figure", () => {
  assert.equal(currencySplit({ ...tko, currency: "HUF" }, "HUF"), null);
  assert.equal(currencySplit({ ...tko, pnl_pct_local: null }, "HUF"), null);
});

test("currencySplit keeps the own-currency figure when the reporting-currency one is unknown", () => {
  assert.equal(currencySplit({ ...tko, pnl_pct: null }, "HUF")?.effect, null);
});

test("points shows a fraction difference as signed percentage points", () => {
  assert.equal(points(-0.1969), `${MINUS}19,69 pt`);
  assert.equal(points(0.05), "+5,00 pt");
});
