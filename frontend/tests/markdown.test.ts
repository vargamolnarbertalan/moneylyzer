// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineTokens, parseBlocks, splitRow, type Block, type Inline } from "../src/markdown.ts";

const BS = String.fromCharCode(92); // a backslash, built from its code so it survives in this file
const kinds = (blocks: Block[]) => blocks.map((b) => b.t);

// ---------------------------------------------------------------- tables
// The AI analyst's diversification answer (2026-12-06) that rendered as one paragraph of pipes.
const SCORE = [
  "## Score breakdown",
  "",
  "| # | Part | Formula | Raw value | Sub-score | Weight | Points |",
  "|---|---|---|---|---|---|---|",
  "| 1 | Concentration | HHI = Σwᵢ², N_eff = 1/HHI | HHI 0.1849, N_eff 5.41 | 31.5 | 30% | 9.4 |",
  "| 2 | Top 3 weight | 100 × (1 − top3)/(1 − 0.25) | 67.9% | 42.8 | 20% | 8.6 |",
  "| | **Total** | | | | | ≈ 56 |",
  "",
  "### 1. Concentration",
].join("\n");

test("a GitHub-style table becomes a table block", () => {
  const blocks = parseBlocks(SCORE);
  assert.deepEqual(kinds(blocks), ["h", "table", "h"]);
  const table = blocks[1];
  assert.ok(table && table.t === "table");
  assert.deepEqual(table.head, ["#", "Part", "Formula", "Raw value", "Sub-score", "Weight", "Points"]);
  assert.equal(table.rows.length, 3);
  assert.deepEqual(table.rows[2], ["", "**Total**", "", "", "", "", "≈ 56"]);
});

test("alignment comes from the separator row", () => {
  const table = parseBlocks("| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |")[0];
  assert.ok(table && table.t === "table");
  assert.deepEqual(table.align, ["left", "center", "right"]);
});

test("a table right after a paragraph line starts a table, and ends at a line without a pipe", () => {
  assert.deepEqual(kinds(parseBlocks("Here it is:\n| a | b |\n| --- | --- |\n| 1 | 2 |\nAfter the table.")), ["p", "table", "p"]);
});

test("rows are padded or cut to the header's width; outer pipes are optional", () => {
  const table = parseBlocks("a | b | c\n--|--|--\n1 | 2\n1 | 2 | 3 | 4")[0];
  assert.ok(table && table.t === "table");
  assert.deepEqual(table.rows, [["1", "2", ""], ["1", "2", "3"]]);
});

test("a pipe without a separator row stays text", () => {
  assert.deepEqual(kinds(parseBlocks("Use a | b here.\nNext line.")), ["p"]);
});

test("splitRow keeps escaped pipes as text", () => {
  assert.deepEqual(splitRow(`| a ${BS}| b | c |`), ["a | b", "c"]);
  assert.deepEqual(splitRow("x|y"), ["x", "y"]);
});

// ---------------------------------------------------------------- headings, rules, paragraphs
test("ATX and setext headings, h3 to h6 inside an answer", () => {
  const blocks = parseBlocks("# One\n## Two\n### Three\n#### Four\n##### Five\nTitle\n=====\nSub\n---");
  assert.deepEqual(blocks.map((b) => (b.t === "h" ? b.level : 0)), [3, 3, 4, 5, 6, 3, 3]);
  const last = blocks[6];
  assert.ok(last && last.t === "h" && last.text === "Sub");
});

test("rules: ---, ***, ___ and spaced variants", () => {
  assert.deepEqual(kinds(parseBlocks("a\n\n---\n\n* * *\n\n___")), ["p", "hr", "hr", "hr"]);
});

test("a paragraph joins lines with spaces; two trailing spaces or a backslash make a line break", () => {
  const blocks = parseBlocks(`one\ntwo  \nthree${BS}\nfour`);
  assert.ok(blocks[0] && blocks[0].t === "p");
  assert.equal(blocks[0].text, "one two\nthree\nfour");
});

// ---------------------------------------------------------------- code
test("fenced code with ``` or ~~~ keeps its text and language", () => {
  const blocks = parseBlocks("```python\nx = 1\n\nprint(x)  # | not a table\n```\n\n~~~\nplain\n~~~");
  assert.deepEqual(kinds(blocks), ["code", "code"]);
  const [a, b] = blocks;
  assert.ok(a && a.t === "code" && b && b.t === "code");
  assert.equal(a.lang, "python");
  assert.equal(a.text, "x = 1\n\nprint(x)  # | not a table");
  assert.equal(b.lang, "");
});

test("an unclosed fence runs to the end of the answer", () => {
  const code = parseBlocks("```\nstill streaming")[0];
  assert.ok(code && code.t === "code" && code.text === "still streaming");
});

// ---------------------------------------------------------------- lists
test("nested lists, mixed kinds, task items and the ordered start", () => {
  const blocks = parseBlocks(["3. third", "4. fourth", "   - nested a", "   - [x] done", "   - [ ] open", "5. fifth"].join("\n"));
  assert.equal(blocks.length, 1);
  const list = blocks[0];
  assert.ok(list && list.t === "list");
  assert.equal(list.ordered, true);
  assert.equal(list.start, 3);
  assert.equal(list.items.length, 3);
  const nested = list.items[1]?.blocks[1];
  assert.ok(nested && nested.t === "list" && !nested.ordered);
  assert.deepEqual(nested.items.map((it) => it.task), [null, true, false]);
});

