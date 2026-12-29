// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerPreview, sseParser, stepLabel, visibleSteps } from "../src/stream.ts";

const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const FENCE = "```";

test("server-sent events are parsed across chunk boundaries", () => {
  const feed = sseParser();
  assert.deepEqual(feed(": answering" + NL + NL + "event: step" + NL + "data: {\"kind\":"), []);
  assert.deepEqual(feed("\"search\",\"detail\":\"VWCE\"}" + NL + NL + "event: text" + NL), [{ event: "step", data: "{\"kind\":\"search\",\"detail\":\"VWCE\"}" }]);
  assert.deepEqual(feed("data: {\"delta\":\"Hi\"}" + NL + NL), [{ event: "text", data: "{\"delta\":\"Hi\"}" }]);
});

test("CRLF line ends, keep-alive comments and multi-line data are handled", () => {
  const feed = sseParser();
  const out = feed(": keep-alive" + CR + NL + CR + NL + "event: done" + CR + NL + "data: a" + CR + NL + "data: b" + CR + NL + CR + NL);
  assert.deepEqual(out, [{ event: "done", data: "a" + NL + "b" }]);
});

test("an event without a name is a message, and an empty block is skipped", () => {
  const feed = sseParser();
  assert.deepEqual(feed(NL + NL + "data: x" + NL + NL), [{ event: "message", data: "x" }]);
});

test("the preview hides change-card blocks, closed or still being written", () => {
  const closed = ["Switch to euros.", "", FENCE + "moneylyzer-proposal", "{\"type\": \"x\"}", FENCE, "", "More text."].join(NL);
  assert.equal(answerPreview(closed), "Switch to euros." + NL + NL + NL + NL + "More text.");
  const open = ["Switch.", "", FENCE + "moneylyzer-proposal", "{\"type\": \"settings"].join(NL);
  assert.equal(answerPreview(open), "Switch." + NL + NL);
});

test("the preview holds back a fence that may be starting a change card", () => {
  for (const tail of ["`", "``", FENCE, FENCE + " money", FENCE + "moneylyzer-prop"]) {
    assert.equal(answerPreview("Text" + NL + tail), "Text" + NL, tail);
  }
  // an ordinary code block is shown as it is written
  assert.equal(answerPreview("Text" + NL + FENCE + "python" + NL + "x = 1"), "Text" + NL + FENCE + "python" + NL + "x = 1");
});

test("steps read as plain sentences", () => {
  assert.equal(stepLabel({ kind: "thinking", detail: null }), "Thinking");
  assert.equal(stepLabel({ kind: "search", detail: "VWCE holdings" }), "Searching the web: “VWCE holdings”");
  assert.equal(stepLabel({ kind: "search", detail: null }), "Searching the web");
  assert.equal(stepLabel({ kind: "read", detail: "www.justetf.com" }), "Reading www.justetf.com");
  assert.equal(stepLabel({ kind: "read", detail: null }), "Reading a web page");
  assert.equal(stepLabel({ kind: "writing", detail: null }), "Writing the answer");
  assert.equal(stepLabel({ kind: "something-new", detail: "x" }), "Working");
});

test("only the newest steps stay in view, with a count of the rest", () => {
  const steps = Array.from({ length: 8 }, (_, i) => ({ kind: "search", detail: `q${i}` }));
  const { shown, hidden } = visibleSteps(steps, 5);
  assert.equal(hidden, 3);
  assert.deepEqual(shown.map((s) => s.detail), ["q3", "q4", "q5", "q6", "q7"]);
  assert.deepEqual(visibleSteps(steps.slice(0, 2), 5), { shown: steps.slice(0, 2), hidden: 0 });
});
