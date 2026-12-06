// GitHub-style Markdown parser for the AI analyst's answers (components/Markdown.tsx renders it). Self-contained (no
// imports), so Node's test runner can load it directly.
//
// Blocks: ATX and setext headings, paragraphs (two trailing spaces or a backslash break a line), rules, fenced code
// (``` or ~~~, with a language), GitHub tables, bullet / ordered / task lists (nested), block quotes (holding any
// block, nested), footnote definitions. Inline: **bold**, *italic*, ***both***, ~~strikethrough~~, `code` (``a`b``),
// backslash escapes, line breaks, footnote references, links and images.
//
// Safety: the result is data for React elements only; raw HTML stays text. Links and images are returned as text
// tokens and never rendered as <a>/<img> (an answer can be steered by a document or web page, and an image URL would
// be fetched with the reader's browser: the classic way to leak data out of a chat). Indented (4-space) code blocks
// are not supported on purpose: in chat answers that indentation is nearly always a list continuation.

export type Align = "left" | "center" | "right" | null;

export interface ListItem {
  /** null: an ordinary item; true / false: a task item, done or not. */
  task: boolean | null;
  blocks: Block[];
}

export type Block =
  | { t: "h"; level: 3 | 4 | 5 | 6; text: string }
  | { t: "p"; text: string }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "quote"; blocks: Block[] }
  | { t: "hr" }
  | { t: "code"; lang: string; text: string }
  | { t: "table"; head: string[]; align: Align[]; rows: string[][] }
  | { t: "footnotes"; items: { id: string; text: string }[] };

export type Inline =
  | { t: "text"; value: string }
  | { t: "code"; value: string }
  | { t: "br" }
  | { t: "fnref"; id: string }
  | { t: "image"; alt: string; url: string }
  | { t: "link"; url: string; children: Inline[] }
  | { t: "strong" | "em" | "del"; children: Inline[] };

// ---------------------------------------------------------------- blocks
const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const SETEXT = /^ {0,3}(=+|-+)\s*$/;
// No lazy group before a trailing \s*: on a long run of spaces that backtracks quadratically
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const QUOTE = /^ {0,3}>\s?/;
// "•" too: answers pasted from documents use it, and the earlier renderer took it
const LIST = /^( {0,3})([-*+•]|\d{1,9}[.)])( +|$)(.*)$/;
const FOOTDEF = /^ {0,3}\[\^([^\]\s]+)\]:\s*(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const SEPARATOR_CELL = /^:?-+:?$/;

/** The cells of one table row: outer pipes optional, "\|" stays a literal pipe, cells trimmed. */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell.trim());
  return cells;
}

function separatorAlign(line: string, width: number): Align[] | null {
  if (!line.includes("-")) return null;
  const cells = splitRow(line);
  if (cells.length !== width || !cells.every((c) => SEPARATOR_CELL.test(c))) return null;
  return cells.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null));
}

function fit(cells: string[], width: number): string[] {
  return cells.length >= width ? cells.slice(0, width) : [...cells, ...Array<string>(width - cells.length).fill("")];
}

const blank = (line: string) => !line.trim();

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n++;
    else if (ch === "\t") n += 4 - (n % 4);
    else break;
  }
  return n;
}

/** Drop up to `n` columns of leading indentation (tabs count to the next multiple of 4). */
function dedent(line: string, n: number): string {
  let col = 0;
  let i = 0;
  while (i < line.length && col < n) {
    if (line[i] === " ") col++;
    else if (line[i] === "\t") col += 4 - (col % 4);
    else break;
    i++;
  }
  return line.slice(i);
}

/** Answer headings start at h3: the page already has h1 and h2. */
const level = (hashes: number) => Math.min(6, Math.max(3, hashes + 1)) as 3 | 4 | 5 | 6;

