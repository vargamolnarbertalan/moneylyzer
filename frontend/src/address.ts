// How web addresses are shown in AI answers: the site first, the full address on demand. Self-contained (no
// imports) so Node's test runner can load it.

/** The site an http(s) address really leads to ("https://portfolio.hu@evil.example/" is evil.example; a look-alike
 *  non-ASCII host shows in its xn-- form), without "www."; null for anything else, which is then shown in full. */
export function siteOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.host.replace(/^www\./, "") || null : null;
  } catch {
    return null;
  }
}

/** A source's label: its site, then its title, or the readable end of its address when it has none. */
export function sourceLabel(url: string, title?: string | null): string {
  const site = siteOf(url);
  if (!site) return title || url;
  const named = title && title.trim() !== url ? title.trim() : "";
  if (named) return named.toLowerCase().includes(site.toLowerCase()) ? named : `${site} · ${named}`;
  let page = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    page = decodeURIComponent(page);
  } catch {
    /* a stray % sign: shown as it is */
  }
  page = page.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_]+/g, " ").trim();
  return page ? `${site} · ${page}` : site;
}
