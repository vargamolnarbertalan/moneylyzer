// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { describeCounts, exportProblem, fileNameFrom, localStamp, partsText } from "../src/backup.ts";

const NBSP = String.fromCharCode(0xa0); // Intl hu-HU groups thousands with a no-break space
const ok = { data: true, settings: false, encrypt: false, password: "", confirm: "", account: "" };

test("exportProblem asks for at least one part", () => {
  assert.equal(exportProblem({ ...ok, data: false }), "Tick Data, Settings or both.");
  assert.equal(exportProblem(ok), null);
});

test("exportProblem checks the password only when encrypting", () => {
  assert.equal(exportProblem({ ...ok, password: "x" }), null);
  assert.equal(exportProblem({ ...ok, encrypt: true, password: "short", confirm: "short" }), "Use a password of at least 8 characters.");
  assert.equal(exportProblem({ ...ok, encrypt: true, password: "long enough", confirm: "long enougH" }), "The two passwords don't match.");
  assert.equal(exportProblem({ ...ok, encrypt: true, password: "long enough", confirm: "long enough" }), null);
});

test("describeCounts names what a backup holds, in plain words", () => {
  assert.equal(
    describeCounts({ instruments: 9, lots: 1, prices: 13456, fx_usd: 0, ai_conversations: 2 }),
    `9 holdings, 1 transaction, 13${NBSP}456 daily prices, 2 AI analyst conversations`,
  );
  assert.equal(describeCounts({ instruments: 0, lots: 0, prices: 0, fx_usd: 0, ai_conversations: 0 }), "no holdings yet");
  assert.equal(describeCounts({ app_settings: 2, ui_prefs: 4 }), "");
});

test("partsText joins the parts for a sentence", () => {
  assert.equal(partsText(["data"]), "data");
  assert.equal(partsText(["data", "settings"]), "data and settings");
});

test("fileNameFrom reads the server's file name, with a dated fallback", () => {
  assert.equal(fileNameFrom('attachment; filename="moneylyzer-2026-12-05.moneylyzer"', "2026-12-05"), "moneylyzer-2026-12-05.moneylyzer");
  assert.equal(fileNameFrom(null, "2026-12-05"), "moneylyzer-2026-12-05.moneylyzer");
  assert.equal(fileNameFrom('attachment; filename="../evil.sh"', "2026-12-05"), "moneylyzer-2026-12-05.moneylyzer");
});

test("localStamp shows a UTC stamp in local time, minutes only", () => {
  const d = new Date(Date.UTC(2026, 11, 5, 13, 3, 9));
  const pad = (n: number) => String(n).padStart(2, "0");
  const expected = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  assert.equal(localStamp("2026-12-05T13:03:09Z"), expected);
  assert.equal(localStamp("garbage"), "garbage");
});

test("exportProblem asks for the sign-in password only when keys could go along", () => {
  const encrypted = { ...ok, encrypt: true, password: "long enough", confirm: "long enough" };
  assert.equal(exportProblem({ ...encrypted, settings: true }), "Enter your sign-in password to include the AI API keys.");
  assert.equal(exportProblem({ ...encrypted, settings: true, account: "my login pw" }), null);
  assert.equal(exportProblem(encrypted), null); // data only: no keys, no need
});