function startsBlock(line: string): boolean {
  return FENCE.test(line) || HR.test(line) || HEADING.test(line) || QUOTE.test(line) || LIST.test(line) || FOOTDEF.test(line);
}

/** A heading's text without its optional closing run of "#" (which must follow a space), in linear time. */
function headingText(raw: string): string {
  const text = raw.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end === 0) return "";
  return end < text.length && (text[end - 1] === " " || text[end - 1] === "\t") ? text.slice(0, end).trimEnd() : text;
}

function paragraphText(lines: string[]): string {
  let out = "";
  lines.forEach((raw, k) => {
    const hard = raw.endsWith("  ") || /\\$/.test(raw.trimEnd());
    const line = raw.trim().replace(/\\$/, "").trimEnd();
    out += line;
    if (k < lines.length - 1) out += hard ? "\n" : " ";
  });
  return out;
}

interface ListStart {
  indent: number;
  ordered: boolean;
  delim: string;
  start: number;
  contentIndent: number;
  first: string;
}

function listStart(line: string): ListStart | null {
  const m = LIST.exec(line);
  if (!m) return null;
  const [, lead = "", marker = "", gap = "", rest = ""] = m;
  const ordered = /\d/.test(marker);
  // content starts after the marker and its spaces (one space when more than 4: the rest is the content's indent)
  const spaces = gap.length >= 1 && gap.length <= 4 ? gap.length : 1;
  return {
    indent: lead.length,
    ordered,
    delim: ordered ? marker.slice(-1) : marker,
    start: ordered ? parseInt(marker, 10) : 1,
    contentIndent: lead.length + marker.length + spaces,
    first: gap.length > 4 ? " ".repeat(gap.length - 1) + rest : rest,
  };
}

function sameList(a: ListStart, b: ListStart): boolean {
  return a.ordered === b.ordered && a.delim === b.delim;
}

