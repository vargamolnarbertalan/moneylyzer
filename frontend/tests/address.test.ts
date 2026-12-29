// Run with: npm test (Node's own test runner; Node >= 22.18 strips the TypeScript types).
import assert from "node:assert/strict";
import { test } from "node:test";
import { siteOf, sourceLabel } from "../src/address.ts";

test("siteOf names where the address really leads", () => {
  assert.equal(siteOf("https://www.revolut.com/en-HU/etfs/"), "revolut.com");
  assert.equal(siteOf("https://portfolio.hu@evil.example/portfolio.hu"), "evil.example");
  assert.equal(siteOf("https://evil.example\\@portfolio.hu/"), "evil.example"); // browsers read "\" as "/"
  assert.equal(siteOf("https://pоrtfolio.hu/"), "xn--prtfolio-nbh.hu"); // a Cyrillic "о"
  assert.equal(siteOf("http://10.0.0.2:8080/x"), "10.0.0.2:8080");
});

test("siteOf leaves anything that is no web address alone", () => {
  for (const url of ["mailto:a@b.hu", "javascript:alert(1)", "/settings", "not an address", ""]) assert.equal(siteOf(url), null, url);
});

test("sourceLabel: the site, then the title or the readable end of the address", () => {
  assert.equal(sourceLabel("https://www.portfolio.hu/bank/20261203/erste-365-forint.html", ""), "portfolio.hu · erste 365 forint");
  assert.equal(sourceLabel("https://mnb.hu/x", "Monetáris politika"), "mnb.hu · Monetáris politika");
  assert.equal(sourceLabel("https://mnb.hu/x", "https://mnb.hu/x"), "mnb.hu · x"); // the server's title when there is none
  assert.equal(sourceLabel("https://mnb.hu/x", "MNB.hu: hírek"), "MNB.hu: hírek");
  assert.equal(sourceLabel("https://arfolyamtudos.hu/", null), "arfolyamtudos.hu");
  assert.equal(sourceLabel("https://a.hu/100%", null), "a.hu · 100%");
});
