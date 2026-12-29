// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
// Guards the CSS that keeps long text inside its box on a phone. The overflow itself only shows in iPhone
// Safari (WebKit), which this suite doesn't run, so the rules are checked in the stylesheet.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const PHONE = "@media (max-width: 760px)";

/** The value a property ends up with for a selector: its last declaration outside at-rules, or inside `media`. */
function value(selector: string, property: string, media = ""): string | undefined {
  let found: string | undefined;
  const scan = (text: string, inMedia: string) => {
    let from = 0;
    for (let open = text.indexOf("{"); open >= 0; open = text.indexOf("{", from)) {
      let depth = 1;
      let end = open + 1;
      for (; depth > 0 && end < text.length; end++) depth += text[end] === "{" ? 1 : text[end] === "}" ? -1 : 0;
      const head = text.slice(from, open).trim();
      const body = text.slice(open + 1, end - 1);
      from = end;
      if (head.startsWith("@")) {
        if (head.startsWith("@media")) scan(body, head);
      } else if (inMedia === media && head.split(",").some((s) => s.trim() === selector)) {
        for (const d of body.split(";")) if (d.slice(0, d.indexOf(":")).trim() === property) found = d.slice(d.indexOf(":") + 1).trim();
      }
    }
  };
  scan(css, "");
  return found;
}

test("AI answers: every Markdown grid has a column that can't grow past its box", () => {
  for (const selector of [".md", ".md ul", ".md ol", ".md blockquote", ".md-code", ".md-footnotes", ".composer-files"]) {
    assert.match(value(selector, "grid-template-columns") ?? "", /^minmax\(0,\s*1fr\)$/, selector);
  }
});

test("flex items that hold free text may shrink", () => {
  for (const selector of [".md-task > span", ".top h1", ".focus-chip span", ".dt-rows .nm", ".provider-title h3", ".share-head b", ".chip-list li"]) {
    assert.equal(value(selector, "min-width"), "0", selector);
  }
});

test("long words, chips and buttons with a name in them stay inside the card", () => {
  assert.equal(value("body", "overflow-wrap"), "break-word");
  assert.equal(value(".news-title", "overflow-wrap"), "anywhere");
  assert.equal(value(".chip-link", "max-width"), "100%");
  assert.equal(value(".chip-link .chip-text", "text-overflow"), "ellipsis");
  assert.equal(value(".warn-panel .btn", "white-space"), "normal");
});

test("the message box sits clear of the tab bar, focus ring included", () => {
  const px = (v: string | undefined) => Number(/(\d+)px/.exec(v ?? "")?.[1]);
  const tabbar = px(value(".app", "padding-bottom", PHONE) ?? value(".app.rail", "padding-bottom", PHONE));
  assert.ok(px(value(".app", "--sticky-bottom", PHONE)) >= tabbar + 5); // the ring: 2px, 2px away, and the bar's border
});
