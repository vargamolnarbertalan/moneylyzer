// Renders the AI analyst's answers as GitHub-style Markdown (the parser is src/markdown.ts). It builds React
// elements only (never dangerouslySetInnerHTML), so raw HTML stays text. Links show their text and site (a tap
// spells out the full address) but are not clickable, and images are never loaded: an answer can be steered by a file or a web page, and loading an image
// URL is the classic way to carry data out of a chat.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { siteOf } from "../address";
import { inlineTokens, parseBlocks, type Block, type Inline, type ListItem } from "../markdown";

/** A link's address: the site, and the whole of it after a tap. `after`: it follows the link's text, in brackets
 *  (inside the button, so a line never breaks between them). */
function Address({ url, after = false }: { url: string; after?: boolean }) {
  const [full, setFull] = useState(false);
  const site = siteOf(url);
  const show = (address: string) => (after ? `(${address})` : address);
  if (!site) return <>{show(url)}</>;
  return (
    <button type="button" className="md-address" aria-expanded={full} aria-label={full ? `${url}, show the site only` : `${site}, show the full address`} onClick={() => setFull((f) => !f)}>
      {show(full ? url : site)}
    </button>
  );
}

/** A wide table scrolls inside its own box (the page never scrolls sideways); its cut edge fades while there is more. */
function TableBox({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState("");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 1;
      setMore(left && right ? "both" : left ? "left" : right ? "right" : "");
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, []);
  return (
    <div ref={ref} className="md-table" data-more={more || undefined} tabIndex={0} role="region" aria-label="Table">
      {children}
    </div>
  );
}

function renderInline(nodes: Inline[], key = "i"): ReactNode[] {
  return nodes.map((n, k) => {
    const id = `${key}.${k}`;
    switch (n.t) {
      case "text":
        return n.value;
      case "code":
        return <code key={id}>{n.value}</code>;
      case "br":
        return <br key={id} />;
      case "strong":
        return <strong key={id}>{renderInline(n.children, id)}</strong>;
      case "em":
        return <em key={id}>{renderInline(n.children, id)}</em>;
      case "del":
        return <del key={id}>{renderInline(n.children, id)}</del>;
      case "fnref":
        return (
          <sup key={id} className="md-fnref">
            [{n.id}]
          </sup>
        );
      case "image":
        return (
          <span key={id} className="md-image" title={n.url}>
            [image{n.alt ? `: ${n.alt}` : ""}]
          </span>
        );
      case "link": {
        const label = renderInline(n.children, id);
        const plain = n.children.length === 1 && n.children[0]?.t === "text" && n.children[0].value === n.url;
        return (
          <span key={id} className="md-link">
            {plain ? <Address url={n.url} /> : label}
            {!plain && n.url && (
              <span className="md-url">
                {" "}
                <Address url={n.url} after />
              </span>
            )}
          </span>
        );
      }
      default:
        return null;
    }
  });
}

const inline = (text: string, key?: string) => renderInline(inlineTokens(text), key);

function Item({ item }: { item: ListItem }) {
  const only = item.blocks.length === 1 ? item.blocks[0] : undefined;
  // a "tight" item (one paragraph) renders inline, without a paragraph's margins
  const body = only && only.t === "p" ? inline(only.text) : <Blocks blocks={item.blocks} />;
  if (item.task === null) return <li>{body}</li>;
  return (
    <li className="md-task">
      <input type="checkbox" checked={item.task} disabled aria-label={item.task ? "Done" : "Not done"} />
      <span>{body}</span>
    </li>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h": {
            const Tag = `h${b.level}` as "h3" | "h4" | "h5" | "h6";
            return <Tag key={i}>{inline(b.text)}</Tag>;
          }
          case "p":
            return <p key={i}>{inline(b.text)}</p>;
          case "list": {
            const items = b.items.map((it, j) => <Item key={j} item={it} />);
            const digits = String(b.start + b.items.length - 1).length;
            return b.ordered ? (
              // the number hangs in the list's indent, which grows with it ("2026. december" is a list to Markdown)
              <ol key={i} start={b.start !== 1 ? b.start : undefined} style={digits > 2 ? { paddingLeft: `calc(${digits}ch + 12px)` } : undefined}>
                {items}
              </ol>
            ) : (
              <ul key={i}>
                {items}
              </ul>
            );
          }
          case "quote":
            return (
              <blockquote key={i}>
                <Blocks blocks={b.blocks} />
              </blockquote>
            );
          case "hr":
            return <hr key={i} />;
          case "code":
            return (
              <div key={i} className="md-code">
                {b.lang && <span className="md-lang">{b.lang}</span>}
                <pre>
                  <code>{b.text}</code>
                </pre>
              </div>
            );
          case "table":
            return (
              <TableBox key={i}>
                <table>
                  <thead>
                    <tr>
                      {b.head.map((cell, j) => (
                        <th key={j} scope="col" style={b.align[j] ? { textAlign: b.align[j] ?? undefined } : undefined}>
                          {inline(cell, `h${j}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, j) => (
                          <td key={j} style={b.align[j] ? { textAlign: b.align[j] ?? undefined } : undefined}>
                            {inline(cell, `c${r}-${j}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            );
          case "footnotes":
            return (
              <section key={i} className="md-footnotes" aria-label="Footnotes">
                {b.items.map((f) => (
                  <p key={f.id}>
                    <sup className="md-fnref">[{f.id}]</sup> {inline(f.text)}
                  </p>
                ))}
              </section>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

export function Markdown({ source }: { source: string }) {
  return (
    <div className="md">
      <Blocks blocks={parseBlocks(source)} />
    </div>
  );
}