test("a list item can continue on the next line and hold a code block", () => {
  const list = parseBlocks(["- first line", "  goes on", "", "  ```", "  code", "  ```", "- second"].join("\n"))[0];
  assert.ok(list && list.t === "list");
  assert.equal(list.items.length, 2);
  assert.deepEqual(kinds(list.items[0]?.blocks ?? []), ["p", "code"]);
  const p = list.items[0]?.blocks[0];
  assert.ok(p && p.t === "p" && p.text === "first line goes on");
});

test("a list ends at a blank line followed by ordinary text", () => {
  assert.deepEqual(kinds(parseBlocks("- a\n- b\n\nAfter.")), ["list", "p"]);
});

// ---------------------------------------------------------------- quotes and footnotes
test("a quote can hold paragraphs, lists and code", () => {
  const blocks = parseBlocks(["> **Note**", ">", "> - one", "> - two", ">", "> ```", "> x", "> ```"].join("\n"));
  assert.equal(blocks.length, 1);
  const q = blocks[0];
  assert.ok(q && q.t === "quote");
  assert.deepEqual(kinds(q.blocks), ["p", "list", "code"]);
});

test("nested quotes", () => {
  const q = parseBlocks("> outer\n>> inner")[0];
  assert.ok(q && q.t === "quote");
  assert.deepEqual(kinds(q.blocks), ["p", "quote"]);
});

test("footnote definitions are collected at the end", () => {
  const blocks = parseBlocks("Claim.[^1]\n\n[^1]: Source: MSCI factsheet.");
  assert.deepEqual(kinds(blocks), ["p", "footnotes"]);
  const f = blocks[1];
  assert.ok(f && f.t === "footnotes");
  assert.deepEqual(f.items, [{ id: "1", text: "Source: MSCI factsheet." }]);
});

// ---------------------------------------------------------------- inline
const text = (nodes: Inline[]): string =>
  nodes.map((n) => ("children" in n ? `<${n.t}>${text(n.children)}</${n.t}>` : n.t === "text" || n.t === "code" ? n.value : `[${n.t}]`)).join("");

test("bold, italic, both, strikethrough and code", () => {
  assert.equal(text(inlineTokens("**b** *i* _i_ __b__ ***bi*** ~~gone~~ `a*b`")), "<strong>b</strong> <em>i</em> <em>i</em> <strong>b</strong> <strong><em>bi</em></strong> <del>gone</del> a*b");
});

test("intraword underscores and lone asterisks stay text", () => {
  assert.equal(text(inlineTokens("N_eff and snake_case_name, 2 * 3 * 4")), "N_eff and snake_case_name, 2 * 3 * 4");
});

test("double-backtick code may contain a backtick", () => {
  const nodes = inlineTokens("use `` a`b `` here");
  assert.deepEqual(nodes[1], { t: "code", value: "a`b" });
});

test("backslash escapes keep the character", () => {
  assert.equal(text(inlineTokens(`${BS}*not italic${BS}* and ${BS}_x${BS}_`)), "*not italic* and _x_");
});

test("links and images become text: no URL is fetched or made clickable", () => {
  const nodes = inlineTokens("see [MSCI](https://msci.com) and ![chart](https://evil.example/x.png?leak=1)");
  const link = nodes.find((n) => n.t === "link");
  const image = nodes.find((n) => n.t === "image");
  assert.ok(link && link.t === "link" && link.url === "https://msci.com");
  assert.ok(image && image.t === "image" && image.alt === "chart");
});

test("line breaks and footnote references", () => {
  const nodes = inlineTokens("a\nb[^2]");
  assert.deepEqual(nodes.map((n) => n.t), ["text", "br", "text", "fnref"]);
});

test("an unmatched marker stays as typed", () => {
  assert.equal(text(inlineTokens("**open and `tick and [bracket")), "**open and `tick and [bracket");
});

test("a bullet typed as the dot character is a list too", () => {
  const dot = String.fromCharCode(0x2022);
  assert.deepEqual(kinds(parseBlocks([`${dot} a`, `${dot} b`].join(String.fromCharCode(10)))), ["list"]);
});

// ---------------------------------------------------------------- linear time (security review of M-18)
test("a heading's closing hashes go, a hash inside the text stays", () => {
  const texts = parseBlocks(["## Title ##", "## C#", "### ###", "## Spaced   "].join(String.fromCharCode(10))).map((b) => (b as { text?: string }).text);
  assert.deepEqual(texts, ["Title", "C#", "", "Spaced"]);
});

test("long runs of spaces parse quickly (the preview re-parses the answer many times)", () => {
  const spaces = " ".repeat(40000);
  const start = Date.now();
  parseBlocks(["# a" + spaces + "b", "text" + spaces + "x", "more"].join(String.fromCharCode(10)));
  assert.ok(Date.now() - start < 150, `took ${Date.now() - start} ms`);
});