function parseLines(lines: string[], notes: { id: string; text: string }[]): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", text: paragraphText(para) });
    para = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;

    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const [, lead = "", mark = "", lang = ""] = fence;
      const close = new RegExp(`^ {0,3}${mark[0] === "`" ? "`" : "~"}{${mark.length},}\\s*$`);
      const body: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i] as string)) body.push(dedent(lines[i++] as string, lead.length));
      i++; // the closing fence (or the end of an answer that is still streaming)
      blocks.push({ t: "code", lang, text: body.join("\n") });
      continue;
    }
    if (blank(line)) {
      flush();
      i++;
      continue;
    }
    // a table: a header row with pipes, then a separator row with as many cells ("|---|:--:|")
    if (line.includes("|") && i + 1 < lines.length) {
      const head = splitRow(line);
      const align = separatorAlign(lines[i + 1] as string, head.length);
      if (align) {
        flush();
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && !blank(lines[i] as string) && (lines[i] as string).includes("|")) rows.push(fit(splitRow(lines[i++] as string), head.length));
        blocks.push({ t: "table", head, align, rows });
        continue;
      }
    }
    const setext = para.length ? SETEXT.exec(line) : null;
    if (setext) {
      blocks.push({ t: "h", level: level((setext[1] as string)[0] === "=" ? 1 : 2), text: paragraphText(para).replace(/\n/g, " ") });
      para = [];
      i++;
      continue;
    }
    if (HR.test(line)) {
      flush();
      blocks.push({ t: "hr" });
      i++;
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flush();
      blocks.push({ t: "h", level: level((h[1] as string).length), text: headingText(h[2] ?? "") });
      i++;
      continue;
    }
    const foot = FOOTDEF.exec(line);
    if (foot) {
      flush();
      const text = [foot[2] as string];
      i++;
      while (i < lines.length && !blank(lines[i] as string) && indentOf(lines[i] as string) >= 2) text.push((lines[i++] as string).trim());
      notes.push({ id: foot[1] as string, text: text.join(" ").trim() });
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const inner: string[] = [];
      while (i < lines.length) {
        const l = lines[i] as string;
        if (QUOTE.test(l)) inner.push(l.replace(QUOTE, ""));
        // a lazy continuation line: ordinary text right after quoted text belongs to the same paragraph
        else if (!blank(l) && !startsBlock(l) && inner.length && !blank(inner[inner.length - 1] as string)) inner.push(l);
        else break;
        i++;
      }
      blocks.push({ t: "quote", blocks: parseLines(inner, notes) });
      continue;
    }
    const ls = listStart(line);
    if (ls) {
      flush();
      const items: ListItem[] = [];
      let cur: ListStart = ls;
      while (true) {
        const itemLines = [cur.first];
        i++;
        while (i < lines.length) {
          const l = lines[i] as string;
          if (blank(l)) {
            let k = i + 1;
            while (k < lines.length && blank(lines[k] as string)) k++;
            if (k < lines.length && indentOf(lines[k] as string) >= cur.contentIndent) {
              itemLines.push("");
              i++;
              continue;
            }
            break;
          }
          if (indentOf(l) >= cur.contentIndent) {
            itemLines.push(dedent(l, cur.contentIndent));
            i++;
            continue;
          }
          if (startsBlock(l)) break;
          const prev = itemLines[itemLines.length - 1] as string;
          if (!blank(prev)) {
            itemLines.push(l.trim()); // lazy continuation of the item's paragraph
            i++;
            continue;
          }
          break;
        }
        const task = TASK.exec(itemLines[0] as string);
        if (task) itemLines[0] = task[2] as string;
        items.push({ task: task ? task[1] !== " " : null, blocks: parseLines(itemLines, notes) });
        // the next item of the same list, possibly after blank lines (a "loose" list)
        let k = i;
        while (k < lines.length && blank(lines[k] as string)) k++;
        const next = k < lines.length ? listStart(lines[k] as string) : null;
        if (next && sameList(next, ls) && next.indent < cur.contentIndent) {
          i = k;
          cur = next;
          continue;
        }
        break;
      }
      blocks.push({ t: "list", ordered: ls.ordered, start: ls.start, items });
      continue;
    }
    para.push(line);
    i++;
  }
  flush();
  return blocks;
}

export function parseBlocks(source: string): Block[] {
  const notes: { id: string; text: string }[] = [];
  const blocks = parseLines(source.replace(/\r\n?/g, "\n").split("\n"), notes);
  if (notes.length) blocks.push({ t: "footnotes", items: notes });
  return blocks;
}

// ---------------------------------------------------------------- inline
const PUNCT = /[!-/:-@[-`{-~]/; // ASCII punctuation: what a backslash may escape
const ALNUM = /[\p{L}\p{N}]/u;
const DELIMS = ["~~", "**", "__", "*", "_"] as const;
type Delim = (typeof DELIMS)[number];
const KIND: Record<Delim, "strong" | "em" | "del"> = { "~~": "del", "**": "strong", __: "strong", "*": "em", _: "em" };

function canOpen(src: string, i: number, d: string): boolean {
  const next = src[i + d.length];
  if (next === undefined || /\s/.test(next)) return false;
  if (d[0] === "_" && i > 0 && ALNUM.test(src[i - 1] as string)) return false; // snake_case stays text
  return true;
}

function findClose(src: string, from: number, d: string): number {
  for (let k = from; k < src.length; k++) {
    const ch = src[k] as string;
    if (ch === "\\") {
      k++;
      continue;
    }
    if (ch === "`") {
      const end = codeSpanEnd(src, k);
      if (end > 0) k = end - 1;
      continue;
    }
    if (!src.startsWith(d, k) || k === from || /\s/.test(src[k - 1] as string)) continue;
    if (d.length === 1 && (src[k + 1] === d || src[k - 1] === d)) continue; // part of ** or __, not a single marker
    if (d[0] === "_" && ALNUM.test(src[k + d.length] ?? "")) continue;
    return k;
  }
  return -1;
}

