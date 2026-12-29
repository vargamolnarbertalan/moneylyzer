// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { composerHint, sendsQuestion } from "../src/sendKey.ts";

const press = (over: Partial<Parameters<typeof sendsQuestion>[0]> = {}) => ({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false, ...over });

test("by default Enter sends and Shift+Enter adds a line", () => {
  assert.equal(sendsQuestion(press(), "enter"), true);
  assert.equal(sendsQuestion(press({ shiftKey: true }), "enter"), false);
  assert.equal(sendsQuestion(press({ key: "a" }), "enter"), false);
});

test("with Ctrl+Enter on, Enter alone never sends", () => {
  assert.equal(sendsQuestion(press(), "ctrl_enter"), false);
  assert.equal(sendsQuestion(press({ shiftKey: true }), "ctrl_enter"), false);
  assert.equal(sendsQuestion(press({ ctrlKey: true }), "ctrl_enter"), true);
  assert.equal(sendsQuestion(press({ metaKey: true }), "ctrl_enter"), true); // Mac
});

test("Enter that accepts a composed word never sends", () => {
  assert.equal(sendsQuestion(press({ isComposing: true }), "enter"), false);
  assert.equal(sendsQuestion(press({ isComposing: true, ctrlKey: true }), "ctrl_enter"), false);
});

test("the message box names only keys that send there", () => {
  assert.match(composerHint("enter", false), /Shift\+Enter/);
  assert.match(composerHint("ctrl_enter", false), /Ctrl\+Enter sends/);
  assert.doesNotMatch(composerHint("ctrl_enter", true), /Enter/); // a phone's keyboard has no Ctrl
});