/** End index (exclusive) of a code span starting at `i`, or -1 when its backticks are never closed. */
function codeSpanEnd(src: string, i: number): number {
  let run = 0;
  while (src[i + run] === "`") run++;
  for (let k = i + run; k < src.length; k++) {
    if (src[k] !== "`") continue;
    let n = 0;
    while (src[k + n] === "`") n++;
    if (n === run) return k + n;
    k += n - 1;
  }
  return -1;
}

/** [text](url "title") starting at the "[" at `i`: the text, the URL and where it ends; null when it isn't one. */
function linkAt(src: string, i: number): { text: string; url: string; end: number } | null {
  let depth = 0;
  let k = i;
  for (; k < src.length; k++) {
    const ch = src[k];
    if (ch === "\\") {
      k++;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]" && --depth === 0) break;
  }
  if (k >= src.length || src[k + 1] !== "(") return null;
  let parens = 0;
  let e = k + 1;
  for (; e < src.length; e++) {
    if (src[e] === "(") parens++;
    else if (src[e] === ")" && --parens === 0) break;
  }
  if (e >= src.length) return null;
  const url = (src.slice(k + 2, e).trim().split(/\s+/)[0] ?? "").replace(/^<(.*)>$/, "$1");
  return { text: src.slice(i + 1, k), url, end: e + 1 };
}

export function inlineTokens(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  const push = () => {
    if (buf) out.push({ t: "text", value: buf });
    buf = "";
  };
  let i = 0;
  outer: while (i < src.length) {
    const ch = src[i] as string;
    if (ch === "\\" && i + 1 < src.length && PUNCT.test(src[i + 1] as string)) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (ch === "\n") {
      push();
      out.push({ t: "br" });
      i++;
      continue;
    }
    if (ch === "`") {
      const end = codeSpanEnd(src, i);
      let run = 0;
      while (src[i + run] === "`") run++;
      if (end < 0) {
        buf += src.slice(i, i + run);
        i += run;
        continue;
      }
      let code = src.slice(i + run, end - run);
      if (code.length > 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim()) code = code.slice(1, -1);
      push();
      out.push({ t: "code", value: code });
      i = end;
      continue;
    }
    if (src.startsWith("![", i)) {
      const m = linkAt(src, i + 1);
      if (m) {
        push();
        out.push({ t: "image", alt: m.text, url: m.url });
        i = m.end;
        continue;
      }
    }
    if (src.startsWith("[^", i)) {
      const close = src.indexOf("]", i);
      if (close > i + 2 && !/\s/.test(src.slice(i + 2, close)) && src[close + 1] !== "(") {
        push();
        out.push({ t: "fnref", id: src.slice(i + 2, close) });
        i = close + 1;
        continue;
      }
    }
    if (ch === "[") {
      const m = linkAt(src, i);
      if (m) {
        push();
        out.push({ t: "link", url: m.url, children: inlineTokens(m.text) });
        i = m.end;
        continue;
      }
    }
    if ((src.startsWith("***", i) || src.startsWith("___", i)) && canOpen(src, i, "***")) {
      const d = src.slice(i, i + 3);
      const j = src.indexOf(d, i + 3);
      if (j > i + 3 && !/\s/.test(src[j - 1] as string)) {
        push();
        out.push({ t: "strong", children: [{ t: "em", children: inlineTokens(src.slice(i + 3, j)) }] });
        i = j + 3;
        continue;
      }
    }
    for (const d of DELIMS) {
      if (!src.startsWith(d, i) || !canOpen(src, i, d)) continue;
      const j = findClose(src, i + d.length, d);
      if (j < 0) continue;
      push();
      out.push({ t: KIND[d], children: inlineTokens(src.slice(i + d.length, j)) });
      i = j + d.length;
      continue outer;
    }
    buf += ch;
    i++;
  }
  push();
  return out;
}
